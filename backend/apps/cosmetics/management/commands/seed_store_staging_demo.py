"""Staging-only idempotent demo seeder for card.demo@lockin.local.

Creates isolated synthetic Lock Coin ledger entries summing to 2,750 earned,
purchases two Store 1.0 themes (midnight and sandstone, 750 each = 1,500 spent),
resulting in an exact ledger-derived balance of 1,250 Lock Coin.

Never mutates real accounts, never runs in production, and never hardcodes or logs passwords.
"""

import os
from datetime import timedelta

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction
from django.utils import timezone

from apps.accounts.models import User
from apps.cosmetics.lock_coin_services import (
    ensure_store_v1_catalog,
    get_active_policy,
    purchase_theme,
    study_day_and_week,
)
from apps.cosmetics.models import (
    CosmeticProduct,
    LockCoinAccount,
    LockCoinLedgerEntry,
)

DEMO_EMAIL = "card.demo@lockin.local"
DEMO_OWNED_THEMES = ("midnight", "sandstone")
# Structured schedule summing to 2,750 Lock Coin earned - 1,500 spent (2 * 750) = 1,250 balance.


class Command(BaseCommand):
    help = "Seed isolated Store 1.0 & Lock Coin demo data for card.demo@lockin.local (staging)."

    def handle(self, *args: object, **options: object) -> None:
        is_staging = getattr(settings, "DEPLOYMENT_ENVIRONMENT", "") == "staging"
        is_testing = getattr(settings, "ENVIRONMENT", "") == "testing"
        if not (is_staging or is_testing):
            raise CommandError("seed_store_staging_demo may only run in staging or testing.")

        ensure_store_v1_catalog()
        policy = get_active_policy()

        user, created = User.objects.get_or_create(
            email=DEMO_EMAIL,
            defaults={
                "full_name": "Demo Student",
                "is_active": True,
                "status": User.Status.ACTIVE,
                "email_verified_at": timezone.now(),
            },
        )
        if created:
            password = os.environ.get("STAGING_DEMO_PASSWORD", "").strip()
            if password:
                user.set_password(password)
            else:
                user.set_unusable_password()
            user.save(update_fields=["password"])

        # Deterministic reward ledger totaling 2,750 Lock Coin across 11 weeks
        # (per week: 5 days x [10 login + 15 read + 15 practice] = 200 + 50 weekly = 250).
        now = timezone.now()
        with transaction.atomic():
            account, _ = LockCoinAccount.objects.select_for_update().get_or_create(user=user)
            for week_idx in range(11, 0, -1):
                week_anchor = now - timedelta(weeks=week_idx)
                for day_offset in range(5):
                    day_dt = week_anchor + timedelta(days=day_offset)
                    study_date, study_week = study_day_and_week(day_dt, policy.timezone_name)
                    day_events = (
                        (
                            LockCoinLedgerEntry.Source.DAILY_LOGIN,
                            10,
                            f"demo-login-w{week_idx}-d{day_offset}",
                        ),
                        (
                            LockCoinLedgerEntry.Source.READING_TASK,
                            15,
                            f"demo-read-w{week_idx}-d{day_offset}",
                        ),
                        (
                            LockCoinLedgerEntry.Source.PRACTICE_TASK,
                            15,
                            f"demo-practice-w{week_idx}-d{day_offset}",
                        ),
                    )
                    for source, amount, ev_id in day_events:
                        dedupe_key = f"demo_seed:{ev_id}"
                        if LockCoinLedgerEntry.objects.filter(
                            user=user, dedupe_key=dedupe_key
                        ).exists():
                            continue
                        account.balance += amount
                        account.lifetime_earned += amount
                        account.revision += 1
                        account.save(
                            update_fields=["balance", "lifetime_earned", "revision", "updated_at"]
                        )
                        LockCoinLedgerEntry.objects.create(
                            user=user,
                            amount=amount,
                            balance_after=account.balance,
                            entry_type=LockCoinLedgerEntry.EntryType.DEMO_SEED,
                            source=source,
                            event_id=ev_id,
                            dedupe_key=dedupe_key,
                            evidence_key="",
                            policy=policy,
                            policy_version=policy.version,
                            study_date=study_date,
                            study_week=study_week,
                            metadata={"demo_account": True},
                        )

                # Weekly 5-day bonus (+50)
                bonus_dt = week_anchor + timedelta(days=4)
                study_date, study_week = study_day_and_week(bonus_dt, policy.timezone_name)
                bonus_ev = f"demo-weekly-w{week_idx}"
                bonus_dedupe = f"demo_seed:{bonus_ev}"
                if not LockCoinLedgerEntry.objects.filter(
                    user=user, dedupe_key=bonus_dedupe
                ).exists():
                    account.balance += 50
                    account.lifetime_earned += 50
                    account.revision += 1
                    account.save(
                        update_fields=["balance", "lifetime_earned", "revision", "updated_at"]
                    )
                    LockCoinLedgerEntry.objects.create(
                        user=user,
                        amount=50,
                        balance_after=account.balance,
                        entry_type=LockCoinLedgerEntry.EntryType.DEMO_SEED,
                        source=LockCoinLedgerEntry.Source.WEEKLY_5DAY,
                        event_id=bonus_ev,
                        dedupe_key=bonus_dedupe,
                        evidence_key="",
                        policy=policy,
                        policy_version=policy.version,
                        study_date=study_date,
                        study_week=study_week,
                        metadata={"demo_account": True, "distinct_study_days": 5},
                    )

        # Purchase the 2 demo owned themes via the real purchase_theme service (idempotent)
        for code in DEMO_OWNED_THEMES:
            product = CosmeticProduct.objects.get(code=code)
            purchase_theme(
                user_id=user.pk,
                product_id=product.id,
                idempotency_key=f"demo-purchase-{code}",
            )

        final_account = LockCoinAccount.objects.get(user=user)
        self.stdout.write(
            self.style.SUCCESS(
                f"Seeded {DEMO_EMAIL}: balance={final_account.balance} Lock Coin, "
                f"owned_themes={list(DEMO_OWNED_THEMES)}"
            )
        )
