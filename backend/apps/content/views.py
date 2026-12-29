import hashlib
import json
import random
from typing import Any, cast
from uuid import UUID

from django.db import models, transaction
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import status
from rest_framework.exceptions import APIException, NotFound, PermissionDenied, ValidationError
from rest_framework.generics import ListAPIView
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.accounts.models import User
from apps.education.models import EducationNode
from apps.education.permissions import IsCreatorOrAdministrator
from apps.education.policies import is_content_administrator
from apps.files.models import ManagedFile
from apps.files.services import (
    managed_file_delivery_ready,
)
from apps.focus.selectors import annotation_collection_revision
from apps.focus.services import touch_reading_session
from apps.questions.answering import (
    XP_BY_DIFFICULTY,
    AnswerRejected,
    answer_question,
    retry_question,
)
from apps.questions.models import Question, QuestionAnswer, QuestionVersion
from apps.xp.models import XpBalance
from platform_core.api.exceptions import rule_error_to_api_exception

from .active_study_readiness import effective_settings, readiness_payload
from .added_subjects import (
    AddedSubjectError,
    add_subject,
    added_subject_payload,
    student_subjects,
)
from .admin_services import archive_catalog_learning_object, publish_catalog_learning_object
from .edition_documents import edition_asset
from .editions import (
    STUDY,
    UNIVERSITY,
    UnknownEditionError,
    annotation_document_id,
    edition_label,
    normalize_view,
    primary_role,
    summary_role,
)
from .models import (
    ActiveStudyQuestionContent,
    ActiveStudySettings,
    CatalogDocument,
    CatalogSubject,
    CatalogWorkspaceReceipt,
    CatalogWorkspaceSnapshot,
    LearnFromOthersAnswer,
    LearningObject,
    LearningObjectVersion,
)
from .policies import can_view_learning_object, viewable_academic_node_q
from .selectors import (
    manageable_learning_objects,
    published_learning_object,
    published_learning_objects,
)
from .serializers import (
    LearningObjectUpdateSerializer,
    LearningObjectWriteSerializer,
    ManagementLearningObjectSerializer,
    PublicLearningObjectSerializer,
    RejectActionSerializer,
    RevisionActionSerializer,
    TransferActionSerializer,
)
from .services import (
    ContentConflictError,
    ContentRuleError,
    LearningObjectInput,
    create_learning_object,
    reject_learning_object,
    revise_learning_object,
    submit_for_review,
    transfer_learning_object,
)


class ContentConflict(APIException):
    status_code = status.HTTP_409_CONFLICT
    default_detail = "This content changed. Reload it and try again."
    default_code = "revision_conflict"


class AnswerInvalid(APIException):
    status_code = status.HTTP_400_BAD_REQUEST
    default_code = "answer_rejected"


class ContentRejected(APIException):
    status_code = status.HTTP_400_BAD_REQUEST
    default_code = "content_rule_rejected"


class CatalogWorkspaceConflict(APIException):
    status_code = status.HTTP_409_CONFLICT
    default_detail = "Catalog workspace changed. Reload and merge before saving."
    default_code = "catalog_workspace_conflict"


class CatalogFileUnavailable(APIException):
    status_code = status.HTTP_409_CONFLICT
    default_detail = "This sheet is published, but its file is currently unavailable."
    default_code = "file_unavailable"


def _user(request: Request) -> User:
    if not isinstance(request.user, User):
        raise PermissionDenied()
    return request.user


def _rule_error(error: ContentRuleError) -> APIException:
    return rule_error_to_api_exception(error, ContentRejected)


def _catalog_document(
    *, user: User, material_slug: str, sheet_slug: str
) -> tuple[CatalogDocument, bool]:
    from apps.entitlements.free_access_policy import require_sheet_access

    try:
        document = CatalogDocument.objects.select_related(
            "version__learning_object__published_version__academic_node", "managed_file"
        ).get(material_slug=material_slug, sheet_slug=sheet_slug, is_active=True)
    except CatalogDocument.DoesNotExist as error:
        raise NotFound("Catalog document not found.") from error
    version = document.version
    if (
        version.content_type != version.ContentType.PDF
        or document.managed_file_id
        not in version.assets.filter(role=primary_role(document.edition)).values_list(
            "managed_file_id", flat=True
        )
        or version.learning_object.published_version_id != version.id
        or not can_view_learning_object(user=user, learning_object=version.learning_object)
    ):
        raise PermissionDenied("You cannot access this catalog document.")
    decision = require_sheet_access(
        user=user,
        learning_object=version.learning_object,
        action="workspace",
        skip_scope_check=True,
    )
    if not managed_file_delivery_ready(document.managed_file):
        raise CatalogFileUnavailable()
    return document, decision.is_free_preview


class CatalogDocumentResolveView(APIView):
    """Resolve one reader address to the exact file behind it.

    ``view=summary`` resolves the Sheet Summary of the same edition. It is the
    same reader, the same delivery path and the same annotation storage; only
    the file differs, so it resolves here rather than through a second endpoint.
    """

    def get(self, request: Request, material_slug: str, sheet_slug: str) -> Response:
        from django.utils import timezone as dj_timezone

        from apps.entitlements.free_access_policy import (
            record_free_access_event,
            subject_for_learning_object,
        )
        from apps.entitlements.models import FreeAccessEvent

        user = _user(request)
        document, is_free_preview = _catalog_document(
            user=user, material_slug=material_slug, sheet_slug=sheet_slug
        )
        try:
            view = normalize_view(request.query_params.get("view"))
        except UnknownEditionError as error:
            raise ContentRejected(str(error)) from error
        if is_free_preview:
            lo = document.version.learning_object
            record_free_access_event(
                event_type=FreeAccessEvent.EventType.STUDY_SESSION,
                user=user,
                subject=subject_for_learning_object(lo),
                learning_object=lo,
                dedupe_key=f"study:{user.id}:{lo.id}:{dj_timezone.now().strftime('%Y%m%d')}",
                metadata={"edition": document.edition, "view": view},
            )
        allow_export = (not document.version.learning_object.block_file_export) and (
            not is_free_preview
        )
        if view == STUDY:
            return Response(
                {
                    "document": {
                        "id": str(document.id),
                        "document_version_id": str(document.version_id),
                        "file_id": str(document.managed_file_id),
                        "view_url": f"/api/v1/files/{document.managed_file_id}/view",
                        "allow_export": allow_export,
                        "is_free_preview": is_free_preview,
                    }
                }
            )
        asset, owning_edition = edition_asset(
            version=document.version, edition=document.edition, view=view
        )
        if asset is None:
            raise NotFound("This sheet has no summary.")
        if not managed_file_delivery_ready(asset.managed_file):
            raise CatalogFileUnavailable()
        return Response(
            {
                "document": {
                    # The identity the server stores this document's marks
                    # under, so the reader's local cache is scoped to the same
                    # document the server is.
                    "id": str(
                        annotation_document_id(
                            learning_object_id=document.version.learning_object_id,
                            edition=owning_edition,
                            view=view,
                        )
                    ),
                    "document_version_id": str(document.version_id),
                    "file_id": str(asset.managed_file_id),
                    "view_url": f"/api/v1/files/{asset.managed_file_id}/view",
                    "allow_export": allow_export,
                    "is_free_preview": is_free_preview,
                }
            }
        )


def _published_documents_by_subject(
    subjects: list[CatalogSubject],
) -> dict[UUID, list[CatalogDocument]]:
    """Fetch every branch's published sheets in one query, grouped by subject.

    This used to be one query per subject inside the response loop. A founder is
    not cohort-scoped and so receives every branch in the deployment, which made
    the directory's cost grow with the curriculum -- and this endpoint is
    re-fetched on each step from Materials to a sheet.

    The pairing is on both ``material_slug`` and the subject's source node, which
    is what the per-subject query compared, so a document filed under a route key
    that no longer belongs to its node is still excluded rather than attributed
    to the wrong branch.
    """

    if not subjects:
        return {}
    scoped_subjects = [
        (subject, subject.source_node) for subject in subjects if subject.source_node is not None
    ]
    if not scoped_subjects:
        return {subject.id: [] for subject in subjects}
    condition = models.Q()
    for subject, source_node in scoped_subjects:
        condition |= models.Q(
            material_slug=subject.material_slug,
            version__academic_node__path__startswith=source_node.path,
        )
    documents = (
        CatalogDocument.objects.filter(condition)
        .filter(
            is_active=True,
            version__learning_object__published_version_id=models.F("version_id"),
            version__learning_object__archived_at__isnull=True,
        )
        .select_related(
            "managed_file",
            "version__academic_node",
            "version__learning_object__published_version",
        )
        .prefetch_related("version__learning_object__active_study_settings_set")
        .prefetch_related(
            models.Prefetch(
                "version__learning_object__active_study_question_content",
                queryset=ActiveStudyQuestionContent.objects.filter(
                    models.Exists(
                        ActiveStudySettings.objects.filter(
                            sheet_id=models.OuterRef("sheet_id"), enabled=True
                        )
                    )
                ).only(
                    "id",
                    "sheet_id",
                    "difficulty",
                    "revision",
                    "updated_at",
                    "plan_signature",
                    "source_version_id",
                ),
            )
        )
        .prefetch_related("version__assets__managed_file")
        .order_by("version__learning_object__position", "sheet_slug", "id")
    )
    grouped: dict[UUID, list[CatalogDocument]] = {subject.id: [] for subject in subjects}
    for document in documents:
        subject_id = next(
            (
                subject.id
                for subject, source_node in scoped_subjects
                if subject.material_slug == document.material_slug
                and document.version.academic_node.path.startswith(source_node.path)
            ),
            None,
        )
        if subject_id is not None:
            grouped[subject_id].append(document)
    return grouped


def _published_sheet_counts_by_subject(
    subjects: list[CatalogSubject],
) -> dict[UUID, int]:
    """Count published learning objects without loading editions or question banks."""
    scoped = [
        (subject, subject.source_node) for subject in subjects if subject.source_node is not None
    ]
    counts: dict[UUID, set[UUID]] = {subject.id: set() for subject in subjects}
    if not scoped:
        return {subject.id: 0 for subject in subjects}
    condition = models.Q()
    for subject, node in scoped:
        condition |= models.Q(
            material_slug=subject.material_slug,
            version__academic_node__path__startswith=node.path,
        )
    rows = (
        CatalogDocument.objects.filter(
            condition,
            is_active=True,
            version__learning_object__published_version_id=models.F("version_id"),
            version__learning_object__archived_at__isnull=True,
        )
        .order_by()
        .values_list("material_slug", "version__academic_node__path", "version__learning_object_id")
        .distinct()
    )
    for slug, path, sheet_id in rows:
        for subject, node in scoped:
            if subject.material_slug == slug and path.startswith(node.path):
                counts[subject.id].add(sheet_id)
                break
    return {subject_id: len(sheets) for subject_id, sheets in counts.items()}


def _edition_has_active_study(document: CatalogDocument) -> bool:
    sheet = document.version.learning_object
    edition = document.edition
    if not effective_settings(sheet=sheet, edition=edition).enabled:
        return False
    readiness = readiness_payload(sheet=sheet, edition=edition)
    return bool(readiness["enabled"]) and any(
        cast(dict[str, object], item["readiness"])["ready"] is True
        for item in cast(list[dict[str, object]], readiness["difficulties"])
    )


def _sheet_edition(*, document: CatalogDocument) -> dict[str, object]:
    """One edition of one sheet, in the shape the sheet itself already had.

    Both editions are described by the same function, which is what keeps the
    Lock-in edition identical in capability to the university edition without a
    second code path for any of it.
    """

    version = document.version
    edition = document.edition
    summary_asset = next(
        (asset for asset in version.assets.all() if asset.role == summary_role(edition)),
        None,
    )
    if summary_asset is None and edition != UNIVERSITY:
        # An edition without its own summary falls back to the sheet's, which is
        # prose about the same material rather than page-indexed content.
        summary_asset = next(
            (asset for asset in version.assets.all() if asset.role == summary_role(UNIVERSITY)),
            None,
        )
    primary_asset = next(
        (asset for asset in version.assets.all() if asset.role == primary_role(edition)),
        None,
    )
    summary_deliverable = summary_asset is not None and managed_file_delivery_ready(
        summary_asset.managed_file
    )
    page_count = (
        version.page_count
        if edition == UNIVERSITY
        else (primary_asset.managed_file.pdf_page_count if primary_asset else None)
    )
    return {
        "edition": edition,
        "label": edition_label(edition),
        "slug": document.sheet_slug,
        "summaryPdf": (
            {
                "viewUrl": f"/api/v1/files/{summary_asset.managed_file_id}/view",
                "pageCount": summary_asset.managed_file.pdf_page_count,
            }
            if summary_asset is not None and summary_deliverable
            else None
        ),
        # "Not uploaded" and "uploaded but not deliverable yet" are different
        # problems, and the student is told which.
        "summaryStatus": (
            "available"
            if summary_deliverable
            else "processing"
            if summary_asset is not None
            else "missing"
        ),
        "pageCount": page_count if isinstance(page_count, int) and page_count > 0 else None,
        # ``enabled`` already accounts for a Lock-in edition that shares the
        # University Sheet's settings and question bank.
        "hasActiveStudy": _edition_has_active_study(document),
        "deliverable": managed_file_delivery_ready(document.managed_file),
    }


def _paper_material_directory(branches: list[CatalogSubject]) -> dict[str, object]:
    documents_by_subject = _published_documents_by_subject(branches)
    results = []
    for subject in branches:
        by_sheet: dict[UUID, CatalogDocument] = {}
        for document in documents_by_subject.get(subject.id, []):
            sheet_id = document.version.learning_object_id
            previous = by_sheet.get(sheet_id)
            if previous is None or (
                previous.edition != UNIVERSITY and document.edition == UNIVERSITY
            ):
                by_sheet[sheet_id] = document
        if not by_sheet:
            continue
        sheets = []
        for document in by_sheet.values():
            if document.edition == UNIVERSITY:
                page_count = document.version.page_count
            else:
                primary_asset = next(
                    (
                        asset
                        for asset in document.version.assets.all()
                        if asset.role == primary_role(document.edition)
                    ),
                    None,
                )
                page_count = primary_asset.managed_file.pdf_page_count if primary_asset else None
            sheets.append(
                {
                    "learningObjectId": str(document.version.learning_object_id),
                    "title": document.version.title,
                    "pageCount": page_count
                    if isinstance(page_count, int) and page_count > 0
                    else None,
                    "hasActiveStudy": _edition_has_active_study(document),
                    "editions": [{"edition": document.edition}],
                }
            )
        results.append({"slug": subject.material_slug, "title": subject.title, "sheets": sheets})
    return {"count": len(results), "results": results}


class CatalogMaterialListView(APIView):
    """The one student-facing Materials directory.

    The response is built from CatalogSubject, not display-name matching or a
    browsed education tree.  The current cohort is the only ordinary-student
    scope; content operators deliberately see every branch for management.
    """

    def get(self, request: Request) -> Response:
        user = _user(request)
        subjects = student_subjects(user).select_related("cohort__program", "source_node")
        own_cohort_id = None if is_content_administrator(user) else user.cohort_id
        material_slug = request.query_params.get("material")
        if material_slug:
            subjects = subjects.filter(material_slug=material_slug)
        branches = list(
            subjects.order_by(
                "cohort__program__position", "cohort__position", "position", "title", "id"
            )
        )
        # Added First Year subjects follow the student's own, beside the "+".
        branches.sort(
            key=lambda item: own_cohort_id is not None and item.cohort_id != own_cohort_id
        )
        # The directory cards need only subject identity and a count of unique
        # published sheets. Keep the identical authorized scope and ordering,
        # but skip readiness, entitlement metadata and all document assets.
        if request.query_params.get("summary") == "1":
            counts = _published_sheet_counts_by_subject(branches)
            summaries = [
                {
                    "slug": subject.material_slug,
                    "title": subject.title,
                    "sheetCount": counts[subject.id],
                    "cohort": {
                        "program_code": subject.cohort.program.code,
                        "cohort_code": subject.cohort.code,
                        "name": subject.cohort.name_en,
                    },
                    "added": own_cohort_id is not None and subject.cohort_id != own_cohort_id,
                }
                for subject in branches
                if subject.cohort.code != "year-3" or counts[subject.id]
            ]
            return Response({"count": len(summaries), "results": summaries})

        if request.query_params.get("view") == "paper":
            return Response(_paper_material_directory(branches))

        from apps.entitlements.free_access_policy import (
            has_full_study_access,
            resolve_free_sheet_ids_for_subjects,
        )
        from apps.questions.written_exams import (
            feature_enabled,
            published_question_counts,
            visible_sheets,
        )

        documents_by_subject = _published_documents_by_subject(branches)
        eligible_written = set()
        if any(documents_by_subject.values()) and feature_enabled():
            eligible_written = {
                (subject_id, sheet.pk)
                for subject_id, sheets in visible_sheets(user, branches).items()
                for sheet in sheets
            }
        written_counts = published_question_counts({sheet_id for _, sheet_id in eligible_written})
        full_access = has_full_study_access(user)
        ordered_sheets_by_subject: dict[UUID, list[UUID]] = {
            subject.id: list(
                dict.fromkeys(
                    doc.version.learning_object_id
                    for doc in documents_by_subject.get(subject.id, [])
                )
            )
            for subject in branches
        }
        free_sheets_by_subject = resolve_free_sheet_ids_for_subjects(
            branches, ordered_sheets_by_subject=ordered_sheets_by_subject
        )
        results = []
        for subject in branches:
            documents = documents_by_subject.get(subject.id, [])
            # Third Year is intentionally unavailable until its curriculum is
            # configured.  Keep any real legacy material visible for review;
            # only suppress an empty placeholder branch.
            #
            # Every other branch is returned whether or not it holds a sheet. A
            # subject exists because the student's cohort owns it, never because
            # something has been published into it.
            if subject.cohort.code == "year-3" and not documents:
                continue
            # One sheet can be published in two editions. They are grouped so a
            # student sees one sheet and chooses which PDF to open, instead of
            # the same material appearing twice in the directory.
            by_sheet: dict[UUID, list[CatalogDocument]] = {}
            for document in documents:
                by_sheet.setdefault(document.version.learning_object_id, []).append(document)
            subject_free_ids = free_sheets_by_subject.get(subject.id, set())
            sheets = []
            for number, (sheet_lo_id, editions) in enumerate(by_sheet.items(), start=1):
                university = next(
                    (item for item in editions if item.edition == UNIVERSITY), editions[0]
                )
                rows = [_sheet_edition(document=item) for item in editions]
                rows.sort(key=lambda row: 0 if row["edition"] == UNIVERSITY else 1)
                primary = next(
                    (row for row in rows if row["edition"] == university.edition), rows[0]
                )
                is_free = sheet_lo_id in subject_free_ids
                is_locked = not full_access and not is_free
                written_count = written_counts.get((subject.pk, sheet_lo_id), 0)
                sheets.append(
                    {
                        "slug": university.sheet_slug,
                        "learningObjectId": str(university.version.learning_object_id),
                        "number": number,
                        "title": university.version.title,
                        # The university edition stays the shape every existing
                        # client reads; ``editions`` adds the choice beside it.
                        "summaryPdf": primary["summaryPdf"],
                        "summaryStatus": primary["summaryStatus"],
                        "pageCount": primary["pageCount"],
                        "hasActiveStudy": primary["hasActiveStudy"],
                        "deliverable": primary["deliverable"],
                        **(
                            {
                                "writtenQuestions": {
                                    "subjectId": str(subject.pk),
                                    "count": written_count,
                                }
                            }
                            if written_count and (subject.pk, sheet_lo_id) in eligible_written
                            else {}
                        ),
                        "editions": rows,
                        "is_free": is_free,
                        "is_locked": is_locked,
                        "access_status": "full"
                        if full_access
                        else ("free" if is_free else "locked"),
                    }
                )
            results.append(
                {
                    "id": str(subject.pk),
                    "slug": subject.material_slug,
                    "title": subject.title,
                    "sheets": sheets,
                    "cohort": {
                        "program_code": subject.cohort.program.code,
                        "cohort_code": subject.cohort.code,
                        "name": subject.cohort.name_en,
                    },
                    # A First Year subject the student added to their own list.
                    "added": own_cohort_id is not None and subject.cohort_id != own_cohort_id,
                }
            )
        return Response({"count": len(results), "results": results})


class CatalogAddedSubjectCollectionView(APIView):
    """The First Year subjects a Second Year student can add, and has added."""

    def get(self, request: Request) -> Response:
        return Response(added_subject_payload(_user(request)))

    def post(self, request: Request) -> Response:
        user = _user(request)
        material_slug = str(request.data.get("material_slug", "")).strip()
        if not material_slug:
            raise ValidationError({"material_slug": "Choose a subject."})
        try:
            add_subject(user=user, material_slug=material_slug)
        except AddedSubjectError as error:
            raise ContentRejected(str(error), code=error.code) from error
        return Response(added_subject_payload(user), status=status.HTTP_201_CREATED)


def _catalog_subjects_for(user: User) -> list[CatalogSubject]:
    """The Catalog branches this reader owns, in directory order.

    This is the same scope Materials resolves, which is the point: Questions is
    a second view of one catalog, not a catalog of its own. A sheet appears in
    Questions because the reader's cohort owns the subject it already sits
    under, so there is never a separate question sheet to keep in step.
    """

    subjects = student_subjects(user).select_related("cohort__program", "source_node")
    branches = list(
        subjects.exclude(source_node__isnull=True).order_by(
            "cohort__program__position", "cohort__position", "position", "title", "id"
        )
    )
    if not is_content_administrator(user):
        branches.sort(key=lambda item: item.cohort_id != user.cohort_id)
    return branches


def _subject_for_path(subjects: list[CatalogSubject], path: str) -> CatalogSubject | None:
    """The one branch containing this academic path.

    The longest matching prefix wins, so a subject nested under another branch
    is attributed to itself rather than to its ancestor.
    """

    best: CatalogSubject | None = None
    best_depth = -1
    for subject in subjects:
        source_node = subject.source_node
        if source_node is None or not path.startswith(source_node.path):
            continue
        depth = len(source_node.path)
        if depth > best_depth:
            best, best_depth = subject, depth
    return best


def _question_source(request: Request) -> str:
    source = request.query_params.get("source", "").strip()
    if source not in {"", "ai-sheet", "exam", "lab"}:
        raise ValidationError("The question source is invalid.")
    return source


def _filter_question_source(
    queryset: models.QuerySet[Question], source: str, *, version: str
) -> models.QuerySet[Question]:
    if source in {"exam", "lab"}:
        return queryset.filter(**{f"{version}__metadata__source": source})
    if source == "ai-sheet":
        # Missing JSON source tags must still count as AI-sheet questions.
        # An exclude() on a JSON key also drops absent keys on PostgreSQL,
        # because SQL NULL comparisons are not True.
        source_is_missing = models.Q(**{f"{version}__metadata__source__isnull": True})
        is_exam = models.Q(**{f"{version}__metadata__source": "exam"})
        is_lab = models.Q(**{f"{version}__metadata__source": "lab"})
        return queryset.filter(source_is_missing | (~is_exam & ~is_lab))
    return queryset


def _published_question_counts(subjects: list[CatalogSubject], source: str = "") -> dict[UUID, int]:
    """Published, unretired question counts per sheet, for these branches only.

    One query for the whole directory: a reader who is not cohort-scoped
    receives every branch in the deployment, and a count per sheet would
    otherwise make this endpoint's cost grow with the curriculum.
    """

    if not subjects:
        return {}
    condition = models.Q()
    for subject in subjects:
        source_node = subject.source_node
        if source_node is not None:
            condition |= models.Q(
                published_version__academic_node__path__startswith=source_node.path
            )
    rows = (
        _filter_question_source(
            Question.objects.filter(condition), source, version="published_version"
        )
        .filter(
            published_version__isnull=False,
            retired_at__isnull=True,
            published_version__source_learning_object__isnull=False,
        )
        .values("published_version__source_learning_object")
        .annotate(total=models.Count("id"))
    )
    return {
        cast(UUID, row["published_version__source_learning_object"]): int(row["total"])
        for row in rows
    }


def _question_sheets_by_subject(
    subjects: list[CatalogSubject],
) -> dict[UUID, list[LearningObject]]:
    """Every live sheet under these branches, grouped by branch.

    Grouping is by the sheet's own academic path, so a sheet is attributed to
    the one branch that contains it. A year's questions therefore cannot reach
    another year: a sheet belongs to exactly one subject, and a subject to
    exactly one cohort.
    """

    if not subjects:
        return {}
    condition = models.Q()
    for subject in subjects:
        source_node = subject.source_node
        if source_node is not None:
            condition |= models.Q(current_version__academic_node__path__startswith=source_node.path)
    sheets = (
        LearningObject.objects.filter(condition)
        .filter(current_version__isnull=False, archived_at__isnull=True)
        .select_related("current_version__academic_node")
        .order_by("position", "current_version__title", "id")
    )
    grouped: dict[UUID, list[LearningObject]] = {subject.id: [] for subject in subjects}
    for sheet in sheets:
        version = sheet.current_version
        if version is None:
            continue
        owner = _subject_for_path(subjects, version.academic_node.path)
        if owner is not None:
            grouped[owner.id].append(sheet)
    return grouped


class CatalogQuestionMaterialListView(APIView):
    """The Questions directory: the reader's own subjects and their sheets.

    A sheet is listed once it has at least one published question, because a
    sheet with none is a Materials entry rather than a question set. The names
    are the sheet's own, so a student and an administrator always see the same
    sheet under the same title.
    """

    def get(self, request: Request) -> Response:
        from apps.entitlements.free_access_policy import (
            has_question_bank_access,
            resolve_free_past_exam_targets_for_subjects,
            resolve_free_sheet_ids_for_subjects,
        )

        user = _user(request)
        subjects = _catalog_subjects_for(user)
        source = _question_source(request)
        counts = _published_question_counts(subjects, source)
        sheets_by_subject = _question_sheets_by_subject(subjects)
        full_q_access = has_question_bank_access(user)
        free_sheets_by_subject = resolve_free_sheet_ids_for_subjects(subjects)
        free_past_by_subject = (
            resolve_free_past_exam_targets_for_subjects(subjects) if source == "exam" else {}
        )
        results = []
        for subject in subjects:
            sheets: list[dict[str, object]] = []
            subject_total = 0
            subject_free_ids = free_sheets_by_subject.get(subject.id, set())
            past_free_ids = free_past_by_subject.get(subject.id, {}).get(
                "learning_object_ids", set()
            )
            for number, sheet in enumerate(sheets_by_subject.get(subject.id, []), start=1):
                total = counts.get(sheet.id, 0)
                if not total:
                    continue
                version = sheet.current_version
                subject_total += total
                is_free = (
                    (sheet.id in subject_free_ids or sheet.id in past_free_ids)
                    if source == "exam"
                    else (sheet.id in subject_free_ids)
                )
                is_locked = not full_q_access and not is_free
                sheets.append(
                    {
                        "id": str(sheet.id),
                        "slug": str(sheet.id),
                        "number": number,
                        "title": version.title if version is not None else "Sheet",
                        "questionCount": total,
                        "is_free": is_free,
                        "is_locked": is_locked,
                        "access_status": "full"
                        if full_q_access
                        else ("free" if is_free else "locked"),
                    }
                )
            if not sheets:
                continue
            results.append(
                {
                    "slug": subject.material_slug,
                    "title": subject.title,
                    "sheets": sheets,
                    "questionCount": subject_total,
                }
            )
        return Response({"count": len(results), "results": results})


class CatalogMixedQuestionsView(APIView):
    """A bounded random mix of the cohort's published sheet and exam questions.

    The graded response uses the same per-sheet answer endpoint as an ordinary
    question. No correct option or explanation is sent before an answer exists.
    """

    def get(self, request: Request) -> Response:
        user = _user(request)
        subjects = _catalog_subjects_for(user)
        eligible = _question_sheets_by_subject(subjects)
        sheet_ids = [sheet.id for sheets in eligible.values() for sheet in sheets]
        if not sheet_ids:
            return Response({"count": 0, "results": []})
        eligible_questions = Question.objects.filter(
            published_version__source_learning_object_id__in=sheet_ids,
            published_version__isnull=False,
            retired_at__isnull=True,
        )
        question_ids = list(eligible_questions.order_by("id").values_list("id", flat=True)[:160])
        if not question_ids:
            return Response({"count": 0, "results": []})
        sampled_ids = question_ids
        if len(question_ids) > 40:
            rng = random.Random(f"{user.pk}:{timezone.localdate().isoformat()}")  # noqa: S311
            sampled_ids = rng.sample(question_ids, 40)
        questions_by_id = {
            question.id: question
            for question in eligible_questions.filter(id__in=sampled_ids)
            .select_related("published_version")
            .prefetch_related("published_version__options")
        }
        questions = [questions_by_id[qid] for qid in sampled_ids if qid in questions_by_id]
        answers = {
            answer.question_id: answer
            for answer in QuestionAnswer.objects.filter(user=user, question__in=questions)
            .select_related("version")
            .prefetch_related("version__options")
        }
        results = []
        for question in questions:
            version = question.published_version
            if version is None:
                continue
            item = _student_question(question, answers.get(question.id))
            item["sheet_id"] = str(version.source_learning_object_id)
            results.append(item)
        return Response({"count": len(results), "results": results})


def _owned_question_sheet(user: User, sheet_id: UUID) -> tuple[LearningObject, CatalogSubject]:
    """The sheet, if the reader's own cohort owns the subject it sits under."""

    sheet = get_object_or_404(
        LearningObject.objects.select_related("current_version__academic_node"),
        id=sheet_id,
        archived_at__isnull=True,
    )
    version = sheet.current_version
    if version is None:
        raise NotFound("This sheet has no current version.")
    subject = _subject_for_path(_catalog_subjects_for(user), version.academic_node.path)
    # Not "no questions": a sheet outside the reader's own cohort is a sheet
    # they were never offered, and answering with an empty list would hide a
    # misconfiguration behind something that looks normal.
    if subject is None:
        raise PermissionDenied("You cannot access this sheet's questions.")
    return sheet, subject


def _sheet_questions(sheet: LearningObject, source: str = "") -> models.QuerySet[Question]:
    """Published, unretired questions only: a draft never reaches a student."""

    return (
        _filter_question_source(
            Question.objects.filter(
                published_version__source_learning_object=sheet,
                published_version__isnull=False,
                retired_at__isnull=True,
            ),
            source,
            version="published_version",
        )
        .select_related("published_version")
        .prefetch_related("published_version__options")
        .order_by("published_version__source_page", "created_at", "id")
    )


def _answer_payload(answer: QuestionAnswer | LearnFromOthersAnswer) -> dict[str, object]:
    """The graded result, revealed from the version the student answered."""

    options = list(answer.version.options.all())
    return {
        "selected_choice_ids": [str(item) for item in answer.selected_option_ids],
        "correct_choice_ids": [str(option.id) for option in options if option.is_correct],
        "is_correct": answer.is_correct,
        "explanation": answer.version.explanation,
        "xp_awarded": getattr(answer, "xp_awarded", 0),
        "answered_at": answer.answered_at.isoformat(),
    }


def _student_question(
    question: Question,
    answer: QuestionAnswer | LearnFromOthersAnswer | None,
    *,
    pilot: bool = False,
) -> dict[str, object]:
    """A question as a student sees it.

    Correctness and the explanation are withheld until the server has graded
    the student's own answer: the answer is decided here, so the payload must
    not carry it to a client that could read it first.
    """

    published = cast(QuestionVersion, question.published_version)
    display_version = answer.version if answer is not None else published
    return {
        "id": str(question.id),
        "version_id": str(display_version.id),
        "question_type": display_version.question_type,
        "prompt": display_version.prompt,
        "topic": display_version.topic,
        "difficulty": display_version.difficulty,
        "xp_value": 0 if pilot else XP_BY_DIFFICULTY.get(display_version.difficulty, 0),
        "source_page": display_version.source_page,
        "choices": [
            {"id": str(option.id), "text": option.text, "position": option.position}
            for option in display_version.options.all()
        ],
        "answer": _answer_payload(answer) if answer is not None else None,
    }


class CatalogSheetQuestionListView(APIView):
    """One Material sheet's published questions, for the reader who owns it."""

    def get(self, request: Request, sheet_id: UUID) -> Response:
        from apps.entitlements.free_access_policy import require_sheet_access

        user = _user(request)
        sheet, subject = _owned_question_sheet(user, sheet_id)
        source = _question_source(request)
        require_sheet_access(
            user=user,
            learning_object=sheet,
            action="past_years" if source == "exam" else "questions",
            subject=subject,
            skip_scope_check=True,
        )
        ordered_ids: list[UUID] = []
        pinned_versions: dict[str, str] = {}
        plan_task_raw = (request.query_params.get("plan_task") or "").strip()
        if plan_task_raw:
            from apps.study_plans.models import StudyPlanItem

            try:
                task_uuid = UUID(plan_task_raw)
            except ValueError as error:
                raise NotFound("Question batch is unavailable.") from error
            task = (
                StudyPlanItem.objects.filter(
                    pk=task_uuid,
                    user=user,
                    content_version_id=sheet.published_version_id,
                    activity=StudyPlanItem.Activity.QUESTIONS,
                    status__in=(
                        StudyPlanItem.Status.PLANNED,
                        StudyPlanItem.Status.IN_PROGRESS,
                        StudyPlanItem.Status.COMPLETED,
                    ),
                )
                .select_related("pool_item")
                .first()
            )
            if task is None or not task.question_ids:
                raise NotFound("Question batch is unavailable.")
            try:
                ordered_ids = [UUID(str(value)) for value in task.question_ids]
            except ValueError as error:
                raise NotFound("Question batch is unavailable.") from error
            source = task.question_source
            if task.pool_item is not None:
                pinned_versions = task.pool_item.question_version_ids

        qs = _sheet_questions(sheet, "" if plan_task_raw else source)
        if plan_task_raw and source:
            qs = qs.filter(published_version__source_kind=source)
        raw_qids = (request.query_params.get("question_ids") or "").strip()
        if raw_qids and not ordered_ids:
            for part in raw_qids.split(",")[:100]:
                token = part.strip()
                if not token:
                    continue
                try:
                    ordered_ids.append(UUID(token))
                except ValueError:
                    continue

        if ordered_ids:
            qs = qs.filter(id__in=ordered_ids)

        questions = [question for question in qs if question.published_version is not None]
        if plan_task_raw and len(questions) != len(ordered_ids):
            raise NotFound("Question batch is unavailable.")
        if pinned_versions and pinned_versions != {
            str(question.pk): str(question.published_version_id) for question in questions
        }:
            raise NotFound("Question batch is unavailable.")
        if ordered_ids:
            order_pos = {qid: idx for idx, qid in enumerate(ordered_ids)}
            questions.sort(key=lambda q: order_pos.get(q.id, len(ordered_ids)))
        answers = {
            answer.question_id: answer
            for answer in QuestionAnswer.objects.filter(user=user, question__in=questions)
            .select_related("version")
            .prefetch_related("version__options")
        }
        results = [_student_question(question, answers.get(question.id)) for question in questions]
        version = cast(LearningObjectVersion, sheet.current_version)
        return Response(
            {
                "sheet": {
                    "id": str(sheet.id),
                    "title": version.title,
                    "material_slug": subject.material_slug,
                    "subject_title": subject.title,
                },
                "count": len(results),
                "answered": len(answers),
                "results": results,
            }
        )


class CatalogSheetQuestionAnswerView(APIView):
    """Grade one answer, once, and award its XP on the server.

    Repeating the request is safe by construction: the recorded answer is
    returned with ``created`` false and no second award is made.
    """

    def post(self, request: Request, sheet_id: UUID, question_id: UUID) -> Response:
        from django.utils import timezone as dj_timezone

        from apps.entitlements.free_access_policy import (
            record_free_access_event,
            require_sheet_access,
        )
        from apps.entitlements.models import FreeAccessEvent

        user = _user(request)
        sheet, subject = _owned_question_sheet(user, sheet_id)
        question = get_object_or_404(
            _sheet_questions(sheet).select_related(
                "published_version__academic_node",
                "published_version__source_learning_object__published_version",
            ),
            id=question_id,
        )
        is_exam = (
            question.published_version is not None
            and question.published_version.source_kind == "exam"
        )
        decision = require_sheet_access(
            user=user,
            learning_object=sheet,
            action="past_years" if is_exam else "questions",
            subject=subject,
            skip_scope_check=True,
        )
        raw = request.data.get("choice_ids") if isinstance(request.data, dict) else None
        if not isinstance(raw, list) or not raw:
            raise AnswerInvalid("Choose an answer.")
        try:
            choice_ids = [UUID(str(item)) for item in raw]
        except ValueError as error:
            raise AnswerInvalid("That choice does not belong to this question.") from error
        try:
            answer, created = answer_question(user=user, question=question, choice_ids=choice_ids)
        except AnswerRejected as error:
            raise AnswerInvalid(str(error)) from error
        if decision.is_free_preview and created:
            record_free_access_event(
                event_type=FreeAccessEvent.EventType.QUESTION_ANSWERED,
                user=user,
                subject=subject,
                learning_object=sheet,
                dedupe_key=f"q:{user.id}:{question.id}:{dj_timezone.now().strftime('%Y%m%d')}",
                metadata={
                    "source_kind": question.published_version.source_kind
                    if question.published_version
                    else ""
                },
            )
        balance = XpBalance.objects.filter(user=user).first()
        return Response(
            {
                "question_id": str(question.id),
                "created": created,
                "answer": _answer_payload(answer),
                "xp_total": balance.total_points if balance is not None else 0,
            },
            status=status.HTTP_201_CREATED if created else status.HTTP_200_OK,
        )


class CatalogSheetQuestionRetryView(APIView):
    """Grade another try at an answered question; a wrong one counts as a repeat mistake.

    The first correct retry can award reduced XP. ``retry_key`` makes
    a resent request count once.
    """

    def post(self, request: Request, sheet_id: UUID, question_id: UUID) -> Response:
        from apps.entitlements.free_access_policy import require_sheet_access

        user = _user(request)
        sheet, subject = _owned_question_sheet(user, sheet_id)
        question = get_object_or_404(
            _sheet_questions(sheet).select_related(
                "published_version__academic_node",
                "published_version__source_learning_object__published_version",
            ),
            id=question_id,
        )
        is_exam = (
            question.published_version is not None
            and question.published_version.source_kind == "exam"
        )
        require_sheet_access(
            user=user,
            learning_object=sheet,
            action="past_years" if is_exam else "questions",
            subject=subject,
            skip_scope_check=True,
        )
        data = request.data if isinstance(request.data, dict) else {}
        raw = data.get("choice_ids")
        if not isinstance(raw, list) or not raw:
            raise AnswerInvalid("Choose an answer.")
        try:
            choice_ids = [UUID(str(item)) for item in raw]
        except ValueError as error:
            raise AnswerInvalid("That choice does not belong to this question.") from error
        try:
            retry_key = UUID(str(data.get("retry_key", "")))
        except ValueError as error:
            raise AnswerInvalid("A retry key is required.") from error
        try:
            is_correct, correct, mistakes, points = retry_question(
                user=user, question=question, choice_ids=choice_ids, retry_key=retry_key
            )
        except AnswerRejected as error:
            raise AnswerInvalid(str(error)) from error
        return Response(
            {
                "question_id": str(question.id),
                "is_correct": is_correct,
                "correct_choice_ids": sorted(str(choice_id) for choice_id in correct),
                "mistake_count": mistakes,
                "xp_awarded": points,
            }
        )


class RecentCatalogWorkspacesView(APIView):
    """Only metadata for this reader's recent, still-accessible catalog sources."""

    def get(self, request: Request) -> Response:
        user = _user(request)
        candidates = (
            CatalogWorkspaceSnapshot.objects.filter(
                user=user, revision__gt=0, document__is_active=True
            )
            .select_related("document")
            .only("id", "updated_at", "state", "document__material_slug", "document__sheet_slug")
            .order_by("-updated_at", "id")[:12]
        )
        results = []
        for snapshot in candidates:
            try:
                document, _ = _catalog_document(
                    user=user,
                    material_slug=snapshot.document.material_slug,
                    sheet_slug=snapshot.document.sheet_slug,
                )
            except (PermissionDenied, NotFound, CatalogFileUnavailable):
                continue
            # Only the saved PDF position leaves the workspace, never notes or
            # annotations. Virtual pages do not count toward PDF progress.
            view = snapshot.state.get("view", {}) if isinstance(snapshot.state, dict) else {}
            page = view.get("page") if isinstance(view, dict) else None
            page = page if type(page) is int and page > 0 else None
            page_count = (
                document.version.page_count
                if document.edition == UNIVERSITY
                else document.managed_file.pdf_page_count
            )
            results.append(
                {
                    "material_slug": document.material_slug,
                    "material_title": document.version.academic_node.title,
                    "sheet_slug": document.sheet_slug,
                    "sheet_title": document.version.title,
                    "edition": document.edition,
                    "document_version_id": str(document.version_id),
                    "current_page": min(page, page_count) if page and page_count else page,
                    "page_count": page_count,
                    "updated_at": snapshot.updated_at.isoformat(),
                }
            )
            if len(results) == 4:
                break
        return Response({"results": results})


class CatalogWorkspaceView(APIView):
    def get(self, request: Request, document_id: UUID) -> Response:
        user = _user(request)
        document = _catalog_document_by_id(user=user, document_id=document_id)
        # The revision of this edition's own collection: a Lock-in reader must
        # not be told the University document changed, or the other way round.
        collection_revision = annotation_collection_revision(
            user_id=user.id,
            document_id=annotation_document_id(
                learning_object_id=document.version.learning_object_id,
                edition=document.edition,
                view=STUDY,
            ),
        )
        if request.query_params.get("probe") == "1":
            workspace_revision = (
                CatalogWorkspaceSnapshot.objects.filter(user=user, document=document)
                .values_list("revision", flat=True)
                .first()
                or 0
            )
            return Response(
                {
                    "revision": workspace_revision,
                    "collection_revision": collection_revision,
                    "document_version_id": str(document.version_id),
                    "checksum_sha256": document.managed_file.checksum_sha256,
                }
            )
        workspace, _ = CatalogWorkspaceSnapshot.objects.get_or_create(user=user, document=document)
        return Response(
            {
                "revision": workspace.revision,
                "collection_revision": collection_revision,
                "document_version_id": str(document.version_id),
                "checksum_sha256": document.managed_file.checksum_sha256,
                "state": workspace.state,
            }
        )

    def patch(self, request: Request, document_id: UUID) -> Response:
        user = _user(request)
        document = _catalog_document_by_id(user=user, document_id=document_id)
        expected = request.data.get("expected_revision")
        key = request.data.get("idempotency_key")
        state = request.data.get("state")
        if (
            not isinstance(expected, int)
            or expected < 0
            or not isinstance(key, str)
            or not isinstance(state, dict)
        ):
            raise ContentRejected("A revision, idempotency key, and workspace state are required.")
        try:
            key_uuid = UUID(key)
        except ValueError as error:
            raise ContentRejected("The idempotency key is invalid.") from error
        encoded = json.dumps(
            {"expected": expected, "state": state}, sort_keys=True, separators=(",", ":")
        ).encode()
        digest = hashlib.sha256(encoded).hexdigest()
        with transaction.atomic():
            workspace, _ = CatalogWorkspaceSnapshot.objects.select_for_update().get_or_create(
                user=user, document=document
            )
            receipt = CatalogWorkspaceReceipt.objects.filter(
                workspace=workspace, idempotency_key=key_uuid
            ).first()
            if receipt:
                if receipt.request_digest != digest:
                    raise ContentRejected("The idempotency key was reused for another request.")
                return Response({**receipt.response_payload, "replayed": True})
            if workspace.revision != expected:
                raise CatalogWorkspaceConflict()
            workspace.state = state
            workspace.revision += 1
            workspace.save(update_fields=("state", "revision", "updated_at"))
            payload = {"revision": workspace.revision, "state": workspace.state, "replayed": False}
            CatalogWorkspaceReceipt.objects.create(
                workspace=workspace,
                idempotency_key=key_uuid,
                request_digest=digest,
                response_payload=payload,
            )
            raw_page = state.get("page") if isinstance(state, dict) else None
            if raw_page is None and isinstance(state, dict):
                raw_page = state.get("currentPage")
            if (
                document.version_id is not None
                and isinstance(raw_page, int)
                and not isinstance(raw_page, bool)
                and raw_page >= 1
            ):
                from apps.intelligence.backfill import build_reading_progress_event_kwargs
                from apps.intelligence.events import emit_learning_event
                from apps.intelligence.flags import is_flag_enabled

                if is_flag_enabled("intelligence_core"):
                    reading_mode = bool(
                        state.get("readingMode")
                        or state.get("reading_mode")
                        or state.get("mode") == "reading"
                    )
                    emit_learning_event(
                        **build_reading_progress_event_kwargs(
                            user=user,
                            document_version_id=document.version_id,
                            page=raw_page,
                            reading_mode=reading_mode,
                        )
                    )
        # The reader is demonstrably still on this document. Carrying that onto
        # its Focus session is what lets a sitting be measured if the reader
        # never closes the tab, and it is the only continuous evidence of
        # reading the server receives.
        touch_reading_session(user=user, document_version_id=document.version_id)
        return Response(payload)


def _catalog_document_by_id(*, user: User, document_id: UUID) -> CatalogDocument:
    try:
        document = CatalogDocument.objects.get(id=document_id)
    except CatalogDocument.DoesNotExist as error:
        raise NotFound("Catalog document not found.") from error
    resolved, _ = _catalog_document(
        user=user, material_slug=document.material_slug, sheet_slug=document.sheet_slug
    )
    return resolved


def _write_input(*, actor: User, data: dict[str, Any]) -> LearningObjectInput:
    node = get_object_or_404(EducationNode, id=data["academic_node_id"])
    file_id = data.get("primary_file_id")
    primary_file = get_object_or_404(ManagedFile, id=file_id) if file_id is not None else None
    return LearningObjectInput(
        academic_node=node,
        content_type=str(data["content_type"]),
        title=str(data["title"]),
        summary=str(data.get("summary", "")),
        language=str(data.get("language", "en")),
        allow_download=bool(data.get("allow_download", False)),
        metadata=dict(data.get("metadata", {})),
        available_from=data.get("available_from"),
        available_until=data.get("available_until"),
        primary_file=primary_file,
        position=int(data.get("position", 0)),
    )


def _public_context(*, user: User, learning_objects: list[LearningObject]) -> dict[str, object]:
    from apps.progress.models import Bookmark, LearningProgress

    ids = [item.id for item in learning_objects]
    bookmarked_ids = set(
        Bookmark.objects.filter(user=user, learning_object_id__in=ids).values_list(
            "learning_object_id", flat=True
        )
    )
    progress_by_content = {
        progress.learning_object_id: progress
        for progress in LearningProgress.objects.filter(user=user, learning_object_id__in=ids)
    }
    return {"bookmarked_ids": bookmarked_ids, "progress_by_content": progress_by_content}


class PublicLearningObjectListView(ListAPIView[LearningObject]):
    serializer_class = PublicLearningObjectSerializer

    def get_queryset(self):  # type: ignore[no-untyped-def]
        raw_node = self.request.query_params.get("node")
        node_id = None
        if raw_node:
            try:
                node_id = UUID(raw_node)
            except ValueError as error:
                raise NotFound("Education node not found.") from error
        content_type = self.request.query_params.get("content_type") or None
        # Querying another cohort's node must not expose sheet titles, files or
        # question-bearing metadata.  File delivery has its own gate, but the
        # catalogue itself is an access surface too.
        user = _user(self.request)
        candidates = published_learning_objects(node_id=node_id, content_type=content_type)
        scope_q = viewable_academic_node_q(user=user)
        if scope_q is None:
            return candidates
        return candidates.filter(scope_q)

    def get_serializer_context(self) -> dict[str, object]:
        context = super().get_serializer_context()
        page_items = list(getattr(self, "_phase4_page_items", []))
        if page_items:
            context.update(_public_context(user=_user(self.request), learning_objects=page_items))
        return context

    def paginate_queryset(self, queryset):  # type: ignore[no-untyped-def]
        page = super().paginate_queryset(queryset)
        self._phase4_page_items = page or []
        return page


class PublicLearningObjectDetailView(APIView):
    def get(self, request: Request, learning_object_id: UUID) -> Response:
        try:
            learning_object = published_learning_object(learning_object_id=learning_object_id)
        except LearningObject.DoesNotExist as error:
            raise NotFound("Learning content not found.") from error
        if not can_view_learning_object(user=_user(request), learning_object=learning_object):
            raise PermissionDenied("You do not have access to this learning content.")
        context = _public_context(user=_user(request), learning_objects=[learning_object])
        return Response(PublicLearningObjectSerializer(learning_object, context=context).data)


class ManagementLearningObjectListView(ListAPIView[LearningObject]):
    permission_classes = [IsCreatorOrAdministrator]
    serializer_class = ManagementLearningObjectSerializer

    def get_queryset(self):  # type: ignore[no-untyped-def]
        queryset = manageable_learning_objects(user=_user(self.request))
        workflow_status = self.request.query_params.get("status")
        if workflow_status:
            queryset = queryset.filter(workflow_status=workflow_status)
        return queryset

    def post(self, request: Request) -> Response:
        serializer = LearningObjectWriteSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        try:
            learning_object = create_learning_object(
                actor=_user(request),
                data=_write_input(actor=_user(request), data=serializer.validated_data),
            )
        except ContentRuleError as error:
            raise _rule_error(error) from error
        return Response(
            ManagementLearningObjectSerializer(learning_object).data,
            status=status.HTTP_201_CREATED,
        )


class ManagementLearningObjectDetailView(APIView):
    permission_classes = [IsCreatorOrAdministrator]

    def get(self, request: Request, learning_object_id: UUID) -> Response:
        learning_object = get_object_or_404(
            manageable_learning_objects(user=_user(request)), id=learning_object_id
        )
        return Response(ManagementLearningObjectSerializer(learning_object).data)

    def patch(self, request: Request, learning_object_id: UUID) -> Response:
        serializer = LearningObjectUpdateSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = dict(serializer.validated_data)
        expected_revision = int(data.pop("expected_revision"))
        try:
            learning_object = revise_learning_object(
                actor=_user(request),
                learning_object_id=learning_object_id,
                expected_revision=expected_revision,
                data=_write_input(actor=_user(request), data=data),
            )
        except ContentConflictError as error:
            raise ContentConflict() from error
        except ContentRuleError as error:
            raise _rule_error(error) from error
        return Response(ManagementLearningObjectSerializer(learning_object).data)


class _RevisionActionView(APIView):
    permission_classes = [IsCreatorOrAdministrator]
    service_action = staticmethod(submit_for_review)

    def post(self, request: Request, learning_object_id: UUID) -> Response:
        serializer = RevisionActionSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        try:
            learning_object = self.service_action(
                actor=_user(request),
                learning_object_id=learning_object_id,
                expected_revision=int(serializer.validated_data["expected_revision"]),
            )
        except ContentConflictError as error:
            raise ContentConflict() from error
        except ContentRuleError as error:
            raise _rule_error(error) from error
        return Response(ManagementLearningObjectSerializer(learning_object).data)


class SubmitLearningObjectView(_RevisionActionView):
    service_action = staticmethod(submit_for_review)


class PublishLearningObjectView(_RevisionActionView):
    service_action = staticmethod(publish_catalog_learning_object)


class ArchiveLearningObjectView(_RevisionActionView):
    service_action = staticmethod(archive_catalog_learning_object)


class RejectLearningObjectView(APIView):
    permission_classes = [IsCreatorOrAdministrator]

    def post(self, request: Request, learning_object_id: UUID) -> Response:
        serializer = RejectActionSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        try:
            learning_object = reject_learning_object(
                actor=_user(request),
                learning_object_id=learning_object_id,
                expected_revision=int(serializer.validated_data["expected_revision"]),
                review_note=str(serializer.validated_data["review_note"]),
            )
        except ContentConflictError as error:
            raise ContentConflict() from error
        except ContentRuleError as error:
            raise _rule_error(error) from error
        return Response(ManagementLearningObjectSerializer(learning_object).data)


class TransferLearningObjectView(APIView):
    permission_classes = [IsCreatorOrAdministrator]

    def post(self, request: Request, learning_object_id: UUID) -> Response:
        serializer = TransferActionSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        try:
            learning_object = transfer_learning_object(
                actor=_user(request),
                learning_object_id=learning_object_id,
                new_owner=get_object_or_404(User, id=serializer.validated_data["owner_id"]),
                expected_revision=int(serializer.validated_data["expected_revision"]),
            )
        except ContentConflictError as error:
            raise ContentConflict() from error
        except ContentRuleError as error:
            raise _rule_error(error) from error
        return Response(ManagementLearningObjectSerializer(learning_object).data)
