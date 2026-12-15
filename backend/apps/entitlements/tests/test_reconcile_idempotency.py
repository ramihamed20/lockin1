"""Regression tests for idempotent entitlement reconciliation and cached sysconfig."""

from datetime import timedelta

import pytest
from django.contrib.auth.models import Group
from django.core.management import call_command
from django.utils import timezone

from apps.accounts.roles import Role
from apps.accounts.tests.helpers import create_user
from apps.education.tests.helpers import create_admin
from apps.entitlements.models import EntitlementGrant, EntitlementGrantAudit
from apps.entitlements.services import sync_subscription_entitlements
from apps.subscriptions.models import Subscription
from apps.subscriptions.services import create_trial_for_user
from apps.system_configuration.services import (
    get_configuration_value,
    invalidate_configuration_cache,
    update_configuration,
)

pytestmark = pytest.mark.django_db


def test_sync_subscription_entitlements_is_idempotent_with_no_extra_audits() -> None:
    student = create_user(email="idempotent-sync@example.com")
    subscription, _ = create_trial_for_user(user=student, source_reference="test")
    grants_before = list(EntitlementGrant.objects.filter(source_id=subscription.id).order_by("id"))
    assert grants_before
    revisions_before = [grant.revision for grant in grants_before]
    audits_before = EntitlementGrantAudit.objects.filter(grant__in=grants_before).count()

    sync_subscription_entitlements(subscription_id=subscription.id)
    call_command("reconcile_commerce")

    grants_after = list(EntitlementGrant.objects.filter(source_id=subscription.id).order_by("id"))
    assert [grant.revision for grant in grants_after] == revisions_before
    assert EntitlementGrantAudit.objects.filter(grant__in=grants_after).count() == audits_before


def test_reconcile_commerce_skips_old_terminal_subscriptions_without_all() -> None:
    student = create_user(email="old-terminal-sub@example.com")
    subscription, _ = create_trial_for_user(user=student, source_reference="test")
    EntitlementGrant.objects.filter(source_id=subscription.id).update(
        status=EntitlementGrant.Status.REVOKED
    )
    old_stamp = timezone.now() - timedelta(days=10)
    Subscription.objects.filter(id=subscription.id).update(
        status=Subscription.Status.EXPIRED,
        trial_started_at=old_stamp - timedelta(days=7),
        trial_ends_at=old_stamp,
        ended_at=old_stamp,
        updated_at=old_stamp,
    )
    before = EntitlementGrantAudit.objects.filter(grant__source_id=subscription.id).count()
    call_command("reconcile_commerce")
    assert EntitlementGrantAudit.objects.filter(grant__source_id=subscription.id).count() == before


@pytest.mark.django_db(transaction=True)
def test_system_configuration_cache_hits_and_invalidates_on_update(
    django_assert_num_queries: object,
) -> None:
    Group.objects.get_or_create(name=Role.ADMINISTRATOR.value)
    admin = create_admin(email="sysconfig-cache-admin@example.com")
    invalidate_configuration_cache("platform.maintenance_mode")
    assert get_configuration_value("platform.maintenance_mode") is False
    # Second read within TTL hits cache without querying PostgreSQL.
    with django_assert_num_queries(0):  # type: ignore[operator]
        assert get_configuration_value("platform.maintenance_mode") is False

    try:
        update_configuration(
            key="platform.maintenance_mode",
            value=True,
            expected_version=1,
            actor=admin,
            reason="Verify cache invalidation on maintenance toggle",
            source="test",
        )
        assert get_configuration_value("platform.maintenance_mode") is True
    finally:
        update_configuration(
            key="platform.maintenance_mode",
            value=False,
            expected_version=2,
            actor=admin,
            reason="Restore maintenance mode after cache invalidation test",
            source="test",
        )
        assert get_configuration_value("platform.maintenance_mode") is False
