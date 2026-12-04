from django.db import migrations

INSTALL = """
REVOKE ALL ON public.wallet2_bankrefundevidence FROM PUBLIC;

CREATE TRIGGER wallet3_bank_debit_append_only
BEFORE UPDATE OR DELETE ON public.wallet2_bankrefundevidence
FOR EACH ROW EXECUTE FUNCTION public.wallet3_freeze_provider_credit();

CREATE FUNCTION public.wallet3_guard_bank_destination() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
    IF OLD.bank_destination IS NOT NULL THEN
        RAISE EXCEPTION 'Bank refund destination must be retained' USING ERRCODE = '23514';
    END IF;
    IF TG_OP = 'DELETE' THEN
        RETURN OLD;
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER wallet3_bank_destination_append_only
BEFORE UPDATE OR DELETE ON public.wallet2_walletrefundconsent
FOR EACH ROW EXECUTE FUNCTION public.wallet3_guard_bank_destination();

CREATE FUNCTION public.wallet3_post_bank_refund(event_id uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
    journal_id uuid;
    original_id uuid;
    original_amount bigint;
    debit_amount bigint;
BEGIN
    PERFORM pg_advisory_xact_lock(hashtextextended('wallet3:bank_refund:' || event_id, 0));
    SELECT id INTO journal_id FROM public.wallet2_journalentry
     WHERE kind = 'bank_refund' AND source_id = event_id AND sealed;
    IF FOUND THEN
        RETURN journal_id;
    END IF;

    SELECT j.id, l.amount_millimes, e.amount_millimes
      INTO original_id, original_amount, debit_amount
      FROM public.wallet2_bankrefundevidence e
      JOIN public.refunds_refund r ON r.id = e.refund_id
      JOIN public.refunds_refundclaim c ON c.id = e.claim_id
      JOIN public.payments_payment p ON p.id = r.payment_id
      JOIN public.payments_payment anchor ON anchor.id = c.payment_id
      JOIN public.subscriptions_subscriptionaccount a ON a.id = p.account_id
      JOIN public.wallet2_walletrefundconsent s ON s.claim_id = c.id
      JOIN public.invoices_invoice i ON i.payment_id = p.id
      JOIN public.wallet2_journalentry j ON j.kind = 'purchase' AND j.source_id = p.id AND j.sealed
      JOIN public.wallet2_journalline l ON l.entry_id = j.id
           AND l.side = 'C' AND l.account_id = 'deferred_subscription'
     WHERE r.id = event_id AND r.status = 'succeeded' AND p.method = 'wallet'
       AND p.status IN ('refunded', 'partially_refunded')
       AND p.account_id = anchor.account_id AND p.subscription_id = anchor.subscription_id
       AND c.user_id = a.primary_user_id AND c.status = 'completed'
       AND c.remedy = 'refund' AND c.kind IN ('voluntary', 'platform_error')
       AND c.transfer_details->>'channel' = 'bank' AND c.reviewed_by_id IS NOT NULL
       AND s.bank_destination = e.destination AND s.user_id = c.user_id AND s.withdrawn_at IS NULL
       AND s.amount_minor = c.approved_amount_minor AND r.amount_minor <= s.amount_minor
       AND e.occurred_at >= GREATEST(s.accepted_at, c.reviewed_at)
       AND r.idempotency_key = 'claim:' || c.id::text || ':' || p.id::text
       AND p.currency = 'LYD' AND p.currency = r.currency AND p.currency = i.currency
       AND p.currency_exponent = r.currency_exponent AND p.currency_exponent = i.currency_exponent
       AND i.amount_paid_minor = p.amount_minor
       AND i.amount_refunded_minor = p.refunded_amount_minor
       AND e.amount_millimes::numeric * power(10::numeric, r.currency_exponent)
           = r.amount_minor::numeric * 1000
     FOR UPDATE OF j;

    IF debit_amount IS NULL THEN
        RAISE EXCEPTION 'Bank refund evidence failed reconciliation' USING ERRCODE = '23514';
    END IF;
    IF COALESCE((
        SELECT SUM(l.amount_millimes) FROM public.wallet2_journalentry j
         JOIN public.wallet2_journalline l ON l.entry_id = j.id AND l.side = 'D'
         WHERE j.reverses_id = original_id
    ), 0) + debit_amount > original_amount THEN
        RAISE EXCEPTION 'Journal reversal exceeds the original posting' USING ERRCODE = '23514';
    END IF;
    journal_id := gen_random_uuid();
    INSERT INTO public.wallet2_journalentry
        (id, kind, source_id, wallet_entry_id, reverses_id, posted_at, sealed)
        VALUES (journal_id, 'bank_refund', event_id, NULL, original_id,
                statement_timestamp(), false);
    INSERT INTO public.wallet2_journalline (entry_id, account_id, side, amount_millimes)
        VALUES (journal_id, 'deferred_subscription', 'D', debit_amount),
               (journal_id, 'bank_clearing', 'C', debit_amount);
    UPDATE public.wallet2_journalentry SET sealed = true WHERE id = journal_id;
    RETURN journal_id;
END;
$$;
REVOKE ALL ON FUNCTION public.wallet3_post_bank_refund(uuid) FROM PUBLIC;
"""


REMOVE = """
DROP FUNCTION public.wallet3_post_bank_refund(uuid);
DROP TRIGGER wallet3_bank_destination_append_only ON public.wallet2_walletrefundconsent;
DROP FUNCTION public.wallet3_guard_bank_destination();
DROP TRIGGER wallet3_bank_debit_append_only ON public.wallet2_bankrefundevidence;
"""


def install(apps, schema_editor):
    if schema_editor.connection.vendor == "postgresql":
        schema_editor.execute(INSTALL)


def remove(apps, schema_editor):
    alias = schema_editor.connection.alias
    evidence = apps.get_model("wallet2", "BankRefundEvidence")
    consent = apps.get_model("wallet2", "WalletRefundConsent")
    if (
        evidence.objects.using(alias).exists()
        or consent.objects.using(alias).filter(bank_destination__isnull=False).exists()
    ):
        raise RuntimeError("Bank refund evidence and destinations must be preserved.")
    if schema_editor.connection.vendor == "postgresql":
        schema_editor.execute(REMOVE)


class Migration(migrations.Migration):
    dependencies = [("wallet2", "0017_bank_refund_evidence")]
    operations = [migrations.RunPython(install, remove)]
