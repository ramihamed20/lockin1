"""Move preview credit between two eligible wallets in one posting."""

import re
from uuid import UUID, uuid4

from django.conf import settings
from django.db import connection, transaction

from apps.accounts.models import User
from apps.subscriptions.models import SubscriptionAccount

from .accounting import accounting_enabled
from .ledger import assert_wallet_reconciled
from .models import PeerTransfer, Wallet, WalletEntry
from .services import WalletUnavailable, next_balance


def peer_transfers_enabled() -> bool:
    return (
        getattr(settings, "WALLET2_PEER_TRANSFERS_ENABLED", False) is True
        and accounting_enabled()
        and connection.vendor == "postgresql"
    )


@transaction.atomic
def send_credit(
    *,
    sender_account_id: UUID,
    recipient_account_id: UUID,
    user_id: UUID,
    amount: int,
    key: str,
) -> PeerTransfer:
    if not peer_transfers_enabled() or sender_account_id == recipient_account_id:
        raise WalletUnavailable()
    if not re.fullmatch(r"[A-Za-z0-9_-]{12,100}", key):
        raise WalletUnavailable()

    # Other wallet services acquire account locks before wallet locks.
    accounts = list(
        SubscriptionAccount.objects.select_for_update(of=("self",))
        .select_related("primary_user")
        .filter(
            pk__in=(sender_account_id, recipient_account_id),
            kind=SubscriptionAccount.Kind.INDIVIDUAL,
            status=SubscriptionAccount.Status.ACTIVE,
            primary_user__is_active=True,
            primary_user__status=User.Status.ACTIVE,
            primary_user__email_verified_at__isnull=False,
            primary_user__policy_version=settings.ACCOUNT_POLICY_VERSION,
            primary_user__policy_accepted_at__isnull=False,
        )
        .order_by("pk")
    )
    if len(accounts) != 2 or not any(
        account.pk == sender_account_id and account.primary_user_id == user_id
        for account in accounts
    ):
        raise WalletUnavailable()

    for account in accounts:
        Wallet.objects.get_or_create(account=account)
    wallets = {
        wallet.account_id: wallet
        for wallet in Wallet.objects.select_for_update()
        .filter(account_id__in=(sender_account_id, recipient_account_id))
        .order_by("account_id")
    }
    sender = wallets[sender_account_id]
    recipient = wallets[recipient_account_id]
    previous = (
        PeerTransfer.objects.filter(sender=sender, idempotency_key=key)
        .select_related("debit")
        .first()
    )
    if previous:
        if previous.recipient_id != recipient.pk or previous.debit.amount_millimes != amount:
            raise WalletUnavailable()
        return previous
    if sender.frozen or recipient.frozen:
        raise WalletUnavailable()

    transfer_id = uuid4()
    entries = []
    for wallet, direction in (
        (sender, WalletEntry.Direction.DEBIT),
        (recipient, WalletEntry.Direction.CREDIT),
    ):
        balance = next_balance(assert_wallet_reconciled(wallet), amount, direction)
        entries.append(
            WalletEntry.objects.create(
                wallet=wallet,
                direction=direction,
                source=WalletEntry.Source.PEER,
                source_reference=f"{transfer_id}:{direction}",
                amount_millimes=amount,
                balance_after_millimes=balance,
            )
        )
        wallet.balance_millimes = balance
        wallet.save(update_fields=("balance_millimes",))
    transfer = PeerTransfer.objects.create(
        id=transfer_id,
        sender=sender,
        recipient=recipient,
        debit=entries[0],
        credit=entries[1],
        idempotency_key=key,
    )
    with connection.cursor() as cursor:
        cursor.execute("SELECT public.wallet3_post_peer_transfer(%s)", [transfer.pk])
    return transfer
