"""Planner adapters owned by Focus; no question bodies cross this boundary."""

from typing import Any
from uuid import UUID

from django.db.models import prefetch_related_objects

from apps.accounts.models import User
from apps.content.editions import PRIMARY_ROLE_BY_EDITION
from apps.content.models import ActiveStudyQuestionContent, LearningObject

from .models import ActiveStudyAttempt, ActiveStudyRun


def source_anchor(sheet: Any, edition: str) -> dict[str, str]:
    version = sheet.published_version
    if version is None:
        return {}
    asset = next(
        (asset for asset in version.assets.all() if asset.role == PRIMARY_ROLE_BY_EDITION[edition]),
        None,
    )
    return (
        {"study_source_version": str(version.pk), "study_source_file": str(asset.managed_file_id)}
        if asset
        else {}
    )


def checkpoint_targets(
    *,
    user: User,
    sheet_ids: list[UUID],
    edition: str,
    difficulty: str,
    page_bank_only: bool = False,
) -> dict[str, list[dict[str, Any]]]:
    from apps.content.models import ActiveStudyQuestionContent, LearningObject
    from apps.content.policies import is_version_available, viewable_academic_node_q

    from .managed_active_study import ManagedActiveStudyRuleError, _content

    if not sheet_ids:
        return {}
    sheets_qs = (
        LearningObject.objects.filter(
            id__in=sheet_ids,
            archived_at__isnull=True,
            published_version__isnull=False,
            published_version__academic_node__is_discoverable=True,
        )
        .select_related("published_version__academic_node", "current_version")
        .prefetch_related("active_study_settings_set", "published_version__assets__managed_file")
    )
    scope_q = viewable_academic_node_q(user=user)
    if scope_q is not None:
        sheets_qs = sheets_qs.filter(scope_q)
    sheets_by_id = {
        sheet.id: sheet
        for sheet in sheets_qs
        if sheet.published_version is not None and is_version_available(sheet.published_version)
    }
    if not sheets_by_id:
        return {}
    contents_by_sheet = {
        row.sheet_id: row
        for row in ActiveStudyQuestionContent.objects.filter(
            sheet_id__in=list(sheets_by_id.keys()), difficulty=difficulty
        ).only(
            "id",
            "sheet_id",
            "difficulty",
            "revision",
            "updated_at",
            "plan_signature",
            "source_version_id",
        )
    }

    result: dict[str, list[dict[str, Any]]] = {}
    for sheet_id in sheet_ids:
        sheet = sheets_by_id.get(sheet_id)
        preloaded_content = contents_by_sheet.get(sheet_id)
        if sheet is None or preloaded_content is None:
            continue
        try:
            content, plan = _content(
                sheet=sheet,
                difficulty=difficulty,
                edition=edition,
                content=preloaded_content,
                use_cached_validation=True,
            )
        except ManagedActiveStudyRuleError:
            continue
        if page_bank_only and "pages" not in content.payload:
            continue
        result[str(sheet_id)] = _checkpoint_parts(sheet, content, plan, edition)
    return result


def published_checkpoint_targets(
    *, sheets: list[LearningObject], edition: str
) -> dict[UUID, list[dict[str, Any]]]:
    """Resolve medium page-bank checkpoints for sheets already scoped by Content."""
    from .managed_active_study import ManagedActiveStudyRuleError, _content

    candidates = {sheet.pk: sheet for sheet in sheets if sheet.active_study_page_bank_enabled}
    if not candidates:
        return {}
    prefetch_related_objects(list(candidates.values()), "active_study_settings_set")
    result = {}
    for bank in ActiveStudyQuestionContent.objects.filter(
        sheet_id__in=candidates, difficulty="medium"
    ).iterator(chunk_size=50):
        if "pages" not in bank.payload:
            continue
        sheet = candidates[bank.sheet_id]
        try:
            _, plan = _content(sheet=sheet, difficulty="medium", edition=edition, content=bank)
        except ManagedActiveStudyRuleError:
            continue
        result[sheet.pk] = _checkpoint_parts(sheet, bank, plan, edition)
    return result


def _checkpoint_parts(
    sheet: LearningObject, content: ActiveStudyQuestionContent, plan: dict[str, Any], edition: str
) -> list[dict[str, Any]]:
    anchor = source_anchor(sheet, edition)
    return [
        {
            **part,
            "bank_revision": content.revision,
            "question_count": plan.get("questions_per_checkpoint", 15),
            **anchor,
        }
        for part in plan["page_ranges"]
    ]


def scoring_anchor(run: ActiveStudyRun, attempt: ActiveStudyAttempt) -> dict[str, Any]:
    if run.sheet_id is None:
        return {}
    anchor = source_anchor(run.sheet, run.edition)
    if not anchor or any(run.planning_source.get(key) != value for key, value in anchor.items()):
        return {}
    part = next(
        (
            part
            for part in run.plan_signature.get("page_ranges", [])
            if part["part"] == attempt.part_number
        ),
        None,
    )
    return {
        **anchor,
        "edition": run.edition,
        "difficulty": run.difficulty,
        "bank_revision": run.planning_source.get("bank_revision"),
        "page_start": part["start_page"] if part else None,
        "page_end": part["end_page"] if part else None,
    }


def scored_checkpoints(*, user: User, version_ids: list[str]) -> list[dict[str, Any]]:
    rows = (
        ActiveStudyAttempt.objects.filter(
            run__pilot_route__isnull=True,
            run__user=user,
            run__pilot_route__isnull=True,
            submitted_at__isnull=False,
            kind="checkpoint",
            source_evidence__study_source_version__in=version_ids,
        )
        .only("source_evidence", "score", "total", "passed", "number", "submitted_at")
        .order_by("-submitted_at", "id")[:10000]
    )
    return [
        {
            **row.source_evidence,
            "score": row.score,
            "total": row.total,
            "passed": row.passed,
            "first_attempt": row.number == 1,
            "submitted_at": row.submitted_at.isoformat() if row.submitted_at else None,
        }
        for row in rows.iterator(chunk_size=500)
    ]
