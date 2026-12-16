"""Preserve source and double-entry coverage for reviewed legacy payment surplus."""

import uuid

from django.conf import settings
from django.db import migrations, models
import django.db.models.deletion


INSTALL = """
CREATE FUNCTION public.wallet3_post_overpayment(event_id uuid, approver_id uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
    movement record;
    target_wallet uuid;
    old_balance bigint;
    new_entry_id uuid := gen_random_uuid();
    journal_id uuid := gen_random_uuid();
    surplus bigint;
BEGIN
    -- Serialize by original payment, then request, then wallet as in the service.
    PERFORM p.id FROM public.payments_payment p
      JOIN public.wallet2_paymentoverpayment o ON o.payment_id = p.id
     WHERE o.id = event_id FOR UPDATE OF p;
    SELECT o.*, p.account_id, a.primary_user_id INTO movement
      FROM public.wallet2_paymentoverpayment o
      JOIN public.payments_payment p ON p.id = o.payment_id
      JOIN public.subscriptions_subscriptionaccount a ON a.id = p.account_id
      JOIN public.wallet2_fundingreference r ON r.reference = o.evidence_id
      JOIN public.payments_manualrechargesubmission m ON m.payment_id = p.id
     WHERE o.id = event_id AND p.method = 'libyana' AND p.status = 'succeeded'
       AND p.currency = 'LYD' AND p.refunded_amount_minor = 0
       AND a.kind = 'individual' AND a.status = 'active'
       AND m.status = 'approved' AND m.user_id = a.primary_user_id
       AND m.reviewed_by_id IS NOT NULL AND r.purpose = 'excess'
       AND o.original_millimes = p.amount_minor::numeric *
           power(10::numeric, 3 - p.currency_exponent::integer)
       AND o.requested_by_id <> approver_id AND a.primary_user_id <> approver_id
       AND o.requested_by_id <> a.primary_user_id
     FOR UPDATE OF o;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Invalid reviewed payment surplus' USING ERRCODE = '23514';
    END IF;
    IF movement.entry_id IS NOT NULL THEN
        IF movement.approved_by_id = approver_id THEN RETURN movement.entry_id; END IF;
        RAISE EXCEPTION 'Surplus already approved' USING ERRCODE = '23514';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.accounts_user
                    WHERE id = approver_id AND is_active AND status = 'active') THEN
        RAISE EXCEPTION 'Active approver required' USING ERRCODE = '23514';
    END IF;
    SELECT id, balance_millimes INTO target_wallet, old_balance
      FROM public.wallet2_wallet
     WHERE account_id = movement.account_id AND NOT frozen FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Wallet unavailable' USING ERRCODE = '23514';
    END IF;
    surplus := movement.received_millimes - movement.original_millimes;
    IF surplus <= 0 OR old_balance::numeric + surplus > 9223372036854775807 THEN
        RAISE EXCEPTION 'Invalid surplus' USING ERRCODE = '23514';
    END IF;
    INSERT INTO public.wallet2_walletentry
        (id, wallet_id, direction, source, source_reference, amount_millimes,
         balance_after_millimes, created_at)
        VALUES (new_entry_id, target_wallet, 'credit', 'overpayment', event_id::text,
                surplus, old_balance + surplus, statement_timestamp());
    UPDATE public.wallet2_wallet SET balance_millimes = old_balance + surplus
      WHERE id = target_wallet;
    INSERT INTO public.wallet2_journalentry
        (id, kind, source_id, wallet_entry_id, posted_at, sealed)
        VALUES (journal_id, 'overpayment', event_id, new_entry_id, statement_timestamp(), false);
    INSERT INTO public.wallet2_journalline (entry_id, account_id, side, amount_millimes)
        VALUES (journal_id, 'libyana_clearing', 'D', surplus),
               (journal_id, 'paid_wallet', 'C', surplus);
    UPDATE public.wallet2_journalentry SET sealed = true WHERE id = journal_id;
    UPDATE public.wallet2_paymentoverpayment
       SET approved_by_id = approver_id, approved_at = statement_timestamp(),
           entry_id = new_entry_id
     WHERE id = event_id;
    RETURN new_entry_id;
END;
$$;
REVOKE ALL ON FUNCTION public.wallet3_post_overpayment(uuid,uuid) FROM PUBLIC;

CREATE FUNCTION public.wallet3_guard_overpayment() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
    IF TG_OP = 'INSERT' AND NEW.entry_id IS NULL AND NEW.approved_by_id IS NULL
       AND NEW.approved_at IS NULL THEN RETURN NEW; END IF;
    IF TG_OP = 'UPDATE' AND OLD.entry_id IS NULL AND NEW.entry_id IS NOT NULL
       AND (OLD.id, OLD.payment_id, OLD.evidence_id, OLD.original_millimes,
            OLD.received_millimes, OLD.reason, OLD.requested_by_id, OLD.created_at)
           IS NOT DISTINCT FROM
           (NEW.id, NEW.payment_id, NEW.evidence_id, NEW.original_millimes,
            NEW.received_millimes, NEW.reason, NEW.requested_by_id, NEW.created_at)
       AND EXISTS (
           SELECT 1 FROM public.wallet2_journalentry j
           JOIN public.wallet2_walletentry e ON e.id = j.wallet_entry_id
           WHERE j.kind = 'overpayment' AND j.source_id = NEW.id
             AND j.sealed AND e.id = NEW.entry_id
       ) THEN RETURN NEW; END IF;
    RAISE EXCEPTION 'Payment surplus history is immutable' USING ERRCODE = '23514';
END;
$$;
CREATE TRIGGER wallet3_overpayment_immutable BEFORE INSERT OR UPDATE OR DELETE
ON public.wallet2_paymentoverpayment FOR EACH ROW
EXECUTE FUNCTION public.wallet3_guard_overpayment();
"""


def install(apps, schema_editor):
    if schema_editor.connection.vendor == "postgresql":
        schema_editor.execute(INSTALL)


def remove(apps, schema_editor):
    if apps.get_model("wallet2", "PaymentOverpayment").objects.using(
        schema_editor.connection.alias
    ).exists():
        raise RuntimeError("Payment surplus history must be retained; disable the feature instead.")
    if schema_editor.connection.vendor == "postgresql":
        schema_editor.execute("""
            DROP TRIGGER wallet3_overpayment_immutable ON public.wallet2_paymentoverpayment;
            DROP FUNCTION public.wallet3_guard_overpayment();
            DROP FUNCTION public.wallet3_post_overpayment(uuid,uuid);
        """)


class Migration(migrations.Migration):
    dependencies = [
        ("wallet2", "0023_sms_credit_intent"),
        migrations.swappable_dependency(settings.AUTH_USER_MODEL),
    ]
    operations = [
        migrations.RemoveConstraint("walletentry", "wallet2_entry_valid_kind"),
        migrations.RemoveConstraint("journalentry", "wallet3_journal_links_valid"),
        migrations.RemoveConstraint("fundingreference", "wallet2_ref_purpose_valid"),
        migrations.AlterField(
            "walletentry", "source",
            models.CharField(max_length=16, choices=[
                ("prepaid_code", "Prepaid code"), ("transfer", "Verified transfer"),
                ("overpayment", "Payment overpayment"), ("peer_transfer", "Wallet transfer"),
                ("purchase", "Purchase"), ("reversal", "Reversal"),
            ]),
        ),
        migrations.AlterField(
            "journalentry", "kind",
            models.CharField(max_length=16, choices=[
                ("voucher_issue", "Voucher issuance"), ("voucher_redeem", "Voucher redemption"),
                ("transfer", "Reviewed transfer"), ("overpayment", "Payment overpayment"),
                ("peer_transfer", "Wallet transfer"), ("purchase", "Subscription payment"),
                ("refund", "Subscription refund"), ("bank_refund", "Bank-settled subscription refund"),
            ]),
        ),
        migrations.AlterField(
            "fundingreference", "purpose",
            models.CharField(max_length=7, choices=[
                ("voucher", "Voucher"), ("topup", "Top-up"), ("batch", "Voucher batch"),
                ("excess", "Payment overpayment"),
            ]),
        ),
        migrations.AddConstraint(
            "walletentry", models.CheckConstraint(
                condition=models.Q(source__in=("prepaid_code", "transfer", "overpayment"), direction="credit")
                | models.Q(source="purchase", direction="debit")
                | models.Q(source__in=("reversal", "peer_transfer"), direction__in=("credit", "debit")),
                name="wallet2_entry_valid_kind",
            ),
        ),
        migrations.AddConstraint(
            "journalentry", models.CheckConstraint(
                condition=models.Q(kind="voucher_issue", wallet_entry__isnull=True, reverses__isnull=True)
                | models.Q(kind__in=("voucher_redeem", "transfer", "purchase", "peer_transfer", "overpayment"),
                           wallet_entry__isnull=False, reverses__isnull=True)
                | models.Q(kind="refund", wallet_entry__isnull=False, reverses__isnull=False)
                | models.Q(kind="bank_refund", wallet_entry__isnull=True, reverses__isnull=False),
                name="wallet3_journal_links_valid",
            ),
        ),
        migrations.AddConstraint(
            "fundingreference", models.CheckConstraint(
                condition=models.Q(purpose__in=("voucher", "topup", "batch", "excess")),
                name="wallet2_ref_purpose_valid",
            ),
        ),
        migrations.CreateModel(
            name="PaymentOverpayment",
            fields=[
                ("id", models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False, serialize=False)),
                ("payment", models.OneToOneField(on_delete=django.db.models.deletion.PROTECT,
                    related_name="wallet_overpayment", to="payments.payment")),
                ("evidence", models.OneToOneField(on_delete=django.db.models.deletion.PROTECT,
                    to="wallet2.fundingreference")),
                ("original_millimes", models.PositiveBigIntegerField()),
                ("received_millimes", models.PositiveBigIntegerField()),
                ("reason", models.CharField(max_length=500)),
                ("requested_by", models.ForeignKey(on_delete=django.db.models.deletion.PROTECT,
                    related_name="+", to=settings.AUTH_USER_MODEL)),
                ("approved_by", models.ForeignKey(on_delete=django.db.models.deletion.PROTECT,
                    related_name="+", null=True, to=settings.AUTH_USER_MODEL)),
                ("entry", models.OneToOneField(on_delete=django.db.models.deletion.PROTECT,
                    null=True, to="wallet2.walletentry")),
                ("created_at", models.DateTimeField(auto_now_add=True)),
                ("approved_at", models.DateTimeField(null=True)),
            ],
            options={"constraints": [
                models.CheckConstraint(
                    condition=models.Q(original_millimes__gt=0, received_millimes__gt=models.F("original_millimes")),
                    name="wallet_overpay_positive",
                ),
                models.CheckConstraint(
                    condition=models.Q(approved_by__isnull=True, approved_at__isnull=True, entry__isnull=True)
                    | models.Q(approved_by__isnull=False, approved_at__isnull=False, entry__isnull=False),
                    name="wallet_overpay_review_state",
                ),
                models.CheckConstraint(
                    condition=~models.Q(requested_by=models.F("approved_by")),
                    name="wallet_overpay_independent",
                ),
            ]},
        ),
        migrations.RunPython(install, remove),
    ]
