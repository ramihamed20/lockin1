# Lock-in Intelligence (`LI-P01`–`LI-P35`) ↔ Study Plan (`SP-P01`–`SP-P27`) Cross-Reference Matrix

- **Branch:** `0.1.6`
- **Intelligence Baseline:** `6fc7cf4` (`496` items across `35` packages `LI-P01`–`LI-P35`)
- **Study Plan Baseline:** `1d622a3` (`374` items across `27` packages `SP-P01`–`SP-P27`)
- **Explicitly Cross-Referenced LI Items:** `180` LI items linked to `105` distinct SP items

## Governance Rules for Shared Evidence & Coordination

1. **Independent Verification Status:** Every `LI-XXXX` and `SP-XXXX` item retains its own independent verification status in its respective tracker (`LOCKIN_INTELLIGENCE_VERIFICATION_TRACKER.csv` and `STUDY_PLAN_VERIFICATION_TRACKER.csv`). Passing an SP item never silently auto-passes an LI item (or vice versa).
2. **Strict Evidence Reuse Rule:** Shared test evidence may be reused **ONLY** when it proves the exact expected behavior of both items against the **same compatible code revision** (`Evidence Revision` column must record the exact git commit SHA).
3. **No Conflicting Implementation Decisions:** Any approved fix touching a shared surface (e.g., `PlanPatchProposal`, `ContextualIntelligenceStrip`, `StarmoIntelligencePanel`, `LearnerMemoryProfile`, `apply_privacy_suppression_ledger`, `run_operations_scheduler`, `Motion 6.0`, `12h auto-replan`) must list both affected `LI-XXXX` and `SP-XXXX` IDs for joint regression retesting.
4. **Protected Policies:** Preserve the approved **12-hour Study Plan rebalancing policy** (`AUTO_12H`), **unified Starmo & Starsea experience**, **Motion 6.0**, and **security/privacy/anti-resurrection boundaries**.

## 1. Package-Level Coordination Map (`SP-P01`–`SP-P27` ↔ `LI-P01`–`LI-P35`)

| Study Plan Package | Overlapping Intelligence Package(s) | Shared Capabilities & Coordination Scope | Direct Linked SP Count |
|---|---|---|---:|
| `SP-P01` | `LI-P01` | Authentication, RBAC, and subscription entitlement gating (`content.premium`). | 0 |
| `SP-P02` | `LI-P01`, `LI-P08` | App security, IDOR, cohort isolation, PII rejection, input validation. | 0 |
| `SP-P03` | `LI-P07`, `LI-P08`, `LI-P10`, `LI-P34` | PostgreSQL integrity constraints, CYCLE CTEs, partial unique indexes, transactional outbox. | 0 |
| `SP-P04` | *(No direct Intelligence overlap — pure Study Plan domain)* | Pure Study Plan wizard/lifecycle/calendar/today-tab domain | 0 |
| `SP-P05` | *(No direct Intelligence overlap — pure Study Plan domain)* | Pure Study Plan wizard/lifecycle/calendar/today-tab domain | 0 |
| `SP-P06` | `LI-P22` | Official exam dates & deadlines driving DecisionEngine exam urgency & readiness. | 0 |
| `SP-P07` | *(No direct Intelligence overlap — pure Study Plan domain)* | Pure Study Plan wizard/lifecycle/calendar/today-tab domain | 0 |
| `SP-P08` | `LI-P23` | Daily study minutes budget (`<=35m` limited_time constraint & PlanPatch capacity guard). | 0 |
| `SP-P09` | `LI-P22` | Workload shrinkage (`Delta_H`), Bayesian learning speed, and feasibility calculations. | 0 |
| `SP-P10` | *(No direct Intelligence overlap — pure Study Plan domain)* | Pure Study Plan wizard/lifecycle/calendar/today-tab domain | 0 |
| `SP-P11` | *(No direct Intelligence overlap — pure Study Plan domain)* | Pure Study Plan wizard/lifecycle/calendar/today-tab domain | 0 |
| `SP-P12` | *(No direct Intelligence overlap — pure Study Plan domain)* | Pure Study Plan wizard/lifecycle/calendar/today-tab domain | 0 |
| `SP-P13` | `LI-P23` | Task completion & historical progress preservation during PlanPatch apply/rollback. | 0 |
| `SP-P14` | `LI-P05`, `LI-P06`, `LI-P31` | Active Study & MCQ event emission (`active_study_answered`, `question_answered`). | 0 |
| `SP-P15` | `LI-P05`, `LI-P06`, `LI-P15`, `LI-P29`, `LI-P31` | Written grading, Review Bank spaced recall (`review_recalled`), and no-flashcards policy. | 1 |
| `SP-P16` | `LI-P07`, `LI-P17`, `LI-P23` | 12-hour automatic rebalancing (`AUTO_12H`), revision rollback, and bounded scheduler ticks. | 5 |
| `SP-P17` | `LI-P06`, `LI-P22`, `LI-P23`, `LI-P31` | Multi-plan shared budget/deadlines & Focus Start Rescue zero-LearningEvent isolation. | 4 |
| `SP-P18` | `LI-P03`, `LI-P04`, `LI-P05`, `LI-P07`, `LI-P08`, `LI-P09`, `LI-P10`, `LI-P11`, `LI-P12`, `LI-P13`, `LI-P14`, `LI-P15`, `LI-P28`, `LI-P29`, `LI-P30` | **Heavy Direct Overlap:** P1 Intelligence core, 12-flag DAG, outbox, `beta_v1`, quarantine, backfill, Google AI Gateway. | 15 |
| `SP-P19` | `LI-P01`, `LI-P09`, `LI-P12`, `LI-P16`, `LI-P17`, `LI-P18`, `LI-P19`, `LI-P20`, `LI-P23` | **Heavy Direct Overlap:** DecisionEngine, two-stage verification, adaptive strategy, `PlanPatchProposal`, `ContextualIntelligenceStrip`. | 14 |
| `SP-P20` | `LI-P20`, `LI-P21`, `LI-P24`, `LI-P25`, `LI-P26`, `LI-P27`, `LI-P30`, `LI-P31` | **Heavy Direct Overlap:** Starmo/Starsea unified context & 8 actions, AssistantDrawer, Starmo Living Lab, Tier 0/1 Recovery Bundles. | 17 |
| `SP-P21` | `LI-P22`, `LI-P26`, `LI-P29`, `LI-P32` | V3 Analytics (`mastery_v3`, readiness, `<10` guard, 48h AI report), `Progress.jsx` link, `StudyReminder` quiet hours -> Starmo nudges, Cloudflare AI resilience. | 9 |
| `SP-P22` | `LI-P02`, `LI-P12`, `LI-P25` | **Heavy Direct Overlap:** Privacy opt-out/export/reset, shared `memory_epoch`, Account Deletion, External Privacy Suppression Ledger & PITR anti-resurrection. | 8 |
| `SP-P23` | `LI-P03`, `LI-P17`, `LI-P18`, `LI-P28`, `LI-P30`, `LI-P32`, `LI-P33` | **Heavy Direct Overlap:** Admin 3.0 consoles, k-anonymity (`N<20`), AI/P2 emergency kill switches, DecisionPolicyVersion, SharedBundleCache, sheet difficulty calibration. | 10 |
| `SP-P24` | `LI-P02`, `LI-P06`, `LI-P34` | Offline sync replay (`OFFLINE_REPLAY`), `memory_epoch` anti-resurrection fence (`403 offline_memory_epoch_stale`), offline read resilience. | 3 |
| `SP-P25` | `LI-P27`, `LI-P34`, `LI-P35` | Query/N+1 budgets, `CompanionCharacter` canvas pause/FPS, empty states, and **Motion 6.0** preservation. | 7 |
| `SP-P26` | `LI-P35` | WAI-ARIA keyboard/focus traps, EN/AR bilingual RTL parity, Phone/iPad/Desktop responsive & safe-area layout. | 12 |
| `SP-P27` | `LI-P04`, `LI-P35` | Historical backfill idempotency & legacy V1/V2 / `RecoveryPass.jsx` coexistence. | 0 |

## 2. Complete Item-Level Cross-Reference (`LI-XXXX` ↔ `SP-XXXX`)

| LI ID | LI Package | LI Capability | Related SP ID(s) | SP Package(s) | Evidence Reuse Eligible (Same Commit)? |
|---|---|---|---|---|---|
| `LI-0003` | `LI-P03` | All 12 Intelligence and Google AI flags default to OFF in production settings | `SP-0215` | `SP-P18` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0004` | `LI-P03` | Staging settings opt-in defaults and hard overrides for Intelligence flags | `SP-0215` | `SP-P18` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0005` | `LI-P03` | Fail-closed parent dependency DAG across all 12 Intelligence & AI flags | `SP-0215` | `SP-P18` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0006` | `LI-P03` | Cross-process flag cache invalidation via shared epoch file | `SP-0215` | `SP-P18` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0007` | `LI-P03` | Transaction-rollback isolation for flag cache | `SP-0215` | `SP-P18` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0009` | `LI-P01` | Full-subscription (content.premium) requirement for premium Intelligence initialization | `SP-0251` | `SP-P19` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0011` | `LI-P04` | Cold-start student unassessed concept state remains NULL (never 0.0) | `SP-0218` | `SP-P18` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0012` | `LI-P04` | Historical backfill dry-run estimation for existing students | `SP-0221` | `SP-P18` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0013` | `LI-P04` | Resumable idempotent historical backfill across all 10 approved sources | `SP-0221` | `SP-P18` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0017` | `LI-P04` | Historical backfill blocked when history_backfill flag is OFF | `SP-0221` | `SP-P18` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0025` | `LI-P06` | Legacy Active Study and Rescue endpoints do not emit LearningEvents | `SP-0210` | `SP-P17` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0029` | `LI-P05` | Learn From Others cross-university MCQ emits isolated concept evidence | `SP-0219`, `SP-0274` | `SP-P18`, `SP-P22` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0046` | `LI-P06` | Offline sync replay propagates OFFLINE_REPLAY provenance and claimed_memory_epoch | `SP-0327` | `SP-P24` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0047` | `LI-P08` | Structured payload validator rejects forbidden PII and raw free-text keys | `SP-0216` | `SP-P18` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0050` | `LI-P07` | Exact duplicate event emission is idempotent across both unique keys | `SP-0216` | `SP-P18` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0051` | `LI-P07` | Idempotency key reuse with altered payload raises HTTP 409 EventConflictError | `SP-0216` | `SP-P18` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0059` | `LI-P07` | Per-consumer ProcessedEvent idempotency guarantees 10x replay safety | `SP-0217` | `SP-P18` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0060` | `LI-P09` | Active ContentQualityFlag quarantine marks newly ingested evidence invalid at ingestion | `SP-0220` | `SP-P18` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0061` | `LI-P09` | Retroactive quarantine invalidates existing evidence and restores student mastery upward | `SP-0220` | `SP-P18` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0062` | `LI-P09` | Resolving a quality flag keeps historical faulty evidence permanently invalid | `SP-0220` | `SP-P18` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0063` | `LI-P09` | Dismissing a false-positive quality flag respects overlapping flags and privacy fences | `SP-0220` | `SP-P18` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0065` | `LI-P02` | Anti-resurrection suppression gate drops events for deleted accounts | `SP-0278`, `SP-0279` | `SP-P22` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0066` | `LI-P02` | Anti-resurrection suppression gate drops pre-reset and stale-epoch events | `SP-0279`, `SP-0327` | `SP-P22`, `SP-P24` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0068` | `LI-P09` | Student QuestionIssueReport automatically creates OPEN ContentQualityFlag when flag enabled | `SP-0224` | `SP-P18` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0076` | `LI-P10` | Bounded prerequisite neighborhood traversal (default max_depth=2) | `SP-0223` | `SP-P18` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0081` | `LI-P11` | Authorized student anchors enforce both cohort and entitlement rules | `SP-0223` | `SP-P18` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0093` | `LI-P12` | Student memory overview pagination, domain filter, status filter, and bilingual search | `SP-0233` | `SP-P19` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0094` | `LI-P12` | Student memory read, export, profile PATCH, and reset work post-expiry and when flags OFF (D20) | `SP-0277` | `SP-P22` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0095` | `LI-P12` | Update LearnerMemoryProfile preferences with strict validation | `SP-0280` | `SP-P22` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0096` | `LI-P12` | Personalization opt-out immediately clears dirty queue, expires interventions, and reconciles plan tasks | `SP-0277` | `SP-P22` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0097` | `LI-P12` | Concept detail endpoint returns state, last 30 evidences, prerequisites, and authorized anchors | `SP-0223` | `SP-P18` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0098` | `LI-P12` | Learning memory JSON export includes bounded evidence, interventions, bundles, and calibration notice | `SP-0277`, `SP-0280` | `SP-P22` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0099` | `LI-P02` | Atomic memory reset wipes all P1+P2 derived state, increments memory_epoch, and synchronizes Study Plan | `SP-0276`, `SP-0277` | `SP-P22` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0100` | `LI-P02` | Study Plan V3 profile reset triggers shared memory_epoch bump and suppression ledger | `SP-0276`, `SP-0281` | `SP-P22` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0101` | `LI-P02` | External Privacy Suppression Ledger two-phase WAL pre-commit intent and post-commit fsync | `SP-0279` | `SP-P22` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0102` | `LI-P02` | External Suppression Ledger hash-chain, HMAC-SHA256, and DB-receipt tamper detection | `SP-0279` | `SP-P22` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0103` | `LI-P02` | External Suppression Ledger crash-intent promotion vs rolled-back TX abort handling | `SP-0279` | `SP-P22` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0104` | `LI-P02` | PITR / older-backup database restore anti-resurrection reconciliation | `SP-0279` | `SP-P22` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0109` | `LI-P02` | Account deletion erases all personal Intelligence tables while preserving 10 non-personal tables | `SP-0278` | `SP-P22` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0113` | `LI-P13` | Beta_v1 initial prior alpha=1.0, beta=1.0 and unassessed NULL score invariant | `SP-0218` | `SP-P18` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0114` | `LI-P13` | Mastery increase after verified correct answers (Beta posterior update) | `SP-0218` | `SP-P18` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0115` | `LI-P13` | Mastery decrease after verified incorrect answers | `SP-0218` | `SP-P18` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0118` | `LI-P13` | Independent 4D composite score averages only evaluated (non-NULL) dimensions | `SP-0218` | `SP-P18` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0129` | `LI-P09` | Invalidated/quarantined evidence strictly excluded from mastery computation | `SP-0220` | `SP-P18` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0132` | `LI-P22` | Parallel Study Plan 3.0 Bayesian mastery engine diverges from Intelligence beta_v1 | `SP-0218`, `SP-0260` | `SP-P18`, `SP-P21` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0133` | `LI-P16` | Single isolated mistake never diagnoses weakness (emits optional SHORT_DIAGNOSTIC_CHECK) | `SP-0229` | `SP-P19` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0135` | `LI-P16` | Low-priority weakness candidate (>=2 errors on >=2 distinct items in 14d) scales priority by 0.72 | `SP-0229` | `SP-P19` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0136` | `LI-P16` | High-priority weakness candidate (>=3 errors across >=2 sessions or >=2 sources) gets full 1.0 scale | `SP-0229` | `SP-P19` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0143` | `LI-P16` | Weakness resolution via two-stage unseen + delayed (3-7d) verification | `SP-0230` | `SP-P19` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0144` | `LI-P16` | Repeated failed remediation (>=2) escalates weakness to ContentQualityFlag | `SP-0230` | `SP-P19` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0160` | `LI-P22` | Study Plan V3 mastery_v3 uses independent 30-day decay half-life | `SP-0260` | `SP-P21` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0161` | `LI-P17` | 5-factor weighted priority score calculation and [0.0, 1.0] clamping | `SP-0229` | `SP-P19` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0164` | `LI-P17` | DecisionPolicyVersion draft creation, publish, rollback, and merge with defaults | `SP-0292` | `SP-P23` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0168` | `LI-P17` | 48-hour cooldown after VERIFIED or CANCELLED intervention suppresses immediate regeneration | `SP-0250` | `SP-P19` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0169` | `LI-P17` | DB-enforced active deduplication on (user, concept, goal) updates in-place instead of duplicating | `SP-0250` | `SP-P19` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0170` | `LI-P17` | Single-arbitrator cross-goal conflict prevention prevents competing interventions on same concept | `SP-0250` | `SP-P19` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0172` | `LI-P17` | process_dirty_concepts_batch drains queue with SKIP LOCKED, 60s lease, and bounded time budget | `SP-0315` | `SP-P16` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0182` | `LI-P19` | GET /intelligence/recommendations ranking, status filtering, and limit clamping (1..30) | `SP-0251` | `SP-P19` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0183` | `LI-P19` | Accepting a recommendation transitions status to ACCEPTED and clears snoozed_until | `SP-0252`, `SP-0253` | `SP-P19` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0184` | `LI-P19` | Dismissing a recommendation sets DISMISSED and 48-hour cooldown_until | `SP-0250`, `SP-0252`, `SP-0253` | `SP-P19` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0185` | `LI-P19` | Snoozing a recommendation sets SNOOZED with snooze_hours clamped to [1, 168] | `SP-0252` | `SP-P19` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0187` | `LI-P19` | Completing a recommendation transitions status to COMPLETED awaiting delayed verification | `SP-0252` | `SP-P19` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0189` | `LI-P19` | Two-stage verification Stage 1 requires an unseen item with outcome >= 0.70 | `SP-0230` | `SP-P19` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0190` | `LI-P19` | Two-stage verification Stage 2 rejects 24-hour repeats (<72h) and verifies only inside 3-7 day window | `SP-0230` | `SP-P19` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0191` | `LI-P19` | Two-stage verification Stage 2 failure (<0.50) transitions to FAILED_REMEDIATION | `SP-0230` | `SP-P19` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0197` | `LI-P19` | Cross-surface recommendation state sync via custom event lockin:starmo-state-changed | `SP-0249` | `SP-P19` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0200` | `LI-P01` | Smart Recovery strictly restricted to full subscribers (content.premium) | `SP-0251` | `SP-P19` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0201` | `LI-P20` | Automatic Tier 0/1 PersonalBundle attachment on TARGETED_RECOVERY and PREREQUISITE_RECOVERY | `SP-0257` | `SP-P20` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0208` | `LI-P20` | Recovery bundle item completion tracks progress and computes post_mastery delta on final item | `SP-0258` | `SP-P20` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0209` | `LI-P20` | Recovery progress preserved across interruptions and post-expiry (D20) | `SP-0256`, `SP-0259` | `SP-P20` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0210` | `LI-P20` | Repeated recovery capped at 2 failed attempts before halting auto-regeneration | `SP-0230` | `SP-P19` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0213` | `LI-P20` | ContextualIntelligenceStrip mounts Smart Recovery entry point across 10 student surfaces | `SP-0249`, `SP-0254`, `SP-0175`, `SP-0264` | `SP-P15`, `SP-P19`, `SP-P21` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0215` | `LI-P21` | Tier 0 deterministic PersonalBundle assembly with $0 AI and immutable SHA-256 manifest | `SP-0255` | `SP-P20` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0216` | `LI-P21` | Tier 1 SharedBundleCache hit increments hit_count and live-filters cohort & quarantine | `SP-0255` | `SP-P20` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0217` | `LI-P21` | Tier 1 SharedBundleCache zero-PII validator rejects emails, phones, and PII keys while allowing UUIDs | `SP-0293` | `SP-P23` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0223` | `LI-P21` | Live quarantine detection on bundle read transitions status to INVALIDATED and strips item | `SP-0256` | `SP-P20` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0224` | `LI-P21` | Live source deletion/unpublish detection transitions bundle to INVALIDATED | `SP-0256` | `SP-P20` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0225` | `LI-P21` | Live source version update detection transitions ACTIVE bundle to STALE | `SP-0256` | `SP-P20` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0226` | `LI-P21` | Live cohort change revalidation locks cross-cohort bundle items | `SP-0256` | `SP-P20` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0227` | `LI-P21` | PersonalBundle list endpoint preserves post-expiry metadata access (capped at 30) | `SP-0259` | `SP-P20` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0232` | `LI-P33` | Admin SharedBundleCache approval and invalidation workflow with AuditRecord | `SP-0293` | `SP-P23` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0233` | `LI-P18` | StrategyOutcomeRecord records observational delayed-recall gain only when delay >= 24h and not exposure-only | `SP-0231`, `SP-0234` | `SP-P19` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0234` | `LI-P18` | Adaptive Strategy requires minimum sample size (>=4) before adjusting activity weights | `SP-0231` | `SP-P19` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0237` | `LI-P18` | Student strategy reset endpoint wipes StrategyOutcomeRecords independent of flags/subscription | `SP-0231` | `SP-P19` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0243` | `LI-P18` | Admin Study Plan 4-level sheet difficulty calibration overrides (easy/medium/advanced/hard) | `SP-0287`, `SP-0291` | `SP-P23` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0245` | `LI-P22` | Study Plan V3 composite Examination Readiness formula (0.35/0.40/0.15/0.10) | `SP-0260` | `SP-P21` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0246` | `LI-P22` | Strict separation of Verified Coverage, Task Completion, Bayesian Mastery, and Declared External Study | `SP-0260` | `SP-P21` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0247` | `LI-P22` | Insufficient evidence (<10 graded answers) returns mastery_score=None and calibration disclaimer | `SP-0260` | `SP-P21` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0252` | `LI-P22` | 48-hour Study Plan readiness explanation report with AI-Assisted vs Deterministic Fallback badge | `SP-0261`, `SP-0265` | `SP-P21` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0254` | `LI-P22` | Multi-plan deadline contention picks nearest upcoming scoped deadline for a concept | `SP-0203` | `SP-P17` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0257` | `LI-P23` | 12-hour automatic rebalancing policy preservation (AUTO_REPLAN_INTERVAL_HOURS=12) | `SP-0183`, `SP-0184`, `SP-0185`, `SP-0186` | `SP-P16` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0258` | `LI-P23` | PlanPatchProposal creation from Intelligence intervention (propose_remediation_patch) | `SP-0232`, `SP-0235` | `SP-P19` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0260` | `LI-P23` | Explicit student confirmation to apply PlanPatchProposal | `SP-0232`, `SP-0236` | `SP-P19` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0261` | `LI-P23` | PlanPatchProposal revision-conflict guard (optimistic locking) | `SP-0232` | `SP-P19` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0262` | `LI-P23` | PlanPatchProposal rollback / undo to pre-patch state | `SP-0232` | `SP-P19` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0263` | `LI-P23` | Completed-task immutability during PlanPatchProposal apply and rollback | `SP-0186`, `SP-0232` | `SP-P16`, `SP-P19` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0264` | `LI-P23` | Daily study-capacity preservation during remediation patch insertion | `SP-0199`, `SP-0232` | `SP-P17`, `SP-P19` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0266` | `LI-P23` | Multiple active Study Plans handling in Intelligence exam urgency & patch targeting | `SP-0199`, `SP-0203` | `SP-P17` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0268` | `LI-P22` | Study Plan V3 independent mastery engine (mastery_v3.py) vs Intelligence LearnerConceptState | `SP-0260` | `SP-P21` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0270` | `LI-P22` | Study Plan V3 Exam Readiness formula (0.35/0.40/0.15/0.10 weights & risk bands) | `SP-0260` | `SP-P21` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0272` | `LI-P23` | Study Plan V3 ContextualIntelligenceStrip mount and cross-surface sync | `SP-0249` | `SP-P19` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0274` | `LI-P25` | Study Plan V3 AssistantDrawer unified chat & action execution | `SP-0237`, `SP-0238`, `SP-0239`, `SP-0240`, `SP-0337` | `SP-P20` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0275` | `LI-P25` | Study Plan V3 AssistantDrawer & StudyPlanV3 companion persona bug (hardcoded boy/Starmo) | `SP-0237`, `SP-0243` | `SP-P20` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0277` | `LI-P23` | Study Plan V3 AI background analysis tick (48h cadence, study_plan_ai_tick) | `SP-0261`, `SP-0315` | `SP-P16`, `SP-P21` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0279` | `LI-P24` | Starmo/Starsea bounded <=800-token deterministic context packet builder | `SP-0241` | `SP-P20` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0281` | `LI-P24` | Starmo/Starsea 8 allowlisted typed actions enforcement | `SP-0242` | `SP-P20` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0282` | `LI-P24` | Starmo/Starsea confirmation gate before plan-mutating actions | `SP-0239`, `SP-0242` | `SP-P20` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0283` | `LI-P24` | Starmo/Starsea undo_plan_patch action execution | `SP-0242` | `SP-P20` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0284` | `LI-P25` | Unified Starmo experience check — Focus Workspace still exposes separate Smart Guidance dialog | `SP-0244` | `SP-P20` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0290` | `LI-P25` | Starmo/Starsea Starsea persona selection & preference persistence (useCompanionPreferences) | `SP-0243`, `SP-0272` | `SP-P20`, `SP-P22` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0291` | `LI-P24` | Starmo/Starsea daily AI usage limits enforcement (20/day Google AI; 5/day StudyPlan V3 Assistant) | `SP-0240` | `SP-P20` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0292` | `LI-P01` | Starmo/Starsea subscription & premium entitlement gating on P2 endpoints | `SP-0251` | `SP-P19` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0294` | `LI-P25` | Starmo/Starsea shared architecture verification across Focus Workspace and Study Plan V3 | `SP-0244` | `SP-P20` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0301` | `LI-P26` | Quiet guidance mode (0 daily nudges, threshold 1.01) | `SP-0241` | `SP-P20` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0302` | `LI-P26` | Balanced guidance mode (max 2/day, min priority 0.72) | `SP-0241` | `SP-P20` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0303` | `LI-P26` | Proactive guidance mode (max 4/day, min priority 0.45) gated by starmo_proactive flag | `SP-0241`, `SP-0245` | `SP-P20` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0304` | `LI-P26` | StudyReminder quiet-hours suppression in Africa/Tripoli local time | `SP-0241`, `SP-0266`, `SP-0270` | `SP-P20`, `SP-P21` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0305` | `LI-P26` | Distraction-free surface suppression (quiz, video, exam, focus_lockin) | `SP-0241` | `SP-P20` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0315` | `LI-P27` | Living Companion character state machine (idle, walking, sitting, sleeping, waking, thinking, talking, celebrating) | `SP-0247`, `SP-0316` | `SP-P20`, `SP-P25` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0318` | `LI-P27` | Pointer & touch interaction (hover, tap, drag/nudge response) | `SP-0248` | `SP-P20` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0324` | `LI-P27` | Starmo Living Lab (/starmo-lab) strictly isolated as Staging simulation sandbox | `SP-0247` | `SP-P20` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0331` | `LI-P28` | AIModelRegistry 12 seeded models (11 Google AI Free Tier + 1 Cloudflare Written Gemma 4 26B) | `SP-0222`, `SP-0225` | `SP-P18` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0332` | `LI-P28` | Google AI Free Tier hard student block (GOOGLE_AI_STUDENT_APPROVED=False) | `SP-0222` | `SP-P18` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0334` | `LI-P28` | Model discovery via Google AI ListModels endpoint | `SP-0228`, `SP-0289` | `SP-P18`, `SP-P23` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0336` | `LI-P29` | Circuit breaker state machine (OPEN at 3 failures or 429, 90s cooldown, quarantine probe) | `SP-0222` | `SP-P18` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0339` | `LI-P28` | AIQuotaLedger multi-window enforcement (UTC RPM/TPM, Pacific RPD, shared pool, Tripoli user 20/day, 15% safety reserve) | `SP-0222` | `SP-P18` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0340` | `LI-P28` | SHA-256 AIResponseCache deduplication and TTL (3600s default) | `SP-0226` | `SP-P18` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0342` | `LI-P28` | AI output ownership & student deletion of AIGeneratedArtifact | `SP-0227` | `SP-P18` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0348` | `LI-P29` | Parallel AI Stack #3 — Study Plan V3 AI Gateway (Cloudflare /ai/run, 5/day assistant, 500/1000/2M caps, 5-fail/120s breaker) | `SP-0362` | `SP-P21` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0354` | `LI-P28` | Admin AI model health probe endpoint | `SP-0289` | `SP-P23` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0355` | `LI-P03` | Admin AI Emergency Kill Switch disables all 5 Google AI flags immediately | `SP-0289` | `SP-P23` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0356` | `LI-P03` | AI feature flag DAG dependency enforcement (google_ai_gateway parent) | `SP-0215`, `SP-0289` | `SP-P18`, `SP-P23` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0357` | `LI-P30` | Free-tier PII key & restricted-field hard blocker (ai_privacy.py) | `SP-0222` | `SP-P18` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0359` | `LI-P30` | Prompt injection pattern detection and blocking | `SP-0240` | `SP-P20` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0364` | `LI-P30` | Admin human-in-the-loop review workflow for AIGeneratedArtifact (approve / reject / promote) | `SP-0289` | `SP-P23` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0381` | `LI-P31` | Focus Active Study helper & Rescue mode silent event drop-off (focus/active_study.py & focus/rescue.py) | `SP-0209`, `SP-0210` | `SP-P17` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0384` | `LI-P31` | ContextualIntelligenceStrip mounting on Focus Workspace & Study Pages | `SP-0249`, `SP-0254` | `SP-P19` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0391` | `LI-P32` | Student Learning Memory dashboard overview (GET /api/v1/intelligence/memory) | `SP-0233` | `SP-P19` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0393` | `LI-P18` | Student Adaptive Strategy analytics view (GET /api/v1/intelligence/strategy) | `SP-0231` | `SP-P19` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0397` | `LI-P32` | Study Plan V3 AnalyticsPanel metrics (readiness, mastery, pace, schedule adherence) | `SP-0260`, `SP-0262`, `SP-0263` | `SP-P21` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0398` | `LI-P32` | Progress page link to Learning Memory & RTL detection defect (Progress.jsx:139) | `SP-0264` | `SP-P21` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0403` | `LI-P09` | Content Quality Flag & Question Issue Reports analytics | `SP-0224` | `SP-P18` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0404` | `LI-P12` | Student Learning Memory JSON export completeness | `SP-0277` | `SP-P22` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0406` | `LI-P03` | Admin Intelligence feature flag toggling & DAG enforcement | `SP-0215`, `SP-0289` | `SP-P18`, `SP-P23` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0407` | `LI-P03` | Admin Intelligence P2 Emergency Disable kill switch | `SP-0289` | `SP-P23` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0408` | `LI-P33` | Admin DecisionPolicyVersion CRUD & publish workflow | `SP-0292` | `SP-P23` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0410` | `LI-P07` | Admin Outbox dead-letter retry control | `SP-0217` | `SP-P18` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0411` | `LI-P04` | Admin Historical Backfill Dry-Run endpoint | `SP-0221` | `SP-P18` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0412` | `LI-P09` | Admin Content Quality Flag manual creation, quarantine, resolve, and dismiss workflow | `SP-0220`, `SP-0224` | `SP-P18` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0413` | `LI-P33` | Admin SharedBundleCache creation and review/approval workflow | `SP-0293` | `SP-P23` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0421` | `LI-P33` | Admin Study Plan 3.0 management console (StudyPlanAdmin.jsx) | `SP-0283`, `SP-0285`, `SP-0286`, `SP-0288` | `SP-P23` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0423` | `LI-P07` | Admin Operations Scheduler management & lane health visibility | `SP-0288`, `SP-0315` | `SP-P16`, `SP-P23` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0425` | `LI-P02` | Admin Privacy Suppression Ledger reconciliation CLI (apply_privacy_suppression_ledger --reconcile-auto --fail-closed) | `SP-0279` | `SP-P22` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0433` | `LI-P02` | Learning Memory full reset (epoch increment + purge + suppression ledger receipt) | `SP-0277`, `SP-0279` | `SP-P22` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0434` | `LI-P02` | Memory reset resilience against historical backfill & backup restore resurrection | `SP-0279`, `SP-0327` | `SP-P22`, `SP-P24` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0435` | `LI-P02` | Learning Memory pause toggle (learning_memory_paused=True stops new ingestion) | `SP-0277` | `SP-P22` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0438` | `LI-P01` | Subscription / entitlement protection gap (apps.intelligence absent from PROTECTED_APP_ENTITLEMENTS) | `SP-0251` | `SP-P19` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0443` | `LI-P02` | Account deletion cascade behavior for Intelligence tables | `SP-0278` | `SP-P22` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0444` | `LI-P33` | SharedBundleCache non-PII enforcement | `SP-0293` | `SP-P23` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0445` | `LI-P22` | Cohort k-anonymity threshold (N>=20) in Study Plan V3 workload speed estimation | `SP-0284` | `SP-P23` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0447` | `LI-P07` | Outbox worker bounded batch, time-budget, and per-user fairness cap (batch=250, 3.5s, 4 batches, 25/user) | `SP-0217`, `SP-0315`, `SP-0318` | `SP-P16`, `SP-P18` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0448` | `LI-P07` | Outbox concurrent worker claiming via SELECT FOR UPDATE SKIP LOCKED + 60s lease | `SP-0217` | `SP-P18` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0449` | `LI-P18` | DecisionEngine worker bounded batch & time-budget (30s interval, batch=50, 2.5s budget) | `SP-0315` | `SP-P16` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0452` | `LI-P03` | Shared flag cache & cross-worker epoch invalidation performance | `SP-0215` | `SP-P18` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0461` | `LI-P29` | AI provider complete outage (503/timeout/DNS failure) degrades cleanly to deterministic Intelligence | `SP-0222`, `SP-0362` | `SP-P18`, `SP-P21` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0463` | `LI-P07` | Outbox exponential backoff (min(300, 5*2^(attempt-1))) and dead-lettering at max_attempts=5 | `SP-0217` | `SP-P18` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0464` | `LI-P07` | Outbox worker crash mid-batch lease expiration & safe recovery (60s lease) | `SP-0217` | `SP-P18` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0466` | `LI-P07` | Transactional outbox atomicity (domain write rollback rolls back LearningEvent + Outbox) | `SP-0216` | `SP-P18` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0467` | `LI-P07` | Duplicate learning event / webhook / retry idempotency (idempotency_key + ProcessedEvent) | `SP-0216`, `SP-0217` | `SP-P18` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0475` | `LI-P34` | Network disconnection & offline retry behavior on LearningMemory and PersonalBundleView | `SP-0319`, `SP-0326` | `SP-P24` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0478` | `LI-P02` | Privacy Suppression Ledger fail-closed behavior on corrupt/tampered manifest | `SP-0279` | `SP-P22` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0482` | `LI-P35` | ContextualIntelligenceStrip responsive layout across mobile (390px), tablet/iPad (768-1024px), and desktop (1440px) | `SP-0356`, `SP-0360` | `SP-P26` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0483` | `LI-P35` | Arabic RTL & English LTR full Intelligence interface verification | `SP-0351`, `SP-0353`, `SP-0355` | `SP-P26` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0485` | `LI-P35` | Keyboard navigation & focus trapping in Intelligence modals and drawers | `SP-0345`, `SP-0346`, `SP-0350` | `SP-P26` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0486` | `LI-P35` | ARIA semantics & screen-reader live regions on Intelligence updates | `SP-0348` | `SP-P26` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0487` | `LI-P35` | Motion 6.0 architecture preservation across Intelligence surfaces | `SP-0338`, `SP-0339`, `SP-0340`, `SP-0341`, `SP-0342` | `SP-P25` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0488` | `LI-P35` | iPad / tablet touch & Focus PDF pinch-zoom coexistence with Intelligence overlays | `SP-0358` | `SP-P26` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0490` | `LI-P32` | Shell top-level navigation discoverability gap for /memory | `SP-0264` | `SP-P21` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0491` | `LI-P35` | Loading & empty states on StudyPlanV3, AssistantDrawer, and AnalyticsPanel | `SP-0333` | `SP-P25` | Yes (with matching `Evidence Revision` SHA & independent status) |
| `LI-0493` | `LI-P35` | Mobile bottom-nav / drawer safe-area compatibility with Starmo & Intelligence Strip | `SP-0357`, `SP-0359`, `SP-0360` | `SP-P26` | Yes (with matching `Evidence Revision` SHA & independent status) |

## 3. Shared High-Risk Coordination Points (Joint Regression Required)

1. **`memory_epoch` & Suppression Ledger (`LI-P02` ↔ `SP-P22`, `SP-P24`):** Any change to `reset_learning_memory`, `POST /study-plan/v3/profile/reset`, or `/api/v1/offline/sync/` must be regression-tested across both `LI-0099`–`LI-0104`/`LI-0046` and `SP-0276`–`SP-0281`/`SP-0327`.
2. **`PlanPatchProposal` & 12h Rebalancing (`LI-P23` ↔ `SP-P16`, `SP-P19`):** Applying/rolling back Intelligence patches must never violate `AUTO_REPLAN_INTERVAL_HOURS=12`, completed-task immutability, or multi-plan daily capacity.
3. **Unified Starmo/Starsea & Proactive Nudges (`LI-P24`–`LI-P26` ↔ `SP-P20`, `SP-P21`):** Fixing the `StudyPlanV3` hardcoded `boy` bug or Focus `Smart Guidance` modal must keep `StarmoIntelligencePanel`, `AssistantDrawer`, and `StudyReminder` quiet hours synchronized.
4. **Mastery Engine Divergence (`LI-P13`, `LI-P22` ↔ `SP-P18`, `SP-P21`):** `beta_v1` (`LearnerConceptState`) and `mastery_v3.py` currently compute parallel mastery scores; any future unification requires owner authorization across both programs.
5. **Admin 3.0 Kill Switches & Scheduler (`LI-P03`, `LI-P07`, `LI-P33` ↔ `SP-P16`, `SP-P18`, `SP-P23`):** Both programs share `run_operations_scheduler`, `AdminIntelligenceEmergencyDisableView`, `AdminAIEmergencyKillSwitchView`, `DecisionPolicyVersion`, and `SharedBundleCache`.