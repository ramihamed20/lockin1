"""Query-budget and HTTP caching regression tests for Lock-in 0.1.7 performance waves."""

from __future__ import annotations

from datetime import timedelta
from decimal import Decimal
from typing import Any
from uuid import uuid4

import pytest
from django.core.files.uploadedfile import SimpleUploadedFile
from django.db import connection
from django.test.utils import CaptureQueriesContext
from django.utils import timezone
from rest_framework.test import APIClient

from apps.accounts.authentication import LockinModelBackend
from apps.accounts.models import User
from apps.education.models import AcademicProgram, StudentCohort
from apps.entitlements.models import EntitlementDefinition, EntitlementGrant
from apps.entitlements.services import entitlement_decision
from apps.files.models import ManagedFile
from apps.focus.annotation_services import AnnotationMutation, sync_annotations
from apps.focus.models import FocusAnnotationCollection


def _make_user(*, email: str, cohort: StudentCohort | None = None) -> User:
    return User.objects.create_user(
        email=email,
        password="test-password-123!",
        full_name="Perf Student",
        status=User.Status.ACTIVE,
        email_verified_at=timezone.now(),
        cohort=cohort,
    )


@pytest.mark.django_db
def test_lockin_model_backend_preloads_cohort_and_program() -> None:
    program = AcademicProgram.objects.create(
        code="perf-med", name_en="Perf Medicine", name_ar="طب الأداء"
    )
    cohort = StudentCohort.objects.create(
        program=program,
        code="perf-y1",
        name_en="Year 1",
        name_ar="السنة الأولى",
        is_active=True,
    )
    user = _make_user(email="backend-preload@example.com", cohort=cohort)

    backend = LockinModelBackend()
    with CaptureQueriesContext(connection) as queries:
        loaded = backend.get_user(user.pk)
        assert loaded is not None
        assert loaded.cohort is not None
        assert loaded.cohort.code == "perf-y1"
        assert loaded.cohort.program.code == "perf-med"

    # Single JOIN query instead of 3 separate queries (user + cohort + program).
    assert len(queries) == 1


@pytest.mark.django_db
def test_entitlement_decision_memoizes_live_grants_and_invalidates_on_write() -> None:
    user = _make_user(email="entitlement-memo@example.com")
    entitlement_premium, _ = EntitlementDefinition.objects.get_or_create(
        code="content.premium",
        defaults={"name": "Premium Content", "is_active": True},
    )
    EntitlementDefinition.objects.get_or_create(
        code="questions.access",
        defaults={"name": "Questions Access", "is_active": True},
    )

    with CaptureQueriesContext(connection) as queries:
        d1 = entitlement_decision(user=user, entitlement_code="content.premium")
        d2 = entitlement_decision(user=user, entitlement_code="questions.access")
        d3 = entitlement_decision(user=user, entitlement_code="content.premium")

    assert d1.allowed is False
    assert d2.allowed is False
    assert d3.allowed is False
    # 1 role lookup (cached on user) + 1 shared effective_grants_for_user query for all 3 checks.
    assert len(queries) == 2

    # Granting a new entitlement must immediately invalidate the per-User memo.
    EntitlementGrant.objects.create(
        user=user,
        entitlement=entitlement_premium,
        status=EntitlementGrant.Status.ACTIVE,
        source_type=EntitlementGrant.SourceType.MANUAL,
        source_id=uuid4(),
        starts_at=timezone.now() - timedelta(minutes=1),
        ends_at=timezone.now() + timedelta(days=30),
    )
    d4 = entitlement_decision(user=user, entitlement_code="content.premium")
    assert d4.allowed is True


@pytest.mark.django_db
def test_focus_annotation_sync_query_count_is_constant_for_large_batches() -> None:
    user = _make_user(email="focus-batch@example.com")
    document_id = uuid4()
    document_version_id = uuid4()
    FocusAnnotationCollection.objects.create(
        user=user,
        document_id=document_id,
        document_version_id=document_version_id,
    )

    def _mutations(count: int) -> tuple[AnnotationMutation, ...]:
        return tuple(
            AnnotationMutation(
                annotation_id=uuid4(),
                page_number=1,
                tool="pen",
                layer_key="default",
                bounds={"x": 0.1, "y": 0.1, "width": 0.2, "height": 0.2},
                payload={
                    "kind": "stroke",
                    "samples": [
                        {
                            "x": 0.1,
                            "y": 0.1,
                            "pointer": "pen",
                            "pressure": 0.5,
                            "tiltX": 0,
                            "tiltY": 0,
                            "timestamp": 1,
                        },
                        {
                            "x": 0.2,
                            "y": 0.2,
                            "pointer": "pen",
                            "pressure": 0.5,
                            "tiltX": 0,
                            "tiltY": 0,
                            "timestamp": 2,
                        },
                    ],
                },
                color="#111111",
                thickness=Decimal("2.00"),
                opacity=Decimal("1.000"),
            )
            for _ in range(count)
        )

    with CaptureQueriesContext(connection) as small_q:
        res_small = sync_annotations(
            user=user,
            document_id=document_id,
            document_version_id=document_version_id,
            idempotency_key=uuid4(),
            expected_revision=0,
            annotations=_mutations(2),
            deleted_ids=(),
            page_count=10,
        )

    with CaptureQueriesContext(connection) as large_q:
        res_large = sync_annotations(
            user=user,
            document_id=document_id,
            document_version_id=document_version_id,
            idempotency_key=uuid4(),
            expected_revision=res_small.collection_revision,
            annotations=_mutations(25),
            deleted_ids=(),
            page_count=10,
        )

    assert len(res_large.annotations) == 25
    # Batched sync must stay flat regardless of mutation count (2 vs 25 strokes).
    assert len(large_q) == len(small_q)
    assert len(large_q) <= 12


@pytest.mark.django_db
def test_notification_summary_supports_etag_304() -> None:
    from apps.notifications.models import NotificationCounter

    user = _make_user(email="notif-etag@example.com")
    client = APIClient()
    client.force_authenticate(user=user)

    r1 = client.get("/api/v1/notifications/summary")
    assert r1.status_code == 200
    etag = r1.headers.get("ETag")
    assert etag
    assert r1.headers.get("Cache-Control") == "private, no-cache"

    r2 = client.get("/api/v1/notifications/summary", HTTP_IF_NONE_MATCH=etag)
    assert r2.status_code == 304
    assert r2.headers.get("ETag") == etag

    # Bumping the user's notification counter revision breaks the old ETag.
    NotificationCounter.objects.update_or_create(
        user=user, defaults={"unread_count": 1, "revision": 1}
    )
    r3 = client.get("/api/v1/notifications/summary", HTTP_IF_NONE_MATCH=etag)
    assert r3.status_code == 200
    assert r3.headers.get("ETag") != etag


@pytest.mark.django_db
def test_avatar_managed_file_preserves_private_no_store_policy(
    tmp_path: Any, settings: Any
) -> None:
    settings.MEDIA_ROOT = tmp_path
    settings.CONTENT_REQUIRE_CLEAN_SCAN = False
    user = _make_user(email="avatar-nostore@example.com")
    # Minimal valid 1x1 PNG bytes.
    png_bytes = (
        b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01"
        b"\x08\x02\x00\x00\x00\x90wS\xde\x00\x00\x00\x0cIDATx\x9cc\xf8\x0f\x00"
        b"\x00\x01\x01\x00\x05\x18\xd8N\x00\x00\x00\x00IEND\xaeB`\x82"
    )
    managed = ManagedFile.objects.create(
        owner=user,
        kind=ManagedFile.Kind.AVATAR,
        blob=SimpleUploadedFile("avatar.png", png_bytes, content_type="image/png"),
        original_name="avatar.png",
        content_type="image/png",
        size_bytes=len(png_bytes),
        checksum_sha256="a" * 64,
        validation_status=ManagedFile.ValidationStatus.READY,
        scan_status=ManagedFile.ScanStatus.NOT_CONFIGURED,
    )
    user.profile_image = managed
    user.save(update_fields=["profile_image"])

    client = APIClient()
    client.force_authenticate(user=user)
    r1 = client.get(f"/api/v1/files/{managed.id}/view")
    assert r1.status_code == 200
    assert r1.headers.get("Cache-Control") == "private, no-store"
    assert "ETag" not in r1.headers


@pytest.mark.django_db
def test_entitlement_memoization_respects_request_boundary_and_queryset_update() -> None:
    user = _make_user(email="entitlement-boundary@example.com")
    entitlement_premium, _ = EntitlementDefinition.objects.get_or_create(
        code="content.premium",
        defaults={"name": "Premium Content", "is_active": True},
    )
    grant = EntitlementGrant.objects.create(
        user=user,
        entitlement=entitlement_premium,
        status=EntitlementGrant.Status.ACTIVE,
        source_type=EntitlementGrant.SourceType.MANUAL,
        source_id=uuid4(),
        starts_at=timezone.now() - timedelta(minutes=5),
        ends_at=timezone.now() + timedelta(days=7),
    )
    assert entitlement_decision(user=user, entitlement_code="content.premium").allowed is True

    # Simulate an out-of-band QuerySet.update() (bypasses post_save) followed by a new HTTP request.
    EntitlementGrant.objects.filter(pk=grant.pk).update(
        ends_at=timezone.now() - timedelta(seconds=1)
    )
    client = APIClient()
    client.force_authenticate(user=user)
    assert client.get("/api/v1/notifications/summary").status_code == 200
    assert entitlement_decision(user=user, entitlement_code="content.premium").allowed is False


@pytest.mark.django_db
def test_study_plan_v3_config_memoizes_within_request_and_invalidates_on_write() -> None:
    from apps.study_plans.v3_models import CohortRolloutRule, PlannerConfigVersion
    from apps.study_plans.v3_services import active_planner_config, is_v3_enabled_for_user

    program = AcademicProgram.objects.create(
        code="perf-v3-med", name_en="Perf V3 Med", name_ar="طب 3"
    )
    cohort = StudentCohort.objects.create(
        program=program,
        code="perf-v3-y1",
        name_en="Year 1",
        name_ar="السنة 1",
        is_active=True,
    )
    user = _make_user(email="v3-memo@example.com", cohort=cohort)
    cfg = PlannerConfigVersion.objects.create(
        version_number=9991,
        status=PlannerConfigVersion.Status.PUBLISHED,
        config={"universal_premium_rollout": True},
    )
    rule = CohortRolloutRule.objects.create(
        cohort=cohort,
        enabled=True,
        shadow_mode=False,
        config_version=cfg,
    )

    with CaptureQueriesContext(connection) as queries:
        enabled, _ = is_v3_enabled_for_user(user)
        effective1, _ = active_planner_config(user)
        effective2, _ = active_planner_config(user)

    assert enabled is True
    assert effective1["ai_provider"] == effective2["ai_provider"]
    # Single CohortRolloutRule select_related('config_version') query shared across all 3 calls.
    assert len(queries) == 1

    # Disabling the rollout rule must invalidate immediately.
    rule.enabled = False
    rule.save(update_fields=["enabled"])
    enabled_after, _ = is_v3_enabled_for_user(user)
    assert enabled_after is False
