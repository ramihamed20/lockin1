"""Query-count, pagination, and PostgreSQL index regression tests for 0.1.7."""

from __future__ import annotations

import uuid
from datetime import timedelta

import pytest
from django.db import connection
from django.test import override_settings
from django.test.utils import CaptureQueriesContext
from django.utils import timezone
from rest_framework.test import APIClient

from apps.accounts.models import AccountSession
from apps.accounts.tests.helpers import create_user
from apps.content.models import CatalogSubject
from apps.education.models import AcademicProgram, StudentCohort
from apps.focus.models import FocusTeam, FocusTeamMembership
from apps.questions.models import WrittenQuestion
from apps.review.models import ReviewItem


def _make_cohort_and_subject() -> tuple[StudentCohort, CatalogSubject]:
    suffix = uuid.uuid4().hex[:8]
    program = AcademicProgram.objects.create(
        code=f"prog-{suffix}",
        name_en="Dentistry",
        name_ar="طب الأسنان",
    )
    cohort = StudentCohort.objects.create(
        program=program,
        code=f"cohort-{suffix}",
        name_en="Year 1",
        name_ar="السنة الأولى",
    )
    subject = CatalogSubject.objects.create(
        cohort=cohort,
        slug=f"oral-anatomy-{suffix}",
        material_slug=f"oral-anatomy-{suffix}",
        title="Oral Anatomy",
        is_active=True,
    )
    return cohort, subject


@pytest.mark.django_db
@override_settings(FREE_ACCESS_V1_ENABLED=True)
def test_written_subject_unsubscribed_query_cost_is_constant() -> None:
    cohort, subject = _make_cohort_and_subject()
    user = create_user(with_trial=False, cohort=cohort)

    def seed(start: int, stop: int) -> None:
        WrittenQuestion.objects.bulk_create(
            [
                WrittenQuestion(
                    subject=subject,
                    kind=WrittenQuestion.Kind.EXPLAIN,
                    prompt=f"Written prompt {i}",
                    created_by=user,
                    is_published=True,
                )
                for i in range(start, stop)
            ]
        )

    client = APIClient()
    client.force_authenticate(user)
    url = f"/api/v1/written-questions/subjects/{subject.id}"

    seed(0, 2)
    with CaptureQueriesContext(connection) as q_small:
        r_small = client.get(url)

    seed(2, 20)
    with CaptureQueriesContext(connection) as q_large:
        r_large = client.get(url)

    assert r_small.status_code == 403
    assert r_large.status_code == 403
    assert len(q_large) <= len(q_small) + 1
    assert len(q_large) <= 18


@pytest.mark.django_db
def test_lock_in_teams_query_cost_does_not_scale_with_team_count() -> None:
    user = create_user(with_trial=True)
    client = APIClient()
    client.force_authenticate(user)

    def add_teams(start: int, stop: int) -> None:
        for i in range(start, stop):
            team = FocusTeam.objects.create(
                name=f"Study Team {i}",
                owner=user,
            )
            FocusTeamMembership.objects.create(
                team=team,
                user=user,
                role=FocusTeamMembership.Role.OWNER,
            )

    add_teams(0, 1)
    with CaptureQueriesContext(connection) as q_one:
        r_one = client.get("/api/v1/focus/lock-in/teams")

    add_teams(1, 6)
    with CaptureQueriesContext(connection) as q_six:
        r_six = client.get("/api/v1/focus/lock-in/teams")

    assert r_one.status_code == 200
    assert r_six.status_code == 200
    assert len(r_six.json()["teams"]) == 6
    assert len(q_six) <= len(q_one) + 2
    assert len(q_six) <= 16


@pytest.mark.django_db
def test_review_bank_subject_pagination_has_no_gaps_or_duplicates() -> None:
    user = create_user(with_trial=True)
    now = timezone.now()
    subject_key = f"subj-{uuid.uuid4().hex[:8]}"
    ReviewItem.objects.bulk_create(
        [
            ReviewItem(
                user=user,
                subject_key=subject_key,
                subject_label_snapshot="Physiology",
                canonical_key=f"q-{i:03d}",
                prompt_snapshot=f"Question {i}",
                options_snapshot=[{"id": "a", "text": "A"}],
                correct_option_ids_snapshot=["a"],
                mistake_count=1,
                first_mistake_at=now - timedelta(minutes=i),
                last_mistake_at=now - timedelta(minutes=i),
                next_review_at=now,
            )
            for i in range(7)
        ]
    )

    client = APIClient()
    client.force_authenticate(user)
    collected: list[str] = []
    offset: int | None = 0
    while offset is not None:
        resp = client.get(f"/api/v1/review-bank/subjects/{subject_key}?limit=3&offset={offset}")
        assert resp.status_code == 200
        data = resp.json()
        collected.extend(item["id"] for item in data["results"])
        offset = data["next_offset"] if data["has_more"] else None

    assert len(collected) == 7
    assert len(set(collected)) == 7


@pytest.mark.django_db
def test_session_list_is_bounded_and_paginated_without_gaps_or_leakage() -> None:
    user = create_user(with_trial=True)
    other_user = create_user(email="other-student@example.com", with_trial=True)
    future = timezone.now() + timedelta(days=7)
    AccountSession.objects.bulk_create(
        [
            AccountSession(
                user=user,
                session_key=f"sess-{uuid.uuid4().hex}",
                expires_at=future,
            )
            for _ in range(55)
        ]
        + [
            AccountSession(
                user=other_user,
                session_key=f"other-{uuid.uuid4().hex}",
                expires_at=future,
            )
            for _ in range(3)
        ]
    )

    client = APIClient()
    client.force_authenticate(user)
    first = client.get("/api/v1/account/sessions")
    assert first.status_code == 200
    first_data = first.json()
    assert len(first_data["sessions"]) == 50
    assert first_data["has_more"] is True
    assert first_data["next_offset"] == 50

    second = client.get(f"/api/v1/account/sessions?limit=50&offset={first_data['next_offset']}")
    assert second.status_code == 200
    second_data = second.json()
    assert len(second_data["sessions"]) == 5
    assert second_data["has_more"] is False
    assert second_data["next_offset"] is None

    all_ids = [s["id"] for s in first_data["sessions"]] + [s["id"] for s in second_data["sessions"]]
    assert len(all_ids) == 55
    assert len(set(all_ids)) == 55


@pytest.mark.django_db
def test_lock_in_teams_pagination_has_no_gaps_or_duplicates() -> None:
    user = create_user(with_trial=True)
    for i in range(5):
        team = FocusTeam.objects.create(name=f"Paged Team {i}", owner=user)
        FocusTeamMembership.objects.create(
            team=team, user=user, role=FocusTeamMembership.Role.OWNER
        )

    client = APIClient()
    client.force_authenticate(user)
    collected: list[str] = []
    offset: int | None = 0
    while offset is not None:
        resp = client.get(f"/api/v1/focus/lock-in/teams?limit=2&offset={offset}")
        assert resp.status_code == 200
        data = resp.json()
        collected.extend(team["id"] for team in data["teams"])
        offset = data["next_offset"] if data["has_more"] else None

    assert len(collected) == 5
    assert len(set(collected)) == 5


@pytest.mark.django_db
def test_my_entitlements_supports_limit_offset_pagination() -> None:
    user = create_user(with_trial=True)
    client = APIClient()
    client.force_authenticate(user)
    resp = client.get("/api/v1/entitlements/me?limit=1&offset=0")
    assert resp.status_code == 200
    data = resp.json()
    assert "results" in data
    assert data["limit"] == 1
    assert data["offset"] == 0
    assert isinstance(data["has_more"], bool)


@pytest.mark.django_db
def test_0_1_7_composite_indexes_exist_in_postgres() -> None:
    if connection.vendor != "postgresql":
        pytest.skip("PostgreSQL-only index verification")
    expected = {
        "content_catalog_mat_active_idx",
        "content_workspace_recent_idx",
        "focus_team_status_ended_idx",
        "review_answer_item_recent_idx",
        "study_plan_user_stat_date_idx",
    }
    with connection.cursor() as cursor:
        cursor.execute(
            "SELECT indexname FROM pg_indexes WHERE schemaname = 'public' AND indexname = ANY(%s)",
            [list(expected)],
        )
        found = {row[0] for row in cursor.fetchall()}
    assert found == expected

