"""Credit verified excess from a completed legacy Libyana purchase, once."""

from argparse import ArgumentParser
from typing import Any
from uuid import UUID

from django.core.management.base import BaseCommand, CommandError
from django.db import connection, transaction

from apps.accounts.models import User
from apps.audit.models import AuditRecord
from apps.payments.models import ManualRechargeSubmission, Payment
from apps.subscriptions.models import SubscriptionAccount
from apps.wallet2.accounting import accounting_enabled
from apps.wallet2.checkout import to_millimes
from apps.wallet2.ledger import assert_wallet_reconciled
from apps.wallet2.models import JournalEntry, Wallet, WalletEntry
from apps.wallet2.notifications import notify_wallet
from apps.wallet2.services import next_balance


class Command(BaseCommand):
    help = "Credit only the verified excess of an approved legacy Libyana purchase."

    def add_arguments(self, parser: ArgumentParser) -> None:
        parser.add_argument("--payment", type=UUID, required=True)
        parser.add_argument("--username", required=True)
        parser.add_argument("--actor", required=True)
        parser.add_argument("--received-millimes", type=int, required=True)
        parser.add_argument("--evidence", required=True)
        parser.add_argument("--confirm", action="store_true")

    @transaction.atomic
    def handle(self, *args: Any, **options: Any) -> None:
        if not accounting_enabled() or connection.vendor != "postgresql":
            raise CommandError("Active PostgreSQL wallet accounting required.")
        actor = User.objects.get(
            username=options["actor"],
            is_active=True,
            is_superuser=True,
            status=User.Status.ACTIVE,
        )
        user = User.objects.get(
            username=options["username"], is_active=True, status=User.Status.ACTIVE
        )
        if actor.pk == user.pk:
            raise CommandError("Cannot credit your own payment.")
        account = SubscriptionAccount.objects.select_for_update().get(
            primary_user=user,
            kind=SubscriptionAccount.Kind.INDIVIDUAL,
            status=SubscriptionAccount.Status.ACTIVE,
        )
        payment = Payment.objects.select_for_update().get(
            pk=options["payment"],
            account=account,
            method=Payment.Method.LIBYANA,
            status=Payment.Status.SUCCEEDED,
            failure_code="",
        )
        if not ManualRechargeSubmission.objects.filter(
            payment=payment,
            user=user,
            status=ManualRechargeSubmission.Status.APPROVED,
            reviewed_at__isnull=False,
        ).exists():
            raise CommandError("Approved legacy recharge required.")
        paid = to_millimes(payment.amount_minor, payment.currency_exponent, payment.currency)
        received = options["received_millimes"]
        excess = received - paid
        evidence = options["evidence"].strip()
        if not 0 < excess <= 100000 or not 8 <= len(evidence) <= 400:
            raise CommandError("Excess must be 0.001–100 LYD with a verified evidence note.")
        existing = WalletEntry.objects.filter(
            source=WalletEntry.Source.OVERPAYMENT, source_reference=str(payment.pk)
        ).first()
        if existing:
            if (
                existing.amount_millimes != excess
                or existing.wallet.account_id != account.pk
                or not JournalEntry.objects.filter(
                    wallet_entry=existing, sealed=True, kind=JournalEntry.Kind.OVERPAYMENT
                ).exists()
            ):
                raise CommandError("Existing credit differs or is not reconciled.")
            self.stdout.write(f"ALREADY CREDITED: {existing.pk}")
            return
        self.stdout.write(f"Purchase: {paid} | Received: {received} | Excess: {excess} millimes")
        if not options["confirm"]:
            self.stdout.write("DRY RUN: no changes. Confirm only after verifying actual receipt.")
            return
        wallet, _ = Wallet.objects.get_or_create(account=account)
        wallet = Wallet.objects.select_for_update().get(pk=wallet.pk)
        if wallet.frozen:
            raise CommandError("Wallet is frozen.")
        before = assert_wallet_reconciled(wallet)
        after = next_balance(before, excess, "credit")
        entry = WalletEntry.objects.create(
            wallet=wallet,
            direction=WalletEntry.Direction.CREDIT,
            source=WalletEntry.Source.OVERPAYMENT,
            source_reference=str(payment.pk),
            amount_millimes=excess,
            balance_after_millimes=after,
        )
        wallet.balance_millimes = after
        wallet.save(update_fields=("balance_millimes",))
        audit = AuditRecord.objects.create(
            actor=actor,
            action="wallet3.legacy_overpayment",
            domain="wallet2",
            target_type="payment",
            target_id=str(payment.pk),
            reason=evidence,
            source="management_command",
            previous_state={"balance_millimes": before},
            new_state={
                "entry_id": str(entry.pk),
                "received_millimes": received,
                "purchase_millimes": paid,
                "credit_millimes": excess,
                "balance_millimes": after,
            },
        )
        with connection.cursor() as cursor:
            cursor.execute("SELECT public.wallet3_post_overpayment(%s)", [audit.pk])
        assert_wallet_reconciled(wallet)
        notify_wallet(user.pk, "topup_credited", entry.pk)
        self.stdout.write(
            self.style.SUCCESS(f"CREDITED: {entry.pk} | Balance: {after} millimes")
        )
