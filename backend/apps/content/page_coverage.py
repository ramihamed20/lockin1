"""Read-only per-page inventory. Counts do not certify scientific correctness."""

from collections import Counter
from typing import Any, cast
from uuid import UUID

from django.db.models import Count
from rest_framework import serializers
from rest_framework.exceptions import NotFound
from rest_framework.request import Request
from rest_framework.response import Response

from apps.questions.models import Question
from platform_core.api.serializers import StrictSerializer

from .active_study_readiness import effective_settings, readiness_payload
from .admin_views import _ContentPermissionView
from .edition_documents import edition_asset, edition_page_count
from .editions import EDITIONS, UNIVERSITY
from .models import (
    ActiveStudyQuestionContent,
    LearningObject,
    SheetPageTranslation,
    StudyAssistanceIdea,
)

DIFFICULTIES = ("easy", "medium", "hard")


class CoverageQuery(StrictSerializer):
    batch = serializers.IntegerField(min_value=1, required=False)
    gaps = serializers.BooleanField(default=False)
    edition = serializers.ChoiceField(choices=EDITIONS, default=UNIVERSITY)


def page_inventory(
    sheet: LearningObject, edition: str, *, batch: int | None = None, gaps: bool = False
) -> dict[str, Any]:
    version = sheet.published_version or sheet.current_version
    if version is None:
        raise NotFound("Sheet version not found.")
    asset, _ = edition_asset(version=version, edition=edition)
    result: dict[str, Any] = {
        "edition": edition,
        "version_id": str(version.id),
        "published_scope": sheet.published_version_id == version.id,
        "different_draft": sheet.current_version_id != version.id,
        "page_count": None,
        "pages": [],
    }
    if asset is None:
        return {**result, "available": False, "reason": "missing_pdf"}
    count = edition_page_count(version=version, asset=asset, edition=edition, view="study")
    if count is None or not 1 <= count <= 10000:
        return {**result, "available": False, "reason": "unknown_page_count"}
    file = asset.managed_file
    if file.pdf_page_count is not None and file.pdf_page_count != count:
        return {**result, "available": False, "reason": "page_count_conflict"}
    result.update(available=True, page_count=count, file_id=str(file.id))

    settings = effective_settings(sheet=sheet, edition=edition)
    start, end = settings.excluded_start_pages, settings.excluded_end_pages
    exclusions_valid = start >= 0 and end >= 0 and start + end < count
    eligible = set(range(start + 1, count - end + 1)) if exclusions_valid else set()
    runtime = readiness_payload(sheet=sheet, edition=edition)
    statuses = {
        str(row["difficulty"]): cast(dict[str, Any], row["readiness"])
        for row in cast(list[dict[str, Any]], runtime["difficulties"])
    }

    banks = {b.difficulty: b for b in ActiveStudyQuestionContent.objects.filter(sheet=sheet)}
    page_counts: dict[str, Counter[int]] = {}
    bank_status: dict[str, Any] = {}
    for difficulty in DIFFICULTIES:
        bank = banks.get(difficulty)
        status = statuses.get(difficulty, {})
        entry: dict[str, Any] = {
            "status": status.get("status", "not_configured"),
            "reason": status.get("reason", ""),
            "checkpoint_total": bank.checkpoint_question_count if bank else 0,
            "final_total": bank.final_exam_question_count if bank else 0,
            "page_mapping": "missing_bank",
        }
        if bank is not None:
            entry["page_mapping"] = "legacy_parts"
            if isinstance(bank.payload, dict) and isinstance(bank.payload.get("pages"), list):
                entry["page_mapping"] = "unverified_source"
                if edition != UNIVERSITY:
                    entry["page_mapping"] = "shared_university_bank"
                elif bank.source_version is not None:
                    original, _ = edition_asset(version=bank.source_version, edition=UNIVERSITY)
                    if original is not None and original.managed_file_id == file.id:
                        pages: Counter[int] = Counter()
                        invalid = 0
                        for row in bank.payload["pages"]:
                            if not isinstance(row, dict):
                                invalid += 1
                                continue
                            page, questions = row.get("page"), row.get("questions")
                            if (
                                type(page) is not int
                                or not 1 <= page <= count
                                or not isinstance(questions, list)
                            ):
                                invalid += 1
                                continue
                            pages[page] += len(questions)
                        page_counts[difficulty] = pages
                        entry.update(page_mapping="matched_file", invalid_page_rows=invalid)
        bank_status[difficulty] = entry

    companion = StudyAssistanceIdea.objects.filter(
        source_version=version, edition=edition, view="study"
    )
    published = companion.filter(is_published=True)
    companion_pages = dict(
        published.filter(page__range=(1, count))
        .order_by()
        .values_list("page")
        .annotate(n=Count("id"))
    )
    translation = set(
        SheetPageTranslation.objects.filter(
            managed_file=file, checksum=file.checksum_sha256, page__range=(1, count)
        )
        .exclude(translated_text="")
        .values_list("page", flat=True)
    )
    normal = Question.objects.filter(
        published_version__source_learning_object=sheet, retired_at__isnull=True
    )
    normal_counts: dict[int, Counter[str]] = {}
    if edition == UNIVERSITY:
        for page, difficulty, n in (
            normal.filter(published_version__source_page__range=(1, count))
            .order_by()
            .values_list("published_version__source_page", "published_version__difficulty")
            .annotate(n=Count("id"))
        ):
            normal_counts.setdefault(page, Counter())[difficulty] = n
    page_numbers = [
        page
        for page in range(1, count + 1)
        if not gaps
        or (
            page in eligible
            and (
                not companion_pages.get(page)
                or page not in translation
                or any(not pages.get(page) for pages in page_counts.values())
            )
        )
    ]
    matches = len(page_numbers)
    if batch is not None:
        batch = min(batch, max(1, (matches + 49) // 50))
        page_numbers = page_numbers[(batch - 1) * 50 : batch * 50]
    rows: list[dict[str, Any]] = []
    for page in page_numbers:
        active = {
            key: page_counts[key][page] if key in page_counts else None for key in DIFFICULTIES
        }
        rows.append(
            {
                "page": page,
                "eligible": page in eligible,
                "active_study": active,
                "published_companion": companion_pages.get(page, 0),
                "translated": page in translation,
                "published_question_page_claims": (
                    {key: normal_counts.get(page, Counter())[key] for key in DIFFICULTIES}
                    if edition == UNIVERSITY
                    else None
                ),
            }
        )
    result.update(
        pages=rows,
        matching_pages=matches,
        batch=batch,
        bank_status=bank_status,
        active_study_enabled=settings.enabled,
        exclusions_configured=settings.configured,
        exclusions_valid=exclusions_valid,
        excluded_start_pages=start,
        excluded_end_pages=end,
        eligible_pages=len(eligible),
        published_companion_total=published.count(),
        companion_drafts=companion.filter(is_published=False).count(),
        general_companion_cards=published.filter(page__isnull=True).count(),
        out_of_range_companion_cards=published.filter(page__isnull=False)
        .exclude(page__range=(1, count))
        .count(),
        published_question_total=normal.count(),
        normal_question_links_unverified=True,
        coverage={
            "companion": len(eligible.intersection(companion_pages)),
            "translation": len(eligible & translation),
            "active_study": {
                key: sum(n > 0 and page in eligible for page, n in page_counts[key].items())
                if key in page_counts
                else None
                for key in DIFFICULTIES
            },
        },
    )
    return result


class AdminPageCoverageView(_ContentPermissionView):
    def get(self, request: Request, sheet_id: UUID) -> Response:
        query = CoverageQuery(data=request.query_params)
        query.is_valid(raise_exception=True)
        sheet = (
            LearningObject.objects.select_related("published_version", "current_version")
            .filter(id=sheet_id, current_version__content_type="pdf")
            .first()
        )
        if sheet is None:
            raise NotFound("Sheet not found.")
        response = Response(page_inventory(sheet, **query.validated_data))
        response["Cache-Control"] = "private, no-store"
        return response
