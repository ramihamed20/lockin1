from django.db import migrations

INSTALL = """
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.wallet2_walletrestrictionevent FROM PUBLIC;

CREATE TRIGGER wallet3_restriction_append_only
BEFORE UPDATE OR DELETE ON public.wallet2_walletrestrictionevent
FOR EACH ROW EXECUTE FUNCTION public.wallet2_reject_entry_change();

CREATE FUNCTION public.wallet3_guard_wallet_restriction() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        IF NEW.restriction_revision <> 0 THEN
            RAISE EXCEPTION 'New wallets begin at restriction revision zero'
                USING ERRCODE = '23514';
        END IF;
        RETURN NEW;
    END IF;
    IF NEW.id IS DISTINCT FROM OLD.id OR NEW.account_id IS DISTINCT FROM OLD.account_id THEN
        RAISE EXCEPTION 'Wallet identity is immutable' USING ERRCODE = '23514';
    END IF;
    IF NEW.frozen IS NOT DISTINCT FROM OLD.frozen
       AND NEW.restriction_revision = OLD.restriction_revision THEN
        RETURN NEW;
    END IF;
    IF NEW.restriction_revision <> OLD.restriction_revision + 1 OR NOT EXISTS (
        SELECT 1 FROM public.wallet2_walletrestrictionevent e
        WHERE e.wallet_id = NEW.id AND e.revision = NEW.restriction_revision
          AND NEW.frozen = (e.kind <> 'release')
    ) THEN
        RAISE EXCEPTION 'Wallet restriction requires an approval event' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER wallet3_wallet_restriction_guard
BEFORE INSERT OR UPDATE ON public.wallet2_wallet
FOR EACH ROW EXECUTE FUNCTION public.wallet3_guard_wallet_restriction();

CREATE FUNCTION public.wallet3_guard_frozen_wallet_entry() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
    IF EXISTS (SELECT 1 FROM public.wallet2_wallet w WHERE w.id = NEW.wallet_id AND w.frozen) THEN
        -- wallet2_entry_lock already holds this row for the insert transaction.
        RAISE EXCEPTION 'Wallet activity is restricted' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER wallet3_wallet_frozen_entry_guard
BEFORE INSERT ON public.wallet2_walletentry
FOR EACH ROW EXECUTE FUNCTION public.wallet3_guard_frozen_wallet_entry();

CREATE FUNCTION public.wallet3_restrict(
    target_wallet uuid, acting_user uuid, action_name text, expected_revision bigint,
    event_reason text, request_key text
) RETURNS TABLE(event_id uuid, changed boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
    current_wallet public.wallet2_wallet;
    previous_event public.wallet2_walletrestrictionevent;
    existing_event public.wallet2_walletrestrictionevent;
    subject_user uuid;
    recorded uuid;
BEGIN
    IF action_name IS NULL OR action_name NOT IN ('freeze', 'request_release', 'release')
       OR expected_revision IS NULL OR expected_revision < 0
       OR expected_revision = 9223372036854775807
       OR event_reason IS NULL OR char_length(btrim(event_reason)) NOT BETWEEN 8 AND 300
       OR request_key IS NULL OR request_key !~ '^[A-Za-z0-9_-]{12,100}$' THEN
        RAISE EXCEPTION 'Invalid restriction request';
    END IF;
    SELECT w.* INTO current_wallet FROM public.wallet2_wallet w WHERE w.id = target_wallet
        FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Wallet unavailable';
    END IF;
    SELECT a.primary_user_id INTO subject_user FROM public.subscriptions_subscriptionaccount a
    WHERE a.id = current_wallet.account_id AND a.kind = 'individual';
    IF subject_user IS NULL OR acting_user = subject_user OR NOT EXISTS (
        SELECT 1 FROM public.accounts_user u
        WHERE u.id = acting_user AND u.is_active AND u.status = 'active'
    ) THEN
        RAISE EXCEPTION 'Independent operator required';
    END IF;

    SELECT e.* INTO existing_event FROM public.wallet2_walletrestrictionevent e
    WHERE e.wallet_id = target_wallet AND e.idempotency_key = request_key;
    IF FOUND THEN
        IF existing_event.actor_id <> acting_user OR existing_event.kind <> action_name
           OR existing_event.reason <> event_reason
           OR existing_event.revision <> expected_revision + 1
        THEN
            RAISE EXCEPTION 'Restriction request key conflict';
        END IF;
        RETURN QUERY SELECT existing_event.id, false;
        RETURN;
    END IF;

    IF current_wallet.restriction_revision <> expected_revision THEN
        RAISE EXCEPTION 'Wallet restriction revision changed';
    END IF;
    SELECT e.* INTO previous_event FROM public.wallet2_walletrestrictionevent e
    WHERE e.wallet_id = target_wallet AND e.revision = expected_revision;
    IF (action_name = 'freeze' AND current_wallet.frozen AND expected_revision <> 0)
       OR (action_name = 'request_release' AND (
           NOT current_wallet.frozen OR previous_event.kind IS DISTINCT FROM 'freeze'
       ))
       OR (action_name = 'release' AND (
           NOT current_wallet.frozen OR previous_event.kind IS DISTINCT FROM 'request_release'
           OR previous_event.actor_id = acting_user
       )) THEN
        RAISE EXCEPTION 'Invalid or non-independent restriction transition';
    END IF;

    INSERT INTO public.wallet2_walletrestrictionevent
        (id, wallet_id, actor_id, kind, revision, idempotency_key, reason, occurred_at)
    VALUES (gen_random_uuid(), target_wallet, acting_user, action_name, expected_revision + 1,
            request_key, event_reason, clock_timestamp()) RETURNING id INTO recorded;
    UPDATE public.wallet2_wallet w SET frozen = action_name <> 'release',
        restriction_revision = expected_revision + 1 WHERE w.id = target_wallet;
    RETURN QUERY SELECT recorded, true;
END;
$$;
REVOKE ALL ON FUNCTION public.wallet3_restrict(uuid, uuid, text, bigint, text, text) FROM PUBLIC;
"""


REMOVE = """
DROP FUNCTION public.wallet3_restrict(uuid, uuid, text, bigint, text, text);
DROP TRIGGER wallet3_wallet_frozen_entry_guard ON public.wallet2_walletentry;
DROP FUNCTION public.wallet3_guard_frozen_wallet_entry();
DROP TRIGGER wallet3_wallet_restriction_guard ON public.wallet2_wallet;
DROP FUNCTION public.wallet3_guard_wallet_restriction();
DROP TRIGGER wallet3_restriction_append_only ON public.wallet2_walletrestrictionevent;
"""


def install(apps, schema_editor):
    caps = apps.get_model("administration", "OperationalCapability")
    using = schema_editor.connection.alias
    for code, name, description in (
        ("wallet.restrict", "Restrict wallet activity", "Freeze a wallet or request release."),
        ("wallet.release", "Approve wallet release", "Independently authorize unfreezing."),
    ):
        caps.objects.using(using).get_or_create(
            pk=code,
            defaults={"name": name, "description": description},
        )
    if schema_editor.connection.vendor == "postgresql":
        schema_editor.execute(INSTALL)


def remove(apps, schema_editor):
    events = apps.get_model("wallet2", "WalletRestrictionEvent")
    if events.objects.using(schema_editor.connection.alias).exists():
        raise RuntimeError("Existing wallet restrictions and approvals must be preserved.")
    if schema_editor.connection.vendor == "postgresql":
        schema_editor.execute(REMOVE)


class Migration(migrations.Migration):
    dependencies = [
        ("wallet2", "0015_wallet_restriction_events"),
        ("administration", "0004_operational_role_display_names"),
    ]
    operations = [migrations.RunPython(install, remove)]
