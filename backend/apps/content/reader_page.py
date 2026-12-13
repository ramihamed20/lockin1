"""Resolve the exact published page opened by a catalog reader."""

from dataclasses import dataclass
from functools import lru_cache
from uuid import UUID

from django.conf import settings
from django.db.models import F, Q
from rest_framework.exceptions import NotFound, ValidationError

from apps.accounts.models import User
from apps.education.models import EducationNode
from apps.education.policies import ancestor_paths
from apps.entitlements.free_access_policy import subject_for_learning_object
from apps.files.models import ManagedFile
from apps.files.services import managed_file_delivery_ready

from .edition_documents import edition_asset
from .editions import STUDY, SUMMARY, UNIVERSITY, annotation_document_id
from .models import CatalogDocument, CatalogSubject, LearningObjectAsset, SheetPageTranslation
from .sheet_translation_batch import extract_pdf_page_text
from .views import CatalogFileUnavailable, _catalog_document_by_id

MAX_PAGE_TEXT = 12_000


@dataclass(frozen=True)
class ReaderPage:
    document: CatalogDocument
    file: ManagedFile
    edition: str
    view: str
    page: int
    subject: str

    def is_current(self) -> bool:
        return CatalogDocument.objects.filter(
            pk=self.document.pk,
            is_active=True,
            version_id=self.document.version_id,
            version__learning_object__published_version_id=F("version_id"),
        ).exists()

    def provider_use_allowed(self) -> bool:
        if self.file.checksum_sha256.lower() not in settings.STARMO_APPROVED_PDF_CHECKSUMS:
            return False
        # A shared file inherits restrictions from any published reference.
        return not LearningObjectAsset.objects.filter(
            managed_file=self.file,
            version__learning_object__published_version_id=F("version_id"),
            version__learning_object__block_file_export=True,
        ).exists()

    def text(self) -> tuple[str, bool]:
        source_text = (
            SheetPageTranslation.objects.filter(
                managed_file=self.file, checksum=self.file.checksum_sha256, page=self.page
            )
            .exclude(source_text="")
            .values_list("source_text", flat=True)
            .first()
            or ""
        ).strip()
        if not source_text:
            return _cached_pdf_text(
                self.file, self.file.checksum_sha256, self.document.version_id, self.page
            )
        return source_text[:MAX_PAGE_TEXT], len(source_text) > MAX_PAGE_TEXT


@lru_cache(maxsize=128)
def _cached_pdf_text(
    file: ManagedFile, checksum: str, version_id: UUID, page: int
) -> tuple[str, bool]:
    # The checksum and publication version make stale cache entries unreachable.
    text = extract_pdf_page_text(file, page=page)
    return text[:MAX_PAGE_TEXT], len(text) > MAX_PAGE_TEXT


def resolve_reader_page(
    *,
    user: User,
    document_id: UUID,
    version_id: UUID,
    file_id: UUID,
    edition: str,
    view: str,
    page: int,
) -> ReaderPage:
    candidates = CatalogDocument.objects.filter(is_active=True, edition=edition)
    # Accept the catalog alias or the logical sheet ID. Summary reader IDs are
    # derived from the published sheet and checked against the resolved asset.
    if view == SUMMARY:
        candidate = candidates.filter(version_id=version_id).values_list("id", flat=True).first()
    else:
        candidate = (
            candidates.filter(version_id=version_id)
            .filter(Q(id=document_id) | Q(version__learning_object_id=document_id))
            .values_list("id", flat=True)
            .first()
        )
    if candidate is None:
        raise NotFound("This published document has changed or is unavailable.")

    document = _catalog_document_by_id(user=user, document_id=candidate)
    if document.version_id != version_id or document.edition != edition:
        raise NotFound("This published document has changed or is unavailable.")
    file, owning_edition = document.managed_file, edition
    accepted_ids = {document.id, document.version.learning_object_id}
    if view == SUMMARY:
        asset, owning_edition = edition_asset(version=document.version, edition=edition, view=view)
        if asset is None:
            raise NotFound("This sheet has no summary.")
        file = asset.managed_file
        accepted_ids.add(
            annotation_document_id(
                learning_object_id=document.version.learning_object_id,
                edition=owning_edition,
                view=view,
            )
        )
    if document_id not in accepted_ids or file.id != file_id:
        raise NotFound("This published document has changed or is unavailable.")
    if (
        file.kind != ManagedFile.Kind.PDF
        or not file.checksum_sha256
        or not managed_file_delivery_ready(file)
    ):
        raise CatalogFileUnavailable()
    page_count = file.pdf_page_count
    if page_count is None and view == STUDY and edition == UNIVERSITY:
        page_count = document.version.page_count
    if not page_count or not 1 <= page <= page_count:
        raise ValidationError({"page": "Page is outside this PDF."})

    node = document.version.academic_node
    subject = subject_for_learning_object(document.version.learning_object)
    subject_title = (
        subject.title
        if isinstance(subject, CatalogSubject)
        else (
            EducationNode.objects.filter(
                path__in=ancestor_paths(node.path), kind=EducationNode.Kind.SUBJECT
            )
            .order_by("-depth")
            .values_list("title", flat=True)
            .first()
        )
    )
    return ReaderPage(document, file, owning_edition, view, page, subject_title or node.title)
