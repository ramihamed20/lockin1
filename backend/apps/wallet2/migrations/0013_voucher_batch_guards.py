from django.db import migrations

INSTALL = """
CREATE FUNCTION public.wallet3_check_batch_reference() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
    IF TG_OP IN ('DELETE', 'UPDATE') THEN
        IF OLD.purpose = 'batch' OR starts_with(OLD.reference, 'batch-item:') THEN
            RAISE EXCEPTION 'Batch funding references are immutable' USING ERRCODE = '23514';
        END IF;
        IF TG_OP = 'DELETE' THEN
            RETURN OLD;
        END IF;
    END IF;
    IF NEW.purpose = 'batch' AND NOT EXISTS (
        SELECT 1 FROM public.wallet2_providersettlement proof
        WHERE proof.reference = NEW.reference AND proof.provider = 'bank'
            AND proof.purpose = 'voucher_batch' AND proof.intent_reference IS NULL
            AND starts_with(proof.reference, 'bank:statement:')
    ) THEN
        RAISE EXCEPTION 'A signed batch receipt is required' USING ERRCODE = '23514';
    END IF;
    IF (NEW.purpose <> 'voucher' AND starts_with(NEW.reference, 'batch-item:'))
       OR (NEW.purpose = 'voucher' AND starts_with(NEW.reference, 'bank:statement:')) THEN
        RAISE EXCEPTION 'Funding reference purpose mismatch' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER wallet3_batch_reference_guard
BEFORE INSERT OR UPDATE OR DELETE ON public.wallet2_fundingreference
FOR EACH ROW EXECUTE FUNCTION public.wallet3_check_batch_reference();

CREATE FUNCTION public.wallet3_check_voucher_batch() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'Voucher batch history must be retained' USING ERRCODE = '23514';
    END IF;
    IF TG_OP = 'INSERT' AND (NEW.approved_at IS NOT NULL OR NEW.issued_at IS NOT NULL) THEN
        RAISE EXCEPTION 'New voucher batches must await review' USING ERRCODE = '23514';
    END IF;
    IF TG_OP = 'UPDATE' AND (
        NEW.id IS DISTINCT FROM OLD.id
        OR NEW.provider_receipt_id IS DISTINCT FROM OLD.provider_receipt_id
        OR NEW.amount_millimes IS DISTINCT FROM OLD.amount_millimes
        OR NEW.quantity IS DISTINCT FROM OLD.quantity
        OR NEW.requested_by_id IS DISTINCT FROM OLD.requested_by_id
        OR NEW.created_at IS DISTINCT FROM OLD.created_at
        OR (OLD.approved_at IS NULL AND NEW.issued_at IS NOT NULL)
        OR (OLD.approved_at IS NOT NULL AND (
            NEW.approved_at IS DISTINCT FROM OLD.approved_at
            OR NEW.approved_by_id IS DISTINCT FROM OLD.approved_by_id
        ))
        OR (OLD.issued_at IS NOT NULL AND NEW IS DISTINCT FROM OLD)
    ) THEN
        RAISE EXCEPTION 'Voucher batch identity or review cannot change' USING ERRCODE = '23514';
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM public.wallet2_providersettlement proof
        JOIN public.wallet2_fundingreference r ON r.reference = proof.reference
        WHERE proof.reference = NEW.provider_receipt_id AND proof.provider = 'bank'
            AND proof.purpose = 'voucher_batch' AND proof.intent_reference IS NULL
            AND proof.amount_millimes = NEW.amount_millimes * NEW.quantity
            AND r.purpose = 'batch'
    ) THEN
        RAISE EXCEPTION 'Voucher batch must match its signed funding total' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER wallet3_voucher_batch_guard
BEFORE INSERT OR UPDATE OR DELETE ON public.wallet2_voucherbatch
FOR EACH ROW EXECUTE FUNCTION public.wallet3_check_voucher_batch();

CREATE FUNCTION public.wallet3_check_voucher_batch_item() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
    IF TG_OP IN ('DELETE', 'UPDATE') THEN
        IF OLD.batch_id IS NOT NULL AND (
            TG_OP = 'DELETE' OR OLD.voucher_id IS NOT NULL
            OR NEW.batch_id IS DISTINCT FROM OLD.batch_id
            OR NEW.batch_position IS DISTINCT FROM OLD.batch_position
            OR NEW.reference IS DISTINCT FROM OLD.reference
        ) THEN
            RAISE EXCEPTION 'Issued voucher funding is immutable' USING ERRCODE = '23514';
        END IF;
        IF TG_OP = 'DELETE' THEN
            RETURN OLD;
        END IF;
    END IF;
    IF NEW.batch_id IS NULL THEN
        IF starts_with(NEW.reference, 'batch-item:') THEN
            RAISE EXCEPTION 'Reserved voucher reference requires a batch' USING ERRCODE = '23514';
        END IF;
        RETURN NEW;
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM public.wallet2_voucherbatch b
        JOIN public.wallet2_fundingreference r ON r.reference = NEW.reference
        WHERE b.id = NEW.batch_id AND b.issued_at IS NOT NULL AND r.purpose = 'voucher'
            AND NEW.batch_position BETWEEN 1 AND b.quantity
            AND NEW.reference = 'batch-item:' || b.id::text || ':' || NEW.batch_position::text
            AND NEW.amount_millimes = b.amount_millimes AND NEW.requested_by_id = b.requested_by_id
            AND NEW.approved_by_id = b.approved_by_id AND NEW.approved_at = b.approved_at
    ) OR (NEW.voucher_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM public.wallet2_prepaidcode v WHERE v.id = NEW.voucher_id
            AND v.funding_reference = NEW.reference AND v.amount_millimes = NEW.amount_millimes
            AND v.revoked_at IS NULL AND v.expires_at IS NULL AND v.redeemed_entry_id IS NULL
    )) THEN
        RAISE EXCEPTION 'Voucher funding must match its batch item' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER wallet3_voucher_batch_item_guard
BEFORE INSERT OR UPDATE OR DELETE ON public.wallet2_voucherfunding
FOR EACH ROW EXECUTE FUNCTION public.wallet3_check_voucher_batch_item();

CREATE FUNCTION public.wallet3_require_complete_voucher_batch() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
    IF NEW.issued_at IS NOT NULL AND NEW.quantity <> (
        SELECT COUNT(*) FROM public.wallet2_voucherfunding f
        JOIN public.wallet2_journalentry j ON j.kind = 'voucher_issue'
            AND j.source_id = f.voucher_id AND j.sealed
        WHERE f.batch_id = NEW.id
    ) THEN
        RAISE EXCEPTION 'Every batch code needs a sealed issuance journal' USING ERRCODE = '23514';
    END IF;
    RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER wallet3_voucher_batch_complete
AFTER INSERT OR UPDATE ON public.wallet2_voucherbatch
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
EXECUTE FUNCTION public.wallet3_require_complete_voucher_batch();

CREATE FUNCTION public.wallet3_guard_batch_code() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        IF starts_with(OLD.funding_reference, 'batch-item:') THEN
            RAISE EXCEPTION 'Batch vouchers must be retained' USING ERRCODE = '23514';
        END IF;
        RETURN OLD;
    END IF;
    IF TG_OP = 'UPDATE' AND (
        starts_with(OLD.funding_reference, 'batch-item:')
        OR starts_with(NEW.funding_reference, 'batch-item:')
    ) AND (
        NEW.id IS DISTINCT FROM OLD.id OR NEW.digest IS DISTINCT FROM OLD.digest
        OR NEW.hmac_key_id IS DISTINCT FROM OLD.hmac_key_id
        OR NEW.funding_reference IS DISTINCT FROM OLD.funding_reference
        OR NEW.amount_millimes IS DISTINCT FROM OLD.amount_millimes
        OR NEW.expires_at IS DISTINCT FROM OLD.expires_at
        OR NEW.revoked_at IS DISTINCT FROM OLD.revoked_at
        OR (OLD.redeemed_entry_id IS NOT NULL
            AND NEW.redeemed_entry_id IS DISTINCT FROM OLD.redeemed_entry_id)
    ) THEN
        RAISE EXCEPTION 'Issued batch voucher terms are immutable' USING ERRCODE = '23514';
    END IF;
    IF TG_OP = 'INSERT' AND starts_with(NEW.funding_reference, 'batch-item:') AND (
        NEW.expires_at IS NOT NULL OR NEW.revoked_at IS NOT NULL
        OR NEW.redeemed_entry_id IS NOT NULL
        OR NOT EXISTS (
            SELECT 1 FROM public.wallet2_voucherfunding f
            WHERE f.reference = NEW.funding_reference AND f.batch_id IS NOT NULL
                AND f.voucher_id IS NULL AND f.amount_millimes = NEW.amount_millimes
        )
    ) THEN
        RAISE EXCEPTION 'Batch code requires approved item funding' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER wallet3_batch_code_guard
BEFORE INSERT OR UPDATE OR DELETE ON public.wallet2_prepaidcode
FOR EACH ROW EXECUTE FUNCTION public.wallet3_guard_batch_code();

CREATE FUNCTION public.wallet3_require_batch_redemption() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM public.wallet2_journalentry j WHERE j.kind = 'voucher_redeem'
            AND j.source_id = NEW.id AND j.wallet_entry_id = NEW.redeemed_entry_id AND j.sealed
    ) THEN
        RAISE EXCEPTION 'Batch redemption requires a sealed journal' USING ERRCODE = '23514';
    END IF;
    RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER wallet3_batch_code_redeemed
AFTER UPDATE ON public.wallet2_prepaidcode DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
WHEN (starts_with(NEW.funding_reference, 'batch-item:')
    AND NEW.redeemed_entry_id IS DISTINCT FROM OLD.redeemed_entry_id)
EXECUTE FUNCTION public.wallet3_require_batch_redemption();
"""

REMOVE = """
DROP TRIGGER wallet3_batch_code_redeemed ON public.wallet2_prepaidcode;
DROP FUNCTION public.wallet3_require_batch_redemption();
DROP TRIGGER wallet3_batch_code_guard ON public.wallet2_prepaidcode;
DROP FUNCTION public.wallet3_guard_batch_code();
DROP TRIGGER wallet3_voucher_batch_complete ON public.wallet2_voucherbatch;
DROP FUNCTION public.wallet3_require_complete_voucher_batch();
DROP TRIGGER wallet3_voucher_batch_item_guard ON public.wallet2_voucherfunding;
DROP FUNCTION public.wallet3_check_voucher_batch_item();
DROP TRIGGER wallet3_voucher_batch_guard ON public.wallet2_voucherbatch;
DROP FUNCTION public.wallet3_check_voucher_batch();
DROP TRIGGER wallet3_batch_reference_guard ON public.wallet2_fundingreference;
DROP FUNCTION public.wallet3_check_batch_reference();
"""


def install(apps, schema_editor):
    if schema_editor.connection.vendor == "postgresql":
        schema_editor.execute(INSTALL)


def remove(apps, schema_editor):
    database = schema_editor.connection.alias
    batches = apps.get_model("wallet2", "VoucherBatch")
    receipts = apps.get_model("wallet2", "ProviderSettlement")
    if (
        batches.objects.using(database).exists()
        or receipts.objects.using(database).filter(purpose="voucher_batch").exists()
    ):
        raise RuntimeError("Batch funding and issued vouchers must be preserved.")
    if schema_editor.connection.vendor == "postgresql":
        schema_editor.execute(REMOVE)


class Migration(migrations.Migration):
    dependencies = [("wallet2", "0012_funded_voucher_batches")]
    operations = [migrations.RunPython(install, remove)]
