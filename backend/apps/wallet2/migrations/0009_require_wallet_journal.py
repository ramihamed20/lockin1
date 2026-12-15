from django.db import migrations


INSTALL = """
CREATE FUNCTION public.wallet3_require_wallet_entry() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
    -- The legacy trigger locks this wallet before each insert. A wallet enters
    -- journal accounting on its first paired posting and cannot fall back.
    IF NOT EXISTS (SELECT 1 FROM public.wallet2_journalentry WHERE wallet_entry_id = NEW.id)
       AND EXISTS (
           SELECT 1 FROM public.wallet2_walletentry e
           JOIN public.wallet2_journalentry j ON j.wallet_entry_id = e.id AND j.sealed
           WHERE e.wallet_id = NEW.wallet_id
       ) THEN
        RAISE EXCEPTION 'Accounted wallets require journal coverage' USING ERRCODE = '23514';
    END IF;
    RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER wallet3_wallet_entry_paired
AFTER INSERT ON public.wallet2_walletentry
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION public.wallet3_require_wallet_entry();
"""

REMOVE = """
DROP TRIGGER wallet3_wallet_entry_paired ON public.wallet2_walletentry;
DROP FUNCTION public.wallet3_require_wallet_entry();
"""


def install(apps, schema_editor):
    if schema_editor.connection.vendor == "postgresql":
        schema_editor.execute(INSTALL)


def remove(apps, schema_editor):
    entries = apps.get_model("wallet2", "JournalEntry")
    if entries.objects.using(schema_editor.connection.alias).exists():
        raise RuntimeError("Posted journals must be preserved. Freeze financial writes instead.")
    if schema_editor.connection.vendor == "postgresql":
        schema_editor.execute(REMOVE)


class Migration(migrations.Migration):
    dependencies = [("wallet2", "0008_gateway_and_voucher_key")]
    operations = [migrations.RunPython(install, remove)]
