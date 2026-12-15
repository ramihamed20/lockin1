"""Local, read-only plan explanations. No network access or provider payloads."""

from __future__ import annotations

import re
from datetime import date
from typing import Any

from apps.intelligence.ai_privacy import PrivacyComplianceBlock, sanitize_student_prompt_text

TOPICS = {
    "overview": "general study planning and prioritization",
    "progress": "evaluating academic progress using active recall and practice",
    "exams": "preparing for university examinations",
    "schedule": "organizing study sessions and handling missed tasks",
    "review": "spaced retrieval practice and reviewing mistakes",
    "availability": "balancing study time and rest",
    "reasons": "how adaptive study schedules use learning evidence",
    "mastery": "improving understanding with targeted practice",
}

_TOPIC_PATTERNS = (
    ("reasons", r"\b(?:why|reason)\b|لماذا|ليش|ليه|سبب"),
    ("exams", r"\b(?:exam|exams|test|deadline)\b|امتحان|إمتحان|اختبار|موعد"),
    ("availability", r"\b(?:rest|availability|hours|time off)\b|راحة|راحه|متاح|ساعات"),
    ("review", r"\b(?:review|revision|reviews|recall)\b|مراجع|استرجاع"),
    ("mastery", r"\b(?:mastery|weak|weakness|understand|concept)\b|ضعف|إتقان|اتقان|مفهوم|فهم"),
    (
        "progress",
        r"\b(?:progress|improv|improved|improving|doing|completed|readiness)\b"
        r"|تقدم|تحسن|تحسنت|انجاز|إنجاز|مستوا",
    ),
    (
        "schedule",
        r"\b(?:today|tomorrow|task|tasks|schedule|overdue|next)\b"
        r"|اليوم|بكرة|غد|مهام|مهمة|جدول|متأخر|ابدأ",
    ),
)


def _topic(message: str, previous_reply: str) -> str:
    lower = message.casefold()
    for topic, pattern in _TOPIC_PATTERNS:
        if re.search(pattern, lower):
            return topic
    if (
        re.fullmatch(r"(?:and|more|explain|continue|كمل|وضح|اشرح|المزيد)[.!؟? ]*", lower)
        and previous_reply.startswith("topic:")
    ):
        previous_topic = previous_reply.split(":", 1)[1]
        if previous_topic in TOPICS:
            return previous_topic
    return "overview"


def local_plan_answer(
    *, message: str, facts: dict[str, Any], previous_reply: str
) -> dict[str, Any]:
    """Read only server-provided facts. Never forward them, or raw questions, externally."""
    ar = facts.get("language") == "ar"
    result: dict[str, Any] = {
        "action": "explain_plan",
        "target": "",
        "until_date": "",
        "topic": "overview",
    }
    try:
        question, _ = sanitize_student_prompt_text(message, preserve_iso_dates=True)
    except PrivacyComplianceBlock:
        result["reply"] = (
            "أعد صياغة سؤالك عن الدراسة دون بيانات شخصية أو طلب نصيحة سريرية."
            if ar
            else "Please rephrase as an academic question without personal or clinical details."
        )
        result["privacy_blocked"] = True
        return result

    lower = question.casefold().strip()
    topic = _topic(question, previous_reply)
    result["topic"] = topic
    plans = facts.get("plans", [])
    schedule = facts.get("schedule", {})
    open_tasks = [
        row
        for section in ("today", "overdue", "upcoming")
        for row in schedule.get(section, [])
        if row.get("status") in ("planned", "in_progress")
    ]
    # Only explicit unambiguous commands may propose an existing confirmed action.
    # The existing domain service and revision fence still authorize execution.
    if re.fullmatch(r"(?:pause (?:my |the )?plan|أوقف خطتي|اوقف خطتي|إيقاف الخطة)[.! ]*", lower):
        if len(plans) == 1:
            result.update(action="pause_plan", target=plans[0]["ref"])
            result["reply"] = (
                "يمكنك تأكيد إيقاف الخطة، ولن تتغير قبل التأكيد."
                if ar
                else "Confirm to pause your plan; nothing changes before confirmation."
            )
        else:
            result["reply"] = (
                "حدد الخطة التي تقصدها من صفحة إدارة الخطة."
                if ar
                else "Select the specific plan in Study Plan settings."
            )
        result["local_only"] = True
        return result
    defer = re.fullmatch(r"defer my overdue task until (\d{4}-\d{2}-\d{2})[.! ]*", lower)
    if defer:
        overdue = [
            row for row in schedule.get("overdue", [])
            if row.get("status") in ("planned", "in_progress")
        ]
        try:
            valid = date.fromisoformat(defer.group(1)) > date.fromisoformat(facts["local_date"])
        except (ValueError, KeyError):
            valid = False
        if len(overdue) == 1 and valid:
            result.update(
                action="defer_today_task", target=overdue[0]["ref"], until_date=defer.group(1)
            )
            result["reply"] = (
                "أكد التأجيل أولًا." if ar else "Confirm the requested deferral first."
            )
        else:
            result["reply"] = (
                "حدد مهمة واحدة وتاريخًا مستقبليًا من الخطة."
                if ar
                else "Choose one task and a future date in the plan."
            )
        result["local_only"] = True
        return result
    if re.fullmatch(r"(?:pull next task|أضف المهمة التالية|اضف المهمة التالية)[.! ]*", lower):
        result.update(action="pull_next_task", local_only=True)
        result["reply"] = (
            "أكد طلب إضافة المهمة التالية أولًا."
            if ar
            else "Confirm before pulling the next task into today's plan."
        )
        return result

    if not plans:
        result["reply"] = (
            "لا توجد خطة دراسية نشطة. أنشئ خطة لتتمكن من متابعة تقدمك ومهامك."
            if ar
            else "You have no active study plan. Create one to track your progress and tasks."
        )
        return result

    total = facts.get("today_tasks", 0)
    completed = facts.get("today_completed", 0)
    overdue_count = facts.get("overdue_tasks", 0)
    reviews = facts.get("due_reviews", 0)
    remaining = facts.get("remaining_curriculum_tasks", 0)
    evidence = facts.get("academic_evidence", {})
    estimates = evidence.get("subject_estimates", [])
    lines: list[str] = []

    if topic in ("overview", "progress", "schedule"):
        lines.append(
            f"أنجزت {completed} من {total} مهام اليوم. لديك {overdue_count} مهام متأخرة، "
            f"و{remaining} مهام متبقية في المنهج."
            if ar
            else f"You completed {completed} of {total} tasks today. "
            f"There are {overdue_count} overdue tasks and {remaining} remaining curriculum tasks."
        )
    if topic in ("overview", "schedule") and open_tasks:
        row = open_tasks[0]
        ref = row["ref"]
        lines.append(
            f"إحدى مهامك المفتوحة هي [{ref}]." if ar else f"One of your open tasks is [{ref}]."
        )
    if topic in ("overview", "exams"):
        exams = sorted(facts.get("exams", []), key=lambda row: row["date"])
        if exams:
            row = exams[0]
            lines.append(
                f"أقرب امتحان منشور: {row['subject']} بتاريخ {row['date']}."
                if ar
                else f"Next published exam: {row['subject']} on {row['date']}."
            )
        else:
            lines.append(
                "لا توجد مواعيد امتحانات قادمة منشورة."
                if ar
                else "No upcoming published exam dates are available."
            )
    if topic in ("progress", "mastery"):
        if estimates:
            for row in estimates[:3]:
                score = row.get("mastery_score")
                if score is not None:
                    subject = row["subject"]
                    sample_size = row["sample_size"]
                    lines.append(
                        f"{subject}: تقدير الإتقان {score}% من {sample_size} إجابات؛ "
                        "ليس درجة امتحان."
                        if ar
                        else f"{subject}: mastery estimate {score}% from {sample_size} "
                        "answers, not an exam grade."
                    )
            if not lines:
                lines.append("لا توجد تقديرات كافية بعد." if ar else "No mastery estimates yet.")
        else:
            lines.append(
                "لا توجد أدلة إتقان كافية بعد."
                if ar
                else "There is not enough mastery evidence yet."
            )
        if re.search(r"improv|تحسن", lower):
            lines.append(
                "هذا التقدير الحالي؛ لا أستطيع إثبات التحسن دون مقارنة زمنية."
                if ar
                else "This is the current estimate; improvement needs a historical comparison."
            )
    if topic in ("overview", "review"):
        lines.append(
            f"لديك {reviews} مراجعات مستحقة." if ar else f"You have {reviews} reviews due."
        )
    if topic == "availability":
        availability = facts.get("availability", {})
        daily = availability.get("daily_minutes")
        if daily is not None:
            lines.append(
                f"الوقت الدراسي الأساسي المضبوط: {daily} دقيقة يوميًا."
                if ar
                else f"Your configured baseline is {daily} study minutes per day."
            )
        rests = [
            day for day, minutes in availability.get("date_overrides", {}).items() if minutes == 0
        ]
        if rests:
            dates = "، ".join(rests[:3]) if ar else ", ".join(rests[:3])
            lines.append(
                f"أيام الراحة المحددة: {dates}." if ar else f"Configured rest dates: {dates}."
            )
        lines.append(
            "يمكن تعديل الأوقات من إعدادات الخطة."
            if ar
            else "Adjust availability in Study Plan settings."
        )
    if topic == "reasons":
        decision = facts.get("latest_planning_decision") or {}
        codes = decision.get("reason_codes", [])
        if "rest_day" in codes:
            lines.append(
                "آخر قرار تخطيط مسجل يراعي يوم الراحة."
                if ar
                else "The latest recorded planning decision accounts for a rest day."
            )
        decisions = evidence.get("intelligence_decisions", [])
        if decisions and decisions[0].get("reason"):
            lines.append(
                ("سبب توصية Intelligence: " if ar else "Intelligence recommendation: ")
                + str(decisions[0]["reason"])[:260]
            )
        if not lines:
            lines.append(
                "لا يوجد سبب مفصل مسجل للقرار الأخير؛ لن أخمّن."
                if ar
                else "No detailed reason is recorded for the latest decision; I won't guess."
            )

    result["reply"] = " ".join(lines)[:1200]
    return result
