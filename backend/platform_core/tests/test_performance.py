import uuid

import pytest
from django.db import connection
from django.test import Client
from django.test.utils import CaptureQueriesContext
from django.utils import timezone
from rest_framework.test import APIClient

from apps.accounts.tests.helpers import create_user
from apps.discovery.models import SearchEntry, SearchTerm


@pytest.mark.django_db
def test_health_endpoints_have_bounded_query_cost() -> None:
    client = Client()

    with CaptureQueriesContext(connection) as live_queries:
        live_response = client.get("/api/v1/health/live")
    with CaptureQueriesContext(connection) as ready_queries:
        ready_response = client.get("/api/v1/health/ready")

    assert live_response.status_code == 200
    assert ready_response.status_code == 200
    assert len(live_queries) == 0
    assert len(ready_queries) == 1


@pytest.mark.django_db
def test_search_query_cost_does_not_grow_with_result_count() -> None:
    now = timezone.now()
    client = APIClient()
    client.force_authenticate(create_user(with_trial=True))

    def create_entries(start: int, stop: int) -> None:
        entries = SearchEntry.objects.bulk_create(
            [
                SearchEntry(
                    resource_kind="lesson",
                    resource_id=uuid.uuid4(),
                    content_type="pdf",
                    title=f"Anatomy lesson {index:03d}",
                    normalized_title=f"anatomy lesson {index:03d}",
                    summary="Bounded-query production-readiness fixture.",
                    language="en",
                    academic_path="university/college/department/year/semester/subject",
                    published_at=now,
                )
                for index in range(start, stop)
            ]
        )
        SearchTerm.objects.bulk_create(
            [SearchTerm(entry=entry, term="anatomy") for entry in entries]
        )

    create_entries(0, 12)
    with CaptureQueriesContext(connection) as baseline_queries:
        baseline_response = client.get("/api/v1/search?q=anatomy")

    create_entries(12, 100)
    with CaptureQueriesContext(connection) as expanded_queries:
        expanded_response = client.get("/api/v1/search?q=anatomy")

    assert baseline_response.status_code == 200
    assert expanded_response.status_code == 200
    # Global search is deliberately a bounded type-ahead API. Its count is
    # the number of returned cards, not the total number of matching index rows.
    assert baseline_response.json()["count"] == 12
    assert expanded_response.json()["count"] == 12
    assert len(expanded_response.json()["results"]) == 12
    # The number of SQL round trips must stay constant as the matching index
    # grows. Keep a small ceiling as a regression guard for accidental N+1s.
    assert len(expanded_queries) <= len(baseline_queries)
    assert len(expanded_queries) <= 8


@pytest.mark.django_db
def test_notifications_list_query_cost_is_constant() -> None:
    from django.urls import reverse

    from apps.notifications.models import Notification

    user = create_user(with_trial=True)
    client = APIClient()
    client.force_authenticate(user)
    url = reverse("notifications:list")

    def seed(start: int, stop: int) -> None:
        Notification.objects.bulk_create(
            [
                Notification(
                    recipient=user,
                    category=Notification.Category.LEARNING,
                    template_key="wave2.perf",
                    title=f"Notice {i}",
                    body="Bounded query check.",
                    deduplication_key=f"wave2-notif-{i}",
                )
                for i in range(start, stop)
            ]
        )

    seed(0, 5)
    with CaptureQueriesContext(connection) as baseline_queries:
        r1 = client.get(url)

    seed(5, 25)
    with CaptureQueriesContext(connection) as expanded_queries:
        r2 = client.get(url)

    assert r1.status_code == 200
    assert r2.status_code == 200
    assert len(expanded_queries) <= len(baseline_queries)
    assert len(expanded_queries) <= 8


@pytest.mark.django_db
def test_practice_slide_reorder_query_cost_is_constant() -> None:
    from apps.content.models import CatalogSubject, PracticeSet, PracticeSlide
    from apps.content.practice_sets import reorder_slides
    from apps.files.models import ManagedFile

    admin = create_user(is_staff=True)
    subject = CatalogSubject.objects.create(
        slug=f"wave2-subj-{uuid.uuid4().hex[:8]}",
        name="Wave 2 Perf Subject",
        name_ar="مادة الأداء",
    )
    pset = PracticeSet.objects.create(
        subject=subject,
        title="Wave 2 Perf Practice Set",
        created_by=admin,
    )

    def add_slides(start: int, stop: int) -> list[PracticeSlide]:
        created: list[PracticeSlide] = []
        for idx in range(start, stop):
            mf = ManagedFile.objects.create(
                owner=admin,
                kind=ManagedFile.Kind.PRACTICE_IMAGE,
                original_name=f"slide-{idx}.png",
                content_type="image/png",
                size_bytes=16,
                sha256=f"{idx:064x}",
                storage_key=f"wave2/slide-{uuid.uuid4().hex}.png",
                status=ManagedFile.Status.READY,
            )
            created.append(
                PracticeSlide.objects.create(
                    practice_set=pset,
                    managed_file=mf,
                    position=idx + 1,
                    question_label=f"Q{idx + 1}",
                    accepted_answers=["answer"],
                )
            )
        return created

    batch1 = add_slides(0, 3)
    ids1 = [s.id for s in reversed(batch1)]
    with CaptureQueriesContext(connection) as baseline_queries:
        reorder_slides(practice_set=pset, ordered_ids=ids1)

    batch2 = add_slides(3, 12)
    ids2 = [s.id for s in reversed(batch1 + batch2)]
    with CaptureQueriesContext(connection) as expanded_queries:
        reorder_slides(practice_set=pset, ordered_ids=ids2)

    assert len(expanded_queries) <= len(baseline_queries)
    assert len(expanded_queries) <= 6
