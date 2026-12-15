# Cosmetics API checkpoint

Base: `c9ae3fb553390bb839cbf13d401dfe1c25ba58da` on `0.1.6`.

Previous dedicated PostgreSQL run 47963581050: Django check and migration
drift passed, 17 tests passed. Staging image build 47963580885 also passed.

The following endpoints now exist exclusively in isolated test settings:

| Method | Path | Result |
| --- | --- | --- |
| GET | /api/v1/cosmetics/catalog | Paginated active products, optional kind, owned flag |
| GET | /api/v1/cosmetics/products/{uuid} | Active product detail and owned flag |
| GET | /api/v1/cosmetics/inventory | Paginated current-user ownership; active and retired |
| GET | /api/v1/cosmetics/equipped | Current valid selected cosmetics |
| PATCH | /api/v1/cosmetics/equipped | One slot and ownership UUID (null resets); returns current state |

Session authentication, CSRF and the existing error/no-store middleware are
preserved. Active authenticated accounts only; no subscription requirement.
Ownership and slot are checked in the service transaction. No arbitrary user
IDs, payment metadata, grant references, draft catalogue records, or checkout.
Both URL registration and an explicit fail-closed permission gate prevent
Staging/Production activation. The API does not yet implement revision-based
conflict handling across devices: per-account row locking serializes mutations,
and the last successful selection wins. The revision protocol and versioned
product assets are prerequisites to launch. No frontend or actual account
theme settings are changed. No data migration or financial logic in this step.

New API tests were added to the existing disposable PostgreSQL workflow.
They are not claimed as passing until the workflow reports success.
