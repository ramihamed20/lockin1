# Cosmetics services checkpoint

Base: `df51509e275b86f204c64cfec2dcc6c084971941` on `0.1.6`.

- Add explicit superuser-only manual grants with actor/reason provenance,
  transactional ownership creation, exact retry matching and conflict rejection.
- Add one equipped item per user/slot, ownership-scoped selection/reset and a
  defensive read selector. Retired items remain usable; draft items do not.
- Add migration 0002 and focused model/service tests.
- Add a branch-scoped PostgreSQL workflow using a disposable CI database;
  it does not deploy anything or connect to Staging/Production databases.

This domain is still installed only in test settings. No API, real grants,
published inventory, payment, theme activation or user settings changes.
Superuser-only grants are a conservative interim design, not the final
Admin 3.0 permission contract. Cross-table equipment invariants are enforced
by the service and read selector, not by a composite database constraint;
never add arbitrary model CRUD. Retirement is not revocation. Revocation,
product revisions, grant authorization/audit policy, account deletion
retention, and financial provenance still require design and verification.

The CI results must be checked before enabling in Staging. Test files are
not evidence of a passed run. No PostgreSQL execution was available locally.
