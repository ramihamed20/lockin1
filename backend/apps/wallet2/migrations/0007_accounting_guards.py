from django.db import migrations

ACCOUNTS = (
    ("bank_clearing", "asset", "Bank transfer clearing"),
    ("libyana_clearing", "asset", "Libyana transfer clearing"),
    ("voucher_clearing", "asset", "Voucher proceeds clearing"),
    ("paid_wallet", "liability", "Paid wallet balances"),
    ("promotional_wallet", "liability", "Promotional wallet balances"),
    ("vouchers", "liability", "Unredeemed paid vouchers"),
    ("deferred_subscription", "liability", "Deferred subscription revenue"),
    ("subscription_revenue", "revenue", "Earned subscription revenue"),
    ("promotion_expense", "expense", "Promotion expense"),
)

INSTALL = """
CREATE FUNCTION public.wallet3_guard_journal() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
    line_count integer;
    net numeric;
BEGIN
    IF TG_OP = 'INSERT' THEN
        IF NOT NEW.sealed THEN
            RETURN NEW;
        END IF;
    ELSIF TG_OP = 'UPDATE' THEN
        IF NOT OLD.sealed AND NEW.sealed
            AND (OLD.id, OLD.kind, OLD.source_id, OLD.wallet_entry_id,
                 OLD.reverses_id, OLD.posted_at) IS NOT DISTINCT FROM
                (NEW.id, NEW.kind, NEW.source_id, NEW.wallet_entry_id,
                 NEW.reverses_id, NEW.posted_at) THEN
            SELECT count(*), SUM(CASE WHEN side = 'D' THEN amount_millimes::numeric
                                      ELSE -amount_millimes::numeric END)
              INTO line_count, net FROM public.wallet2_journalline WHERE entry_id = NEW.id;
            IF line_count = 2 AND net = 0 THEN
                RETURN NEW;
            END IF;
        END IF;
    END IF;
    RAISE EXCEPTION 'Journal can only be sealed once with balanced lines' USING ERRCODE = '23514';
END;
$$;
CREATE TRIGGER wallet3_journal_immutable BEFORE INSERT OR UPDATE OR DELETE
ON public.wallet2_journalentry FOR EACH ROW EXECUTE FUNCTION public.wallet3_guard_journal();

CREATE FUNCTION public.wallet3_require_sealed() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.wallet2_journalentry WHERE id = NEW.id AND sealed) THEN
        RAISE EXCEPTION 'Journal entry must be sealed before commit' USING ERRCODE = '23514';
    END IF;
    RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER wallet3_journal_sealed AFTER INSERT ON public.wallet2_journalentry
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.wallet3_require_sealed();

CREATE FUNCTION public.wallet3_guard_line() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
    posted boolean;
BEGIN
    IF TG_OP = 'INSERT' THEN
        SELECT sealed INTO posted FROM public.wallet2_journalentry
         WHERE id = NEW.entry_id FOR UPDATE;
        IF posted IS FALSE THEN
            RETURN NEW;
        END IF;
    END IF;
    RAISE EXCEPTION 'Journal lines are append-only' USING ERRCODE = '23514';
END;
$$;
CREATE TRIGGER wallet3_line_immutable BEFORE INSERT OR UPDATE OR DELETE
ON public.wallet2_journalline FOR EACH ROW EXECUTE FUNCTION public.wallet3_guard_line();

CREATE FUNCTION public.wallet3_post(event_kind text, event_id uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
    journal_id uuid;
    entry_id uuid;
    original_id uuid;
    original_millimes bigint;
    amount bigint;
    debit text;
    credit text;
    target_wallet uuid;
BEGIN
    -- Serialize retries before checking source state. Callers already hold their
    -- domain locks (account, subscription/payment, wallet or voucher funding).
    PERFORM pg_advisory_xact_lock(hashtextextended('wallet3:' || event_kind || ':' || event_id, 0));
    SELECT id INTO journal_id FROM public.wallet2_journalentry
     WHERE kind = event_kind AND source_id = event_id AND sealed;
    IF FOUND THEN
        RETURN journal_id;
    END IF;

    CASE event_kind
    WHEN 'voucher_issue' THEN
        SELECT v.amount_millimes INTO amount
          FROM public.wallet2_prepaidcode v
          JOIN public.wallet2_voucherfunding f ON f.voucher_id = v.id
          JOIN public.wallet2_fundingreference r ON r.reference = f.reference
         WHERE v.id = event_id AND f.approved_at IS NOT NULL
           AND f.amount_millimes = v.amount_millimes AND f.reference = v.funding_reference
           AND r.purpose = 'voucher' AND v.revoked_at IS NULL AND v.redeemed_entry_id IS NULL;
        debit := 'voucher_clearing';
        credit := 'vouchers';
    WHEN 'voucher_redeem' THEN
        SELECT e.id, e.amount_millimes, e.wallet_id INTO entry_id, amount, target_wallet
          FROM public.wallet2_prepaidcode v
          JOIN public.wallet2_walletentry e ON e.id = v.redeemed_entry_id
          JOIN public.wallet2_journalentry j ON j.kind = 'voucher_issue'
               AND j.source_id = v.id AND j.sealed
          JOIN public.wallet2_journalline l ON l.entry_id = j.id AND l.account_id = 'vouchers'
         WHERE v.id = event_id AND e.source = 'prepaid_code' AND e.direction = 'credit'
           AND e.source_reference = v.id::text AND e.amount_millimes = l.amount_millimes
           AND e.amount_millimes = v.amount_millimes;
        debit := 'vouchers';
        credit := 'paid_wallet';
    WHEN 'transfer' THEN
        SELECT e.id, e.amount_millimes, e.wallet_id,
               CASE t.channel WHEN 'libyana' THEN 'libyana_clearing' ELSE 'bank_clearing' END
          INTO entry_id, amount, target_wallet, debit
          FROM public.wallet2_transfertopup t
          JOIN public.wallet2_fundingreference r ON r.reference = t.settlement_id
          JOIN public.wallet2_walletentry e ON e.id = t.entry_id
          JOIN public.wallet2_wallet w ON w.id = e.wallet_id AND w.account_id = t.account_id
         WHERE t.id = event_id AND t.status = 'credited' AND r.purpose = 'topup'
           AND e.source = 'transfer' AND e.direction = 'credit'
           AND e.source_reference = r.reference AND e.amount_millimes = t.amount_millimes;
        credit := 'paid_wallet';
    WHEN 'purchase' THEN
        SELECT e.id, e.amount_millimes, e.wallet_id INTO entry_id, amount, target_wallet
          FROM public.payments_payment p
          JOIN public.invoices_invoice i ON i.payment_id = p.id
          JOIN public.wallet2_wallet w ON w.account_id = p.account_id
          JOIN public.wallet2_walletentry e ON e.wallet_id = w.id
               AND e.source = 'purchase' AND e.source_reference = p.id::text
         WHERE p.id = event_id AND p.method = 'wallet' AND p.status = 'succeeded'
           AND p.currency = 'LYD' AND i.currency = p.currency
           AND i.currency_exponent = p.currency_exponent AND i.amount_paid_minor = p.amount_minor
           AND i.total_minor = p.amount_minor AND e.direction = 'debit'
           AND e.amount_millimes::numeric * power(10::numeric, p.currency_exponent)
               = p.amount_minor::numeric * 1000;
        debit := 'paid_wallet';
        credit := 'deferred_subscription';
    WHEN 'refund' THEN
        SELECT e.id, e.amount_millimes, e.wallet_id, j.id, original.amount_millimes
          INTO entry_id, amount, target_wallet, original_id, original_millimes
          FROM public.refunds_refund r
          JOIN public.payments_payment p ON p.id = r.payment_id
          JOIN public.invoices_invoice i ON i.payment_id = p.id
          JOIN public.wallet2_journalentry j ON j.kind = 'purchase'
               AND j.source_id = p.id AND j.sealed
          JOIN public.wallet2_walletentry original ON original.id = j.wallet_entry_id
          JOIN public.wallet2_walletentry e ON e.wallet_id = original.wallet_id
               AND e.source = 'reversal' AND e.source_reference = 'refund:' || r.id::text
         WHERE r.id = event_id AND r.status = 'succeeded' AND p.method = 'wallet'
           AND p.status IN ('refunded', 'partially_refunded')
           AND r.currency = 'LYD' AND p.currency = r.currency
           AND i.amount_refunded_minor = p.refunded_amount_minor
           AND r.currency_exponent = p.currency_exponent AND e.direction = 'credit'
           AND e.amount_millimes::numeric * power(10::numeric, r.currency_exponent)
               = r.amount_minor::numeric * 1000
         FOR UPDATE OF j;
        IF COALESCE((
            SELECT SUM(l.amount_millimes) FROM public.wallet2_journalentry j
             JOIN public.wallet2_journalline l ON l.entry_id = j.id AND l.side = 'D'
             WHERE j.reverses_id = original_id
        ), 0) + amount > original_millimes THEN
            RAISE EXCEPTION 'Journal reversal exceeds the original posting' USING ERRCODE = '23514';
        END IF;
        debit := 'deferred_subscription';
        credit := 'paid_wallet';
    ELSE
        RAISE EXCEPTION 'Unsupported journal event' USING ERRCODE = '23514';
    END CASE;

    IF amount IS NULL THEN
        RAISE EXCEPTION 'Journal source failed reconciliation' USING ERRCODE = '23514';
    END IF;
    IF target_wallet IS NOT NULL AND EXISTS (
        SELECT 1 FROM public.wallet2_walletentry e
         WHERE e.wallet_id = target_wallet AND e.id <> entry_id AND NOT EXISTS (
            SELECT 1 FROM public.wallet2_journalentry j WHERE j.wallet_entry_id = e.id
         )
    ) THEN
        RAISE EXCEPTION 'Wallet has unaccounted historical postings' USING ERRCODE = '23514';
    END IF;
    journal_id := gen_random_uuid();
    INSERT INTO public.wallet2_journalentry
        (id, kind, source_id, wallet_entry_id, reverses_id, posted_at, sealed)
        VALUES (journal_id, event_kind, event_id, entry_id, original_id, statement_timestamp(), false);
    INSERT INTO public.wallet2_journalline (entry_id, account_id, side, amount_millimes)
        VALUES (journal_id, debit, 'D', amount), (journal_id, credit, 'C', amount);
    UPDATE public.wallet2_journalentry SET sealed = true WHERE id = journal_id;
    RETURN journal_id;
END;
$$;
REVOKE ALL ON FUNCTION public.wallet3_post(text, uuid) FROM PUBLIC;
"""

REMOVE = """
DROP FUNCTION public.wallet3_post(text, uuid);
DROP TRIGGER wallet3_line_immutable ON public.wallet2_journalline;
DROP FUNCTION public.wallet3_guard_line();
DROP TRIGGER wallet3_journal_sealed ON public.wallet2_journalentry;
DROP FUNCTION public.wallet3_require_sealed();
DROP TRIGGER wallet3_journal_immutable ON public.wallet2_journalentry;
DROP FUNCTION public.wallet3_guard_journal();
"""


def install(apps, schema_editor):
    account = apps.get_model("wallet2", "LedgerAccount")
    account.objects.using(schema_editor.connection.alias).bulk_create(
        account(code=code, kind=kind, label=label) for code, kind, label in ACCOUNTS
    )
    if schema_editor.connection.vendor == "postgresql":
        schema_editor.execute(INSTALL)


def remove(apps, schema_editor):
    entries = apps.get_model("wallet2", "JournalEntry")
    alias = schema_editor.connection.alias
    if entries.objects.using(alias).exists():
        raise RuntimeError("Posted journals must be preserved. Disable the application flag instead.")
    if schema_editor.connection.vendor == "postgresql":
        schema_editor.execute(REMOVE)
    apps.get_model("wallet2", "LedgerAccount").objects.using(alias).filter(
        pk__in=[code for code, _, _ in ACCOUNTS]
    ).delete()


class Migration(migrations.Migration):
    dependencies = [
        ("wallet2", "0006_accounting_journal"),
        ("invoices", "0002_invoice_currency_exponent_and_more"),
    ]
    operations = [migrations.RunPython(install, remove)]
