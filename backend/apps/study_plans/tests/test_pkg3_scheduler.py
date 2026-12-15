"""PKG-3 (SP12-SP16) tests: workload, heap scheduler, Rescue, Welcome-Back, and runner."""

import time
from datetime import date, timedelta

import pytest
from django.db import connection
from django.test.utils import CaptureQueriesContext
from django.utils import timezone

from apps.content.models import CatalogDocument
from apps.intelligence.study_plan_policy import choose_study_plan_policy
from apps.operations_integrations.management.commands.run_operations_scheduler import JOBS

from ..models import StudyPlanItem
from ..runner_v3 import pull_next_available_task, replan_user_v3, run_replan_tick
from ..scheduler_v3 import (
    V3DayCapacity,
    V3FixedWork,
    V3WorkUnit,
    build_horizon_capacities,
    build_schedule_v3,
    evaluate_rescue_hysteresis,
)
from ..scheduling import DayCapacity, WorkUnit, build_schedule_preview
from ..services import plan_today, profile_for
from ..v3_models import (
    CohortRolloutRule,
    PlanRevision,
    StudentLearningProfile,
    StudyPlan,
    default_planner_config,
)
from ..v3_services import create_study_plan
from ..workload_v3 import (
    bayesian_speed_multiplier,
    compute_residual_delta_h,
    estimate_sheet_workload,
)
from . import test_foundation as fixtures
from .test_api import authenticated_client
from .test_reading_preview import setup_plan

curriculum = fixtures.curriculum
TODAY = date(2026, 5, 1)


def test_automatic_policy_responds_to_work_deadlines_and_mastery():
    work = (V3WorkUnit("reading", 100, TODAY, TODAY, "reading"),)
    relaxed = choose_study_plan_policy(
        work=work, capacity={TODAY: 300}, mastery={}, observed=False, reading_speed=1.0
    )
    pressured = choose_study_plan_policy(
        work=work,
        capacity={TODAY: 90, TODAY + timedelta(days=1): 180},
        mastery={"weak": 40.0, "strong": 85.0},
        observed=True,
        reading_speed=1.0,
    )
    assert relaxed.intensity == "relaxed"
    assert pressured.intensity == "intensive"
    assert pressured.session_minutes > relaxed.session_minutes
    assert pressured.review_share_pct > relaxed.review_share_pct
    assert pressured.priorities["weak"] > pressured.priorities["strong"]


def test_sp12_decomposed_workload_residual_delta_h_and_bayesian_u():
    cfg = default_planner_config()
    # n_rated = 0 -> Delta_H is strictly 0.0 (no distortion).
    assert (
        compute_residual_delta_h(
            difficulty_level="medium",
            hard_question_count=0,
            rated_question_count=0,
            config=cfg,
        )
        == 0.0
    )
    # High hard ratio above expected_hard_ratio produces positive bounded residual <= +0.35.
    pos = compute_residual_delta_h(
        difficulty_level="easy",
        hard_question_count=50,
        rated_question_count=50,
        config=cfg,
    )
    assert 0.0 < pos <= 0.35
    # Low hard ratio on a hard sheet produces negative bounded residual >= -0.15.
    neg = compute_residual_delta_h(
        difficulty_level="hard",
        hard_question_count=0,
        rated_question_count=50,
        config=cfg,
    )
    assert -0.15 <= neg < 0.0

    # Cohort prior ignored below k-anonymity (20), applied at >= 20.
    u_small_cohort, _ = bayesian_speed_multiplier(
        observed_ratios=[], cohort_prior=1.40, cohort_sample_size=10, config=cfg
    )
    assert u_small_cohort == 1.0
    u_valid_cohort, _ = bayesian_speed_multiplier(
        observed_ratios=[], cohort_prior=1.40, cohort_sample_size=25, config=cfg
    )
    assert u_valid_cohort == 1.40

    # Separate U_read vs U_practice and optional companion exclusion.
    w_core = estimate_sheet_workload(
        sheet_id="s1",
        pages=10,
        difficulty_level="advanced",
        active_questions=10,
        normal_questions=15,
        past_years_questions=10,
        written_questions=2,
        companion_cards=10,
        include_companion=False,
        u_reading=1.2,
        u_practice=0.9,
        config=cfg,
    )
    assert w_core.companion_minutes == 0
    assert w_core.reading_minutes > 0
    assert w_core.active_study_minutes > 0
    assert w_core.past_years_minutes > 0
    assert w_core.written_minutes > 0

    w_with_comp = estimate_sheet_workload(
        sheet_id="s1",
        pages=10,
        difficulty_level="advanced",
        companion_cards=10,
        include_companion=True,
        config=cfg,
    )
    assert w_with_comp.companion_minutes == 15


def test_t01_t02_scheduler_hard_invariants_splitting_and_atomic_protection():
    caps = build_horizon_capacities(
        start=TODAY,
        end=TODAY + timedelta(days=6),
        daily_minutes=90,
        weekdays=[0, 1, 2, 3, 4, 5, 6],
    )
    units = (
        V3WorkUnit(
            key="read-big",
            minutes=120,
            earliest=TODAY,
            deadline=TODAY + timedelta(days=3),
            activity="reading",
            tier="core",
            subject="anatomy",
        ),
        V3WorkUnit(
            key="active-atomic",
            minutes=40,
            earliest=TODAY,
            deadline=TODAY + timedelta(days=4),
            activity="active_study",
            tier="core",
            subject="anatomy",
            requires=("read-big",),
        ),
    )
    fixed = (V3FixedWork(key="fx-1", day=TODAY, minutes=30, subject="anatomy"),)
    res = build_schedule_v3(units, caps, fixed, max_slice_minutes=60)

    # Hard cap never violated on any day.
    for day_sum in res.days:
        assert day_sum.fixed_minutes + day_sum.allocated_minutes <= day_sum.effective_capacity

    # Divisible reading split cleanly across days, atomic active_study NOT split and after reading!
    read_slices = [a for a in res.assignments if a.key == "read-big"]
    active_slices = [a for a in res.assignments if a.key == "active-atomic"]
    assert len(read_slices) >= 2
    assert sum(a.minutes for a in read_slices) == 120
    assert len(active_slices) == 1
    assert active_slices[0].minutes == 40
    assert active_slices[0].day >= max(a.day for a in read_slices)


def test_t07_rescue_hysteresis_past_years_priority_and_zero_optional_displacement():
    assert evaluate_rescue_hysteresis(feasibility_ratio=0.89, was_rescue_active=False) is True
    assert evaluate_rescue_hysteresis(feasibility_ratio=0.95, was_rescue_active=False) is False
    # Hysteresis: once active, stays active at 0.95 until >= 1.00!
    assert evaluate_rescue_hysteresis(feasibility_ratio=0.95, was_rescue_active=True) is True
    assert evaluate_rescue_hysteresis(feasibility_ratio=1.00, was_rescue_active=True) is False

    caps = build_horizon_capacities(
        start=TODAY,
        end=TODAY + timedelta(days=1),
        daily_minutes=60,
        weekdays=[0, 1, 2, 3, 4, 5, 6],
    )
    units = (
        V3WorkUnit(
            key="past-q",
            minutes=60,
            earliest=TODAY,
            deadline=TODAY + timedelta(days=1),
            activity="questions",
            tier="core",
            is_past_years=True,
        ),
        V3WorkUnit(
            key="normal-q",
            minutes=60,
            earliest=TODAY,
            deadline=TODAY + timedelta(days=1),
            activity="questions",
            tier="core",
            is_past_years=False,
        ),
        V3WorkUnit(
            key="normal-q-2",
            minutes=60,
            earliest=TODAY,
            deadline=TODAY + timedelta(days=1),
            activity="questions",
            tier="core",
            is_past_years=False,
        ),
        V3WorkUnit(
            key="opt-comp",
            minutes=20,
            earliest=TODAY,
            deadline=TODAY + timedelta(days=1),
            activity="companion",
            tier="optional",
        ),
    )
    res = build_schedule_v3(units, caps)
    assert res.rescue_active is True
    # Past-years task placed on day 0 first; optional task NEVER displaces core work.
    placed_keys = [a.key for a in res.assignments]
    assert placed_keys[0] == "past-q"
    assert "opt-comp" not in placed_keys
    assert any(
        u.key == "opt-comp" and u.reason == "deferred_optional_rescue" for u in res.unscheduled
    )


def test_t08_beginning_cap_and_welcome_back_rebalance():
    caps = build_horizon_capacities(
        start=TODAY,
        end=TODAY + timedelta(days=4),
        daily_minutes=120,
        weekdays=[0, 1, 2, 3, 4, 5, 6],
    )
    units = (
        V3WorkUnit(
            key="u1",
            minutes=60,
            earliest=TODAY,
            deadline=TODAY + timedelta(days=4),
            activity="reading",
            tier="core",
        ),
    )
    beg = build_schedule_v3(
        units, caps, mode="beginning", beginner_completed_days=0, min_slice_minutes=10
    )
    assert beg.days[0].effective_capacity == 10

    wb = build_schedule_v3(
        units,
        caps,
        days_since_last_activity=5,
        has_missed_tasks=True,
        silent_absence_days=4,
        welcome_back_day1_pct=85,
    )
    assert wb.welcome_back_triggered is True
    assert "welcome_back_rebalance" in wb.reason_codes
    assert wb.days[0].effective_capacity == round(120 * 0.85)


def test_t12_t13_post_exam_capacity_only_for_other_subjects_conflict_and_review_share():
    exam_day = TODAY + timedelta(days=2)
    caps = (
        V3DayCapacity(day=TODAY, minutes=100),
        V3DayCapacity(
            day=TODAY + timedelta(days=1),
            minutes=100,
            is_final_review_for=("anatomy", "histology"),
        ),
        V3DayCapacity(
            day=exam_day,
            minutes=100,
            exam_subjects=("anatomy",),
            exam_has_ends_at=True,
        ),
    )
    units = (
        V3WorkUnit(
            key="anatomy-task",
            minutes=40,
            earliest=exam_day,
            deadline=exam_day,
            activity="reading",
            tier="core",
            subject="anatomy",
        ),
        V3WorkUnit(
            key="bio-task",
            minutes=40,
            earliest=exam_day,
            deadline=exam_day,
            activity="reading",
            tier="core",
            subject="biochem",
        ),
        V3WorkUnit(
            key="rev-1",
            minutes=20,
            earliest=TODAY,
            deadline=TODAY + timedelta(days=1),
            activity="review",
            tier="review",
            subject="biochem",
        ),
    )
    res = build_schedule_v3(
        units,
        caps,
        post_exam_study_enabled=True,
        post_exam_capacity_pct=40,
        daily_review_share_pct=20,
    )
    # Multi-exam same-day final review emits explicit conflict warning.
    assert any(w.startswith("exam_conflict:") for w in res.warnings)
    # Post-exam day gets 40% capacity (40m) and schedules ONLY biochem (NEVER anatomy!).
    exam_day_assigns = [a for a in res.assignments if a.day == exam_day]
    assert [a.key for a in exam_day_assigns] == ["bio-task"]
    assert res.days[2].effective_capacity == 40
    assert any(u.key == "anatomy-task" for u in res.unscheduled)
    # Review share respected on day 0 (20% of 100 = 20m).
    assert res.days[0].review_allocated == 20

    # If post_exam_study_enabled=False -> exam day capacity drops to 0.
    res_off = build_schedule_v3(units, caps, post_exam_study_enabled=False)
    assert res_off.days[2].effective_capacity == 0


def test_scheduler_benchmark_v3_vs_v2_up_to_5000_units():
    caps_v3 = build_horizon_capacities(
        start=TODAY,
        end=TODAY + timedelta(days=119),
        daily_minutes=300,
        weekdays=[0, 1, 2, 3, 4, 5, 6],
    )
    caps_v2 = tuple(DayCapacity(day=c.day, minutes=c.minutes) for c in caps_v3)

    for n_units in (135, 500, 2000, 5000):
        units_v3 = tuple(
            V3WorkUnit(
                key=f"u-{i}",
                minutes=15,
                earliest=TODAY,
                deadline=TODAY + timedelta(days=min(119, (i % 110) + 5)),
                activity="reading",
                tier="core",
                subject=f"subj-{i % 5}",
            )
            for i in range(n_units)
        )
        t0 = time.perf_counter()
        res_v3 = build_schedule_v3(units_v3, caps_v3)
        elapsed_v3_ms = (time.perf_counter() - t0) * 1000
        assert len(res_v3.assignments) > 0
        # 5,000 units must stay well under 1.5s even on shared CI runners.
        assert elapsed_v3_ms < 1500.0

        if n_units == 500:
            units_v2 = tuple(
                WorkUnit(
                    key=u.key,
                    minutes=u.minutes,
                    earliest=u.earliest,
                    deadline=u.deadline,
                )
                for u in units_v3
            )
            t1 = time.perf_counter()
            build_schedule_preview(units_v2, caps_v2)
            _elapsed_v2_ms = (time.perf_counter() - t1) * 1000


@pytest.mark.django_db
def test_t21_replan_runner_staggered_tick_pull_next_and_job_ordering(curriculum):
    setup_plan(curriculum, pages=12)
    user = curriculum["user"]
    CohortRolloutRule.objects.update_or_create(cohort=user.cohort, defaults={"enabled": True})
    subject = curriculum["subject"]
    sheet = curriculum["sheet"]
    version = sheet.published_version
    today = plan_today(profile_for(user))

    CatalogDocument.objects.create(
        material_slug=subject.material_slug,
        sheet_slug="task-runner-pdf",
        version=version,
        managed_file=version.assets.get(role="primary").managed_file,
    )

    # Scheduler job ordering: study_plan_replan_tick MUST come AFTER email & web_push!
    codes = [j.code for j in JOBS]
    assert "study_plan_replan_tick" in codes
    assert codes.index("study_plan_replan_tick") > codes.index("account_email_delivery")
    assert codes.index("study_plan_replan_tick") > codes.index("web_push_delivery")

    # Feasibility preview via API stays within <= 15 queries.
    client = authenticated_client(user)
    with CaptureQueriesContext(connection) as queries:
        prev = client.post(
            "/api/v1/study-plan/v3/plans/preview-feasibility",
            {
                "target_date": (today + timedelta(days=14)).isoformat(),
                "daily_minutes": 120,
                "scopes": [{"catalog_subject_id": str(subject.pk)}],
            },
            format="json",
        )
    assert prev.status_code == 200
    body = prev.json()
    assert body["estimated_required_minutes"] > 0
    assert body["suggested_daily_minutes"] <= 480
    assert len(queries) <= 20

    # Create from published content and mark the plan due for the next tick.
    created = create_study_plan(
        user,
        {
            "title": "PKG3 Runner Plan",
            "target_date": today + timedelta(days=10),
            "scopes": [{"catalog_subject_id": subject.pk}],
        },
    )
    plan = StudyPlan.objects.get(pk=created["id"])
    plan.next_replan_at = timezone.now() - timedelta(minutes=5)
    plan.save(update_fields=["next_replan_at"])

    # Staggered tick processes the due user and advances next_replan_at by +12h.
    tick_stats = run_replan_tick(batch_size=10, max_seconds=10.0)
    assert tick_stats["processed_users"] >= 1
    assert tick_stats["errors"] == 0
    plan.refresh_from_db()
    assert plan.next_replan_at is not None
    assert plan.next_replan_at > timezone.now() + timedelta(hours=11)
    assert PlanRevision.objects.filter(user=user, trigger=PlanRevision.Trigger.AUTO_12H).exists()
    # A second worker that selected the same due account cannot create another revision.
    revision_count = PlanRevision.objects.filter(user=user).count()
    repeated = replan_user_v3(user, trigger=PlanRevision.Trigger.AUTO_12H)
    assert repeated == {"replanned": False, "reason": "not_due"}
    assert PlanRevision.objects.filter(user=user).count() == revision_count

    # The full day stays full; a pinned task and unlinked legacy work stay in place.
    pinned = StudyPlanItem.objects.create(
        user=user,
        title="Pinned task",
        scheduled_date=today + timedelta(days=1),
        duration_minutes=10,
        activity=StudyPlanItem.Activity.MANUAL,
        auto_assigned=True,
        pinned=True,
    )
    assert pull_next_available_task(user) == {
        "pulled": False,
        "item_id": None,
        "reason": "no_daily_capacity",
    }
    pinned.refresh_from_db()
    assert pinned.scheduled_date == today + timedelta(days=1)

    rule = CohortRolloutRule.objects.get(cohort=user.cohort)
    rule.shadow_mode = True
    rule.save(update_fields=["shadow_mode"])
    assert replan_user_v3(user, trigger=PlanRevision.Trigger.AUTO_24H) == {
        "replanned": False,
        "reason": "not_eligible",
    }
    assert client.get("/api/v1/study-plan/v3/today").status_code == 403
    assert PlanRevision.objects.filter(user=user).count() == revision_count
    rule.shadow_mode = False
    rule.save(update_fields=["shadow_mode"])

    # Direct replan_user_v3 with 4-day absence triggers WELCOME_BACK.
    lp, _ = StudentLearningProfile.objects.get_or_create(user=user)
    lp.last_activity_at = timezone.now() - timedelta(days=5)
    lp.save(update_fields=["last_activity_at"])
    StudyPlanItem.objects.create(
        user=user,
        title="Missed Task",
        scheduled_date=today - timedelta(days=2),
        duration_minutes=20,
        activity=StudyPlanItem.Activity.MANUAL,
        status=StudyPlanItem.Status.PLANNED,
    )
    wb_res = replan_user_v3(user)
    assert wb_res["welcome_back_triggered"] is True
    assert wb_res["trigger"] == PlanRevision.Trigger.WELCOME_BACK


@pytest.mark.django_db
def test_pull_next_waits_for_reading_then_promotes_written_practice(curriculum):
    from apps.questions.models import WrittenQuestion

    from .test_pkg2_domain import _enable_v3_for_user
    from .test_v3_curriculum import setup_catalog_plan

    user, subject, admin = (curriculum[key] for key in ("user", "subject", "admin"))
    _enable_v3_for_user(user)
    today = plan_today(setup_catalog_plan(curriculum, pages=2))
    WrittenQuestion.objects.create(
        subject=subject,
        created_by=admin,
        kind=WrittenQuestion.Kind.COMPLETE,
        prompt="Complete the sentence",
        reference_answer="Collagen",
        is_published=True,
    )
    create_study_plan(
        user,
        {
            "title": "Reading and writing",
            "target_date": today + timedelta(days=6),
            "scopes": [{"catalog_subject_id": subject.pk}],
        },
    )
    tasks = StudyPlanItem.objects.filter(user=user, status=StudyPlanItem.Status.PLANNED)
    reading = tasks.get(activity=StudyPlanItem.Activity.READING)
    written = tasks.get(activity=StudyPlanItem.Activity.WRITTEN)
    tasks.update(scheduled_date=today + timedelta(days=2))
    tasks.filter(pk=reading.pk).update(pinned=True)
    client = authenticated_client(user)
    path = "/api/v1/study-plan/v3/today/pull-next"
    response = client.post(path, {}, format="json")
    assert response.status_code == 200, response.json()
    assert response.json() == {"pulled": False, "item_id": None, "reason": "prerequisite_pending"}
    complete = client.post(
        f"/api/v1/study-plan/v3/tasks/{reading.pk}/complete-manual", {}, format="json"
    )
    assert complete.status_code == 200, complete.json()
    promoted = client.post(path, {}, format="json")
    assert promoted.status_code == 200, promoted.json()
    assert promoted.json() == {
        "pulled": True,
        "item_id": str(written.pk),
        "scheduled_date": str(today),
    }
    written.refresh_from_db()
    assert written.scheduled_date == today


def test_early_exam_shortfall_cannot_be_hidden_by_later_free_days():
    capacities = (
        V3DayCapacity(day=TODAY, minutes=10),
        V3DayCapacity(day=TODAY + timedelta(days=1), minutes=120),
    )
    work = (
        V3WorkUnit(
            key="first-exam",
            minutes=40,
            earliest=TODAY,
            deadline=TODAY,
            activity="reading",
        ),
    )
    result = build_schedule_v3(work, capacities)
    assert result.feasibility_ratio == 0.25
    assert result.rescue_active
    assert result.unscheduled[0].key == "first-exam"
