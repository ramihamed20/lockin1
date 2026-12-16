from django.db import migrations, models

INSTALL = """
CREATE FUNCTION public.wallet3_check_carrier_intent() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        IF OLD.carrier_evidence_required THEN
            RAISE EXCEPTION 'Carrier intents must be retained' USING ERRCODE = '23514';
        END IF;
        RETURN OLD;
    END IF;
    IF TG_OP = 'UPDATE' AND OLD.carrier_evidence_required AND (
        NOT NEW.carrier_evidence_required
        OR NEW.id IS DISTINCT FROM OLD.id
        OR NEW.channel IS DISTINCT FROM OLD.channel
        OR NEW.account_id IS DISTINCT FROM OLD.account_id
        OR NEW.amount_millimes IS DISTINCT FROM OLD.amount_millimes
        OR NEW.sender_digest IS DISTINCT FROM OLD.sender_digest
        OR NEW.carrier_recipient_digest IS DISTINCT FROM OLD.carrier_recipient_digest
        OR NEW.created_at IS DISTINCT FROM OLD.created_at
        OR NEW.auto_verify_expires_at IS DISTINCT FROM OLD.auto_verify_expires_at
        OR (OLD.settlement_id IS NOT NULL AND NEW.settlement_id IS DISTINCT FROM OLD.settlement_id)
        OR (OLD.status IN ('credited', 'cancelled') AND NEW IS DISTINCT FROM OLD)
    ) THEN
        RAISE EXCEPTION 'Carrier intent identity is immutable' USING ERRCODE = '23514';
    END IF;
    IF NEW.carrier_evidence_required THEN
        IF NEW.channel <> 'libyana' OR NEW.evidence_required OR NEW.card_digest IS NOT NULL
           OR length(NEW.sender_digest) <> 64 OR length(NEW.carrier_recipient_digest) <> 64
        THEN
            RAISE EXCEPTION 'Invalid carrier intent' USING ERRCODE = '23514';
        END IF;
        IF NEW.status IN ('review', 'credited') THEN
            PERFORM pg_advisory_xact_lock(
                hashtextextended('wallet-bank-statement:' || NEW.id::text, 0)
            );
            IF NOT EXISTS (
                SELECT 1 FROM public.wallet2_providersettlement p
                WHERE p.reference = NEW.settlement_id AND p.provider = 'libyana'
                  AND p.purpose = 'topup' AND p.intent_reference = NEW.id
                  AND p.amount_millimes = NEW.amount_millimes
                  AND p.occurred_at >= NEW.created_at
                  AND p.occurred_at < NEW.created_at + interval '72 hours'
            ) OR EXISTS (
                SELECT 1 FROM public.wallet2_providersettlement p
                WHERE p.reference <> NEW.settlement_id AND p.provider = 'libyana'
                  AND p.purpose = 'topup' AND p.intent_reference = NEW.id
                  AND p.amount_millimes = NEW.amount_millimes
                  AND p.occurred_at >= NEW.created_at
                  AND p.occurred_at < NEW.created_at + interval '72 hours'
            ) THEN
                RAISE EXCEPTION 'Unique independent carrier credit required'
                    USING ERRCODE = '23514';
            END IF;
        END IF;
        IF NEW.status = 'credited' THEN
            IF NEW.approval_mode = 'automatic' THEN
                IF NOT EXISTS (
                    SELECT 1 FROM public.wallet2_gatewayobservation o
                    JOIN public.wallet2_gatewaydevice d ON d.id = o.device_id
                    WHERE o.id = NEW.matched_observation_id AND o.state = 'matched'
                      AND d.revoked_at IS NULL
                      AND d.recipient_digest = NEW.carrier_recipient_digest
                      AND o.sender_digest = NEW.sender_digest
                      AND o.amount_millimes = NEW.amount_millimes
                      AND o.observation_at >= NEW.created_at - interval '1 second'
                      AND o.received_at >= NEW.created_at
                      AND o.received_at <= NEW.auto_verify_expires_at
                      AND o.observation_at <= NEW.auto_verify_expires_at
                ) THEN
                    RAISE EXCEPTION 'Matched carrier observation required'
                        USING ERRCODE = '23514';
                END IF;
            ELSIF NEW.approval_mode <> 'manual' THEN
                RAISE EXCEPTION 'Unsupported carrier approval mode' USING ERRCODE = '23514';
            END IF;
        END IF;
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER wallet3_carrier_intent_guard
BEFORE INSERT OR UPDATE OR DELETE ON public.wallet2_transfertopup
FOR EACH ROW EXECUTE FUNCTION public.wallet3_check_carrier_intent();

CREATE FUNCTION public.wallet3_check_carrier_posting() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
    IF NEW.carrier_evidence_required AND NEW.status = 'credited' AND NOT EXISTS (
        SELECT 1 FROM public.wallet2_journalentry j
        WHERE j.kind = 'transfer' AND j.source_id = NEW.id
          AND j.wallet_entry_id = NEW.entry_id AND j.sealed
    ) THEN
        RAISE EXCEPTION 'Carrier credit requires a sealed journal' USING ERRCODE = '23514';
    END IF;
    RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER wallet3_carrier_intent_journal
AFTER INSERT OR UPDATE ON public.wallet2_transfertopup
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION public.wallet3_check_carrier_posting();
"""

REMOVE = """
DROP TRIGGER wallet3_carrier_intent_journal ON public.wallet2_transfertopup;
DROP FUNCTION public.wallet3_check_carrier_posting();
DROP TRIGGER wallet3_carrier_intent_guard ON public.wallet2_transfertopup;
DROP FUNCTION public.wallet3_check_carrier_intent();
"""


def install(apps, schema_editor):
    if schema_editor.connection.vendor == "postgresql":
        schema_editor.execute(INSTALL)


def remove(apps, schema_editor):
    topups = apps.get_model("wallet2", "TransferTopup")
    if (
        topups.objects.using(schema_editor.connection.alias)
        .filter(carrier_evidence_required=True)
        .exists()
    ):
        raise RuntimeError("Carrier evidence intents must be retained.")
    if schema_editor.connection.vendor == "postgresql":
        schema_editor.execute(REMOVE)


class Migration(migrations.Migration):
    dependencies = [("wallet2", "0021_manual_libyana_cards")]

    operations = [
        migrations.AddField(
            model_name="transfertopup",
            name="carrier_evidence_required",
            field=models.BooleanField(default=False, db_default=False),
        ),
        migrations.AddField(
            model_name="transfertopup",
            name="carrier_recipient_digest",
            field=models.CharField(max_length=64, blank=True, default="", db_default=""),
        ),
        migrations.RunPython(install, remove),
    ]
