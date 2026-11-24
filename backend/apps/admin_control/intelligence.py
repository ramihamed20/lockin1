"""Read-only Quality & Learning Intelligence aggregation for Lock-in Admin 3.0.

Computes real curriculum readiness, question difficulty balance, source-link
integrity, duplicate prompt flags, student struggle signals from stored Review
Bank & Mistake events, and ecosystem funnel linkage without any writes or fake
fallbacks.
"""

from __future__ import annotations

from collections import Counter, defaultdict
from datetime import UTC, datetime
from typing import Any

from django.db.models import Count, Q, Sum
from rest_framework.exceptions import PermissionDenied
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.accounts.models import User
from apps.administration.catalog import Capability
from apps.administration.permissions import has_operational_capability
from apps.assessments.models import Attempt
from apps.content.editions import UNIVERSITY
from apps.content.models import (
    ActiveStudyQuestionContent,
    ActiveStudySettings,
    CatalogSubject,
    LearningObject,
    LearningObjectAsset,
    SheetPageTranslation,
    StudyAssistanceIdea,
)
from apps.focus.models import ActiveStudyRun, FocusSession
from apps.progress.models import LearningProgress
from apps.questions.models import Question, QuestionVersion
from apps.review.models import MistakeEvent, ReviewItem, WeeklyRecallSession


def _normalize_prompt(text: str) -> str:
    return " ".join((text or "").strip().lower().split())


def compute_learning_intelligence(subject_filter: str = "") -> dict[str, Any]:
    """Compute bounded, read-only curriculum quality and learning signals."""
    subjects = list(
        CatalogSubject.objects.select_related("source_node", "cohort", "cohort__program")
        .filter(is_active=True, source_node__isnull=False)
        .order_by("cohort__code", "position", "title")
    )
    if subject_filter:
        subjects = [
            s
            for s in subjects
            if str(s.id) == subject_filter or str(s.source_node_id) == subject_filter
        ]

    subject_by_path = [(s.source_node.path, s) for s in subjects if s.source_node is not None]

    sheets_qs = (
        LearningObject.objects.select_related(
            "current_version",
            "published_version",
            "current_version__academic_node",
            "published_version__academic_node",
        )
        .filter(archived_at__isnull=True, current_version__content_type="pdf")
        .order_by("position", "id")
    )
    sheets = list(sheets_qs)

    # Map each sheet to its CatalogSubject by EducationNode path prefix
    sheet_subject: dict[Any, CatalogSubject] = {}
    filtered_sheets: list[LearningObject] = []
    for sheet in sheets:
        version = sheet.published_version or sheet.current_version
        if version is None or version.academic_node is None:
            continue
        node_path = version.academic_node.path
        matched = next((s for path, s in subject_by_path if node_path.startswith(path)), None)
        if subject_filter and matched is None:
            continue
        if matched is not None:
            sheet_subject[sheet.id] = matched
        filtered_sheets.append(sheet)

    sheet_ids = [s.id for s in filtered_sheets]
    version_ids = [
        (s.published_version_id or s.current_version_id)
        for s in filtered_sheets
        if (s.published_version_id or s.current_version_id)
    ]

    # 1. Primary PDF assets (university edition) -> managed_file & page counts
    primary_assets = {
        a.version_id: a.managed_file
        for a in LearningObjectAsset.objects.select_related("managed_file").filter(
            version_id__in=version_ids, role="primary"
        )
    }
    lockin_version_ids = set(
        LearningObjectAsset.objects.filter(
            version_id__in=version_ids, role="lockin_primary"
        ).values_list("version_id", flat=True)
    )
    file_ids = [mf.id for mf in primary_assets.values() if mf is not None]

    # 2. Translations grouped by (managed_file_id, checksum)
    translated_pages_by_file: dict[tuple[Any, str], int] = {
        (row["managed_file_id"], row["checksum"]): row["n"]
        for row in SheetPageTranslation.objects.filter(managed_file_id__in=file_ids)
        .exclude(translated_text="")
        .values("managed_file_id", "checksum")
        .annotate(n=Count("page", distinct=True))
    }

    # 3. Study Companion cards grouped by source_version_id
    companion_stats: dict[Any, dict[str, int]] = defaultdict(
        lambda: {"published_cards": 0, "draft_cards": 0, "covered_pages": 0}
    )
    for row in (
        StudyAssistanceIdea.objects.filter(
            source_version_id__in=version_ids, edition=UNIVERSITY, view="study"
        )
        .values("source_version_id", "is_published")
        .annotate(cards=Count("id"), pages=Count("page", distinct=True))
    ):
        bucket = companion_stats[row["source_version_id"]]
        if row["is_published"]:
            bucket["published_cards"] = row["cards"]
            bucket["covered_pages"] = row["pages"]
        else:
            bucket["draft_cards"] = row["cards"]

    # 4. Active Study settings & difficulty banks
    active_settings = {
        row["sheet_id"]: row["enabled"]
        for row in ActiveStudySettings.objects.filter(
            sheet_id__in=sheet_ids, edition=UNIVERSITY
        ).values("sheet_id", "enabled")
    }
    active_banks: dict[Any, dict[str, int]] = defaultdict(dict)
    for bank_row in ActiveStudyQuestionContent.objects.filter(sheet_id__in=sheet_ids).values(
        "sheet_id", "difficulty", "checkpoint_question_count", "final_exam_question_count"
    ):
        active_banks[bank_row["sheet_id"]][bank_row["difficulty"]] = (
            bank_row["checkpoint_question_count"] + bank_row["final_exam_question_count"]
        )

    # 5. Published & draft Questions + quality checks (difficulty, missing explanation,
    # missing source page, duplicate normalized prompts within a sheet)
    q_filter = Q(retired_at__isnull=True)
    if subject_filter:
        q_filter &= Q(current_version__source_learning_object_id__in=sheet_ids)

    published_questions_qs = Question.objects.filter(
        q_filter, published_version__isnull=False
    ).select_related("published_version")

    difficulty_counts: Counter[str] = Counter({"easy": 0, "medium": 0, "hard": 0})
    missing_explanation = 0
    unlinked_source_page = 0
    duplicate_prompts = 0
    q_count_by_sheet: Counter[Any] = Counter()
    seen_prompts_by_sheet: dict[Any, set[str]] = defaultdict(set)
    total_published_questions = 0

    for q_row in published_questions_qs.values(
        "published_version__source_learning_object_id",
        "published_version__difficulty",
        "published_version__explanation",
        "published_version__source_page",
        "published_version__prompt",
    )[:15000]:
        total_published_questions += 1
        sid = q_row["published_version__source_learning_object_id"]
        if sid:
            q_count_by_sheet[sid] += 1
        diff = q_row["published_version__difficulty"] or "medium"
        difficulty_counts[diff] += 1
        if not (q_row["published_version__explanation"] or "").strip():
            missing_explanation += 1
        if q_row["published_version__source_page"] is None:
            unlinked_source_page += 1
        norm = _normalize_prompt(q_row["published_version__prompt"] or "")
        if norm and sid:
            if norm in seen_prompts_by_sheet[sid]:
                duplicate_prompts += 1
            else:
                seen_prompts_by_sheet[sid].add(norm)

    # 6. Per-sheet readiness assembly
    sheet_rows: list[dict[str, Any]] = []
    recommendations: list[dict[str, Any]] = []
    total_pages = 0
    total_translated_pages = 0
    total_companion_pages = 0
    sheets_with_active_study = 0
    published_sheets_count = 0
    draft_sheets_count = 0

    for sheet in filtered_sheets:
        is_published = sheet.workflow_status == "published"
        if is_published:
            published_sheets_count += 1
        else:
            draft_sheets_count += 1
        version = sheet.published_version or sheet.current_version
        if version is None:
            continue
        mf = primary_assets.get(version.id)
        page_count = int((mf.pdf_page_count if mf else None) or version.page_count or 0)
        translated = (
            translated_pages_by_file.get((mf.id, mf.checksum_sha256), 0) if mf else 0
        )
        comp = companion_stats.get(
            version.id, {"published_cards": 0, "draft_cards": 0, "covered_pages": 0}
        )
        banks = active_banks.get(sheet.id, {})
        active_enabled = bool(active_settings.get(sheet.id, False))
        active_levels_ready = sum(1 for d in ("easy", "medium", "hard") if banks.get(d, 0) > 0)
        if active_enabled and active_levels_ready == 3:
            sheets_with_active_study += 1

        if is_published:
            total_pages += page_count
            total_translated_pages += min(translated, page_count) if page_count else translated
            total_companion_pages += min(comp["covered_pages"], page_count) if page_count else 0

        subj = sheet_subject.get(sheet.id)
        trans_pct = round(min(translated, page_count) * 100 / page_count) if page_count else 0
        comp_pct = round(min(comp["covered_pages"], page_count) * 100 / page_count) if page_count else 0
        q_total = q_count_by_sheet.get(sheet.id, 0)

        # Readiness score (0..100): PDF(20) + Translation(25) + Companion(20) + ActiveStudy(20) + Questions(15)
        score = 0
        if mf is not None and page_count > 0:
            score += 20
        score += round((trans_pct / 100) * 25)
        score += round((comp_pct / 100) * 20)
        score += round((active_levels_ready / 3) * 20) if active_enabled else 0
        score += 15 if q_total >= 10 else round((min(q_total, 10) / 10) * 15)

        gaps = []
        if mf is None or page_count == 0:
            gaps.append("missing_pdf")
        if page_count > 0 and trans_pct < 100:
            gaps.append("incomplete_translation")
        if page_count > 0 and comp["published_cards"] == 0:
            gaps.append("missing_companion")
        if not active_enabled or active_levels_ready < 3:
            gaps.append("incomplete_active_study")
        if q_total == 0:
            gaps.append("missing_questions")

        sheet_rows.append(
            {
                "sheet_id": str(sheet.id),
                "title": version.title,
                "workflow_status": sheet.workflow_status,
                "subject_id": str(subj.id) if subj else None,
                "subject_title": subj.title if subj else (version.academic_node.title if version.academic_node else ""),
                "cohort_label": subj.cohort.name_en if (subj and subj.cohort_id) else "",
                "page_count": page_count,
                "has_lockin_edition": version.id in lockin_version_ids,
                "translated_pages": translated,
                "translation_pct": trans_pct,
                "companion_cards": comp["published_cards"],
                "companion_drafts": comp["draft_cards"],
                "companion_pct": comp_pct,
                "active_study_enabled": active_enabled,
                "active_study_levels_ready": active_levels_ready,
                "published_questions": q_total,
                "readiness_score": score,
                "gaps": gaps,
            }
        )

    # Sort lowest readiness published sheets first so operators fix highest-impact gaps first
    sheet_rows.sort(key=lambda r: (0 if r["workflow_status"] == "published" else 1, r["readiness_score"], r["title"]))

    # 7. Student struggle signals from stored ReviewItem & MistakeEvent
    review_totals = ReviewItem.objects.aggregate(
        total=Count("id"),
        active=Count("id", filter=Q(state=ReviewItem.State.ACTIVE)),
        mastered=Count("id", filter=Q(state=ReviewItem.State.MASTERED)),
        verified_links=Count("id", filter=~Q(source_reference={}) & Q(source_reference__isnull=False)),
        total_mistakes=Sum("mistake_count"),
    )
    top_struggle_subjects = list(
        ReviewItem.objects.values("subject_label_snapshot")
        .exclude(subject_label_snapshot="")
        .annotate(
            active_items=Count("id", filter=Q(state=ReviewItem.State.ACTIVE)),
            total_mistakes=Sum("mistake_count"),
            learners=Count("user_id", distinct=True),
        )
        .order_by("-total_mistakes")[:8]
    )
    top_struggle_sources = list(
        MistakeEvent.objects.values("source_label_snapshot", "subject_label_snapshot")
        .exclude(source_label_snapshot="")
        .annotate(mistakes=Count("id"), learners=Count("user_id", distinct=True))
        .order_by("-mistakes")[:8]
    )

    # 8. Learning Ecosystem Linkage (Reading -> Progress -> Quizzes -> Active Study -> Review -> Recall)
    ecosystem = {
        "focus_sessions": FocusSession.objects.count(),
        "learning_progress_records": LearningProgress.objects.count(),
        "quiz_attempts": Attempt.objects.count(),
        "active_study_runs": ActiveStudyRun.objects.count(),
        "review_items_active": review_totals["active"] or 0,
        "review_items_mastered": review_totals["mastered"] or 0,
        "weekly_recall_completed": WeeklyRecallSession.objects.filter(
            status=WeeklyRecallSession.Status.COMPLETED
        ).count(),
    }

    # 9. Deterministic, data-driven recommendations (top 8 actionable items)
    published_rows = [r for r in sheet_rows if r["workflow_status"] == "published"]
    no_trans = [r for r in published_rows if r["page_count"] > 0 and r["translated_pages"] == 0]
    if no_trans:
        sample = no_trans[0]
        recommendations.append(
            {
                "code": "missing_translations",
                "severity": "warning",
                "count": len(no_trans),
                "title_en": f"{len(no_trans)} published sheet(s) have no Arabic translation yet",
                "title_ar": f"{len(no_trans)} شيت منشور بدون ترجمة عربية حتى الآن",
                "detail_en": f"Example: {sample['subject_title']} — {sample['title']} ({sample['page_count']} pages).",
                "detail_ar": f"مثال: {sample['subject_title']} — {sample['title']} ({sample['page_count']} صفحة).",
                "action_url": f"/operations/admin/content?subject={sample['subject_id']}" if sample["subject_id"] else "/operations/admin/content",
            }
        )
    no_companion = [r for r in published_rows if r["page_count"] > 0 and r["companion_cards"] == 0]
    if no_companion:
        sample = no_companion[0]
        recommendations.append(
            {
                "code": "missing_companion",
                "severity": "info",
                "count": len(no_companion),
                "title_en": f"{len(no_companion)} published sheet(s) have no Study Companion cards",
                "title_ar": f"{len(no_companion)} شيت منشور بدون بطاقات رفيق الدراسة",
                "detail_en": f"Example: {sample['subject_title']} — {sample['title']}.",
                "detail_ar": f"مثال: {sample['subject_title']} — {sample['title']}.",
                "action_url": f"/operations/admin/content?subject={sample['subject_id']}" if sample["subject_id"] else "/operations/admin/content",
            }
        )
    no_questions = [r for r in published_rows if r["published_questions"] == 0]
    if no_questions:
        sample = no_questions[0]
        recommendations.append(
            {
                "code": "missing_questions",
                "severity": "warning",
                "count": len(no_questions),
                "title_en": f"{len(no_questions)} published sheet(s) have zero published questions",
                "title_ar": f"{len(no_questions)} شيت منشور لا يحتوي على أي أسئلة منشورة",
                "detail_en": f"Example: {sample['subject_title']} — {sample['title']}.",
                "detail_ar": f"مثال: {sample['subject_title']} — {sample['title']}.",
                "action_url": "/operations/admin/questions",
            }
        )
    if missing_explanation > 0:
        recommendations.append(
            {
                "code": "missing_explanations",
                "severity": "warning",
                "count": missing_explanation,
                "title_en": f"{missing_explanation} published question(s) are missing explanations",
                "title_ar": f"{missing_explanation} سؤال منشور يفتقد إلى شرح الإجابة",
                "detail_en": "Add clear explanations so Review Bank and Active Study reinforce understanding.",
                "detail_ar": "أضف شروحات واضحة لتعزيز الفهم في بنك المراجعة وActive Study.",
                "action_url": "/operations/admin/questions",
            }
        )
    if duplicate_prompts > 0:
        recommendations.append(
            {
                "code": "duplicate_prompts",
                "severity": "danger",
                "count": duplicate_prompts,
                "title_en": f"{duplicate_prompts} potential duplicate question prompt(s) detected",
                "title_ar": f"تم رصد {duplicate_prompts} سؤال مكرر محتمل داخل نفس الشيت",
                "detail_en": "Review and retire duplicate revisions inside Assessment Studio.",
                "detail_ar": "راجع الأسئلة المكررة وأرشف النسخ الزائدة في استوديو التقييم.",
                "action_url": "/operations/admin/questions",
            }
        )
    if unlinked_source_page > 0:
        recommendations.append(
            {
                "code": "unlinked_source_pages",
                "severity": "info",
                "count": unlinked_source_page,
                "title_en": f"{unlinked_source_page} published question(s) have no source PDF page",
                "title_ar": f"{unlinked_source_page} سؤال منشور بدون ربط برقم صفحة الشيت",
                "detail_en": "Linking source pages improves review navigation back to the exact concept.",
                "detail_ar": "ربط رقم الصفحة يمكّن الطالب من العودة مباشرة للمفهوم داخل الشيت.",
                "action_url": "/operations/admin/questions",
            }
        )

    return {
        "generated_at": datetime.now(UTC).isoformat(),
        "summary": {
            "subjects_count": len(subjects),
            "published_sheets": published_sheets_count,
            "draft_sheets": draft_sheets_count,
            "total_published_pages": total_pages,
            "translation_coverage_pct": round(total_translated_pages * 100 / total_pages) if total_pages else 0,
            "companion_coverage_pct": round(total_companion_pages * 100 / total_pages) if total_pages else 0,
            "active_study_full_sheets": sheets_with_active_study,
            "active_study_coverage_pct": (
                round(sheets_with_active_study * 100 / published_sheets_count)
                if published_sheets_count
                else 0
            ),
        },
        "question_quality": {
            "total_published": total_published_questions,
            "difficulty": {
                "easy": difficulty_counts["easy"],
                "medium": difficulty_counts["medium"],
                "hard": difficulty_counts["hard"],
            },
            "missing_explanation": missing_explanation,
            "unlinked_source_page": unlinked_source_page,
            "duplicate_prompts": duplicate_prompts,
            "verified_review_links": review_totals["verified_links"] or 0,
            "total_review_items": review_totals["total"] or 0,
        },
        "struggle_signals": {
            "subjects": top_struggle_subjects,
            "sources": top_struggle_sources,
        },
        "ecosystem": ecosystem,
        "recommendations": recommendations,
        "sheets": sheet_rows[:120],
        "sheets_total": len(sheet_rows),
    }


class AdminLearningIntelligenceView(APIView):
    def get(self, request: Request) -> Response:
        user = request.user
        if not isinstance(user, User) or not user.is_authenticated:
            raise PermissionDenied("Authentication required.")
        if not (
            has_operational_capability(user, Capability.CONTENT_VIEW)
            or has_operational_capability(user, Capability.ANALYTICS_VIEW)
        ):
            raise PermissionDenied("The required operational permission is not assigned.")
        subject_id = str(request.query_params.get("subject_id") or "").strip()
        payload = compute_learning_intelligence(subject_filter=subject_id)
        response = Response(payload)
        response["Cache-Control"] = "private, no-store"
        return response
