import hashlib
import json
from dataclasses import asdict
from decimal import Decimal
from typing import Any
from uuid import UUID

from django.db import IntegrityError, transaction
from django.db.models import F, Q
from django.utils import timezone

from apps.accounts.models import User

from .domain_types import AnnotationMutation, AnnotationSyncResult
from .models import (
    FocusAnnotation,
    FocusAnnotationCollection,
    FocusSyncReceipt,
)
from .validation import (
    FocusValidationError,
    validate_bounds,
    validate_color,
    validate_payload,
)

MAX_SYNC_MUTATIONS = 100


class FocusAnnotationConflictError(ValueError):
    pass


def annotation_payload(annotation: FocusAnnotation) -> dict[str, Any]:
    return {
        "id": str(annotation.id),
        "page_number": annotation.page_number,
        "tool": annotation.tool,
        "layer_key": annotation.layer_key,
        "bounds": annotation.bounds,
        "payload": annotation.payload,
        "color": annotation.color,
        "thickness": float(annotation.thickness),
        "opacity": float(annotation.opacity),
        "revision": annotation.revision,
        "created_at": annotation.created_at.isoformat(),
        "updated_at": annotation.updated_at.isoformat(),
    }


def _request_digest(
    *,
    document_id: UUID,
    document_version_id: UUID,
    expected_revision: int,
    annotations: tuple[AnnotationMutation, ...],
    deleted_ids: tuple[UUID, ...],
) -> str:
    body = {
        "document_id": str(document_id),
        "document_version_id": str(document_version_id),
        "expected_revision": expected_revision,
        "annotations": [
            {
                **asdict(annotation),
                "annotation_id": str(annotation.annotation_id),
                "thickness": str(annotation.thickness),
                "opacity": str(annotation.opacity),
            }
            for annotation in annotations
        ],
        "deleted_ids": [str(value) for value in deleted_ids],
    }
    encoded = json.dumps(
        body,
        sort_keys=True,
        separators=(",", ":"),
        ensure_ascii=False,
    ).encode()
    return hashlib.sha256(encoded).hexdigest()


def _result_from_payload(payload: dict[str, Any], *, replayed: bool) -> AnnotationSyncResult:
    return AnnotationSyncResult(
        collection_revision=int(payload["collection_revision"]),
        saved_at=str(payload["saved_at"]),
        annotations=tuple(payload.get("annotations", [])),
        deleted_ids=tuple(payload.get("deleted_ids", [])),
        replayed=replayed,
    )


@transaction.atomic
def sync_annotations(
    *,
    user: User,
    document_id: UUID,
    document_version_id: UUID,
    page_count: int | None,
    expected_revision: int,
    idempotency_key: UUID,
    annotations: tuple[AnnotationMutation, ...],
    deleted_ids: tuple[UUID, ...],
) -> AnnotationSyncResult:
    if len(annotations) + len(deleted_ids) > MAX_SYNC_MUTATIONS:
        raise FocusValidationError("A Focus sync can contain at most 100 mutations.")
    if len({item.annotation_id for item in annotations}) != len(annotations):
        raise FocusValidationError("Annotation mutations cannot contain duplicate identifiers.")
    if len(set(deleted_ids)) != len(deleted_ids):
        raise FocusValidationError("Deleted annotation identifiers cannot be duplicated.")
    if {item.annotation_id for item in annotations}.intersection(deleted_ids):
        raise FocusValidationError("An annotation cannot be saved and deleted in the same sync.")

    digest = _request_digest(
        document_id=document_id,
        document_version_id=document_version_id,
        expected_revision=expected_revision,
        annotations=annotations,
        deleted_ids=deleted_ids,
    )
    collection = FocusAnnotationCollection.objects.filter(
        user=user,
        document_id=document_id,
        merged_into__isnull=True,
    ).first()
    if collection is None:
        try:
            with transaction.atomic():
                collection = FocusAnnotationCollection.objects.create(
                    user=user,
                    document_id=document_id,
                    document_version_id=document_version_id,
                )
        except IntegrityError:
            collection = FocusAnnotationCollection.objects.get(
                user=user,
                document_id=document_id,
                merged_into__isnull=True,
            )
    collection = FocusAnnotationCollection.objects.select_for_update().get(id=collection.id)
    if collection.document_version_id != document_version_id:
        collection.document_version_id = document_version_id
        collection.version_changed_at = timezone.now()
        collection.save(update_fields=("document_version_id", "version_changed_at", "updated_at"))
    receipt = FocusSyncReceipt.objects.filter(
        collection__in=FocusAnnotationCollection.objects.filter(
            Q(id=collection.id) | Q(merged_into=collection)
        ),
        idempotency_key=idempotency_key,
    ).first()
    if receipt is not None:
        if receipt.request_digest != digest:
            raise FocusValidationError(
                "The annotation idempotency key was already used for another sync."
            )
        return _result_from_payload(receipt.response_payload, replayed=True)
    if collection.revision != expected_revision:
        raise FocusAnnotationConflictError("Annotations changed. Reload them and try again.")

    changed: list[FocusAnnotation] = []
    to_create: list[FocusAnnotation] = []
    to_update: list[FocusAnnotation] = []
    saved_at = timezone.now()

    mutation_ids = [mutation.annotation_id for mutation in annotations]
    existing_by_id: dict[UUID, FocusAnnotation] = (
        {
            item.id: item
            for item in FocusAnnotation.objects.filter(id__in=mutation_ids)
        }
        if mutation_ids
        else {}
    )
    created_in_batch: dict[UUID, FocusAnnotation] = {}

    for mutation in annotations:
        if page_count is not None and mutation.page_number > page_count:
            raise FocusValidationError("An annotation page is outside the document.")
        bounds = validate_bounds(mutation.bounds)
        payload = validate_payload(tool=mutation.tool, value=mutation.payload)
        color = validate_color(mutation.color)
        thickness = Decimal(mutation.thickness).quantize(Decimal("0.01"))
        opacity = Decimal(mutation.opacity).quantize(Decimal("0.001"))

        existing = existing_by_id.get(mutation.annotation_id) or created_in_batch.get(
            mutation.annotation_id
        )
        is_new = False
        if existing is None:
            existing = FocusAnnotation(
                id=mutation.annotation_id,
                collection=collection,
                revision=1,
                created_at=saved_at,
                updated_at=saved_at,
            )
            created_in_batch[mutation.annotation_id] = existing
            is_new = True
        elif existing.collection_id != collection.id:
            raise FocusValidationError("An annotation identifier is not available.")
        elif existing.deleted_at is not None:
            existing.deleted_at = None
            # Preserve exact revision increment semantics (+2 when undeleting and updating).
            existing.revision += 2
            existing.updated_at = saved_at
        else:
            existing.revision += 1
            existing.updated_at = saved_at

        existing.page_number = mutation.page_number
        existing.tool = mutation.tool
        existing.layer_key = mutation.layer_key
        existing.bounds = bounds
        existing.payload = payload
        existing.color = color
        existing.thickness = thickness
        existing.opacity = opacity
        # collection is already row-locked above, and DB enforces Check/Unique
        # constraints on bulk_create/bulk_update; excluding them eliminates 11
        # per-stroke SQL probes while preserving full Python field validation.
        existing.full_clean(
            exclude=("collection",),
            validate_unique=False,
            validate_constraints=False,
        )
        if is_new:
            to_create.append(existing)
        elif existing not in to_update and existing not in to_create:
            to_update.append(existing)
        changed.append(existing)

    if to_create:
        FocusAnnotation.objects.bulk_create(to_create)
    if to_update:
        FocusAnnotation.objects.bulk_update(
            to_update,
            fields=(
                "deleted_at",
                "revision",
                "page_number",
                "tool",
                "layer_key",
                "bounds",
                "payload",
                "color",
                "thickness",
                "opacity",
                "updated_at",
            ),
        )

    deleted: list[str] = []
    if deleted_ids:
        deletable_qs = FocusAnnotation.objects.select_for_update().filter(
            id__in=deleted_ids,
            collection=collection,
            deleted_at__isnull=True,
        )
        deletable_ids = list(deletable_qs.values_list("id", flat=True))
        if deletable_ids:
            FocusAnnotation.objects.filter(id__in=deletable_ids).update(
                deleted_at=saved_at,
                revision=F("revision") + 1,
                updated_at=saved_at,
            )
            deleted = [str(item_id) for item_id in deletable_ids]

    if changed or deleted:
        collection.revision += 1
        collection.save(update_fields=("revision", "updated_at"))
    payload = {
        "collection_revision": collection.revision,
        "saved_at": saved_at.isoformat(),
        "annotations": [annotation_payload(item) for item in changed],
        "deleted_ids": deleted,
    }
    FocusSyncReceipt.objects.create(
        collection=collection,
        requested_by=user,
        idempotency_key=idempotency_key,
        request_digest=digest,
        response_payload=payload,
    )
    return _result_from_payload(payload, replayed=False)
