"""Record independently verified legacy Libyana overpayments as wallet credit."""

from django.db import migrations, models

INSTALL = """
CREATE FUNCTION public.wallet3_post_overpayment(audit_id uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
    movement record;
    journal_id uuid;
BEGIN
    SELECT e.id AS entry_id, p.id AS payment_id, e.amount_millimes AS amount
      INTO STRICT movement
      FROM public.audit_auditrecord a
      JOIN public.accounts_user u ON u.id = a.actor_id
      JOIN public.payments_payment p ON p.id::text = a.target_id
      JOIN public.payments_manualrechargesubmission s ON s.payment_id = p.id
      JOIN public.wallet2_wallet w ON w.account_id = p.account_id
      JOIN public.wallet2_walletentry e ON e.wallet_id = w.id
          AND e.source_reference = p.id::text
     WHERE a.id = audit_id AND a.domain = 'wallet2'
       AND a.action = 'wallet3.legacy_overpayment'
       AND a.target_type = 'payment'
       AND u.is_superuser AND u.is_active AND u.status = 'active'
       AND u.id <> s.user_id
       AND p.method = 'libyana' AND p.status = 'succeeded'
       AND p.failure_code = '' AND p.currency = 'LYD'
       AND s.status = 'approved' AND s.reviewed_at IS NOT NULL
       AND NOT w.frozen
       AND e.source = 'overpayment' AND e.direction = 'credit'
       AND a.new_state->>'entry_id' = e.id::text
       AND (a.new_state->>'received_millimes')::numeric =
           p.amount_minor * power(10::numeric, 3 - p.currency_exponent) + e.amount_millimes;
    SELECT id INTO journal_id FROM public.wallet2_journalentry
      WHERE kind = 'overpayment' AND source_id = movement.payment_id
        AND wallet_entry_id = movement.entry_id AND sealed;
    IF FOUND THEN RETURN journal_id; END IF;
    journal_id := gen_random_uuid();
    INSERT INTO public.wallet2_journalentry
        (id, kind, source_id, wallet_entry_id, posted_at, sealed)
        VALUES (journal_id, 'overpayment', movement.payment_id,
                movement.entry_id, statement_timestamp(), false);
    INSERT INTO public.wallet2_journalline (entry_id, account_id, side, amount_millimes)
        VALUES (journal_id, 'libyana_clearing', 'D', movement.amount),
               (journal_id, 'paid_wallet', 'C', movement.amount);
    UPDATE public.wallet2_journalentry SET sealed = true WHERE id = journal_id;
    RETURN journal_id;
END;
$$;
REVOKE ALL ON FUNCTION public.wallet3_post_overpayment(uuid) FROM PUBLIC;

CREATE FUNCTION public.wallet3_require_overpayment_journal() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
    IF NEW.source = 'overpayment' AND NOT EXISTS (
        SELECT 1 FROM public.wallet2_journalentry j
        WHERE j.wallet_entry_id = NEW.id AND j.kind = 'overpayment' AND j.sealed
    ) THEN
        RAISE EXCEPTION 'Overpayment requires a sealed journal' USING ERRCODE = '23514';
    END IF;
    RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER wallet3_overpayment_paired
AFTER INSERT ON public.wallet2_walletentry DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION public.wallet3_require_overpayment_journal();
"""


def install(apps, schema_editor):
    if schema_editor.connection.vendor == "postgresql":
        schema_editor.execute(INSTALL)


def remove(apps, schema_editor):
    if apps.get_model("wallet2", "WalletEntry").objects.using(
        schema_editor.connection.alias
    ).filter(source="overpayment").exists():
        raise RuntimeError("Posted overpayments must be preserved.")
    if schema_editor.connection.vendor == "postgresql":
        schema_editor.execute("""
            DROP TRIGGER wallet3_overpayment_paired ON public.wallet2_walletentry;
            DROP FUNCTION public.wallet3_require_overpayment_journal();
            DROP FUNCTION public.wallet3_post_overpayment(uuid);
        """)


class Migration(migrations.Migration):
    dependencies = [("wallet2", "0023_sms_credit_intent")]

    operations = [
        migrations.RemoveConstraint(
            model_name="walletentry", name="wallet2_entry_valid_kind"
        ),
        migrations.RemoveConstraint(
            model_name="journalentry", name="wallet3_journal_links_valid"
        ),
        migrations.AlterField(
            model_name="walletentry", name="source",
            field=models.CharField(max_length=16, choices=[
                ("prepaid_code", "Prepaid code"), ("transfer", "Verified transfer"),
                ("peer_transfer", "Wallet transfer"), ("overpayment", "Payment overpayment"),
                ("purchase", "Purchase"), ("reversal", "Reversal"),
            ]),
        ),
        migrations.AlterField(
            model_name="journalentry", name="kind",
            field=models.CharField(max_length=16, choices=[
                ("voucher_issue", "Voucher issuance"), ("voucher_redeem", "Voucher redemption"),
                ("transfer", "Reviewed transfer"), ("peer_transfer", "Wallet transfer"),
                ("overpayment", "Payment overpayment"), ("purchase", "Subscription payment"),
                ("refund", "Subscription refund"), ("bank_refund", "Bank-settled subscription refund"),
            ]),
        ),
        migrations.AddConstraint(
            model_name="walletentry",
            constraint=models.CheckConstraint(
                condition=models.Q(source__in=("prepaid_code", "transfer", "overpayment"), direction="credit")
                | models.Q(source="purchase", direction="debit")
                | models.Q(source__in=("reversal", "peer_transfer"), direction__in=("credit", "debit")),
                name="wallet2_entry_valid_kind",
            ),
        ),
        migrations.AddConstraint(
            model_name="journalentry",
            constraint=models.CheckConstraint(
                condition=models.Q(kind="voucher_issue", wallet_entry__isnull=True, reverses__isnull=True)
                | models.Q(kind__in=("voucher_redeem", "transfer", "purchase", "peer_transfer", "overpayment"),
                           wallet_entry__isnull=False, reverses__isnull=True)
                | models.Q(kind="refund", wallet_entry__isnull=False, reverses__isnull=False)
                | models.Q(kind="bank_refund", wallet_entry__isnull=True, reverses__isnull=False),
                name="wallet3_journal_links_valid",
            ),
        ),
        migrations.RunPython(install, remove),
    ]
