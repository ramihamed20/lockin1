from argparse import Namespace
from datetime import timedelta

import pytest

from apps.entitlements.services import entitlement_decision
from apps.subscriptions.models import Subscription
from seed_bench_data import Loader


@pytest.mark.django_db
def test_seeded_trial_enables_the_protected_benchmark_workload(settings):
    settings.FREE_TRIAL_CREATION_ENABLED = False
    loader = Loader(Namespace(users=1, batch_size=1, password_seed="synthetic-fixture"))

    [user] = loader.build_accounts()

    assert not loader.warnings
    assert loader.created["trials_created"] == 1
    assert entitlement_decision(user=user, entitlement_code="content.premium").allowed
    assert settings.FREE_TRIAL_CREATION_ENABLED is False


@pytest.mark.django_db
def test_seeding_an_expired_fixture_reports_that_it_needs_fresh_accounts():
    args = Namespace(users=1, batch_size=1, password_seed="synthetic-fixture")
    loader = Loader(args)
    [user] = loader.build_accounts()
    Subscription.objects.filter(account__primary_user=user).update(
        trial_ends_at=loader.now + timedelta(seconds=1)
    )
    later = Loader(args)
    later.now += timedelta(minutes=1)

    later.build_accounts()

    assert later.created["trials_created"] == 0
    assert any("seed a fresh database" in warning for warning in later.warnings)
