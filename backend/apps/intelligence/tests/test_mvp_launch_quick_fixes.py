"""Focused regression tests for Tonight's MVP Quick Fixes (QF-01..QF-08) and temporary safety fences."""

from __future__ import annotations

from datetime import date, timedelta
from unittest.mock import patch
from uuid import uuid4

from django.conf import settings
from django.test import TestCase, override_settings
from django.utils import timezone
from rest_framework.test import APIClient

from apps.accounts.models import User
from apps.intelligence.models import (
    LearnerConceptState,
    LearningEvidence,
    LearningEvent,
)
from apps.intelligence.outbox import _normalize_target_type, process_outbox_batch
from apps.knowledge.models import CanonicalConcept, ContentAnchor
from apps.study_plans.models import StudyPlanItem
from apps.study_plans.v3_models import PlanPatchProposal, PlanRevision, StudyPlan, TaskPoolItem
from apps.study_plans.v3_services import create_study_plan
from rest_framework.exceptions import ValidationError


class MVPLaunchQuickFixesTest(TestCase):
    def setUp(self) -> None:
        self.user = User.objects.create_user(
            email="mvp_student@example.com",
            password="StrongPassword123!",
            full_name="MVP Student",
            is_email_verified=True,
        )
        self.other = User.objects.create_user(
            email="mvp_other@example.com",
            password="StrongPassword123!",
            full_name="Other Student",
            is_email_verified=True,
        )
        self.client = APIClient()
        self.client.force_authenticate(user=self.user)

    def test_qf05_safe_default_settings_declared(self) -> None:
        self.assertFalse(getattr(settings, "STUDY_PLAN_V3_ENABLED", True))
        self.assertEqual(getattr(settings, "STUDY_PLAN_V3_USER_IDS", ["unexpected"]), [])
        self.assertTrue(getattr(settings, "STUDY_PLAN_V3_SINGLE_ACTIVE_PLAN_MVP", False))
        self.assertFalse(getattr(settings, "INTELLIGENCE_PLAN_PATCH_MUTATIONS_ENABLED", True))

    @override_settings(INTELLIGENCE_PLAN_PATCH_MUTATIONS_ENABLED=False)
    def test_qf01_and_fence1_plan_patch_mutations_denied_and_privacy_preserved(self) -> None:
        proposal = PlanPatchProposal.objects.create(
            user=self.user,
            patch_type=PlanPatchProposal.PatchType.INJECT_RECOVERY_TASK,
            title="Recovery Task",
            estimated_minutes=15,
            status=PlanPatchProposal.Status.APPLIED,
        )
        with patch("apps.intelligence.p2_views._has_premium", return_value=False):
            r_rollback_expired = self.client.post(
                f"/api/v1/intelligence/plan-patches/{proposal.pk}/rollback",
                format="json",
            )
            self.assertEqual(r_rollback_expired.status_code, 403)
            # Post-expiry privacy endpoints remain accessible (D20).
            r_mem = self.client.get("/api/v1/intelligence/memory")
            self.assertEqual(r_mem.status_code, 200)
            r_export = self.client.get("/api/v1/intelligence/memory/export")
            self.assertEqual(r_export.status_code, 200)

        with patch("apps.intelligence.p2_views._has_premium", return_value=True):
            r_create = self.client.post(
                "/api/v1/intelligence/plan-patches",
                {"title": "Test", "estimated_minutes": 15},
                format="json",
            )
            r_apply = self.client.post(
                f"/api/v1/intelligence/plan-patches/{proposal.pk}/apply",
                {"confirm_token": "abc"},
                format="json",
            )
            r_rollback = self.client.post(
                f"/api/v1/intelligence/plan-patches/{proposal.pk}/rollback",
                format="json",
            )
            r_starmo = self.client.post(
                "/api/v1/intelligence/starmo/action",
                {"action": "propose_study_plan_patch", "params": {"title": "Test"}},
                format="json",
            )
            self.assertEqual(r_create.status_code, 403)
            self.assertEqual(r_apply.status_code, 403)
            self.assertEqual(r_rollback.status_code, 403)
            self.assertEqual(r_starmo.status_code, 403)

    @override_settings(INTELLIGENCE_PLAN_PATCH_MUTATIONS_ENABLED=True)
    def test_qf02_malformed_uuid_and_int_return_400_not_500(self) -> None:
        with (
            patch("apps.intelligence.p2_views._has_premium", return_value=True),
            patch("apps.intelligence.p2_views.is_flag_enabled", return_value=True),
            patch("apps.study_plans.v3_views.is_v3_enabled_for_user", return_value=(True, None)),
            patch("apps.entitlements.access_permissions.subscription_access_decision") as mock_sub,
        ):
            mock_sub.return_value.allowed = True
            r_pool = self.client.get("/api/v1/study-plan/v3/pool?plan_id=not-a-uuid&limit=abc")
            self.assertEqual(r_pool.status_code, 400)

            r_replan = self.client.post(
                "/api/v1/study-plan/v3/replan",
                {"client_request_id": "bad-uuid"},
                format="json",
            )
            self.assertEqual(r_replan.status_code, 400)

            r_resp = self.client.post(
                f"/api/v1/intelligence/recommendations/{uuid4()}/respond",
                {"action": "snooze", "snooze_hours": "not-an-int"},
                format="json",
            )
            self.assertEqual(r_resp.status_code, 400)

            r_patch = self.client.post(
                "/api/v1/intelligence/plan-patches",
                {"plan_id": "bad-uuid", "estimated_minutes": "abc"},
                format="json",
            )
            self.assertEqual(r_patch.status_code, 400)

    def test_qf07_legacy_patch_and_delete_blocked_on_v3_managed_task(self) -> None:
        pool_item = TaskPoolItem.objects.create(
            user=self.user,
            dedupe_key=f"mvp-qf07-{uuid4()}",
            title="V3 Managed Reading",
            activity=TaskPoolItem.Activity.READING,
            estimated_minutes=20,
        )
        v3_item = StudyPlanItem.objects.create(
            user=self.user,
            pool_item=pool_item,
            title="V3 Managed Reading",
            activity=StudyPlanItem.Activity.READING,
            scheduled_date=date.today(),
            duration_minutes=20,
        )
        legacy_item = StudyPlanItem.objects.create(
            user=self.user,
            title="Legacy Manual Session",
            activity=StudyPlanItem.Activity.MANUAL,
            scheduled_date=date.today(),
            duration_minutes=25,
        )
        with patch("apps.entitlements.access_permissions.subscription_access_decision") as mock_sub:
            mock_sub.return_value.allowed = True
            r_patch = self.client.patch(
                f"/api/v1/study-plan/items/{v3_item.pk}",
                {"title": "Tampered"},
                format="json",
            )
            r_del = self.client.delete(f"/api/v1/study-plan/items/{v3_item.pk}")
            self.assertEqual(r_patch.status_code, 409)
            self.assertEqual(r_del.status_code, 409)
            v3_item.refresh_from_db()
            self.assertEqual(v3_item.title, "V3 Managed Reading")

            # Legitimate legacy item still works.
            r_leg = self.client.patch(
                f"/api/v1/study-plan/items/{legacy_item.pk}",
                {"title": "Updated Legacy"},
                format="json",
            )
            self.assertEqual(r_leg.status_code, 200)

    @override_settings(STUDY_PLAN_V3_SINGLE_ACTIVE_PLAN_MVP=True)
    def test_fence2_single_active_plan_mvp_blocks_second_plan_without_altering_first(self) -> None:
        existing = StudyPlan.objects.create(
            user=self.user,
            title="First Active Plan",
            goal_type=StudyPlan.GoalType.CUSTOM_DATE,
            target_date=date.today() + timedelta(days=14),
            status=StudyPlan.Status.ACTIVE,
        )
        with self.assertRaises(ValidationError) as ctx:
            create_study_plan(
                self.user,
                {
                    "title": "Second Active Plan",
                    "goal_type": StudyPlan.GoalType.CUSTOM_DATE,
                    "target_date": date.today() + timedelta(days=21),
                },
            )
        self.assertIn("single_active_plan_mvp", str(ctx.exception.get_codes()))
        existing.refresh_from_db()
        self.assertEqual(existing.status, StudyPlan.Status.ACTIVE)
        self.assertEqual(StudyPlan.objects.filter(user=self.user).count(), 1)

    def test_qf08_active_study_target_type_alignment_and_legacy_alias(self) -> None:
        self.assertEqual(
            _normalize_target_type("active_study_question"),
            ContentAnchor.TargetType.ACTIVE_STUDY_KEY,
        )
        self.assertEqual(
            _normalize_target_type("active_study_key"),
            ContentAnchor.TargetType.ACTIVE_STUDY_KEY,
        )
        concept = CanonicalConcept.objects.create(
            canonical_key=f"mvp_as_{uuid4().hex[:8]}",
            title_en="Enamel Structure",
            title_ar="بنية المينا",
            status=CanonicalConcept.Status.PUBLISHED,
        )
        anchor_key = f"as_q_{uuid4().hex[:10]}"
        ContentAnchor.objects.create(
            concept=concept,
            target_type=ContentAnchor.TargetType.ACTIVE_STUDY_KEY,
            target_id=anchor_key,
            status=ContentAnchor.Status.ACTIVE,
            review_status=ContentAnchor.ReviewStatus.APPROVED,
            relevance_weight=1.0,
        )
        from apps.intelligence.events import emit_learning_event

        with patch("apps.intelligence.flags.is_flag_enabled", return_value=True):
            # Legacy event target_type='active_study_question' still resolves via alias.
            emit_learning_event(
                user=self.user,
                event_type=LearningEvent.EventType.ACTIVE_STUDY_ANSWERED,
                source_system="focus",
                source_record_id=f"legacy-{uuid4().hex[:8]}",
                occurred_at=timezone.now(),
                payload={
                    "target_type": "active_study_question",
                    "target_id": anchor_key,
                    "item_key": f"active_study:{anchor_key}",
                    "was_correct": True,
                    "difficulty": "medium",
                    "item_type": "single_choice",
                },
            )
            process_outbox_batch(batch_size=20)

        self.assertEqual(
            LearningEvidence.objects.filter(user=self.user, concept=concept).count(), 1
        )
        state = LearnerConceptState.objects.get(user=self.user, concept=concept)
        self.assertIsNotNone(state.understanding_score)
