from django.db import migrations, models

INSTALL = """
CREATE OR REPLACE FUNCTION public.wallet3_check_carrier_intent() RETURNS trigger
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
        OR NEW.sms_credit_allowed IS DISTINCT FROM OLD.sms_credit_allowed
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
    IF NEW.sms_credit_allowed AND NOT NEW.carrier_evidence_required THEN
        RAISE EXCEPTION 'SMS credit must retain carrier intent protection' USING ERRCODE = '23514';
    END IF;
    IF TG_OP = 'UPDATE' AND NOT OLD.sms_credit_allowed AND NEW.sms_credit_allowed THEN
        RAISE EXCEPTION 'Existing intent cannot be converted to SMS funding' USING ERRCODE = '23514';
    END IF;
    IF NEW.carrier_evidence_required THEN
        IF NEW.channel <> 'libyana' OR NEW.evidence_required OR NEW.card_digest IS NOT NULL
           OR length(NEW.sender_digest) <> 64 OR length(NEW.carrier_recipient_digest) <> 64
        THEN
            RAISE EXCEPTION 'Invalid carrier intent' USING ERRCODE = '23514';
        END IF;
        IF NEW.status = 'credited' AND NEW.sms_credit_allowed AND NEW.approval_mode = 'automatic' THEN
            IF NOT EXISTS (
                SELECT 1 FROM public.wallet2_gatewayobservation o
                JOIN public.wallet2_gatewaydevice d ON d.id = o.device_id
                WHERE o.id = NEW.matched_observation_id
                  AND NEW.settlement_id = 'libyana:sms:' || o.transfer_digest
                  AND substr(o.event_id::text, 15, 1) IN ('3', '4')
                  AND (
                      substr(o.event_id::text, 15, 1) <> '4' OR NOT EXISTS (
                          SELECT 1 FROM public.wallet2_gatewayobservation prior
                          JOIN public.wallet2_gatewaydevice pd ON pd.id = prior.device_id
                          JOIN public.wallet2_transfertopup pt ON pt.matched_observation_id = prior.id
                          WHERE prior.id <> o.id AND pt.status = 'credited'
                            AND pd.recipient_digest = NEW.carrier_recipient_digest
                            AND prior.sender_digest = NEW.sender_digest
                            AND prior.amount_millimes = NEW.amount_millimes
                            AND prior.received_at >= o.received_at - interval '24 hours'
                            AND prior.received_at <= o.received_at
                            AND (o.carrier_reference = '' OR prior.carrier_reference = ''
                                 OR prior.carrier_reference = o.carrier_reference)
                      )
                  )
                  AND o.observation_at <= o.received_at
                  AND NOT EXISTS (
                      SELECT 1 FROM public.wallet2_gatewayobservation other
                      WHERE other.id <> o.id AND other.transfer_digest = o.transfer_digest
                  )
                  AND NOT EXISTS (
                      SELECT 1 FROM public.wallet2_transfertopup other
                      WHERE other.id <> NEW.id AND other.channel = 'libyana'
                        AND other.sender_digest = NEW.sender_digest
                        AND other.amount_millimes = NEW.amount_millimes
                        AND other.created_at < o.observation_at + interval '1 second'
                        AND other.auto_verify_expires_at >= o.received_at
                  )
            ) THEN
                RAISE EXCEPTION 'Unique SMS observation required' USING ERRCODE = '23514';
            END IF;
        ELSIF NEW.status IN ('review', 'credited') THEN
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
"""

REMOVE = """
CREATE OR REPLACE FUNCTION public.wallet3_check_carrier_intent() RETURNS trigger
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
"""


def install(apps, schema_editor):
    if schema_editor.connection.vendor == "postgresql":
        schema_editor.execute(INSTALL)


def remove(apps, schema_editor):
    if apps.get_model("wallet2", "TransferTopup").objects.using(
        schema_editor.connection.alias
    ).filter(sms_credit_allowed=True).exists():
        raise RuntimeError("SMS credit intent provenance must be retained.")
    if schema_editor.connection.vendor == "postgresql":
        schema_editor.execute(REMOVE)


class Migration(migrations.Migration):
    dependencies = [("wallet2", "0022_carrier_evidence_guard")]

    operations = [
        migrations.AddField(
            model_name="transfertopup",
            name="sms_credit_allowed",
            field=models.BooleanField(default=False, db_default=False),
        ),
        migrations.RunPython(install, remove),
    ]
