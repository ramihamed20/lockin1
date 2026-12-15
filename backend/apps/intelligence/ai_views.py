"""DRF API Views for Student Google AI Features & Admin 3.0 AI Management Console."""

from __future__ import annotations

from uuid import UUID

from django.db import transaction
from django.db.models import F, Q, QuerySet
from django.shortcuts import get_object_or_404
from django.utils import timezone
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import extend_schema
from rest_framework import status
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.permissions import IsAuthenticated
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.accounts.models import User
from apps.administration.catalog import Capability
from apps.administration.permissions import has_operational_capability
from apps.audit.models import AuditRecord
from apps.content.models import LearningObject, LearningObjectAsset
from apps.content.reader_ai_approval import (
    approval_key,
    pdf_approved,
    pdf_export_restricted,
    valid_checksum,
)
from apps.entitlements.services import entitlement_decision
from apps.files.models import ManagedFile
from apps.files.services import managed_file_delivery_ready
from apps.knowledge.models import CanonicalConcept
from apps.system_configuration.models import ConfigurationEntry

from .ai_features import (
    authorized_question_versions,
    explain_concept_mistake,
    generate_grounded_artifact,
    semantic_smart_search,
    suggest_concept_mappings_with_decisions_api,
)
from .ai_gateway import discover_google_models, gateway_health_snapshot
from .ai_models import AIGeneratedArtifact, AIModelRegistry
from .flags import (
    GOOGLE_AI_FLAG_KEYS,
    bump_shared_flag_epoch,
    clear_flag_cache,
    google_ai_flags_status,
)


def _user(request: Request) -> User:
    if not isinstance(request.user, User):
        raise PermissionDenied("Authentication required.")
    return request.user


def _require_premium(user: User) -> None:
    if not entitlement_decision(user=user, entitlement_code="content.premium").allowed:
        raise PermissionDenied(
            "Full subscription (`content.premium`) is required for AI Intelligence features."
        )


def _require_admin(user: User) -> None:
    if not user.is_staff or not has_operational_capability(user, Capability.CONTENT_MANAGE):
        raise PermissionDenied("Administrator privileges required.")


# ---------------------------------------------------------------------------
# Student Endpoints (Full Subscribers Only, Deterministic Fallback Always)
# ---------------------------------------------------------------------------


class StudentAIGenerateArtifactView(APIView):
    permission_classes = [IsAuthenticated]

    @extend_schema(request=OpenApiTypes.OBJECT, responses=OpenApiTypes.OBJECT)
    def post(self, request: Request) -> Response:
        user = _user(request)
        _require_premium(user)
        body = request.data if isinstance(request.data, dict) else {}
        artifact_type = str(
            body.get("artifact_type", AIGeneratedArtifact.ArtifactType.PERSONAL_SHEET)
        ).strip()
        if artifact_type not in {
            AIGeneratedArtifact.ArtifactType.PERSONAL_SHEET,
            AIGeneratedArtifact.ArtifactType.PERSONAL_QUESTION,
            AIGeneratedArtifact.ArtifactType.PERSONAL_FLASHCARD,
        }:
            raise ValidationError({"artifact_type": "Invalid artifact_type."})
        try:
            concept_id = UUID(str(body.get("concept_id", "")))
            sheet_id = UUID(str(body.get("sheet_id", "")))
        except ValueError as exc:
            raise ValidationError(
                {"detail": "Valid concept_id and sheet_id are required."}
            ) from exc

        concept = get_object_or_404(CanonicalConcept, pk=concept_id)
        sheet = get_object_or_404(LearningObject, pk=sheet_id)
        language = "ar" if str(body.get("language", "en")).strip().lower() == "ar" else "en"
        difficulty = str(body.get("difficulty", "medium")).strip().lower()
        if difficulty not in {"easy", "medium", "hard"}:
            difficulty = "medium"

        result = generate_grounded_artifact(
            user=user,
            artifact_type=artifact_type,
            concept=concept,
            source_sheet=sheet,
            language=language,
            difficulty=difficulty,
        )
        return Response(result, status=status.HTTP_201_CREATED)


class StudentAIArtifactDeleteView(APIView):
    permission_classes = [IsAuthenticated]

    @extend_schema(responses={204: None})
    def delete(self, request: Request, artifact_id: UUID) -> Response:
        artifact = get_object_or_404(AIGeneratedArtifact, pk=artifact_id, owner=_user(request))
        artifact.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)


class StudentAIExplainMistakeView(APIView):
    permission_classes = [IsAuthenticated]

    @extend_schema(request=OpenApiTypes.OBJECT, responses=OpenApiTypes.OBJECT)
    def post(self, request: Request) -> Response:
        user = _user(request)
        _require_premium(user)
        body = request.data if isinstance(request.data, dict) else {}
        try:
            qv_id = UUID(str(body.get("question_version_id", "")))
        except ValueError as exc:
            raise ValidationError({"question_version_id": "Valid UUID required."}) from exc
        qv = get_object_or_404(authorized_question_versions(user), pk=qv_id)
        language = "ar" if str(body.get("language", "en")).strip().lower() == "ar" else "en"
        return Response(explain_concept_mistake(user=user, question_version=qv, language=language))


class StudentSmartSearchView(APIView):
    permission_classes = [IsAuthenticated]

    @extend_schema(responses=OpenApiTypes.OBJECT)
    def get(self, request: Request) -> Response:
        user = _user(request)
        _require_premium(user)
        q = str(request.query_params.get("q", "")).strip()
        try:
            limit = int(request.query_params.get("limit", "10"))
        except ValueError:
            limit = 10
        return Response(semantic_smart_search(user=user, query=q, limit=limit))


# ---------------------------------------------------------------------------
# Admin 3.0 — AI Management Console APIs
# ---------------------------------------------------------------------------


class AdminAIManagementOverviewView(APIView):
    permission_classes = [IsAuthenticated]

    @extend_schema(responses=OpenApiTypes.OBJECT)
    def get(self, request: Request) -> Response:
        from django.db.models import Count, Q

        _require_admin(_user(request))
        snap = gateway_health_snapshot()
        snap["scientific_queue"] = AIGeneratedArtifact.objects.aggregate(
            pending_drafts=Count(
                "id", filter=Q(validation_status=AIGeneratedArtifact.ValidationStatus.DRAFT)
            ),
            validated=Count(
                "id", filter=Q(validation_status=AIGeneratedArtifact.ValidationStatus.VALIDATED)
            ),
            rejected=Count(
                "id", filter=Q(validation_status=AIGeneratedArtifact.ValidationStatus.REJECTED)
            ),
            published=Count(
                "id", filter=Q(validation_status=AIGeneratedArtifact.ValidationStatus.PUBLISHED)
            ),
        )
        return Response(snap)


class AdminAIPDFApprovalView(APIView):
    permission_classes = [IsAuthenticated]

    @staticmethod
    def _published_assets() -> QuerySet[LearningObjectAsset]:
        return LearningObjectAsset.objects.filter(
            managed_file__kind=ManagedFile.Kind.PDF,
            role__in=("primary", "summary", "lockin_primary", "lockin_summary"),
            version__learning_object__published_version_id=F("version_id"),
            version__catalog_documents__is_active=True,
        )

    @extend_schema(responses=OpenApiTypes.OBJECT)
    def get(self, request: Request) -> Response:
        _require_admin(_user(request))
        query = str(request.query_params.get("q", "")).strip()[:120]
        if len(query) < 2:
            return Response({"items": []})
        assets = (
            self._published_assets()
            .filter(
                Q(version__title__icontains=query)
                | Q(managed_file__original_name__icontains=query)
                | Q(managed_file__checksum_sha256__iexact=query)
            )
            .select_related("version", "managed_file")
            .order_by("version__title", "role", "id")
            .distinct()[:50]
        )
        items = []
        for asset in assets:
            file = asset.managed_file
            checksum = file.checksum_sha256
            eligible = (
                valid_checksum(checksum)
                and managed_file_delivery_ready(file)
                and not pdf_export_restricted(checksum)
            )
            items.append(
                {
                    "asset_id": str(asset.pk),
                    "title": asset.version.title,
                    "role": asset.role,
                    "filename": file.original_name,
                    "checksum": checksum,
                    "approved": pdf_approved(checksum),
                    "eligible": eligible,
                }
            )
        return Response({"items": items})

    @extend_schema(request=OpenApiTypes.OBJECT, responses=OpenApiTypes.OBJECT)
    @transaction.atomic
    def post(self, request: Request) -> Response:
        actor = _user(request)
        _require_admin(actor)
        body = request.data if isinstance(request.data, dict) else {}
        try:
            asset_id = UUID(str(body.get("asset_id", "")))
        except ValueError as exc:
            raise ValidationError({"asset_id": "Expected a UUID."}) from exc
        checksum = str(body.get("checksum", "")).lower()
        approved = body.get("approved")
        reason = body.get("reason")
        if not valid_checksum(checksum) or not isinstance(approved, bool):
            raise ValidationError("A valid checksum and approval boolean are required.")
        if not isinstance(reason, str) or not 8 <= len(reason.strip()) <= 300:
            raise ValidationError({"reason": "Enter a reason of 8–300 characters."})
        asset = get_object_or_404(
            LearningObjectAsset.objects.select_related("managed_file"),
            pk=asset_id,
            managed_file__kind=ManagedFile.Kind.PDF,
        )
        if asset.managed_file.checksum_sha256.lower() != checksum:
            raise ValidationError("The file has changed; search again.")
        if approved:
            if body.get("rights_confirmed") is not True:
                raise ValidationError("Explicit permission for Google AI processing is required.")
            if (
                not self._published_assets().filter(pk=asset_id).exists()
                or not managed_file_delivery_ready(asset.managed_file)
                or pdf_export_restricted(checksum)
            ):
                raise ValidationError("This PDF is not eligible for AI processing.")
        ConfigurationEntry.objects.update_or_create(
            key=approval_key(checksum),
            defaults={
                "value_type": ConfigurationEntry.ValueType.BOOLEAN,
                "value": approved,
                "updated_by": actor,
            },
        )
        AuditRecord.objects.create(
            actor=actor,
            action="intelligence.ai.pdf_approval",
            target_type="managed_file",
            target_id=str(asset.managed_file_id),
            metadata={
                "checksum": checksum,
                "approved": approved,
                "reason": reason.strip(),
            },
        )
        return Response({"approved": approved, "checksum": checksum})


class AdminAIDiscoverModelsView(APIView):
    permission_classes = [IsAuthenticated]

    @extend_schema(request=OpenApiTypes.OBJECT, responses=OpenApiTypes.OBJECT)
    def post(self, request: Request) -> Response:
        actor = _user(request)
        _require_admin(actor)
        res = discover_google_models(auto_verify=True)
        AuditRecord.objects.create(
            actor=actor,
            action="intelligence.ai.discover_models",
            target_type="ai_gateway",
            target_id="google_ai",
            metadata={"ok": res.get("ok"), "verified_count": len(res.get("verified_models", []))},
        )
        return Response(res)


class AdminAIModelUpdateView(APIView):
    permission_classes = [IsAuthenticated]

    @extend_schema(request=OpenApiTypes.OBJECT, responses=OpenApiTypes.OBJECT)
    def patch(self, request: Request, model_pk: UUID) -> Response:
        actor = _user(request)
        _require_admin(actor)
        model = get_object_or_404(AIModelRegistry, pk=model_pk)
        body = request.data if isinstance(request.data, dict) else {}

        changed: dict[str, object] = {}
        if "is_enabled" in body:
            want_enable = body["is_enabled"]
            if not isinstance(want_enable, bool):
                raise ValidationError({"is_enabled": "Expected a JSON boolean."})
            if want_enable and not model.free_tier_verified:
                raise ValidationError(
                    {"is_enabled": "Unverified models cannot be enabled. Verify model first."}
                )
            model.is_enabled = want_enable
            changed["is_enabled"] = want_enable
        for int_field in ("rpm_limit", "tpm_limit", "rpd_limit", "safety_reserve_pct"):
            if int_field in body:
                val = max(0, int(body[int_field]))
                setattr(model, int_field, val)
                changed[int_field] = val
        if "shared_quota_group" in body:
            model.shared_quota_group = str(body["shared_quota_group"]).strip()[:64]
            changed["shared_quota_group"] = model.shared_quota_group
        if body.get("reset_circuit") is True:
            model.circuit_state = AIModelRegistry.CircuitState.CLOSED
            model.consecutive_failures = 0
            model.last_error = ""
            changed["reset_circuit"] = True

        model.save()
        AuditRecord.objects.create(
            actor=actor,
            action="intelligence.ai.model_updated",
            target_type="ai_model",
            target_id=str(model.pk),
            metadata={"model_id": model.model_id, "changes": changed},
        )
        return Response({"ok": True, "model_id": model.model_id, "changes": changed})


class AdminAIModelProbeView(APIView):
    """Controlled zero-PII recovery probe for quarantined or circuit-open Google AI models."""

    permission_classes = [IsAuthenticated]

    @extend_schema(request=OpenApiTypes.OBJECT, responses=OpenApiTypes.OBJECT)
    def post(self, request: Request, model_pk: UUID) -> Response:
        from .ai_gateway import probe_quarantined_model

        actor = _user(request)
        _require_admin(actor)
        model = get_object_or_404(AIModelRegistry, pk=model_pk)
        result = probe_quarantined_model(model)
        AuditRecord.objects.create(
            actor=actor,
            action="intelligence.ai.model_recovery_probe",
            target_type="ai_model",
            target_id=str(model.pk),
            metadata=result,
        )
        return Response(result)


class AdminAIFlagToggleView(APIView):
    permission_classes = [IsAuthenticated]

    @extend_schema(request=OpenApiTypes.OBJECT, responses=OpenApiTypes.OBJECT)
    def post(self, request: Request, flag_name: str) -> Response:
        actor = _user(request)
        _require_admin(actor)
        if flag_name not in GOOGLE_AI_FLAG_KEYS:
            raise ValidationError({"flag_name": f"Unknown Google AI flag '{flag_name}'."})
        body = request.data if isinstance(request.data, dict) else {}
        enabled = body.get("enabled")
        if not isinstance(enabled, bool):
            raise ValidationError({"enabled": "Expected a JSON boolean."})
        ConfigurationEntry.objects.update_or_create(
            key=flag_name,
            defaults={"value": enabled},
        )
        clear_flag_cache()
        bump_shared_flag_epoch()
        AuditRecord.objects.create(
            actor=actor,
            action="intelligence.ai.flag_toggled",
            target_type="feature_flag",
            target_id=flag_name,
            metadata={"enabled": enabled},
        )
        return Response({"ok": True, "flag": flag_name, "flags": google_ai_flags_status()})


class AdminAIEmergencyKillSwitchView(APIView):
    permission_classes = [IsAuthenticated]

    @extend_schema(request=OpenApiTypes.OBJECT, responses=OpenApiTypes.OBJECT)
    @transaction.atomic
    def post(self, request: Request) -> Response:
        actor = _user(request)
        _require_admin(actor)
        for key in GOOGLE_AI_FLAG_KEYS:
            ConfigurationEntry.objects.update_or_create(key=key, defaults={"value": False})
        AIModelRegistry.objects.filter(provider=AIModelRegistry.Provider.GOOGLE_AI).update(
            is_enabled=False
        )
        clear_flag_cache()
        bump_shared_flag_epoch()
        AuditRecord.objects.create(
            actor=actor,
            action="intelligence.ai.emergency_kill_switch",
            target_type="ai_gateway",
            target_id="google_ai",
            metadata={"disabled_flags": list(GOOGLE_AI_FLAG_KEYS)},
        )
        return Response({"ok": True, "flags": google_ai_flags_status()})


class AdminAIArtifactsListView(APIView):
    permission_classes = [IsAuthenticated]

    @extend_schema(responses=OpenApiTypes.OBJECT)
    def get(self, request: Request) -> Response:
        _require_admin(_user(request))
        status_filter = str(request.query_params.get("status", "")).strip()
        qs = AIGeneratedArtifact.objects.select_related("concept")
        if status_filter in AIGeneratedArtifact.ValidationStatus.values:
            qs = qs.filter(validation_status=status_filter)
        items = [
            {
                "id": str(a.pk),
                "artifact_type": a.artifact_type,
                "concept_title_en": a.concept.title_en if a.concept else "",
                "language": a.language,
                "model_id": a.model_id,
                "prompt_version": a.prompt_version,
                "validation_status": a.validation_status,
                "is_ai_generated": a.is_ai_generated,
                "quality_checks": a.quality_checks_json,
                "payload": a.payload_json,
                "review_notes": a.review_notes,
                "created_at": a.created_at.isoformat(),
            }
            for a in qs[:50]
        ]
        return Response({"items": items})


class AdminAIArtifactReviewView(APIView):
    permission_classes = [IsAuthenticated]

    @extend_schema(request=OpenApiTypes.OBJECT, responses=OpenApiTypes.OBJECT)
    @transaction.atomic
    def post(self, request: Request, artifact_id: UUID) -> Response:
        actor = _user(request)
        _require_admin(actor)
        artifact = get_object_or_404(
            AIGeneratedArtifact.objects.select_for_update(), pk=artifact_id
        )
        body = request.data if isinstance(request.data, dict) else {}
        decision = str(body.get("validation_status", "")).strip()
        if decision not in {
            AIGeneratedArtifact.ValidationStatus.VALIDATED,
            AIGeneratedArtifact.ValidationStatus.REJECTED,
            AIGeneratedArtifact.ValidationStatus.PUBLISHED,
        }:
            raise ValidationError(
                {"validation_status": "Must be validated, rejected, or published."}
            )
        states = AIGeneratedArtifact.ValidationStatus
        if decision == states.PUBLISHED and artifact.validation_status != states.VALIDATED:
            raise ValidationError({"validation_status": "Scientific validation required first."})
        if (
            decision == states.PUBLISHED
            and artifact.owner_id is None
            and artifact.artifact_type
            in {
                AIGeneratedArtifact.ArtifactType.PERSONAL_SHEET,
                AIGeneratedArtifact.ArtifactType.PERSONAL_QUESTION,
                AIGeneratedArtifact.ArtifactType.PERSONAL_FLASHCARD,
            }
        ):
            raise ValidationError(
                {"validation_status": "A personal artifact needs a verified owner."}
            )
        if decision != states.REJECTED:
            if artifact.quality_checks_json.get("ready_for_scientific_review") is False:
                raise ValidationError({"validation_status": "Failed content quality checks."})
            if artifact.artifact_type == AIGeneratedArtifact.ArtifactType.CONCEPT_MAPPING:
                if not artifact.concept_id:
                    raise ValidationError({"concept": "No unambiguous mapping candidate."})
            elif (
                not artifact.source_version_id
                or not artifact.source_learning_object_id
                or not LearningObject.objects.filter(
                    pk=artifact.source_learning_object_id,
                    published_version_id=artifact.source_version_id,
                    archived_at__isnull=True,
                ).exists()
            ):
                raise ValidationError({"source": "Published source has changed."})
        artifact.validation_status = decision
        artifact.reviewed_by = actor
        artifact.reviewed_at = timezone.now()
        artifact.review_notes = str(body.get("review_notes", "")).strip()[:500]
        artifact.save(
            update_fields=["validation_status", "reviewed_by", "reviewed_at", "review_notes"]
        )
        AuditRecord.objects.create(
            actor=actor,
            action="intelligence.ai.artifact_reviewed",
            target_type="ai_artifact",
            target_id=str(artifact.pk),
            metadata={"validation_status": decision, "artifact_type": artifact.artifact_type},
        )
        return Response({"ok": True, "id": str(artifact.pk), "validation_status": decision})


class AdminAISuggestMappingsView(APIView):
    permission_classes = [IsAuthenticated]

    @extend_schema(request=OpenApiTypes.OBJECT, responses=OpenApiTypes.OBJECT)
    def post(self, request: Request) -> Response:
        actor = _user(request)
        _require_admin(actor)
        body = request.data if isinstance(request.data, dict) else {}
        source_text = str(body.get("source_text", "")).strip()
        if not source_text:
            raise ValidationError({"source_text": "source_text is required."})
        concepts = list(
            CanonicalConcept.objects.filter(status=CanonicalConcept.Status.PUBLISHED)[:20]
        )
        res = suggest_concept_mappings_with_decisions_api(
            source_text=source_text,
            candidate_concepts=concepts,
        )
        return Response(res, status=status.HTTP_201_CREATED)
