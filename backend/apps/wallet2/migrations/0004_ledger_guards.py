"""PostgreSQL ledger guards. SQLite is not a financial verification environment."""
from django.db import migrations

INSTALL = """
CREATE FUNCTION wallet2_reject_entry_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'Wallet entries are append-only' USING ERRCODE = '23514';
END;
$$;
CREATE TRIGGER wallet2_entry_immutable
BEFORE UPDATE OR DELETE ON wallet2_walletentry
FOR EACH ROW EXECUTE FUNCTION wallet2_reject_entry_change();

CREATE FUNCTION wallet2_lock_entry_wallet() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    PERFORM id FROM wallet2_wallet WHERE id = NEW.wallet_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Wallet not found' USING ERRCODE = '23503';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER wallet2_entry_lock
BEFORE INSERT ON wallet2_walletentry
FOR EACH ROW EXECUTE FUNCTION wallet2_lock_entry_wallet();

CREATE FUNCTION wallet2_assert_balance() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    target uuid;
    stored numeric;
    journal numeric;
BEGIN
    IF TG_TABLE_NAME = 'wallet2_wallet' THEN
        target := NEW.id;
    ELSE
        target := NEW.wallet_id;
    END IF;
    SELECT balance_millimes INTO stored FROM wallet2_wallet WHERE id = target FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Wallet missing' USING ERRCODE = '23514';
    END IF;
    SELECT COALESCE(SUM(CASE WHEN direction = 'credit' THEN amount_millimes::numeric
                            ELSE -amount_millimes::numeric END), 0)
      INTO journal FROM wallet2_walletentry WHERE wallet_id = target;
    IF stored <> journal OR journal < 0 THEN
        RAISE EXCEPTION 'Wallet balance does not match journal' USING ERRCODE = '23514';
    END IF;
    RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER wallet2_balance_checked
AFTER INSERT OR UPDATE ON wallet2_wallet
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION wallet2_assert_balance();
CREATE CONSTRAINT TRIGGER wallet2_entry_checked
AFTER INSERT ON wallet2_walletentry
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION wallet2_assert_balance();
"""

REMOVE = """
DROP TRIGGER wallet2_entry_checked ON wallet2_walletentry;
DROP TRIGGER wallet2_balance_checked ON wallet2_wallet;
DROP FUNCTION wallet2_assert_balance();
DROP TRIGGER wallet2_entry_lock ON wallet2_walletentry;
DROP FUNCTION wallet2_lock_entry_wallet();
DROP TRIGGER wallet2_entry_immutable ON wallet2_walletentry;
DROP FUNCTION wallet2_reject_entry_change();
"""


def install(apps, schema_editor):
    if schema_editor.connection.vendor == "postgresql":
        with schema_editor.connection.cursor() as cursor:
            cursor.execute("""
                SELECT w.id FROM wallet2_wallet w
                LEFT JOIN wallet2_walletentry e ON e.wallet_id = w.id
                GROUP BY w.id, w.balance_millimes
                HAVING w.balance_millimes <> COALESCE(SUM(
                    CASE WHEN e.direction = 'credit' THEN e.amount_millimes::numeric
                         ELSE -e.amount_millimes::numeric END), 0)
                LIMIT 1
            """)
            if cursor.fetchone():
                raise RuntimeError("Existing wallet ledger mismatch; migration stopped.")
        schema_editor.execute(INSTALL)


def remove(apps, schema_editor):
    if schema_editor.connection.vendor == "postgresql":
        schema_editor.execute(REMOVE)


class Migration(migrations.Migration):
    dependencies = [("wallet2", "0003_transfer_topup")]
    operations = [migrations.RunPython(install, remove)]
