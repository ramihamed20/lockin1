"""Verified source anchors for page-based Active Study mistakes.

The shared bank is authored against the university PDF. Never infer a physical
page in another edition merely from matching page counts or offsets.
"""

import re
from typing import Any
from uuid import UUID

from django.db.models import F
from rest_framework.exceptions import NotFound

from apps.accounts.models import User
from apps.content.edition_documents import edition_asset, edition_page_count
from apps.content.editions import UNIVERSITY
from apps.content.models import ActiveStudyQuestionContent, CatalogDocument
from apps.focus.models import ActiveStudyRun


def active_study_reference(*, run: ActiveStudyRun, question: dict[str, Any]) -> dict[str, Any]:
    match = re.fullmatch(
        r"page:([1-9][0-9]*):question:[1-9][0-9]*", str(question.get("source_key", ""))
    )
    if not match or run.sheet is None or run.sheet.published_version is None:
        return {}
    version = run.sheet.published_version
    revision = run.plan_signature.get("content_revision")
    if revision is None or run.planning_source.get("bank_revision") != revision:
        return {}
    if run.planning_source.get("study_source_version") != str(version.id):
        return {}
    reader_asset, _ = edition_asset(version=version, edition=run.edition)
    if reader_asset is None or run.planning_source.get("study_source_file") != str(
        reader_asset.managed_file_id
    ):
        return {}
    bank = ActiveStudyQuestionContent.objects.filter(
        sheet=run.sheet, difficulty=run.difficulty, revision=revision
    ).first()
    if bank is None or bank.source_version is None:
        return {}
    original, _ = edition_asset(version=bank.source_version, edition=UNIVERSITY)
    source, _ = edition_asset(version=version, edition=UNIVERSITY)
    if original is None or source is None or original.managed_file_id != source.managed_file_id:
        return {}
    page = int(match.group(1))
    count = edition_page_count(version=version, asset=source, edition=UNIVERSITY, view="study")
    if count is None or not 1 <= page <= count or not source.managed_file.checksum_sha256:
        return {}
    return {
        "sheet_id": str(run.sheet_id),
        "version_id": str(version.id),
        "file_id": str(source.managed_file_id),
        "checksum": source.managed_file.checksum_sha256,
        "edition": UNIVERSITY,
        "view": "study",
        "page": page,
        "bank_revision": revision,
    }


def resolve_reference(*, user: User, reference: dict[str, Any]) -> dict[str, Any]:
    from apps.content.views import _catalog_document_by_id

    try:
        sheet_id = UUID(reference["sheet_id"])
        version_id = UUID(reference["version_id"])
        file_id = UUID(reference["file_id"])
        page = reference["page"]
        checksum = reference["checksum"]
        if (
            type(page) is not int
            or page < 1
            or not isinstance(checksum, str)
            or not checksum
            or reference["edition"] != UNIVERSITY
            or reference["view"] != "study"
        ):
            raise ValueError("Invalid source reference")
    except (KeyError, TypeError, ValueError, AttributeError) as error:
        raise NotFound("A verified source page is not available.") from error

    document = CatalogDocument.objects.filter(
        is_active=True,
        edition=UNIVERSITY,
        version_id=version_id,
        version__learning_object_id=sheet_id,
        version__learning_object__published_version_id=F("version_id"),
        managed_file_id=file_id,
    ).first()
    if document is None:
        raise NotFound("The source was updated or is no longer available.")
    document = _catalog_document_by_id(user=user, document_id=document.id)
    if document.version_id != version_id or document.managed_file_id != file_id:
        raise NotFound("The source was updated. Its original page needs reverification.")
    asset, _ = edition_asset(version=document.version, edition=UNIVERSITY)
    if (
        asset is None
        or asset.managed_file_id != file_id
        or asset.managed_file.checksum_sha256 != checksum
    ):
        raise NotFound("The source file changed. Its original page needs reverification.")
    count = edition_page_count(
        version=document.version, asset=asset, edition=UNIVERSITY, view="study"
    )
    if count is None or page > count:
        raise NotFound("The source page is no longer available.")
    return {
        "material_slug": document.material_slug,
        "sheet_slug": document.sheet_slug,
        "page": page,
        "document_version_id": str(document.version_id),
    }
