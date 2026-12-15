from __future__ import annotations

import logging
from dataclasses import dataclass, replace
from functools import partial
from typing import Any, TypedDict, cast
from uuid import UUID

from django.core.files.uploadedfile import UploadedFile
from django.db import transaction
from django.db.models import QuerySet
from django.utils import timezone
from django.utils.text import slugify

from apps.accounts.models import User
from apps.audit.models import AuditRecord
from apps.audit.services import record_audit
from apps.discovery.indexing import remove_search_entry
from apps.education.models import EducationNode
from apps.education.policies import is_content_administrator
from apps.files.models import ManagedFile
from apps.files.services import managed_file_delivery_ready, store_validated_upload, validate_upload
from apps.notifications.models import Notification
from apps.notifications.services import create_notification

from .active_study import (
    ActiveStudyDifficulty,
    ActiveStudyPlanError,
    difficulty_for_key,
    plan_payload,
)
from .active_study_questions import (
    ActiveStudyQuestionValidationResult,
    validate_active_study_questions,
)
from .active_study_readiness import (
    edition_version_page_count,
    effective_settings,
    lockin_plan_inputs,
    readiness_payload,
    resolve_total_pdf_pages,
    settings_for,
    source_version_for,
)
from .catalog_subjects import project_subject_node
from .editions import (
    EDITIONS,
    LOCKIN,
    UNIVERSITY,
    edition_label,
    lockin_sheet_slug,
    normalize_edition,
    primary_role,
    summary_role,
)
from .models import (
    ActiveStudyBankVersion,
    ActiveStudyQuestionContent,
    ActiveStudySettings,
    CatalogDocument,
    CatalogSubject,
    LearningObject,
    LearningObjectAsset,
    LearningObjectVersion,
)
from .page_question_bank import QUESTIONS_PER_PAGE
from .services import (
    ContentConflictError,
    ContentFieldError,
    ContentRuleError,
    LearningObjectInput,
    archive_learning_object,
    create_learning_object,
    publish_learning_object,
    revise_learning_object,
    submit_for_review,
)

logger = logging.getLogger("lockin.catalog")
_PRESERVE_SUMMARY = object()


def has_publication_history(sheet: LearningObject) -> bool:
    return (
        sheet.published_at is not None
        or sheet.published_version_id is not None
        or AuditRecord.objects.filter(
            target_type="content.learning_object",
            target_id=str(sheet.id),
            new_state__workflow_status=LearningObject.WorkflowStatus.PUBLISHED,
        ).exists()
    )


def _audit(
    *, actor: User, action: str, sheet: LearningObject, previous: dict[str, object] | None = None
) -> None:
    record_audit(
        actor=actor,
        action=action,
        domain="content",
        target_type="content.learning_object",
        target_id=str(sheet.id),
        reason="Content management action.",
        source="content_management.api",
        previous_state=previous or {},
        new_state={
            "workflow_status": sheet.workflow_status,
            "revision": sheet.revision,
            "position": sheet.position,
            "current_version_id": str(sheet.current_version_id or ""),
            "published_version_id": str(sheet.published_version_id or ""),
            "block_file_export": sheet.block_file_export,
        },
    )


def _subject_for_node(node: EducationNode) -> EducationNode:
    current: EducationNode | None = node
    while current is not None:
        if current.kind == EducationNode.Kind.SUBJECT:
            return current
        current = (
            EducationNode.objects.filter(id=current.parent_id).first()
            if current.parent_id is not None
            else None
        )
    raise ContentRuleError("The sheet is not inside a subject.")


def _catalog_subject_for_node(node: EducationNode) -> CatalogSubject | None:
    """Find the sole Catalog branch that owns this content location.

    EducationNode remains an implementation detail while existing versioned
    content is being retired from it.  No Catalog action resolves a subject by
    title or by a shared slug: the one-to-one mapping makes each cohort branch
    explicit.

    A subject whose cohort owns it but which has no branch yet is projected here
    rather than treated as absent.  Publishing used to be the point where that
    gap turned into a sheet nobody could open, because the branch had only ever
    been written by a migration that ran once.
    """

    subject = _subject_for_node(node)
    existing = CatalogSubject.objects.filter(source_node_id=subject.id, is_active=True).first()
    if existing is not None:
        return existing
    projected, _ = project_subject_node(subject)
    return projected if projected is not None and projected.is_active else None


def _catalog_sheet_slug(*, material_slug: str, title: str, excluding_id: UUID | None = None) -> str:
    base = slugify(title)[:110] or "sheet"
    candidate = base
    index = 2
    query = CatalogDocument.objects.filter(material_slug=material_slug)
    if excluding_id is not None:
        query = query.exclude(id=excluding_id)
    while query.filter(sheet_slug=candidate).exists():
        suffix = f"-{index}"
        candidate = f"{base[: 120 - len(suffix)]}{suffix}"
        index += 1
    return candidate


def _sync_catalog_document(sheet: LearningObject) -> bool:
    """Publish the current protected PDF at its exact Catalog address.

    Returns whether the sheet is now reachable from a student's Catalog. Content
    outside every cohort's content root stays publishable -- that is a
    deliberate capability -- but it reaches no student, and saying so is the
    point: this used to return in silence while the caller went on to announce a
    "New sheet available" that nobody could open.
    """

    version = sheet.published_version
    if version is None:
        CatalogDocument.objects.filter(version__learning_object_id=sheet.id).update(is_active=False)
        return False
    catalog_subject = _catalog_subject_for_node(version.academic_node)
    if catalog_subject is None:
        logger.warning(
            "Published sheet has no Catalog branch and stays invisible to students",
            extra={"sheet_id": str(sheet.id), "academic_node": str(version.academic_node_id)},
        )
        return False
    asset = (
        version.assets.filter(role=LearningObjectAsset.Role.PRIMARY)
        .select_related("managed_file")
        .first()
    )
    if asset is None:
        CatalogDocument.objects.filter(version__learning_object_id=sheet.id).update(is_active=False)
        return False
    university = _sync_edition_document(
        sheet=sheet,
        version=version,
        catalog_subject=catalog_subject,
        edition=UNIVERSITY,
        managed_file=asset.managed_file,
    )
    # The Lock-in edition is a catalog document of its own. That is what gives
    # it the reader, annotations, reading position and file delivery the
    # university edition has, without a second implementation of any of them.
    lockin_asset = (
        version.assets.filter(role=LearningObjectAsset.Role.LOCKIN_PRIMARY)
        .select_related("managed_file")
        .first()
    )
    if lockin_asset is None:
        CatalogDocument.objects.filter(version__learning_object_id=sheet.id, edition=LOCKIN).update(
            is_active=False
        )
    else:
        _sync_edition_document(
            sheet=sheet,
            version=version,
            catalog_subject=catalog_subject,
            edition=LOCKIN,
            managed_file=lockin_asset.managed_file,
            university_sheet_slug=university.sheet_slug,
        )
    return True


def _sync_edition_document(
    *,
    sheet: LearningObject,
    version: LearningObjectVersion,
    catalog_subject: CatalogSubject,
    edition: str,
    managed_file: ManagedFile,
    university_sheet_slug: str | None = None,
) -> CatalogDocument:
    """Point one edition's catalog alias at the published version."""

    document = CatalogDocument.objects.filter(
        version__learning_object_id=sheet.id, edition=edition
    ).first()
    if document is None:
        base_slug = (
            university_sheet_slug
            if university_sheet_slug is not None
            else _catalog_sheet_slug(
                material_slug=catalog_subject.material_slug, title=version.title
            )
        )
        return CatalogDocument.objects.create(
            material_slug=catalog_subject.material_slug,
            sheet_slug=lockin_sheet_slug(base_slug) if edition == LOCKIN else base_slug,
            version=version,
            edition=edition,
            managed_file=managed_file,
            is_active=True,
        )
    document.version = version
    document.managed_file = managed_file
    if document.material_slug != catalog_subject.material_slug:
        if (
            CatalogDocument.objects.filter(
                material_slug=catalog_subject.material_slug,
                sheet_slug=document.sheet_slug,
            )
            .exclude(id=document.id)
            .exists()
        ):
            raise ContentRuleError(
                "The sheet slug is already in use in the destination Catalog subject. "
                "The existing sheet slug was preserved; resolve the mapping conflict first."
            )
        document.material_slug = catalog_subject.material_slug
    document.is_active = True
    document.save(
        update_fields=("material_slug", "version", "managed_file", "is_active", "updated_at")
    )
    return document


def is_student_visible(sheet: LearningObject) -> bool:
    """Whether a student's Catalog can actually reach this sheet.

    Content Studio lists sheets straight from ``LearningObject``, so a published
    sheet has always looked live there whether or not a Catalog branch carries
    it. This is that difference, surfaced in the interface instead of being
    discovered by a student who cannot find the sheet.
    """

    if sheet.published_version_id is None or sheet.archived_at is not None:
        return False
    document = (
        CatalogDocument.objects.filter(version_id=sheet.published_version_id, is_active=True)
        .select_related("managed_file")
        .first()
    )
    return bool(document and managed_file_delivery_ready(document.managed_file))


def _notify_students(*, actor: User, sheet: LearningObject) -> int:
    version = sheet.published_version
    if version is None:
        return 0
    subject = _subject_for_node(version.academic_node)
    catalog_subject = _catalog_subject_for_node(version.academic_node)
    document = CatalogDocument.objects.filter(version=version, is_active=True).first()
    if catalog_subject is None or document is None:
        return 0
    recipients = User.objects.filter(
        status=User.Status.ACTIVE,
        is_active=True,
        cohort_id=catalog_subject.cohort_id,
    ).exclude(id=actor.id)
    created = 0
    for recipient_id in recipients.values_list("id", flat=True).iterator():
        _, was_created = create_notification(
            recipient_id=recipient_id,
            actor_id=actor.id,
            category=Notification.Category.LEARNING,
            template_key="content.sheet_published",
            title="New sheet available",
            body=f"{version.title} — {subject.title}",
            deduplication_key=f"sheet-published:{sheet.id}:{version.id}",
            data={
                "group_key": f"new-sheets:{subject.id}",
                "subject_id": str(subject.id),
                "sheet_id": str(sheet.id),
            },
            target_type="learning_object",
            target_id=sheet.id,
            target_route=(
                f"/materials/catalog/{document.material_slug}/sheets/{document.sheet_slug}"
            ),
        )
        created += int(was_created)
    return created


@transaction.atomic
def publish_catalog_learning_object(
    *, actor: User, learning_object_id: UUID, expected_revision: int
) -> LearningObject:
    """Publish through the generic API and maintain the Catalog projection."""

    sheet = publish_learning_object(
        actor=actor,
        learning_object_id=learning_object_id,
        expected_revision=expected_revision,
    )
    if sheet.published_version and sheet.published_version.content_type == "pdf":
        _sync_catalog_document(sheet)
    return sheet


@transaction.atomic
def archive_catalog_learning_object(
    *, actor: User, learning_object_id: UUID, expected_revision: int
) -> LearningObject:
    sheet = archive_learning_object(
        actor=actor,
        learning_object_id=learning_object_id,
        expected_revision=expected_revision,
    )
    _sync_catalog_document(sheet)
    return sheet


def _publish_current(*, actor: User, sheet: LearningObject) -> LearningObject:
    if sheet.workflow_status == LearningObject.WorkflowStatus.PUBLISHED:
        return sheet
    if sheet.workflow_status == LearningObject.WorkflowStatus.ARCHIVED:
        raise ContentRuleError("Archived sheets cannot be published without restoration.")
    if sheet.workflow_status != LearningObject.WorkflowStatus.IN_REVIEW:
        sheet = submit_for_review(
            actor=actor,
            learning_object_id=sheet.id,
            expected_revision=sheet.revision,
        )
    return publish_learning_object(
        actor=actor,
        learning_object_id=sheet.id,
        expected_revision=sheet.revision,
    )


class DuplicateSheetPDF(ContentConflictError):
    pass


def _reject_duplicate_sheet_pdf(subject: EducationNode, checksum: str) -> None:
    if LearningObjectAsset.objects.filter(
        role=LearningObjectAsset.Role.PRIMARY,
        managed_file__checksum_sha256=checksum,
        version__academic_node=subject,
        version__current_for__archived_at__isnull=True,
        version__current_for__isnull=False,
    ).exists():
        raise DuplicateSheetPDF("This PDF is already attached to a sheet in this subject.")


def upload_automation_draft(
    *, actor: User, subject: EducationNode, upload: UploadedFile, title: str
) -> LearningObject:
    validated = validate_upload(upload=upload, kind=ManagedFile.Kind.PDF)
    if not validated.pdf_page_count:
        raise ContentFieldError("Upload a readable PDF with at least one page.", field="pdf")
    managed_file = None
    try:
        with transaction.atomic():
            # Check before storing a blob. Concurrent automation uploads for
            # this subject serialize here, regardless of the uploaded filename.
            subject = EducationNode.objects.select_for_update().get(id=subject.id)
            _reject_duplicate_sheet_pdf(subject, validated.checksum_sha256)
            managed_file = store_validated_upload(owner=actor, upload=upload, validated=validated)
            return create_sheet(
                actor=actor,
                subject=subject,
                managed_file=managed_file,
                title=title,
                summary="",
                position=0,
                publish=False,
                notify_students=False,
                allow_download=False,
            )
    except Exception:
        if managed_file is not None:
            try:
                managed_file.blob.delete(save=False)
            except Exception:
                logger.exception("Failed to clean up an uncommitted automation upload.")
        raise


@transaction.atomic
def create_sheet(
    *,
    actor: User,
    subject: EducationNode,
    managed_file: ManagedFile,
    summary_file: ManagedFile | None = None,
    title: str,
    summary: str,
    position: int,
    publish: bool,
    notify_students: bool,
    allow_download: bool,
    block_file_export: bool = False,
    reject_duplicate_pdf: bool = False,
) -> LearningObject:
    if subject.kind != EducationNode.Kind.SUBJECT:
        raise ContentRuleError("Sheets must be created inside a subject.")
    if reject_duplicate_pdf:
        if publish or notify_students or allow_download:
            raise ContentRuleError("Automation uploads must be private drafts.")
        if not managed_file.pdf_page_count:
            raise ContentRuleError("Upload a readable PDF with at least one page.")
        subject = EducationNode.objects.select_for_update().get(id=subject.id)
        _reject_duplicate_sheet_pdf(subject, managed_file.checksum_sha256)
    sheet = create_learning_object(
        actor=actor,
        data=LearningObjectInput(
            academic_node=subject,
            content_type=LearningObjectVersion.ContentType.PDF,
            title=title,
            summary=summary,
            primary_file=managed_file,
            summary_file=summary_file,
            position=position,
            allow_download=allow_download,
        ),
    )
    sheet.active_study_page_bank_enabled = True
    sheet.block_file_export = block_file_export
    sheet.save(update_fields=("active_study_page_bank_enabled", "block_file_export"))
    if publish:
        sheet = _publish_current(actor=actor, sheet=sheet)
        visible = _sync_catalog_document(sheet)
        # Announcing a sheet no student can open is worse than not announcing it.
        if notify_students and visible:
            _notify_students(actor=actor, sheet=sheet)
    _audit(actor=actor, action="content.sheet_created", sheet=sheet)
    return sheet


def _current_input(
    *,
    sheet: LearningObject,
    primary_file: ManagedFile | None,
    title: str | None = None,
    summary: str | None = None,
    position: int | None = None,
    summary_file: ManagedFile | None | object = _PRESERVE_SUMMARY,
    lockin_file: ManagedFile | None | object = _PRESERVE_SUMMARY,
    lockin_summary_file: ManagedFile | None | object = _PRESERVE_SUMMARY,
) -> LearningObjectInput:
    version = sheet.current_version
    if version is None:
        raise ContentRuleError("The sheet has no current version.")
    preserved_summary_file = (
        _summary_file(sheet) if summary_file is _PRESERVE_SUMMARY else summary_file
    )
    # Every revision carries both editions forward unless this call is the one
    # replacing that slot, so editing one edition never drops the other.
    preserved_lockin_file = _lockin_file(sheet) if lockin_file is _PRESERVE_SUMMARY else lockin_file
    preserved_lockin_summary = (
        _lockin_summary_file(sheet)
        if lockin_summary_file is _PRESERVE_SUMMARY
        else lockin_summary_file
    )
    return LearningObjectInput(
        academic_node=version.academic_node,
        content_type=LearningObjectVersion.ContentType.PDF,
        title=title if title is not None else version.title,
        summary=summary if summary is not None else version.summary,
        language=version.language,
        allow_download=version.allow_download,
        metadata=dict(version.metadata),
        available_from=version.available_from,
        available_until=version.available_until,
        primary_file=primary_file,
        summary_file=cast(ManagedFile | None, preserved_summary_file),
        lockin_file=cast(ManagedFile | None, preserved_lockin_file),
        lockin_summary_file=cast(ManagedFile | None, preserved_lockin_summary),
        position=sheet.position if position is None else position,
    )


def _file_in_role(sheet: LearningObject, role: str) -> ManagedFile | None:
    """One slot of the sheet's current version, whichever edition owns it."""

    version = sheet.current_version
    if version is None:
        raise ContentRuleError("The sheet has no current version.")
    if "assets" in getattr(version, "_prefetched_objects_cache", {}):
        asset = next((item for item in version.assets.all() if item.role == role), None)
    else:
        asset = version.assets.select_related("managed_file").filter(role=role).first()
    return asset.managed_file if asset is not None else None


def _primary_file(sheet: LearningObject) -> ManagedFile:
    managed_file = _file_in_role(sheet, LearningObjectAsset.Role.PRIMARY)
    if managed_file is None:
        raise ContentRuleError("Upload a PDF before editing this sheet.")
    return managed_file


def _summary_file(sheet: LearningObject) -> ManagedFile | None:
    return _file_in_role(sheet, LearningObjectAsset.Role.SUMMARY)


def _lockin_file(sheet: LearningObject) -> ManagedFile | None:
    return _file_in_role(sheet, LearningObjectAsset.Role.LOCKIN_PRIMARY)


def _lockin_summary_file(sheet: LearningObject) -> ManagedFile | None:
    return _file_in_role(sheet, LearningObjectAsset.Role.LOCKIN_SUMMARY)


def edition_primary_file(sheet: LearningObject, edition: str) -> ManagedFile | None:
    return _file_in_role(sheet, primary_role(edition))


def edition_summary_file(sheet: LearningObject, edition: str) -> ManagedFile | None:
    return _file_in_role(sheet, summary_role(edition))


@transaction.atomic
def update_sheet(
    *, actor: User, sheet_id: UUID, expected_revision: int, changes: dict[str, object]
) -> LearningObject:
    # A policy toggle must take effect immediately without creating a new
    # content version, unpublishing the sheet, or resetting saved student work.
    if "exam_classification" in changes:
        if len(changes) != 1 or not is_content_administrator(actor):
            raise ContentRuleError("Administrator classification must be updated separately.")
        current = LearningObject.objects.select_for_update().get(id=sheet_id)
        if current.revision != expected_revision:
            raise ContentConflictError("This sheet changed. Reload and try again.")
        classification = str(changes["exam_classification"])
        if classification not in ("unclassified", "midterm", "final", "both"):
            raise ContentRuleError("Invalid exam classification.")
        if current.exam_classification != classification:
            before = {
                "exam_classification": current.exam_classification,
                "revision": current.revision,
            }
            current.exam_classification = classification
            current.revision += 1
            current.save(update_fields=("exam_classification", "revision", "updated_at"))
            _audit(
                actor=actor,
                action="content.sheet_exam_classification_updated",
                sheet=current,
                previous=before,
            )
        return current
    if "block_file_export" in changes:
        if len(changes) != 1:
            raise ContentRuleError("Update the export restriction separately from sheet details.")
        current = LearningObject.objects.select_for_update().get(id=sheet_id)
        if not is_content_administrator(actor):
            raise ContentRuleError("Only an administrator can change sheet export restrictions.")
        if current.revision != expected_revision:
            raise ContentConflictError("This sheet changed. Reload and try again.")
        before_export: dict[str, object] = {
            "revision": current.revision,
            "block_file_export": current.block_file_export,
        }
        blocked = bool(changes["block_file_export"])
        if current.block_file_export != blocked:
            current.block_file_export = blocked
            current.revision += 1
            current.save(update_fields=("block_file_export", "revision", "updated_at"))
        _audit(
            actor=actor,
            action="content.sheet_export_policy_updated",
            sheet=current,
            previous=before_export,
        )
        return current
    current = LearningObject.objects.select_related("current_version__academic_node").get(
        id=sheet_id
    )
    was_published = current.workflow_status == LearningObject.WorkflowStatus.PUBLISHED
    previous = {"workflow_status": current.workflow_status, "revision": current.revision}
    sheet = revise_learning_object(
        actor=actor,
        learning_object_id=sheet_id,
        expected_revision=expected_revision,
        data=_current_input(
            sheet=current,
            primary_file=_primary_file(current),
            title=str(changes["title"]) if "title" in changes else None,
            summary=str(changes["summary"]) if "summary" in changes else None,
            position=(int(cast(int | str, changes["position"])) if "position" in changes else None),
        ),
    )
    if was_published:
        sheet = _publish_current(actor=actor, sheet=sheet)
        _sync_catalog_document(sheet)
    _audit(actor=actor, action="content.sheet_updated", sheet=sheet, previous=previous)
    return sheet


@transaction.atomic
def replace_pdf(
    *,
    actor: User,
    sheet_id: UUID,
    expected_revision: int,
    managed_file: ManagedFile,
    notify_students: bool,
) -> LearningObject:
    current = LearningObject.objects.select_related("current_version__academic_node").get(
        id=sheet_id
    )
    was_published = current.workflow_status == LearningObject.WorkflowStatus.PUBLISHED
    sheet = revise_learning_object(
        actor=actor,
        learning_object_id=sheet_id,
        expected_revision=expected_revision,
        data=_current_input(sheet=current, primary_file=managed_file),
    )
    if was_published:
        sheet = _publish_current(actor=actor, sheet=sheet)
        visible = _sync_catalog_document(sheet)
        if notify_students and visible:
            _notify_students(actor=actor, sheet=sheet)
    _audit(actor=actor, action="content.pdf_replaced", sheet=sheet)
    return sheet


def _replace_edition_file(
    *,
    actor: User,
    sheet_id: UUID,
    expected_revision: int,
    edition: str,
    slot: str,
    managed_file: ManagedFile | None,
    action: str,
    clear_edition_summary: bool = False,
) -> LearningObject:
    """Set or clear one edition's PDF slot through the ordinary revision flow.

    Both editions and both slots share this, so publication, catalog sync and
    audit behave identically no matter which file an administrator replaced.
    """

    edition = normalize_edition(edition)
    current = LearningObject.objects.select_related("current_version__academic_node").get(
        id=sheet_id
    )
    was_published = current.workflow_status == LearningObject.WorkflowStatus.PUBLISHED
    overrides: dict[str, ManagedFile | None] = {}
    if slot == "primary" and edition == UNIVERSITY:
        if managed_file is None:
            raise ContentRuleError("The University Sheet PDF cannot be removed here.")
        primary_file: ManagedFile | None = managed_file
    else:
        primary_file = _primary_file(current)
        key = {
            ("summary", UNIVERSITY): "summary_file",
            ("primary", LOCKIN): "lockin_file",
            ("summary", LOCKIN): "lockin_summary_file",
        }[(slot, edition)]
        overrides[key] = managed_file
    if clear_edition_summary:
        # Removing an edition takes its summary with it; the shared question
        # bank is deliberately untouched, because it belongs to the sheet.
        overrides["lockin_summary_file" if edition == LOCKIN else "summary_file"] = None
    sheet = revise_learning_object(
        actor=actor,
        learning_object_id=sheet_id,
        expected_revision=expected_revision,
        data=_current_input(
            sheet=current,
            primary_file=primary_file,
            **cast(dict[str, Any], overrides),
        ),
    )
    if was_published:
        sheet = _publish_current(actor=actor, sheet=sheet)
        _sync_catalog_document(sheet)
    _audit(actor=actor, action=action, sheet=sheet)
    return sheet


@transaction.atomic
def replace_summary_pdf(
    *,
    actor: User,
    sheet_id: UUID,
    expected_revision: int,
    managed_file: ManagedFile,
    edition: str = UNIVERSITY,
) -> LearningObject:
    return _replace_edition_file(
        actor=actor,
        sheet_id=sheet_id,
        expected_revision=expected_revision,
        edition=edition,
        slot="summary",
        managed_file=managed_file,
        action="content.summary_pdf_replaced",
    )


@transaction.atomic
def delete_summary_pdf(
    *, actor: User, sheet_id: UUID, expected_revision: int, edition: str = UNIVERSITY
) -> LearningObject:
    return _replace_edition_file(
        actor=actor,
        sheet_id=sheet_id,
        expected_revision=expected_revision,
        edition=edition,
        slot="summary",
        managed_file=None,
        action="content.summary_pdf_removed",
    )


@transaction.atomic
def replace_lockin_pdf(
    *, actor: User, sheet_id: UUID, expected_revision: int, managed_file: ManagedFile
) -> LearningObject:
    return _replace_edition_file(
        actor=actor,
        sheet_id=sheet_id,
        expected_revision=expected_revision,
        edition=LOCKIN,
        slot="primary",
        managed_file=managed_file,
        action="content.lockin_pdf_replaced",
    )


@transaction.atomic
def delete_lockin_pdf(*, actor: User, sheet_id: UUID, expected_revision: int) -> LearningObject:
    """Remove the Lock-in edition entirely: its PDF, summary and settings."""

    sheet = _replace_edition_file(
        actor=actor,
        sheet_id=sheet_id,
        expected_revision=expected_revision,
        edition=LOCKIN,
        slot="primary",
        managed_file=None,
        action="content.lockin_pdf_removed",
        clear_edition_summary=True,
    )
    ActiveStudySettings.objects.filter(sheet_id=sheet_id, edition=LOCKIN).delete()
    CatalogDocument.objects.filter(version__learning_object_id=sheet_id, edition=LOCKIN).update(
        is_active=False
    )
    return sheet


@transaction.atomic
def unpublish_sheet(*, actor: User, sheet_id: UUID, expected_revision: int) -> LearningObject:
    sheet = LearningObject.objects.select_for_update().get(id=sheet_id)
    if sheet.revision != expected_revision:
        raise ContentConflictError("This content changed. Reload it and try again.")
    previous = {"workflow_status": sheet.workflow_status, "revision": sheet.revision}
    sheet.published_version = None
    sheet.workflow_status = LearningObject.WorkflowStatus.DRAFT
    sheet.published_at = None
    sheet.revision += 1
    sheet.save(
        update_fields=(
            "published_version",
            "workflow_status",
            "published_at",
            "revision",
            "updated_at",
        )
    )
    remove_search_entry(resource_kind="learning_object", resource_id=sheet.id)
    _sync_catalog_document(sheet)
    _audit(actor=actor, action="content.sheet_unpublished", sheet=sheet, previous=previous)
    return sheet


@transaction.atomic
def delete_pdf(*, actor: User, sheet_id: UUID, expected_revision: int) -> LearningObject:
    sheet = (
        LearningObject.objects.select_for_update(of=("self",))
        .select_related("current_version")
        .get(id=sheet_id)
    )
    if sheet.revision != expected_revision:
        raise ContentConflictError("This content changed. Reload it and try again.")
    version = sheet.current_version
    if version is None:
        raise ContentRuleError("The sheet has no current version.")
    summary_file = _summary_file(sheet)
    replacement = LearningObjectVersion.objects.create(
        learning_object=sheet,
        version_number=version.version_number + 1,
        academic_node=version.academic_node,
        content_type=LearningObjectVersion.ContentType.PDF,
        title=version.title,
        summary=version.summary,
        language=version.language,
        allow_download=version.allow_download,
        metadata=version.metadata,
        available_from=version.available_from,
        available_until=version.available_until,
        created_by=actor,
    )
    if summary_file is not None:
        LearningObjectAsset.objects.create(
            version=replacement,
            managed_file=summary_file,
            role=LearningObjectAsset.Role.SUMMARY,
        )
    sheet.current_version = replacement
    sheet.published_version = None
    sheet.workflow_status = LearningObject.WorkflowStatus.DRAFT
    sheet.published_at = None
    sheet.revision += 1
    sheet.save(
        update_fields=(
            "current_version",
            "published_version",
            "workflow_status",
            "published_at",
            "revision",
            "updated_at",
        )
    )
    remove_search_entry(resource_kind="learning_object", resource_id=sheet.id)
    _sync_catalog_document(sheet)
    _audit(actor=actor, action="content.pdf_removed", sheet=sheet)
    return sheet


@transaction.atomic
def change_sheet_status(
    *, actor: User, sheet_id: UUID, expected_revision: int, action: str, notify_students: bool
) -> LearningObject:
    sheet = LearningObject.objects.select_related("current_version__academic_node").get(id=sheet_id)
    if sheet.revision != expected_revision:
        raise ContentConflictError("This content changed. Reload it and try again.")
    if action == "publish":
        sheet = _publish_current(actor=actor, sheet=sheet)
        visible = _sync_catalog_document(sheet)
        if notify_students and visible:
            _notify_students(actor=actor, sheet=sheet)
        audit_action = "content.sheet_published"
    elif action == "unpublish":
        return unpublish_sheet(actor=actor, sheet_id=sheet.id, expected_revision=sheet.revision)
    elif action == "archive":
        sheet = archive_learning_object(
            actor=actor,
            learning_object_id=sheet.id,
            expected_revision=sheet.revision,
        )
        _sync_catalog_document(sheet)
        audit_action = "content.sheet_archived"
    else:
        raise ContentRuleError("Unsupported sheet action.")
    _audit(actor=actor, action=audit_action, sheet=sheet)
    return sheet


@transaction.atomic
def permanently_delete_sheet(*, actor: User, sheet_id: UUID) -> None:
    sheet = LearningObject.objects.select_for_update().get(id=sheet_id)
    dependencies = []
    if sheet.progress_records.exists():
        dependencies.append("student progress")
    if sheet.bookmarks.exists():
        dependencies.append("bookmarks")
    if sheet.question_versions.exists() or sheet.question_import_batches.exists():
        dependencies.append("questions")
    if sheet.active_study_question_content.exists():
        dependencies.append("Active Study question content")
    if sheet.active_study_settings_set.exists():
        dependencies.append("Active Study settings")
    if has_publication_history(sheet):
        dependencies.append("publication history")
    if dependencies:
        raise ContentRuleError(
            "Permanent deletion is unsafe because this sheet has "
            + ", ".join(dependencies)
            + ". Archive it instead."
        )
    versions = list(sheet.versions.all())
    file_ids = list(
        LearningObjectAsset.objects.filter(version__in=versions).values_list(
            "managed_file_id", flat=True
        )
    )
    sheet.current_version = None
    sheet.published_version = None
    sheet.save(update_fields=("current_version", "published_version"))
    CatalogDocument.objects.filter(version__learning_object_id=sheet.id).delete()
    LearningObjectAsset.objects.filter(version__in=versions).delete()
    LearningObjectVersion.objects.filter(learning_object=sheet).delete()
    record_audit(
        actor=actor,
        action="content.sheet_deleted",
        domain="content",
        target_type="content.learning_object",
        target_id=str(sheet.id),
        reason="Permanent deletion after dependency verification.",
        source="content_management.api",
    )
    sheet.delete()
    for file_id in file_ids:
        managed_file = ManagedFile.objects.filter(id=file_id).first()
        if managed_file is None or managed_file.learning_object_assets.exists():
            continue
        storage = managed_file.blob.storage
        name = managed_file.blob.name
        managed_file.delete()
        transaction.on_commit(partial(storage.delete, name))


def _sheets_for_subject(subject: EducationNode) -> QuerySet[LearningObject]:
    return LearningObject.objects.filter(
        current_version__content_type=LearningObjectVersion.ContentType.PDF,
        current_version__academic_node__path__startswith=subject.path,
    ).order_by("position", "current_version__title", "id")


@transaction.atomic
def reorder_sheet(
    *,
    actor: User,
    sheet_id: UUID,
    expected_revision: int,
    target_sheet_id: UUID,
    placement: str,
) -> LearningObject:
    sheet = (
        LearningObject.objects.select_for_update(of=("self",))
        .select_related("current_version__academic_node")
        .get(id=sheet_id)
    )
    target = (
        LearningObject.objects.select_for_update(of=("self",))
        .select_related("current_version__academic_node")
        .get(id=target_sheet_id)
    )
    if sheet.revision != expected_revision:
        raise ContentConflictError("This content changed. Reload it and try again.")
    if sheet.id == target.id:
        raise ContentRuleError("Choose a different sheet to reorder.")
    source_version = sheet.current_version
    target_version = target.current_version
    if source_version is None or target_version is None:
        raise ContentRuleError("A sheet without a current version cannot be reordered.")
    source_subject = _subject_for_node(source_version.academic_node)
    target_subject = _subject_for_node(target_version.academic_node)
    if source_subject.id != target_subject.id:
        raise ContentRuleError("Sheets can only be reordered within the same subject.")
    previous_position = sheet.position
    ordered = list(_sheets_for_subject(source_subject).select_for_update())
    ordered = [item for item in ordered if item.id != sheet.id]
    target_index = next(index for index, item in enumerate(ordered) if item.id == target.id)
    ordered.insert(target_index + (1 if placement == "after" else 0), sheet)
    for position, item in enumerate(ordered):
        if item.position != position:
            item.position = position
            item.save(update_fields=("position", "updated_at"))
    sheet.refresh_from_db()
    _audit(
        actor=actor,
        action="content.sheet_reordered",
        sheet=sheet,
        previous={"position": previous_position},
    )
    return sheet


def active_study_payload(*, sheet: LearningObject, edition: str = UNIVERSITY) -> dict[str, object]:
    edition = normalize_edition(edition)
    readiness = readiness_payload(sheet=sheet, edition=edition)
    settings = settings_for(sheet=sheet, edition=edition)
    content_by_difficulty = {
        content.difficulty: content
        for content in ActiveStudyQuestionContent.objects.filter(sheet=sheet)
    }
    difficulties = cast(list[dict[str, object]], readiness["difficulties"])
    for difficulty_plan in difficulties:
        key = str(difficulty_plan["difficulty"])
        content = content_by_difficulty.get(key)
        expected_checkpoint = cast(int, difficulty_plan["number_of_parts"]) * cast(
            int, difficulty_plan["questions_per_checkpoint"]
        )
        if difficulty_plan.get("question_format") == "pages":
            expected_checkpoint = (
                sum(
                    int(r["end_page"]) - int(r["start_page"]) + 1
                    for r in cast(list[dict[str, int]], difficulty_plan["page_ranges"])
                )
                * QUESTIONS_PER_PAGE
            )
        expected_final = cast(int, difficulty_plan["final_exam_questions"])
        status = cast(dict[str, str], difficulty_plan["readiness"])["status"]
        difficulty_plan["content"] = {
            "status": status,
            "checkpoint_question_count": (
                content.checkpoint_question_count if content is not None else 0
            ),
            "checkpoint_question_target": expected_checkpoint,
            "final_exam_question_count": (
                content.final_exam_question_count if content is not None else 0
            ),
            "final_exam_question_target": expected_final,
            "revision": content.revision if content is not None else 0,
        }
    has_existing_questions = (
        sheet.question_versions.exists()
        or sheet.question_import_batches.exists()
        or bool(content_by_difficulty)
    )
    return {
        "edition": edition,
        "edition_label": edition_label(edition),
        "editions": sheet_edition_summaries(sheet=sheet),
        # A Lock-in edition with no settings of its own follows the University
        # Sheet, so it reports the enabled state students actually get.
        "enabled": readiness["enabled"],
        "revision": settings.revision if settings is not None else 0,
        "questions_per_checkpoint": difficulties[0]["questions_per_checkpoint"],
        "final_exam_questions": difficulties[0]["final_exam_questions"],
        "excluded_start_pages": readiness["excluded_start_pages"],
        "excluded_end_pages": readiness["excluded_end_pages"],
        "existing_question_content": has_existing_questions,
        "question_configuration_status": (
            "configured"
            if any(
                cast(dict[str, object], item["content"])["status"] == "ready"
                for item in difficulties
            )
            else "not_configured"
        ),
        **{**readiness, "difficulties": difficulties},
    }


def _plan_signature(difficulty_plan: dict[str, object]) -> dict[str, object]:
    return {
        "number_of_parts": difficulty_plan["number_of_parts"],
        "page_ranges": difficulty_plan["page_ranges"],
    }


def _difficulty_for_key(key: str) -> ActiveStudyDifficulty:
    try:
        return difficulty_for_key(key)
    except ActiveStudyPlanError as error:
        raise ContentRuleError(str(error)) from error


class QuestionCounts(TypedDict):
    questions_per_checkpoint: int
    final_exam_questions: int


def _question_counts(
    *,
    sheet: LearningObject,
    edition: str,
    questions_per_checkpoint: int | None = None,
    final_exam_questions: int | None = None,
) -> QuestionCounts:
    current = settings_for(sheet=sheet, edition=UNIVERSITY)
    if normalize_edition(edition) == LOCKIN and (
        questions_per_checkpoint is not None or final_exam_questions is not None
    ):
        raise ContentFieldError(
            "Question counts are shared with the University Sheet.",
            field="questions_per_checkpoint",
        )
    if (
        sheet.active_study_page_bank_enabled
        and questions_per_checkpoint is not None
        and not 1 <= questions_per_checkpoint <= QUESTIONS_PER_PAGE
    ):
        raise ContentFieldError(
            f"Page-based sheets support 1 to {QUESTIONS_PER_PAGE} checkpoint questions.",
            field="questions_per_checkpoint",
        )
    return {
        "questions_per_checkpoint": (
            questions_per_checkpoint
            if questions_per_checkpoint is not None
            else current.questions_per_checkpoint
            if current
            else 15
        ),
        "final_exam_questions": (
            final_exam_questions
            if final_exam_questions is not None
            else current.final_exam_questions
            if current
            else 50
        ),
    }


def _pinned_to_university(*, sheet: LearningObject, edition: str) -> dict[str, Any]:
    """The structure the Lock-in edition must follow; nothing for the university one.

    One sheet, one question bank: the university edition decides how many parts
    each difficulty has, and the Lock-in edition divides its own study pages
    into that same number. The raw PDF page counts are free to differ.
    """

    if normalize_edition(edition) != LOCKIN:
        return {}
    inputs, error = lockin_plan_inputs(sheet=sheet)
    if inputs is None:
        raise ContentFieldError(error, field="total_pdf_pages")
    return inputs


def sheet_edition_summaries(*, sheet: LearningObject) -> list[dict[str, object]]:
    """What each edition of this sheet currently holds, for Admin and students."""

    rows: list[dict[str, object]] = []
    for key in EDITIONS:
        managed_file = edition_primary_file(sheet, key)
        summary_file = edition_summary_file(sheet, key)
        enabled = effective_settings(sheet=sheet, edition=key).enabled
        rows.append(
            {
                "edition": key,
                "label": edition_label(key),
                "available": managed_file is not None,
                "page_count": managed_file.pdf_page_count if managed_file else None,
                "file_id": str(managed_file.id) if managed_file else None,
                "original_name": managed_file.original_name if managed_file else None,
                "size_bytes": managed_file.size_bytes if managed_file else None,
                "view_url": f"/api/v1/files/{managed_file.id}/view" if managed_file else None,
                "summary_file_id": str(summary_file.id) if summary_file else None,
                "summary_view_url": (
                    f"/api/v1/files/{summary_file.id}/view" if summary_file else None
                ),
                "active_study_enabled": enabled,
            }
        )
    return rows


@dataclass(frozen=True, slots=True)
class ResolvedActiveStudyInput:
    """The page boundaries a plan is actually built from."""

    total_pdf_pages: int | None
    total_pdf_pages_source: str | None
    excluded_start_pages: int
    excluded_end_pages: int
    settings: ActiveStudySettings | None
    source_version: LearningObjectVersion | None
    derived_total: int | None


def resolve_active_study_input(
    *,
    sheet: LearningObject,
    total_pdf_pages: int | None = None,
    excluded_start_pages: int | None = None,
    excluded_end_pages: int | None = None,
    settings: ActiveStudySettings | None = None,
    edition: str = UNIVERSITY,
) -> ResolvedActiveStudyInput:
    """Merge submitted values with what the sheet already knows.

    ``None`` means "not supplied" for every field, and a value that was not
    supplied falls back to the stored setting -- so a stale or half-loaded Admin
    form can never blank out page boundaries that are already valid.  A missing
    page count falls further back to the uploaded PDF's own count, which is what
    lets a correctly uploaded sheet plan a positive number of parts on its own.
    """

    edition = normalize_edition(edition)
    if settings is None:
        settings = ActiveStudySettings.objects.filter(sheet=sheet, edition=edition).first()
    source_version = sheet.published_version or sheet.current_version
    derived_total = edition_version_page_count(source_version=source_version, edition=edition)
    stored_total, stored_source = resolve_total_pdf_pages(
        settings=settings, source_version=source_version, edition=edition
    )
    if total_pdf_pages is not None:
        resolved_total: int | None = total_pdf_pages
        resolved_source: str | None = "submitted"
    else:
        resolved_total, resolved_source = stored_total, stored_source
    return ResolvedActiveStudyInput(
        total_pdf_pages=resolved_total,
        total_pdf_pages_source=resolved_source,
        excluded_start_pages=(
            excluded_start_pages
            if excluded_start_pages is not None
            else (settings.excluded_start_pages if settings is not None else 0)
        ),
        excluded_end_pages=(
            excluded_end_pages
            if excluded_end_pages is not None
            else (settings.excluded_end_pages if settings is not None else 0)
        ),
        settings=settings,
        source_version=source_version,
        derived_total=derived_total,
    )


def active_study_plan_preview(
    *,
    sheet: LearningObject,
    total_pdf_pages: int | None = None,
    excluded_start_pages: int | None = None,
    excluded_end_pages: int | None = None,
    questions_per_checkpoint: int | None = None,
    final_exam_questions: int | None = None,
    edition: str = UNIVERSITY,
) -> dict[str, object]:
    """Plan the supplied boundaries without persisting anything.

    Admin previews through this, and :func:`update_active_study_settings` saves
    through the same resolver and the same ``plan_payload`` call, so a preview
    can never disagree with what a save stores.
    """

    edition = normalize_edition(edition)
    resolved = resolve_active_study_input(
        sheet=sheet,
        total_pdf_pages=total_pdf_pages,
        excluded_start_pages=excluded_start_pages,
        excluded_end_pages=excluded_end_pages,
        edition=edition,
    )
    if resolved.total_pdf_pages is None:
        raise ContentFieldError(
            "Enter the PDF's total page count. The uploaded PDF did not report one.",
            field="total_pdf_pages",
        )
    pinned = _pinned_to_university(sheet=sheet, edition=edition)
    counts = _question_counts(
        sheet=sheet,
        edition=edition,
        questions_per_checkpoint=questions_per_checkpoint,
        final_exam_questions=final_exam_questions,
    )
    try:
        plan = plan_payload(
            page_question_bank=sheet.active_study_page_bank_enabled,
            total_pdf_pages=resolved.total_pdf_pages,
            excluded_start_pages=resolved.excluded_start_pages,
            excluded_end_pages=resolved.excluded_end_pages,
            **pinned,
            **counts,
        )
    except ActiveStudyPlanError as error:
        raise ContentFieldError(str(error), field=error.field) from error
    university_eligible = (
        sum(next(iter(pinned["sizes_by_difficulty"].values()), ())) if pinned else None
    )
    saved_plan: dict[str, object] | None = None
    saved_total, _ = resolve_total_pdf_pages(
        settings=resolved.settings,
        source_version=resolved.source_version,
        edition=edition,
    )
    if saved_total is not None:
        try:
            saved_plan = plan_payload(
                page_question_bank=sheet.active_study_page_bank_enabled,
                total_pdf_pages=saved_total,
                excluded_start_pages=(
                    resolved.settings.excluded_start_pages if resolved.settings is not None else 0
                ),
                excluded_end_pages=(
                    resolved.settings.excluded_end_pages if resolved.settings is not None else 0
                ),
                **_pinned_to_university(sheet=sheet, edition=edition),
                **_question_counts(sheet=sheet, edition=edition),
            )
        except ActiveStudyPlanError:
            saved_plan = None
    saved_signatures = {
        str(item["difficulty"]): _plan_signature(item)
        for item in cast(list[dict[str, object]], saved_plan["difficulties"] if saved_plan else [])
    }
    proposed_signatures = {
        str(item["difficulty"]): _plan_signature(item)
        for item in cast(list[dict[str, object]], plan["difficulties"])
    }
    boundary_change_requires_confirmation = edition == UNIVERSITY and (
        saved_signatures != proposed_signatures
        and any(
            content.plan_signature != proposed_signatures.get(content.difficulty)
            for content in sheet.active_study_question_content.all()
        )
    )
    return {
        **plan,
        # Editions are compared by the pages students actually study, never by
        # the raw PDF page counts, which are free to differ.
        "university_eligible_study_pages": university_eligible,
        "study_pages_match_university": (
            None
            if university_eligible is None
            else plan["eligible_study_pages"] == university_eligible
        ),
        "edition": edition,
        "total_pdf_pages_source": resolved.total_pdf_pages_source,
        "pdf_total_pdf_pages": resolved.derived_total,
        "excluded_start_pages": resolved.excluded_start_pages,
        "excluded_end_pages": resolved.excluded_end_pages,
        "boundary_change_requires_confirmation": boundary_change_requires_confirmation,
    }


def _difficulty_plan_for_sheet(
    *, sheet: LearningObject, difficulty_key: str, edition: str = UNIVERSITY
) -> tuple[ActiveStudyDifficulty, dict[str, object]]:
    """The plan the sheet's question bank is written against.

    Questions are stored once per sheet and difficulty, so they are always
    validated and signed against the university edition; the Lock-in edition
    inherits that part count rather than defining one.
    """

    difficulty = _difficulty_for_key(difficulty_key)
    # The plan is resolved from the saved settings for the edition addressed
    # by the request.  Lock-in still gets the University's part structure via
    # the shared-bank planner, but it must use its own current PDF/exclusions
    # when resolving the edition plan.
    plan = active_study_plan_preview(sheet=sheet, edition=normalize_edition(edition))
    difficulty_plan = next(
        item
        for item in cast(list[dict[str, object]], plan["difficulties"])
        if item["difficulty"] == difficulty.key
    )
    return replace(
        difficulty,
        questions_per_checkpoint=cast(int, difficulty_plan["questions_per_checkpoint"]),
        final_exam_questions=cast(int, difficulty_plan["final_exam_questions"]),
    ), difficulty_plan


def validate_active_study_question_content(
    *, sheet: LearningObject, difficulty_key: str, payload: object, edition: str = UNIVERSITY
) -> ActiveStudyQuestionValidationResult:
    difficulty, difficulty_plan = _difficulty_plan_for_sheet(
        sheet=sheet, difficulty_key=difficulty_key, edition=edition
    )
    return validate_active_study_questions(
        payload,
        difficulty=difficulty,
        number_of_parts=cast(int, difficulty_plan["number_of_parts"]),
        page_ranges=cast(list[dict[str, int]], difficulty_plan["page_ranges"]),
        question_format=str(difficulty_plan.get("question_format", "parts")),
    )


def active_study_question_content_payload(
    *, sheet: LearningObject, difficulty_key: str, edition: str = UNIVERSITY
) -> dict[str, object]:
    difficulty, difficulty_plan = _difficulty_plan_for_sheet(
        sheet=sheet, difficulty_key=difficulty_key, edition=edition
    )
    content = ActiveStudyQuestionContent.objects.filter(
        sheet=sheet, difficulty=difficulty.key
    ).first()
    edition = normalize_edition(edition)
    effective = effective_settings(sheet=sheet, edition=edition)
    university_settings = settings_for(sheet=sheet, edition=UNIVERSITY)
    readiness = next(
        item
        for item in cast(
            list[dict[str, object]],
            readiness_payload(sheet=sheet, edition=edition)["difficulties"],
        )
        if item["difficulty"] == difficulty.key
    )
    readiness_detail = cast(dict[str, object], readiness["readiness"])
    status = cast(str, readiness_detail["status"])
    return {
        "difficulty": difficulty.key,
        "number_of_parts": difficulty_plan["number_of_parts"],
        "page_ranges": difficulty_plan["page_ranges"],
        "configuration_revision": (
            effective.own.revision
            if effective.own is not None
            else (university_settings.revision if university_settings is not None else 0)
        ),
        "content": {
            "status": status,
            "revision": content.revision if content is not None else 0,
            "checkpoint_question_count": (
                content.checkpoint_question_count if content is not None else 0
            ),
            "checkpoint_question_target": (
                sum(
                    r["end_page"] - r["start_page"] + 1
                    for r in cast(list[dict[str, int]], difficulty_plan["page_ranges"])
                )
                * QUESTIONS_PER_PAGE
                if difficulty_plan.get("question_format") == "pages"
                else cast(int, difficulty_plan["number_of_parts"])
                * difficulty.questions_per_checkpoint
            ),
            "final_exam_question_count": (
                content.final_exam_question_count if content is not None else 0
            ),
            "final_exam_question_target": difficulty.final_exam_questions,
            "payload": content.payload if content is not None else None,
            "readiness": readiness_detail,
        },
    }


@transaction.atomic
def save_active_study_question_content(
    *,
    actor: User,
    sheet_id: UUID,
    difficulty_key: str,
    payload: object,
    expected_revision: int,
    edition: str = UNIVERSITY,
) -> ActiveStudyQuestionContent:
    sheet = LearningObject.objects.select_for_update().get(id=sheet_id)
    validation = validate_active_study_question_content(
        sheet=sheet, difficulty_key=difficulty_key, payload=payload, edition=edition
    )
    # The question bank is shared by both PDFs and its signature is therefore
    # always the University's structure.  The selected edition above still
    # determines the current expected count and readiness before this write.
    _, difficulty_plan = _difficulty_plan_for_sheet(
        sheet=sheet, difficulty_key=difficulty_key, edition=UNIVERSITY
    )
    content = (
        ActiveStudyQuestionContent.objects.select_for_update()
        .filter(sheet=sheet, difficulty=difficulty_key)
        .first()
    )
    if content is None:
        if expected_revision != 0:
            raise ContentConflictError("This Active Study content changed. Reload and try again.")
        content = ActiveStudyQuestionContent.objects.create(
            sheet=sheet,
            difficulty=difficulty_key,
            payload=validation.payload,
            plan_signature=_plan_signature(difficulty_plan),
            source_version=sheet.published_version or sheet.current_version,
            checkpoint_question_count=validation.checkpoint_question_count,
            final_exam_question_count=validation.final_exam_question_count,
            revision=1,
            created_by=actor,
            updated_by=actor,
        )
        action = "content.active_study_questions_imported"
    else:
        if content.revision != expected_revision:
            raise ContentConflictError("This Active Study content changed. Reload and try again.")
        content.payload = validation.payload
        content.plan_signature = _plan_signature(difficulty_plan)
        content.source_version = sheet.published_version or sheet.current_version
        content.checkpoint_question_count = validation.checkpoint_question_count
        content.final_exam_question_count = validation.final_exam_question_count
        content.updated_by = actor
        content.revision += 1
        content.save(
            update_fields=(
                "payload",
                "plan_signature",
                "source_version",
                "checkpoint_question_count",
                "final_exam_question_count",
                "updated_by",
                "revision",
                "updated_at",
            )
        )
        action = "content.active_study_questions_replaced"
    ActiveStudyBankVersion.objects.get_or_create(
        sheet=sheet,
        difficulty=difficulty_key,
        revision=content.revision,
        defaults={
            "payload": content.payload,
            "plan_signature": content.plan_signature,
            "source_version": content.source_version,
            "checkpoint_question_count": content.checkpoint_question_count,
            "final_exam_question_count": content.final_exam_question_count,
            "created_by": actor,
        },
    )
    record_audit(
        actor=actor,
        action=action,
        domain="content",
        target_type="content.learning_object",
        target_id=str(sheet.id),
        reason="Active Study questions saved.",
        source="content_management.api",
        metadata={
            "difficulty": difficulty_key,
            "checkpoint_question_count": validation.checkpoint_question_count,
            "final_exam_question_count": validation.final_exam_question_count,
        },
    )
    _auto_enable_active_study_after_import(actor=actor, sheet=sheet, edition=edition)
    return content


def _auto_enable_active_study_after_import(
    *, actor: User, sheet: LearningObject, edition: str
) -> bool:
    """Auto-enable Active Study after a validated question import when unconfigured.

    Creates an enabled ActiveStudySettings row only when no settings row exists
    yet for the edition (and the edition is not already enabled through
    inheritance). An existing disabled row represents an explicit administrator
    choice and is preserved.
    """

    edition = normalize_edition(edition)
    if ActiveStudySettings.objects.filter(sheet=sheet, edition=edition).exists():
        return False
    if (
        edition == LOCKIN
        and ActiveStudySettings.objects.filter(
            sheet=sheet, edition=UNIVERSITY, enabled=True
        ).exists()
    ):
        return False
    source_version = source_version_for(sheet)
    has_pdf = (
        source_version is not None
        and LearningObjectAsset.objects.filter(
            version=source_version,
            role=primary_role(edition),
            managed_file__content_type="application/pdf",
        ).exists()
    )
    if not has_pdf:
        return False
    total_pages, _ = resolve_total_pdf_pages(
        settings=None, source_version=source_version, edition=edition
    )
    if total_pages is None:
        return False
    update_active_study_settings(
        actor=actor,
        sheet_id=sheet.id,
        expected_revision=0,
        enabled=True,
        total_pdf_pages=None,
        excluded_start_pages=None,
        excluded_end_pages=None,
        confirm_boundary_change=False,
        edition=edition,
    )
    return True


@transaction.atomic
def delete_active_study_question_content(
    *, actor: User, sheet_id: UUID, difficulty_key: str, expected_revision: int
) -> None:
    sheet = LearningObject.objects.select_for_update().get(id=sheet_id)
    _difficulty_for_key(difficulty_key)
    content = ActiveStudyQuestionContent.objects.select_for_update().get(
        sheet=sheet, difficulty=difficulty_key
    )
    if content.revision != expected_revision:
        raise ContentConflictError("This Active Study content changed. Reload and try again.")
    # Preserve an immutable archive snapshot before removing the live mutable bank row
    # so historical attempts and analytics never lose their source bank content.
    ActiveStudyBankVersion.objects.get_or_create(
        sheet=sheet,
        difficulty=difficulty_key,
        revision=content.revision,
        defaults={
            "payload": content.payload,
            "plan_signature": content.plan_signature,
            "source_version": content.source_version,
            "checkpoint_question_count": content.checkpoint_question_count,
            "final_exam_question_count": content.final_exam_question_count,
            "created_by": content.updated_by,
        },
    )
    checkpoint_question_count = content.checkpoint_question_count
    final_exam_question_count = content.final_exam_question_count
    content.delete()
    record_audit(
        actor=actor,
        action="content.active_study_questions_deleted",
        domain="content",
        target_type="content.learning_object",
        target_id=str(sheet.id),
        reason="Active Study questions deleted.",
        source="content_management.api",
        metadata={
            "difficulty": difficulty_key,
            "checkpoint_question_count": checkpoint_question_count,
            "final_exam_question_count": final_exam_question_count,
        },
    )


@transaction.atomic
def update_active_study_settings(
    *,
    actor: User,
    sheet_id: UUID,
    expected_revision: int,
    enabled: bool,
    total_pdf_pages: int | None,
    excluded_start_pages: int | None,
    excluded_end_pages: int | None,
    confirm_boundary_change: bool,
    edition: str = UNIVERSITY,
    questions_per_checkpoint: int | None = None,
    final_exam_questions: int | None = None,
) -> LearningObject:
    edition = normalize_edition(edition)
    sheet = LearningObject.objects.select_for_update().get(id=sheet_id)
    if edition == LOCKIN and edition_primary_file(sheet, LOCKIN) is None:
        raise ContentFieldError(
            "Upload the Lockin Sheet PDF before configuring its Active Study.",
            field="total_pdf_pages",
        )
    settings, created = ActiveStudySettings.objects.select_for_update().get_or_create(
        sheet=sheet, edition=edition
    )
    if not created and settings.revision != expected_revision:
        raise ContentConflictError("These Active Study settings changed. Reload and try again.")
    if created and expected_revision != 0:
        raise ContentConflictError("These Active Study settings changed. Reload and try again.")
    if created:
        settings.revision = 0
    counts = _question_counts(
        sheet=sheet,
        edition=edition,
        questions_per_checkpoint=questions_per_checkpoint,
        final_exam_questions=final_exam_questions,
    )
    saved_counts = _question_counts(sheet=sheet, edition=edition)
    resolved = resolve_active_study_input(
        sheet=sheet,
        total_pdf_pages=total_pdf_pages,
        excluded_start_pages=excluded_start_pages,
        excluded_end_pages=excluded_end_pages,
        settings=settings,
        edition=edition,
    )
    source_version = resolved.source_version
    derived_total = resolved.derived_total
    if derived_total is not None and total_pdf_pages not in {None, derived_total}:
        raise ContentFieldError(
            f"Total PDF pages must be {derived_total} to match the uploaded "
            f"{edition_label(edition)} PDF. Editions may have different page counts; "
            "use the excluded pages to set this edition's study range.",
            field="total_pdf_pages",
        )
    resolved_total = derived_total if derived_total is not None else resolved.total_pdf_pages
    resolved_start = resolved.excluded_start_pages
    resolved_end = resolved.excluded_end_pages
    if enabled and resolved_total is None:
        raise ContentFieldError(
            "Enter the PDF's total page count before enabling Active Study.",
            field="total_pdf_pages",
        )
    if enabled:
        version = source_version
        has_pdf = (
            version is not None
            and LearningObjectAsset.objects.filter(
                version=version,
                role=primary_role(edition),
                managed_file__content_type="application/pdf",
            ).exists()
        )
        if not has_pdf:
            raise ContentRuleError("Upload a valid PDF before enabling Active Study.")
    if resolved_total is not None:
        # The identical call Admin previews through, so a saved plan always
        # matches the previewed part counts and page ranges.
        try:
            plan_payload(
                page_question_bank=sheet.active_study_page_bank_enabled,
                total_pdf_pages=resolved_total,
                excluded_start_pages=resolved_start,
                excluded_end_pages=resolved_end,
                **_pinned_to_university(sheet=sheet, edition=edition),
                **counts,
            )
        except ActiveStudyPlanError as error:
            raise ContentFieldError(str(error), field=error.field) from error
    # Compare the proposed ranges with the ranges currently saved on each
    # Active Study question document.  A raw exclusion-field edit is not
    # enough to require confirmation, and an already-confirmed/stored change
    # must not prompt again on the next save.
    proposed_plan: dict[str, object] | None = None
    if resolved_total is not None:
        proposed_plan = plan_payload(
            page_question_bank=sheet.active_study_page_bank_enabled,
            total_pdf_pages=resolved_total,
            excluded_start_pages=resolved_start,
            excluded_end_pages=resolved_end,
            **_pinned_to_university(sheet=sheet, edition=edition),
            **counts,
        )
    proposed_signatures = {
        str(item["difficulty"]): _plan_signature(item)
        for item in cast(
            list[dict[str, object]], proposed_plan["difficulties"] if proposed_plan else []
        )
    }
    current_plan: dict[str, object] | None = None
    current_total, _ = resolve_total_pdf_pages(
        settings=settings, source_version=source_version, edition=edition
    )
    if current_total is not None:
        try:
            current_plan = plan_payload(
                page_question_bank=sheet.active_study_page_bank_enabled,
                total_pdf_pages=current_total,
                excluded_start_pages=settings.excluded_start_pages,
                excluded_end_pages=settings.excluded_end_pages,
                **_pinned_to_university(sheet=sheet, edition=edition),
                **saved_counts,
            )
        except ActiveStudyPlanError:
            current_plan = None
    current_signatures = {
        str(item["difficulty"]): _plan_signature(item)
        for item in cast(
            list[dict[str, object]], current_plan["difficulties"] if current_plan else []
        )
    }
    plan_will_change = current_signatures != proposed_signatures
    saved_question_conflict = (
        edition == UNIVERSITY
        and plan_will_change
        and any(
            content.plan_signature != proposed_signatures.get(content.difficulty)
            for content in sheet.active_study_question_content.all()
        )
    )
    if saved_question_conflict and not confirm_boundary_change:
        raise ContentRuleError(
            "Changing excluded pages changes Active Study part boundaries. Existing question "
            "configuration may no longer match this sheet; confirm before saving."
        )
    previous = active_study_payload(sheet=sheet, edition=edition)
    settings.enabled = enabled
    settings.total_pdf_pages = resolved_total
    settings.source_version = source_version
    settings.page_count_verified_at = (
        timezone.now() if derived_total is not None and resolved_total == derived_total else None
    )
    settings.excluded_start_pages = resolved_start
    settings.excluded_end_pages = resolved_end
    settings.questions_per_checkpoint = counts["questions_per_checkpoint"]
    settings.final_exam_questions = counts["final_exam_questions"]
    settings.revision += 1
    settings.save(
        update_fields=(
            "enabled",
            "total_pdf_pages",
            "source_version",
            "page_count_verified_at",
            "excluded_start_pages",
            "excluded_end_pages",
            "questions_per_checkpoint",
            "final_exam_questions",
            "revision",
            "updated_at",
        )
    )
    record_audit(
        actor=actor,
        action="content.active_study_updated",
        domain="content",
        target_type="content.learning_object",
        target_id=str(sheet.id),
        reason="Active Study settings updated.",
        source="content_management.api",
        previous_state=previous,
        new_state=active_study_payload(sheet=sheet, edition=edition),
    )
    return sheet
