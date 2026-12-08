# Cosmetics foundation — implementation checkpoint

Baseline: `c3faaa0e0bfd73961d7687ca386df108b3e29ecd` on `0.1.6`.

The preceding Staging image workflow (run 47961940609) completed successfully.
That is image-build evidence, not browser, database, or deployment evidence.

This change adds a separate Django catalogue and permanent ownership schema,
initial migration and targeted tests. It is registered **only in test settings**.
The production and Staging settings remain unchanged; there are no new URLs,
purchase/grant services, prices, published items, or user-facing activation.
The existing subscription catalogue, entitlement system, XP, and wallet are unchanged.

Before enabling the app in Staging:
- Run migration drift checks and targeted tests against PostgreSQL.
- Define and review publication, product revisions, equipment, revocation,
  grant provenance, account deletion/retention, and authorized write services.
- Confirm financial integration and idempotency separately; a source label
  of purchase is not proof of a payment, and no checkout is implemented.
- Only enable the Staging app once validation evidence is available.

Validation commands from backend/:
```sh
python manage.py check --settings=config.settings.test
python manage.py makemigrations cosmetics --check --dry-run --settings=config.settings.test
pytest --no-cov apps/cosmetics/tests/test_models.py
```

Runtime tests were not executed in the editing environment: Django could not
be installed there. Do not interpret authored tests as passing tests.
