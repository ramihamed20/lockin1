# Reviewed legacy Libyana payment surplus (draft)
This is not a general-purpose manual balance edit. It addresses a successful, approved legacy Libyana recharge where independently reviewed original collection evidence proves more money was received than recorded for the subscription. No live student records are included in this change.

- Keep `WALLET3_OVERPAYMENT_CREDITS_ENABLED=False` until the release is reviewed, PostgreSQL tests pass, the deployment grants are verified and the owner authorizes rollout.
- Request with the original payment UUID, actual total in LYD, stable non-secret receipt reference prefixed `libyana:`, and reconciliation reason. Verify actual receipt and that no prior refund or credit of the surplus occurred. Never invent a receipt, use a raw recharge code as a reference, or use this feature as a gift/promotion.
- A distinct active financial operator must independently verify the original evidence and approve. The system credits only received minus recorded, once per payment and receipt. Existing subscription and payment are unchanged.
- Finance console: Payment surplus. Review queue displays original amount, actual amount and difference.
- PostgreSQL records a sealed double entry (Libyana clearing debit, paid-wallet liability credit), immutable surplus record, and append-only audit events. Disable the feature to stop new writes; do not remove posted history.
- Manual external evidence is attested by two operators; it is not cryptographically verified by Libyana. Confirm accounting treatment and duplicate prevention against historical external/manual collections before enabling.
- Required verification: PostgreSQL migration forward, migration drift, service integration tests, permission/preflight checks with production runtime role, browser finance form and retry behavior, reconciliation and notification delivery. No live posting in this PR.
