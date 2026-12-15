"""PostgreSQL 18.4 integration & concurrency tests for Store 1.0, Lock Coin, and Appearance."""

from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta
from uuid import uuid4
from zoneinfo import ZoneInfo

import pytest
from django.core.management import call_command
from django.core.management.base import CommandError
from django.db import close_old_connections
from django.test import override_settings
from django.utils import timezone
from rest_framework.test import APIClient

from apps.accounts.tests.helpers import create_user
from apps.cosmetics.lock_coin_services import (
    AlreadyOwnedError,
    InsufficientCoinsError,
    award_lock_coin,
    create_policy_version,
    ensure_store_v1_catalog,
    get_active_policy,
    purchase_theme,
)
from apps.cosmetics.models import (
    CosmeticEquipment,
    CosmeticOwnership,
    CosmeticProduct,
    LockCoinAccount,
    LockCoinLedgerEntry,
    ThemePurchase,
)
from apps.cosmetics.publication import validate_palette
from apps.cosmetics.theme_catalog import STORE_V1_THEME_PRICE, STORE_V1_THEMES
from apps.xp.models import XpBalance

pytestmark = pytest.mark.django_db


def _client(user) -> APIClient:
    client = APIClient()
    client.force_authenticate(user=user)
    return client


def _grant_coins_for_test(user, amount: int) -> None:
    policy = get_active_policy()
    account, _ = LockCoinAccount.objects.get_or_create(user=user)
    account.balance += amount
    account.lifetime_earned += amount
    account.revision += 1
    account.save(update_fields=["balance", "lifetime_earned", "revision", "updated_at"])
    LockCoinLedgerEntry.objects.create(
        user=user,
        amount=amount,
        balance_after=account.balance,
        entry_type=LockCoinLedgerEntry.EntryType.ADMIN_GRANT,
        source=LockCoinLedgerEntry.Source.ADMIN_GRANT,
        event_id=f"test-grant-{uuid4()}",
        dedupe_key=f"test-grant-{uuid4()}",
        evidence_key="",
        policy=policy,
        policy_version=policy.version,
        study_date=timezone.localdate(),
        study_week="2026-W50",
    )


def test_store_v1_catalog_has_15_wcag_themes_at_750_coins():
    products = ensure_store_v1_catalog()
    assert len(STORE_V1_THEMES) == 15
    assert len(products) == 15
    for product in products:
        assert product.kind == CosmeticProduct.Kind.THEME
        assert product.status == CosmeticProduct.Status.ACTIVE
        assert product.price_coins == STORE_V1_THEME_PRICE == 750
        validate_palette(product.default_palette)


def test_daily_login_single_reward_per_day_and_admin_excluded():
    student = create_user(email="coin-login@example.com")
    admin = create_user(email="coin-admin@example.com", is_staff=True, is_superuser=True)
    # Two sessions must be on the same Tripoli study day, even when CI runs
    # shortly before local midnight. Freeze the event time and policy window.
    now = datetime(2026, 12, 14, 10, 0, tzinfo=ZoneInfo("Africa/Tripoli"))
    policy = get_active_policy()
    policy.effective_from = now - timedelta(days=1)
    policy.save(update_fields=["effective_from"])

    first = award_lock_coin(
        user_id=student.pk,
        source=LockCoinLedgerEntry.Source.DAILY_LOGIN,
        event_id="session-1",
        occurred_at=now,
    )
    second = award_lock_coin(
        user_id=student.pk,
        source=LockCoinLedgerEntry.Source.DAILY_LOGIN,
        event_id="session-2",
        occurred_at=now + timedelta(hours=2),
    )
    admin_res = award_lock_coin(
        user_id=admin.pk,
        source=LockCoinLedgerEntry.Source.DAILY_LOGIN,
        event_id="admin-session-1",
        occurred_at=now,
    )

    assert first.awarded == 10
    assert second.awarded == 0
    assert second.deduplicated is True
    assert admin_res.awarded == 0
    assert admin_res.skipped_reason == "ineligible_user"
    assert LockCoinAccount.objects.get(user=student).balance == 10
    assert not XpBalance.objects.filter(user=student).exists()

    next_day = award_lock_coin(
        user_id=student.pk,
        source=LockCoinLedgerEntry.Source.DAILY_LOGIN,
        event_id="session-next-day",
        occurred_at=now + timedelta(days=1),
    )
    assert next_day.awarded == 10
    assert LockCoinAccount.objects.get(user=student).balance == 20


def test_evidence_deduplication_prevents_double_reward_across_task_and_off_plan():
    student = create_user(email="coin-dedupe@example.com")
    now = timezone.now() + timedelta(minutes=1)
    shared_evidence = "quiz:attempt-9001"

    r1 = award_lock_coin(
        user_id=student.pk,
        source=LockCoinLedgerEntry.Source.PRACTICE_TASK,
        event_id="task:attempt-9001",
        evidence_key=shared_evidence,
        occurred_at=now,
    )
    r2 = award_lock_coin(
        user_id=student.pk,
        source=LockCoinLedgerEntry.Source.OFF_PLAN_PRACTICE,
        event_id="offplan:attempt-9001",
        evidence_key=shared_evidence,
        occurred_at=now,
    )

    assert r1.awarded == 15
    assert r2.awarded == 0
    assert r2.deduplicated is True
    assert LockCoinAccount.objects.get(user=student).balance == 15


def test_daily_category_global_and_weekly_5day_caps_with_rest_days():
    student = create_user(email="coin-caps@example.com")
    policy = get_active_policy()
    policy.effective_from = datetime(2026, 1, 1, 0, 0, tzinfo=ZoneInfo("Africa/Tripoli"))
    policy.save(update_fields=["effective_from"])

    tripoli = ZoneInfo("Africa/Tripoli")
    day1 = datetime(2026, 12, 14, 10, 0, tzinfo=tripoli)  # Monday

    # Daily login: +10 (total 10)
    assert (
        award_lock_coin(
            user_id=student.pk,
            source=LockCoinLedgerEntry.Source.DAILY_LOGIN,
            event_id="d1-login",
            occurred_at=day1,
        ).awarded
        == 10
    )

    # 4 tasks of 15 -> capped at 45/day (total 55)
    task_awards = [
        award_lock_coin(
            user_id=student.pk,
            source=LockCoinLedgerEntry.Source.READING_TASK
            if i % 2 == 0
            else LockCoinLedgerEntry.Source.PRACTICE_TASK,
            event_id=f"d1-task-{i}",
            evidence_key=f"ev-d1-task-{i}",
            occurred_at=day1 + timedelta(minutes=i + 1),
        ).awarded
        for i in range(4)
    ]
    assert task_awards == [15, 15, 15, 0]

    # Off-plan cap is 30/day, but remaining global daily cap is 80 - 55 = 25!
    op1 = award_lock_coin(
        user_id=student.pk,
        source=LockCoinLedgerEntry.Source.OFF_PLAN_PRACTICE,
        event_id="d1-op-1",
        evidence_key="ev-d1-op-1",
        occurred_at=day1 + timedelta(minutes=10),
    )
    op2 = award_lock_coin(
        user_id=student.pk,
        source=LockCoinLedgerEntry.Source.OFF_PLAN_REVIEW,
        event_id="d1-op-2",
        evidence_key="ev-d1-op-2",
        occurred_at=day1 + timedelta(minutes=11),
    )
    goal = award_lock_coin(
        user_id=student.pk,
        source=LockCoinLedgerEntry.Source.DAILY_GOAL,
        event_id="d1-goal",
        occurred_at=day1 + timedelta(minutes=12),
    )
    assert op1.awarded == 15
    assert op2.awarded == 10
    assert goal.awarded == 0
    assert goal.capped is True
    assert LockCoinAccount.objects.get(user=student).balance == 80

    # Study on 4 more distinct days in the same ISO week with a rest day (Tue/Thu/Fri/Sun).
    # 5th distinct study day automatically triggers +50 weekly bonus OUTSIDE the daily cap!
    rest_week_offsets = (
        1,
        3,
        4,
        6,
    )  # Tue, Thu, Fri, Sun -> 5 distinct days total (Mon, Tue, Thu, Fri, Sun)
    bonuses = []
    for idx, offset in enumerate(rest_week_offsets):
        res = award_lock_coin(
            user_id=student.pk,
            source=LockCoinLedgerEntry.Source.READING_TASK,
            event_id=f"week-day-{idx}",
            evidence_key=f"ev-week-day-{idx}",
            occurred_at=day1 + timedelta(days=offset),
        )
        assert res.awarded == 15
        bonuses.append(res.bonus_awarded)
    assert bonuses == [0, 0, 0, 50]
    assert LockCoinAccount.objects.get(user=student).balance == 80 + (4 * 15) + 50


def test_historical_events_before_effective_from_are_ignored():
    student = create_user(email="coin-hist@example.com")
    policy = get_active_policy()
    past = policy.effective_from - timedelta(days=2)
    res = award_lock_coin(
        user_id=student.pk,
        source=LockCoinLedgerEntry.Source.READING_TASK,
        event_id="old-task-1",
        occurred_at=past,
    )
    assert res.awarded == 0
    assert res.skipped_reason == "before_effective_from"


def test_purchase_boundary_749_750_751_idempotency_and_no_auto_apply():
    ensure_store_v1_catalog()
    midnight = CosmeticProduct.objects.get(code="midnight")
    obsidian = CosmeticProduct.objects.get(code="obsidian")
    aurora = CosmeticProduct.objects.get(code="aurora")

    # 749 -> rejected
    u749 = create_user(email="buy-749@example.com")
    _grant_coins_for_test(u749, 749)
    with pytest.raises(InsufficientCoinsError):
        purchase_theme(user_id=u749.pk, product_id=midnight.id, idempotency_key="buy-749-1")
    assert LockCoinAccount.objects.get(user=u749).balance == 749
    assert not CosmeticOwnership.objects.filter(user=u749, product=midnight).exists()

    # 750 -> succeeds, balance 0, NOT auto-equipped, idempotent retry returns same purchase
    u750 = create_user(email="buy-750@example.com")
    _grant_coins_for_test(u750, 750)
    res = purchase_theme(user_id=u750.pk, product_id=obsidian.id, idempotency_key="buy-750-1")
    assert res.balance == 0
    assert res.idempotent is False
    assert not CosmeticEquipment.objects.filter(user=u750, slot=CosmeticProduct.Kind.THEME).exists()

    retry = purchase_theme(user_id=u750.pk, product_id=obsidian.id, idempotency_key="buy-750-1")
    assert retry.idempotent is True
    assert retry.balance == 0
    assert ThemePurchase.objects.filter(user=u750, product=obsidian).count() == 1

    # Repurchasing same theme with new key -> AlreadyOwnedError
    _grant_coins_for_test(u750, 750)
    with pytest.raises(AlreadyOwnedError):
        purchase_theme(user_id=u750.pk, product_id=obsidian.id, idempotency_key="buy-750-2")
    assert LockCoinAccount.objects.get(user=u750).balance == 750

    # 751 -> succeeds, balance 1
    u751 = create_user(email="buy-751@example.com")
    _grant_coins_for_test(u751, 751)
    res751 = purchase_theme(user_id=u751.pk, product_id=aurora.id, idempotency_key="buy-751-1")
    assert res751.balance == 1


@pytest.mark.django_db(transaction=True)
def test_concurrent_purchases_never_double_spend_or_go_negative_on_postgres():
    ensure_store_v1_catalog()
    midnight = CosmeticProduct.objects.get(code="midnight")
    ocean = CosmeticProduct.objects.get(code="ocean")
    student = create_user(email="buy-race@example.com")
    _grant_coins_for_test(student, 750)

    def _buy(product_id, key):
        close_old_connections()
        try:
            purchase_theme(user_id=student.pk, product_id=product_id, idempotency_key=key)
            return "ok"
        except (InsufficientCoinsError, AlreadyOwnedError):
            return "rejected"
        finally:
            close_old_connections()

    with ThreadPoolExecutor(max_workers=2) as pool:
        f1 = pool.submit(_buy, midnight.id, "race-key-1")
        f2 = pool.submit(_buy, ocean.id, "race-key-2")
        outcomes = sorted([f1.result(), f2.result()])

    assert outcomes == ["ok", "rejected"]
    account = LockCoinAccount.objects.get(user=student)
    assert account.balance == 0
    assert CosmeticOwnership.objects.filter(user=student).count() == 1


def test_store_api_apply_theme_and_feature_flags_preserve_ownership():
    ensure_store_v1_catalog()
    student = create_user(email="store-api@example.com")
    _grant_coins_for_test(student, 1000)
    client = _client(student)

    themes_res = client.get("/api/v1/store/themes")
    assert themes_res.status_code == 200
    assert len(themes_res.json()["themes"]) == 15
    assert len(themes_res.json()["free_themes"]) == 4

    midnight = next(item for item in themes_res.json()["themes"] if item["code"] == "midnight")
    buy_res = client.post(
        f"/api/v1/store/themes/{midnight['id']}/purchase",
        {"idempotency_key": "api-buy-midnight-1"},
        format="json",
    )
    assert buy_res.status_code == 201
    assert buy_res.json()["balance"] == 250
    assert buy_res.json()["auto_applied"] is False

    # Non-existent theme -> 404
    missing = client.post(
        f"/api/v1/store/themes/{uuid4()}/purchase",
        {"idempotency_key": "api-buy-missing"},
        format="json",
    )
    assert missing.status_code == 404

    # Unowned theme apply -> 403
    unowned = client.post("/api/v1/store/themes/apply", {"theme_code": "obsidian"}, format="json")
    assert unowned.status_code == 403

    # Owned theme apply -> 200
    applied = client.post("/api/v1/store/themes/apply", {"theme_code": "midnight"}, format="json")
    assert applied.status_code == 200
    assert applied.json()["active_theme"]["code"] == "midnight"

    # When PAID_THEMES_ENABLED is turned OFF: new purchase is blocked (403),
    # but owned theme remains owned & equippable and balance stays intact!
    with override_settings(PAID_THEMES_ENABLED=False):
        obsidian = next(item for item in themes_res.json()["themes"] if item["code"] == "obsidian")
        blocked = client.post(
            f"/api/v1/store/themes/{obsidian['id']}/purchase",
            {"idempotency_key": "api-buy-blocked"},
            format="json",
        )
        assert blocked.status_code == 403
        reapply = client.post(
            "/api/v1/store/themes/apply", {"theme_code": "midnight"}, format="json"
        )
        assert reapply.status_code == 200
        assert reapply.json()["active_theme"]["code"] == "midnight"

    # Reset to default preserves ownership
    reset_res = client.post("/api/v1/store/themes/apply", {"theme_code": "default"}, format="json")
    assert reset_res.status_code == 200
    assert reset_res.json()["active_theme"]["source"] == "builtin"
    assert CosmeticOwnership.objects.filter(user=student, product__code="midnight").exists()

    # Rules & paginated ledger endpoints
    rules_res = client.get("/api/v1/store/rules")
    assert rules_res.status_code == 200
    assert rules_res.json()["daily_cap"] == 80
    assert rules_res.json()["weekly_5day_reward"] == 50
    assert rules_res.json()["auto_reading_rewards_enabled"] is False

    ledger_res = client.get("/api/v1/store/ledger")
    assert ledger_res.status_code == 200
    assert len(ledger_res.json()["results"]) >= 2


def test_admin_policy_versioning_and_staging_demo_seeder():
    admin = create_user(email="policy-admin@example.com", is_staff=True, is_superuser=True)
    v2 = create_policy_version(
        actor=admin,
        reason="Adjust off-plan review bonus for semester review",
        overrides={"off_plan_review_reward": 12},
    )
    assert v2.version == 2
    assert v2.is_active is True
    assert v2.off_plan_review_reward == 12
    assert v2.default_theme_price == 750

    # Staging demo command produces exact 1,250 balance derived from ledger + 2 owned themes
    call_command("seed_store_staging_demo")
    # Idempotent on re-run
    call_command("seed_store_staging_demo")

    from apps.accounts.models import User

    demo = User.objects.get(email="card.demo@lockin.local")
    account = LockCoinAccount.objects.get(user=demo)
    assert account.balance == 1250
    assert account.lifetime_earned == 2750
    assert account.lifetime_spent == 1500
    ledger_sum = sum(LockCoinLedgerEntry.objects.filter(user=demo).values_list("amount", flat=True))
    assert ledger_sum == 1250
    owned_codes = set(
        CosmeticOwnership.objects.filter(user=demo).values_list("product__code", flat=True)
    )
    assert owned_codes == {"midnight", "sandstone"}

    # Refuses to run in production
    with (
        override_settings(ENVIRONMENT="production", DEPLOYMENT_ENVIRONMENT="production"),
        pytest.raises(CommandError),
    ):
        call_command("seed_store_staging_demo")
