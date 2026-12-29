# Lock-in Intelligence — Structured Functional Verification Packages (`LI-P01` – `LI-P35`)

- **Branch:** `0.1.6`
- **Discovery Baseline Commit:** `6fc7cf4` (Application code commit `7297c56`)
- **Total Packages:** `35` (`LI-P01` through `LI-P35`) — every package contains strictly `10–18` related items
- **Total Mapped Checklist Items:** `496 / 496` (`LI-0001` – `LI-0496`) — exact **1:1 primary assignment**, zero missing, zero duplicate, zero renumbered
- **Cross-System Scenarios Mapped:** `44 / 44` (`SC-01` – `SC-44`)
- **Study Plan Coordination:** Cross-referenced against `SP-P01` – `SP-P27` (`STUDY_PLAN_VERIFICATION_PACKAGES.md` & `LOCKIN_INTELLIGENCE_STUDY_PLAN_CROSS_REFERENCE.md`)

## Program Progress Tracker (Live Summary)

| Metric | Count | Status |
|---|---:|---|
| Packages Defined (`LI-P01`–`LI-P35`) | 35 | Ready for owner authorization |
| Packages Completed | 0 | 0.0% |
| Items Tested | 0 / 496 | 0.0% |
| Items Passed (`PASS`) | 0 | 0.0% |
| Items Failed (`FAIL`) | 0 | 0.0% |
| Items Partial (`PARTIAL`) | 0 | 0.0% |
| Items Blocked (`BLOCKED`) | 0 | 0.0% |
| Items Awaiting Fix (`Awaiting Fix = Yes`) | 0 | 0 |
| Items Owner Approved (`Owner Approved = Yes`) | 0 | 0 |
| Items Not Tested (`NOT TESTED`) | 496 | 100.0% |

## Master Package Roadmap (`LI-P01` – `LI-P35`)

| Package ID | Phase | Title | Items | P0 | Impl / Part / NotImpl / Other | Related SP Packages | Scenarios | Complexity |
|---|---|---|---:|---:|---|---|---|---|
| `LI-P01` | Phase 1: Security, Privacy, Feature Flags & Initialization | Authentication, RBAC, IDOR Isolation & Subscription Gating | 16 | 14 | 12 / 4 / 0 / 0 | `SP-P01`, `SP-P02`, `SP-P19` | `SC-15`, `SC-29`, `SC-30` | High |
| `LI-P02` | Phase 1: Security, Privacy, Feature Flags & Initialization | Privacy Controls, Memory Reset, Suppression Ledger & Anti-Resurrection | 17 | 13 | 15 / 0 / 2 / 0 | `SP-P22`, `SP-P24` | `SC-11`, `SC-35` | High |
| `LI-P03` | Phase 1: Security, Privacy, Feature Flags & Initialization | Feature Flags DAG, Cross-Worker Epoch Cache & Emergency Kill Switches | 14 | 7 | 12 / 2 / 0 / 0 | `SP-P18`, `SP-P23` | `SC-34` | Medium |
| `LI-P04` | Phase 1: Security, Privacy, Feature Flags & Initialization | Intelligence Initialization, Cold-Start & Historical Backfill | 14 | 4 | 13 / 1 / 0 / 0 | `SP-P18`, `SP-P27` | `SC-01`, `SC-02` | Medium |
| `LI-P05` | Phase 2: Event Collection, Transactional Outbox & Evidence Integrity | Core Learning Event Producers (Reading, Active Study, MCQs, Review & Focus) | 14 | 6 | 11 / 3 / 0 / 0 | `SP-P14`, `SP-P15`, `SP-P18` | `SC-03`, `SC-04`, `SC-13` | High |
| `LI-P06` | Phase 2: Event Collection, Transactional Outbox & Evidence Integrity | Partial, Disabled & Unsupported Event Sources (Written, Plan V3, Offline, Gaps) | 14 | 1 | 1 / 3 / 8 / 2 | `SP-P14`, `SP-P15`, `SP-P17`, `SP-P24` | `SC-24`, `SC-25`, `SC-44` | Medium |
| `LI-P07` | Phase 2: Event Collection, Transactional Outbox & Evidence Integrity | Transactional Outbox, Worker Fairness, Concurrency & Dead-Letter Recovery | 14 | 12 | 14 / 0 / 0 / 0 | `SP-P03`, `SP-P16`, `SP-P18` | `SC-16`, `SC-19`, `SC-20`, `SC-40` | High |
| `LI-P08` | Phase 2: Event Collection, Transactional Outbox & Evidence Integrity | Evidence Validation, Payload Hygiene, Weighting & 24h Repeat Decay | 12 | 5 | 11 / 0 / 1 / 0 | `SP-P02`, `SP-P03`, `SP-P18` | `SC-04`, `SC-17`, `SC-38` | Medium |
| `LI-P09` | Phase 2: Event Collection, Transactional Outbox & Evidence Integrity | Content Quality Quarantine, Evidence Invalidation & Issue Reporting | 10 | 6 | 9 / 1 / 0 / 0 | `SP-P18`, `SP-P19` | `SC-36` | Medium |
| `LI-P10` | Phase 3: Knowledge Graph, Learner Memory, Mastery, Confidence, Decay & Weakness | Knowledge Graph Canonical Concepts, Aliases, Merges & Prerequisite DAG | 14 | 6 | 14 / 0 / 0 / 0 | `SP-P03`, `SP-P18` | `SC-37` | High |
| `LI-P11` | Phase 3: Knowledge Graph, Learner Memory, Mastery, Confidence, Decay & Weakness | Content Anchors, Mapping Coverage, Re-verification & Active Study Mismatch | 15 | 6 | 13 / 2 / 0 / 0 | `SP-P18` | `SC-14`, `SC-23` | High |
| `LI-P12` | Phase 3: Knowledge Graph, Learner Memory, Mastery, Confidence, Decay & Weakness | Learner Memory Profile, Concept Detail, Export & Post-Expiry Access (D20) | 12 | 4 | 12 / 0 / 0 / 0 | `SP-P18`, `SP-P19`, `SP-P22` | `SC-01`, `SC-10`, `SC-15` | Medium |
| `LI-P13` | Phase 3: Knowledge Graph, Learner Memory, Mastery, Confidence, Decay & Weakness | Mastery Engine (beta_v1) Posterior, Multipliers & Status Thresholds | 11 | 8 | 11 / 0 / 0 / 0 | `SP-P18` | `SC-03`, `SC-17` | High |
| `LI-P14` | Phase 3: Knowledge Graph, Learner Memory, Mastery, Confidence, Decay & Weakness | Confidence Calculations, Sample-Size Gates, Concurrency & Deterministic Rebuild | 10 | 5 | 10 / 0 / 0 / 0 | `SP-P18` | `SC-04`, `SC-16` | High |
| `LI-P15` | Phase 3: Knowledge Graph, Learner Memory, Mastery, Confidence, Decay & Weakness | Knowledge Decay, 30-Day Staleness & Deterministic Spaced Repetition | 12 | 4 | 8 / 1 / 3 / 0 | `SP-P15`, `SP-P18` | `SC-05` | High |
| `LI-P16` | Phase 3: Knowledge Graph, Learner Memory, Mastery, Confidence, Decay & Weakness | Weakness Detection, 14-Day Error Windows & Root-Cause Diagnostics | 13 | 11 | 12 / 1 / 0 / 0 | `SP-P19` | `SC-03`, `SC-05`, `SC-36` | High |
| `LI-P17` | Phase 4: Decision Engine, Adaptive Strategies, Recommendations & Recovery | Decision Engine Core — Priority Formula, Arbitration, Policies & Queue | 18 | 7 | 16 / 2 / 0 / 0 | `SP-P16`, `SP-P19`, `SP-P23` | `SC-12`, `SC-13`, `SC-19` | High |
| `LI-P18` | Phase 4: Decision Engine, Adaptive Strategies, Recommendations & Recovery | Decision Fallbacks, Dirty Queue Limits & Adaptive Learning Strategies | 17 | 1 | 12 / 4 / 1 / 0 | `SP-P19`, `SP-P23` | `SC-19` | Medium |
| `LI-P19` | Phase 4: Decision Engine, Adaptive Strategies, Recommendations & Recovery | Recommendation Lifecycle, Two-Stage Verification & Cross-Surface Sync | 18 | 7 | 15 / 2 / 1 / 0 | `SP-P19` | `SC-06`, `SC-07`, `SC-08`, `SC-22` | High |
| `LI-P20` | Phase 4: Decision Engine, Adaptive Strategies, Recommendations & Recovery | Smart Recovery Workflows, Remediation Routing & Auto-Superseding | 15 | 7 | 13 / 0 / 2 / 0 | `SP-P19`, `SP-P20` | `SC-06`, `SC-36` | High |
| `LI-P21` | Phase 4: Decision Engine, Adaptive Strategies, Recommendations & Recovery | Personalized Learning Bundles (Tier 0/1) & Live Revalidation | 16 | 7 | 13 / 2 / 0 / 1 | `SP-P20` | `SC-06`, `SC-26`, `SC-39` | High |
| `LI-P22` | Phase 5: Examination Readiness & Study Plan 3.0 Integration | Examination Readiness, Study Plan V3 Mastery & Workload Estimators | 18 | 4 | 15 / 2 / 1 / 0 | `SP-P06`, `SP-P09`, `SP-P17`, `SP-P21` | `SC-12`, `SC-13` | High |
| `LI-P23` | Phase 5: Examination Readiness & Study Plan 3.0 Integration | Study Plan V3 Integration — 12h Rebalancing, PlanPatchProposal & Rollback | 18 | 10 | 16 / 2 / 0 / 0 | `SP-P08`, `SP-P13`, `SP-P16`, `SP-P17`, `SP-P19` | `SC-12`, `SC-25`, `SC-27`, `SC-28` | High |
| `LI-P24` | Phase 6: Starmo & Starsea, Proactive Intelligence & Starmo Living 3.0 | Starmo & Starsea Core — Context Packet, Deterministic Chat, 8 Actions & Undo | 14 | 6 | 14 / 0 / 0 / 0 | `SP-P20` | `SC-10`, `SC-30` | High |
| `LI-P25` | Phase 6: Starmo & Starsea, Proactive Intelligence & Starmo Living 3.0 | Unified Starmo/Starsea Experience, Study Plan Assistant & Persona Parity | 10 | 0 | 2 / 8 / 0 / 0 | `SP-P20`, `SP-P22` | `SC-10`, `SC-43` | Medium |
| `LI-P26` | Phase 6: Starmo & Starsea, Proactive Intelligence & Starmo Living 3.0 | Proactive Intelligence — Autonomy Modes, Quiet Hours, Caps & Concurrency | 14 | 5 | 11 / 3 / 0 / 0 | `SP-P20`, `SP-P21` | `SC-07`, `SC-08`, `SC-09`, `SC-21`, `SC-22` | High |
| `LI-P27` | Phase 6: Starmo & Starsea, Proactive Intelligence & Starmo Living 3.0 | Starmo Living 3.0 Character Engine, Safe Anchoring & Staging Lab Isolation | 16 | 0 | 12 / 2 / 1 / 1 | `SP-P20`, `SP-P25` | `SC-42` | Medium |
| `LI-P28` | Phase 7: Unified AI Gateway, Provider Routing & AI Safety | Unified AI Gateway — Model Registry, Free-Tier Compliance, Quotas & Cache | 12 | 6 | 11 / 0 / 0 / 1 | `SP-P18`, `SP-P23` | `SC-32`, `SC-33` | High |
| `LI-P29` | Phase 7: Unified AI Gateway, Provider Routing & AI Safety | AI Provider Routing, Failover, Circuit Breakers & Parallel AI Stacks | 15 | 5 | 10 / 4 / 0 / 1 | `SP-P15`, `SP-P18`, `SP-P21` | `SC-18`, `SC-44` | High |
| `LI-P30` | Phase 7: Unified AI Gateway, Provider Routing & AI Safety | AI Privacy Sanitization, Prompt Injection, Grounding & Educational Accuracy | 18 | 11 | 17 / 1 / 0 / 0 | `SP-P18`, `SP-P20`, `SP-P23` | `SC-30`, `SC-31`, `SC-32`, `SC-44` | High |
| `LI-P31` | Phase 8: Smart Session, Active Reading, Analytics & Admin Panel 3.0 | Smart Session Status & Active Reading / Study Intelligence Integrations | 18 | 3 | 5 / 5 / 7 / 1 | `SP-P14`, `SP-P15`, `SP-P17`, `SP-P20` | `SC-14`, `SC-23`, `SC-24`, `SC-41` | Medium |
| `LI-P32` | Phase 8: Smart Session, Active Reading, Analytics & Admin Panel 3.0 | Student & Admin Intelligence Analytics, Reporting & Legacy Decoupling | 11 | 1 | 6 / 2 / 3 / 0 | `SP-P21`, `SP-P23` | `SC-02` | Medium |
| `LI-P33` | Phase 8: Smart Session, Active Reading, Analytics & Admin Panel 3.0 | Admin Panel 3.0 Intelligence Consoles, Shared Cache & Ops Governance | 11 | 0 | 7 / 3 / 1 / 0 | `SP-P23` | `SC-42` | Medium |
| `LI-P34` | Phase 9: Performance, Failure/Offline, Frontend A11y, Motion 6.0 & Legacy Compatibility | Performance, Scalability, PostgreSQL Indexes, Failure Recovery & Offline/PWA | 10 | 1 | 9 / 1 / 0 / 0 | `SP-P03`, `SP-P24`, `SP-P25` | `SC-02`, `SC-19`, `SC-39`, `SC-41` | High |
| `LI-P35` | Phase 9: Performance, Failure/Offline, Frontend A11y, Motion 6.0 & Legacy Compatibility | Frontend UX, Arabic RTL, Dark Mode, Accessibility, Motion 6.0, iPad & Legacy | 15 | 2 | 12 / 2 / 0 / 1 | `SP-P25`, `SP-P26`, `SP-P27` | `SC-01`, `SC-09`, `SC-11`, `SC-42` | Medium |

## Future Verification & Owner Approval Protocol

1. Never start a package without explicit owner authorization (e.g., `Start LI-P01`).
2. For the authorized package, explain how every included capability works, inspect actual code, prepare isolated synthetic test data, execute reproducible functional/mathematical/boundary/failure/concurrency tests, evaluate educational soundness, and record independent evidence.
3. Use deterministic fixtures & mocked AI providers by default; never trigger unnecessary paid AI calls; explicitly flag any test requiring authorized live-provider execution.
4. Update `LOCKIN_INTELLIGENCE_VERIFICATION_TRACKER.csv` (`Verification Status`, `Actual Behavior`, `Evidence`, `Evidence Revision`, `Awaiting Fix`, `Owner Approved`) without altering code.
5. **Stop and present an Arabic report** to the project owner covering: function summary, implementation mechanics, per-item test results, defects, missing functionality, improvements, educational concerns, shared Study Plan dependencies, evidence, and overall progress.
6. Wait for explicit owner approval before fixing code; after approved fixes, retest affected items & dependencies; never auto-advance to the next package.

---

## Detailed Package Specifications (`LI-P01` – `LI-P35`)

### Phase 1: Security, Privacy, Feature Flags & Initialization — المرحلة 1: الأمن والخصوصية والأعلام والتهيئة

#### `LI-P01` — Authentication, RBAC, IDOR Isolation & Subscription Gating (المصادقة وصلاحيات الإدارة وعزل الحسابات (IDOR) وبوابات الاشتراك)

- **Permanent Package ID:** `LI-P01`
- **Title:** Authentication, RBAC, IDOR Isolation & Subscription Gating / المصادقة وصلاحيات الإدارة وعزل الحسابات (IDOR) وبوابات الاشتراك
- **Total Item Count:** `16` (`P0`: 14 · `IMPLEMENTED`: 12 · `PARTIALLY IMPLEMENTED`: 4 · `NOT IMPLEMENTED`: 0 · `DISABLED`: 0 · `EXPERIMENTAL`: 0 · `LEGACY`: 0)
- **Included LI Checklist IDs:** `LI-0009`, `LI-0110`, `LI-0200`, `LI-0292`, `LI-0426`, `LI-0427`, `LI-0428`, `LI-0429`, `LI-0430`, `LI-0431`, `LI-0432`, `LI-0436`, `LI-0437`, `LI-0438`, `LI-0439`, `LI-0474`
- **Purpose:** Verify every security boundary across all Intelligence, AI, and Knowledge Graph endpoints: authentication, admin RBAC, cross-account IDOR isolation, CSRF, curriculum/cohort authorization, rate limits, and subscription/entitlement gating.
- **Dependencies:** None (Foundational Security Gate — MUST execute first)
- **Related Study Plan Packages:** `SP-P01`, `SP-P02`, `SP-P19`
- **Direct Shared SP Item References:** `SP-0251`
- **Related Cross-System Scenarios:** `SC-15`, `SC-29`, `SC-30`
- **Required Test Environment:** PostgreSQL + Django/DRF API client (anonymous, student_a, student_b, free/expired, other_cohort, admin)
- **Required Synthetic Student Profiles:** student_fresh (premium), student_active (premium), student_free (free/expired), student_other_cohort, admin_qa
- **Required Feature Flags:** intelligence_core=ON, smart_recovery_v1=ON, personal_bundle_deterministic=ON
- **Required AI Provider Access:** None (Mocked / $0 AI)
- **Estimated Complexity:** `High`
- **Testing Requirements:** Full HTTP status matrix across all 48 intelligence + 17 admin KG endpoints; cross-account IDOR sweep; CSRF cookie check; burst throttling check; free/expired entitlement audit.
- **Expected Outcomes:** 100% rejection of unauthenticated (401/403), cross-account IDOR (404), cross-cohort leaks, CSRF violations, and student->admin calls; exact documentation of PROTECTED_APP_ENTITLEMENTS gap.
- **Completion Criteria:** All 16 items independently executed with HTTP traces; every P0 security invariant verified PASS or logged Awaiting Fix.

| LI ID | Priority | Implementation Status | Capability | Shared SP Refs |
|---|---|---|---|---|
| `LI-0009` | `P0` | `IMPLEMENTED` | Full-subscription (content.premium) requirement for premium Intelligence initialization | `SP-0251` |
| `LI-0110` | `P0` | `IMPLEMENTED` | Strict account isolation across all student Learning Memory endpoints | — |
| `LI-0200` | `P0` | `IMPLEMENTED` | Smart Recovery strictly restricted to full subscribers (content.premium) | `SP-0251` |
| `LI-0292` | `P0` | `PARTIALLY IMPLEMENTED` | Starmo/Starsea subscription & premium entitlement gating on P2 endpoints | `SP-0251` |
| `LI-0426` | `P0` | `IMPLEMENTED` | Admin RBAC enforcement across all Admin Intelligence, AI, and Knowledge Graph endpoints | — |
| `LI-0427` | `P0` | `IMPLEMENTED` | Unauthenticated access rejection across all student Intelligence endpoints | — |
| `LI-0428` | `P0` | `IMPLEMENTED` | Cross-account IDOR isolation on Concept Detail & Learning Memory | — |
| `LI-0429` | `P0` | `IMPLEMENTED` | Cross-account IDOR isolation on Interventions (recommendations respond) | — |
| `LI-0430` | `P0` | `IMPLEMENTED` | Cross-account IDOR isolation on PersonalBundles & BundleItems | — |
| `LI-0431` | `P0` | `IMPLEMENTED` | Cross-account IDOR isolation on PlanPatchProposals (apply & rollback) | — |
| `LI-0432` | `P0` | `IMPLEMENTED` | Cross-account IDOR isolation on Starmo actions & AI endpoints | — |
| `LI-0436` | `P0` | `IMPLEMENTED` | CSRF & Session/JWT authentication enforcement on all mutating Intelligence endpoints | — |
| `LI-0437` | `P1` | `PARTIALLY IMPLEMENTED` | API rate limiting / throttling on Intelligence & AI endpoints | — |
| `LI-0438` | `P0` | `PARTIALLY IMPLEMENTED` | Subscription / entitlement protection gap (apps.intelligence absent from PROTECTED_APP_ENTITLEMENTS) | `SP-0251` |
| `LI-0439` | `P0` | `IMPLEMENTED` | Curriculum-node / enrollment content authorization inside PersonalBundle & Smart Search | — |
| `LI-0474` | `P1` | `PARTIALLY IMPLEMENTED` | Mid-session subscription expiration recovery | — |

#### `LI-P02` — Privacy Controls, Memory Reset, Suppression Ledger & Anti-Resurrection (ضوابط الخصوصية وتصفير الذاكرة وسجل منع الاسترجاع (Anti-Resurrection))

- **Permanent Package ID:** `LI-P02`
- **Title:** Privacy Controls, Memory Reset, Suppression Ledger & Anti-Resurrection / ضوابط الخصوصية وتصفير الذاكرة وسجل منع الاسترجاع (Anti-Resurrection)
- **Total Item Count:** `17` (`P0`: 13 · `IMPLEMENTED`: 15 · `PARTIALLY IMPLEMENTED`: 0 · `NOT IMPLEMENTED`: 2 · `DISABLED`: 0 · `EXPERIMENTAL`: 0 · `LEGACY`: 0)
- **Included LI Checklist IDs:** `LI-0065`, `LI-0066`, `LI-0099`, `LI-0100`, `LI-0101`, `LI-0102`, `LI-0103`, `LI-0104`, `LI-0108`, `LI-0109`, `LI-0425`, `LI-0433`, `LI-0434`, `LI-0435`, `LI-0442`, `LI-0443`, `LI-0478`
- **Purpose:** Verify student privacy rights end-to-end: memory pause, atomic memory reset with shared Study Plan epoch bump, account deletion cascade, two-phase External Privacy Suppression Ledger, HMAC tamper fail-closed, and PITR backup-restore anti-resurrection.
- **Dependencies:** LI-P01
- **Related Study Plan Packages:** `SP-P22`, `SP-P24`
- **Direct Shared SP Item References:** `SP-0276`, `SP-0277`, `SP-0278`, `SP-0279`, `SP-0281`, `SP-0327`
- **Related Cross-System Scenarios:** `SC-11`, `SC-35`
- **Required Test Environment:** PostgreSQL + writable suppression ledger directory + simulated PITR snapshot restore
- **Required Synthetic Student Profiles:** student_active (populated P1+P2+StudyPlan), student_deleted, student_fresh (control)
- **Required Feature Flags:** intelligence_core=ON, history_backfill=ON (plus reset verified with flags=OFF)
- **Required AI Provider Access:** None ($0 AI)
- **Estimated Complexity:** `High`
- **Testing Requirements:** Full memory reset + epoch increment; WAL pre-commit/fsync/HMAC tamper tests; simulated PITR restore + apply_privacy_suppression_ledger --reconcile-auto --fail-closed; account deletion cascade; pause ingestion check; document missing TTL retention purge.
- **Expected Outcomes:** Zero resurrection of reset/deleted learner data across backfill or backup restore; fail-closed exit on tampered manifest; zero collateral wipe of control student or shared admin tables.
- **Completion Criteria:** All 17 items verified with DB diffs, CLI exit codes, and tamper tests.

| LI ID | Priority | Implementation Status | Capability | Shared SP Refs |
|---|---|---|---|---|
| `LI-0065` | `P0` | `IMPLEMENTED` | Anti-resurrection suppression gate drops events for deleted accounts | `SP-0278`, `SP-0279` |
| `LI-0066` | `P0` | `IMPLEMENTED` | Anti-resurrection suppression gate drops pre-reset and stale-epoch events | `SP-0279`, `SP-0327` |
| `LI-0099` | `P0` | `IMPLEMENTED` | Atomic memory reset wipes all P1+P2 derived state, increments memory_epoch, and synchronizes Study Plan | `SP-0276`, `SP-0277` |
| `LI-0100` | `P1` | `IMPLEMENTED` | Study Plan V3 profile reset triggers shared memory_epoch bump and suppression ledger | `SP-0276`, `SP-0281` |
| `LI-0101` | `P0` | `IMPLEMENTED` | External Privacy Suppression Ledger two-phase WAL pre-commit intent and post-commit fsync | `SP-0279` |
| `LI-0102` | `P0` | `IMPLEMENTED` | External Suppression Ledger hash-chain, HMAC-SHA256, and DB-receipt tamper detection | `SP-0279` |
| `LI-0103` | `P0` | `IMPLEMENTED` | External Suppression Ledger crash-intent promotion vs rolled-back TX abort handling | `SP-0279` |
| `LI-0104` | `P0` | `IMPLEMENTED` | PITR / older-backup database restore anti-resurrection reconciliation | `SP-0279` |
| `LI-0108` | `P2` | `NOT IMPLEMENTED` | No automated data-retention TTL purge job for historical LearningEvent or LearningEvidence | — |
| `LI-0109` | `P0` | `IMPLEMENTED` | Account deletion erases all personal Intelligence tables while preserving 10 non-personal tables | `SP-0278` |
| `LI-0425` | `P0` | `IMPLEMENTED` | Admin Privacy Suppression Ledger reconciliation CLI (apply_privacy_suppression_ledger --reconcile-auto --fail-closed) | `SP-0279` |
| `LI-0433` | `P0` | `IMPLEMENTED` | Learning Memory full reset (epoch increment + purge + suppression ledger receipt) | `SP-0277`, `SP-0279` |
| `LI-0434` | `P0` | `IMPLEMENTED` | Memory reset resilience against historical backfill & backup restore resurrection | `SP-0279`, `SP-0327` |
| `LI-0435` | `P0` | `IMPLEMENTED` | Learning Memory pause toggle (learning_memory_paused=True stops new ingestion) | `SP-0277` |
| `LI-0442` | `P2` | `NOT IMPLEMENTED` | Automated data-retention TTL purge policy for old LearningEvents & Audit Logs | — |
| `LI-0443` | `P1` | `IMPLEMENTED` | Account deletion cascade behavior for Intelligence tables | `SP-0278` |
| `LI-0478` | `P0` | `IMPLEMENTED` | Privacy Suppression Ledger fail-closed behavior on corrupt/tampered manifest | `SP-0279` |

#### `LI-P03` — Feature Flags DAG, Cross-Worker Epoch Cache & Emergency Kill Switches (شجرة أعلام التفعيل (DAG) وتزامن الكاش عبر العمليات ومفاتيح الإيقاف الطارئ)

- **Permanent Package ID:** `LI-P03`
- **Title:** Feature Flags DAG, Cross-Worker Epoch Cache & Emergency Kill Switches / شجرة أعلام التفعيل (DAG) وتزامن الكاش عبر العمليات ومفاتيح الإيقاف الطارئ
- **Total Item Count:** `14` (`P0`: 7 · `IMPLEMENTED`: 12 · `PARTIALLY IMPLEMENTED`: 2 · `NOT IMPLEMENTED`: 0 · `DISABLED`: 0 · `EXPERIMENTAL`: 0 · `LEGACY`: 0)
- **Included LI Checklist IDs:** `LI-0003`, `LI-0004`, `LI-0005`, `LI-0006`, `LI-0007`, `LI-0355`, `LI-0356`, `LI-0406`, `LI-0407`, `LI-0420`, `LI-0446`, `LI-0452`, `LI-0457`, `LI-0473`
- **Purpose:** Verify all 12 Intelligence & Google AI feature flags default OFF, enforce parent-child fail-closed DAG rules, propagate instantly across workers via shared epoch file, isolate rolled-back transactions, and respond cleanly to P2 & AI emergency kill switches.
- **Dependencies:** LI-P01
- **Related Study Plan Packages:** `SP-P18`, `SP-P23`
- **Direct Shared SP Item References:** `SP-0215`, `SP-0289`
- **Related Cross-System Scenarios:** `SC-34`
- **Required Test Environment:** PostgreSQL + multi-process worker simulation (web + scheduler) + compose volume check
- **Required Synthetic Student Profiles:** admin_qa, student_active
- **Required Feature Flags:** Cycle all 12 flags (4 P1, 3 P2, 5 Google AI) from OFF -> ON -> emergency-disable
- **Required AI Provider Access:** None ($0 AI)
- **Estimated Complexity:** `Medium`
- **Testing Requirements:** Verify 12 defaults OFF; DAG fail-closed; cross-process epoch reload; TX rollback isolation; P2 & AI emergency kill switches; mid-flight disable UX; catalog.py & multi-container mount check.
- **Expected Outcomes:** Instant fail-closed propagation across workers; zero data leakage when OFF; catalog.py & container-mount gaps documented.
- **Completion Criteria:** All 14 items verified with multi-process cache tests and HTTP responses.

| LI ID | Priority | Implementation Status | Capability | Shared SP Refs |
|---|---|---|---|---|
| `LI-0003` | `P0` | `IMPLEMENTED` | All 12 Intelligence and Google AI flags default to OFF in production settings | `SP-0215` |
| `LI-0004` | `P1` | `IMPLEMENTED` | Staging settings opt-in defaults and hard overrides for Intelligence flags | `SP-0215` |
| `LI-0005` | `P0` | `IMPLEMENTED` | Fail-closed parent dependency DAG across all 12 Intelligence & AI flags | `SP-0215` |
| `LI-0006` | `P1` | `IMPLEMENTED` | Cross-process flag cache invalidation via shared epoch file | `SP-0215` |
| `LI-0007` | `P1` | `IMPLEMENTED` | Transaction-rollback isolation for flag cache | `SP-0215` |
| `LI-0355` | `P0` | `IMPLEMENTED` | Admin AI Emergency Kill Switch disables all 5 Google AI flags immediately | `SP-0289` |
| `LI-0356` | `P0` | `IMPLEMENTED` | AI feature flag DAG dependency enforcement (google_ai_gateway parent) | `SP-0215`, `SP-0289` |
| `LI-0406` | `P0` | `IMPLEMENTED` | Admin Intelligence feature flag toggling & DAG enforcement | `SP-0215`, `SP-0289` |
| `LI-0407` | `P0` | `IMPLEMENTED` | Admin Intelligence P2 Emergency Disable kill switch | `SP-0289` |
| `LI-0420` | `P2` | `PARTIALLY IMPLEMENTED` | SystemConfiguration catalog completeness gap (google_ai_gateway & google_ai_starmo missing) | — |
| `LI-0446` | `P0` | `IMPLEMENTED` | Feature flag off-state hides Intelligence internals cleanly (no data leakage when disabled) | — |
| `LI-0452` | `P1` | `IMPLEMENTED` | Shared flag cache & cross-worker epoch invalidation performance | `SP-0215` |
| `LI-0457` | `P1` | `PARTIALLY IMPLEMENTED` | Multi-container flag epoch file sharing check (web vs scheduler) | — |
| `LI-0473` | `P1` | `IMPLEMENTED` | Mid-flight feature flag disable (intelligence_core or smart_recovery_v1 flipped OFF during active session) | — |

#### `LI-P04` — Intelligence Initialization, Cold-Start & Historical Backfill (تهيئة ملف التعلّم وبداية الطالب الجديد والترحيل التاريخي (Backfill))

- **Permanent Package ID:** `LI-P04`
- **Title:** Intelligence Initialization, Cold-Start & Historical Backfill / تهيئة ملف التعلّم وبداية الطالب الجديد والترحيل التاريخي (Backfill)
- **Total Item Count:** `14` (`P0`: 4 · `IMPLEMENTED`: 13 · `PARTIALLY IMPLEMENTED`: 1 · `NOT IMPLEMENTED`: 0 · `DISABLED`: 0 · `EXPERIMENTAL`: 0 · `LEGACY`: 0)
- **Included LI Checklist IDs:** `LI-0001`, `LI-0002`, `LI-0008`, `LI-0010`, `LI-0011`, `LI-0012`, `LI-0013`, `LI-0014`, `LI-0015`, `LI-0016`, `LI-0017`, `LI-0018`, `LI-0411`, `LI-0454`
- **Purpose:** Verify lazy profile initialization, cold-start NULL unassessed semantics, status contract, cohort anchor scoping, and resumable idempotent historical backfill across all 10 approved sources with PostgreSQL advisory locks.
- **Dependencies:** LI-P01, LI-P03
- **Related Study Plan Packages:** `SP-P18`, `SP-P27`
- **Direct Shared SP Item References:** `SP-0218`, `SP-0221`
- **Related Cross-System Scenarios:** `SC-01`, `SC-02`
- **Required Test Environment:** PostgreSQL (required for advisory locks) + seeded historical legacy records across 10 sources
- **Required Synthetic Student Profiles:** student_fresh (0 history), student_legacy_1000 (historical attempts), admin_qa
- **Required Feature Flags:** intelligence_core=ON, history_backfill=ON (and OFF negative check)
- **Required AI Provider Access:** None ($0 AI)
- **Estimated Complexity:** `Medium`
- **Testing Requirements:** Lazy profile init; NULL unassessed invariant; /intelligence/status contract; dry-run zero-write; resumable BackfillJobCursor interruption/resume; advisory lock concurrency; per-user scoped backfill; DB unreachable error handling.
- **Expected Outcomes:** Clean cold-start with zero 0.0 fabrication; idempotent resumable backfill with zero duplicates.
- **Completion Criteria:** All 14 items verified with DB counts, cursor checkpoints, and concurrency logs.

| LI ID | Priority | Implementation Status | Capability | Shared SP Refs |
|---|---|---|---|---|
| `LI-0001` | `P0` | `IMPLEMENTED` | Lazy LearnerMemoryProfile creation on first intelligence access | — |
| `LI-0002` | `P2` | `IMPLEMENTED` | Account registration does not eagerly initialize LearnerMemoryProfile | — |
| `LI-0008` | `P0` | `IMPLEMENTED` | GET /intelligence/status response contract for new and existing students | — |
| `LI-0010` | `P0` | `IMPLEMENTED` | Cohort eligibility enforcement on initial concept anchor resolution | — |
| `LI-0011` | `P0` | `IMPLEMENTED` | Cold-start student unassessed concept state remains NULL (never 0.0) | `SP-0218` |
| `LI-0012` | `P1` | `IMPLEMENTED` | Historical backfill dry-run estimation for existing students | `SP-0221` |
| `LI-0013` | `P1` | `IMPLEMENTED` | Resumable idempotent historical backfill across all 10 approved sources | `SP-0221` |
| `LI-0014` | `P1` | `IMPLEMENTED` | Backfill skips legacy unversioned records without reconstructing mutable content | — |
| `LI-0015` | `P2` | `IMPLEMENTED` | Per-user scoped backfill without mutating shared global cursors | — |
| `LI-0016` | `P2` | `IMPLEMENTED` | Concurrent backfill source ownership via PostgreSQL advisory lock | — |
| `LI-0017` | `P1` | `IMPLEMENTED` | Historical backfill blocked when history_backfill flag is OFF | `SP-0221` |
| `LI-0018` | `P2` | `PARTIALLY IMPLEMENTED` | Initialization failure handling when database is unreachable or read-only | — |
| `LI-0411` | `P2` | `IMPLEMENTED` | Admin Historical Backfill Dry-Run endpoint | `SP-0221` |
| `LI-0454` | `P1` | `IMPLEMENTED` | Historical Backfill resumable cursor & bounded chunking (BackfillJobCursor) | — |

### Phase 2: Event Collection, Transactional Outbox & Evidence Integrity — المرحلة 2: جمع الأحداث وصندوق الإرسال المضمون والتحقق من الأدلة

#### `LI-P05` — Core Learning Event Producers (Reading, Active Study, MCQs, Review & Focus) (مُنتِجات أحداث التعلّم الأساسية (القراءة والدراسة النشطة والأسئلة والمراجعة والتركيز))

- **Permanent Package ID:** `LI-P05`
- **Title:** Core Learning Event Producers (Reading, Active Study, MCQs, Review & Focus) / مُنتِجات أحداث التعلّم الأساسية (القراءة والدراسة النشطة والأسئلة والمراجعة والتركيز)
- **Total Item Count:** `14` (`P0`: 6 · `IMPLEMENTED`: 11 · `PARTIALLY IMPLEMENTED`: 3 · `NOT IMPLEMENTED`: 0 · `DISABLED`: 0 · `EXPERIMENTAL`: 0 · `LEGACY`: 0)
- **Included LI Checklist IDs:** `LI-0019`, `LI-0022`, `LI-0023`, `LI-0024`, `LI-0026`, `LI-0027`, `LI-0028`, `LI-0029`, `LI-0030`, `LI-0036`, `LI-0037`, `LI-0038`, `LI-0040`, `LI-0041`
- **Purpose:** Verify all live student activity event producers across Catalog PDF reading, Managed Active Study, Normal/Final/Past-Year/LFO MCQs, Assessments, Companion Card save, Sheet Summary, Review Bank, Explain self-review, and Focus sessions.
- **Dependencies:** LI-P03, LI-P04
- **Related Study Plan Packages:** `SP-P14`, `SP-P15`, `SP-P18`
- **Direct Shared SP Item References:** `SP-0219`, `SP-0274`
- **Related Cross-System Scenarios:** `SC-03`, `SC-04`, `SC-13`
- **Required Test Environment:** PostgreSQL + seeded catalog sheet, Active Study run, normal/past-year/LFO MCQs, quiz, ReviewItem, Focus session
- **Required Synthetic Student Profiles:** student_active (enrolled in primary + LFO subject)
- **Required Feature Flags:** intelligence_core=ON, knowledge_map=ON
- **Required AI Provider Access:** None ($0 AI)
- **Estimated Complexity:** `High`
- **Testing Requirements:** Execute each live student activity end-to-end and inspect emitted LearningEvent rows, event_type, idempotency_key, provenance, and LFO isolation flag.
- **Expected Outcomes:** Every active producer emits accurate structured events; past-year source_kind omission and Companion Card save-only nuances verified.
- **Completion Criteria:** All 14 items verified with exact DB LearningEvent payload captures.

| LI ID | Priority | Implementation Status | Capability | Shared SP Refs |
|---|---|---|---|---|
| `LI-0019` | `P1` | `IMPLEMENTED` | Catalog PDF reading progress emits daily-deduped reading_progress event | — |
| `LI-0022` | `P1` | `IMPLEMENTED` | Managed Active Study reading-to-checkpoint emits reading_progress event | — |
| `LI-0023` | `P0` | `IMPLEMENTED` | Managed Active Study checkpoint answers emit active_study_answered events | — |
| `LI-0024` | `P0` | `IMPLEMENTED` | Managed Active Study Final Questions emit active_study_answered (kind=final) | — |
| `LI-0026` | `P0` | `IMPLEMENTED` | Normal MCQ question answering emits question_answered event | — |
| `LI-0027` | `P0` | `IMPLEMENTED` | MCQ question retry emits question_retried event with reduced attempt weight | — |
| `LI-0028` | `P2` | `PARTIALLY IMPLEMENTED` | Past-Year exam questions emit question_answered without source_kind metadata | — |
| `LI-0029` | `P1` | `IMPLEMENTED` | Learn From Others cross-university MCQ emits isolated concept evidence | `SP-0219`, `SP-0274` |
| `LI-0030` | `P0` | `IMPLEMENTED` | Assessments (Quizzes, Practice, Mastery) emit quiz_question_answered on submission | — |
| `LI-0036` | `P2` | `PARTIALLY IMPLEMENTED` | Companion Card save emits passive reading_progress event (view/unsave emit nothing) | — |
| `LI-0037` | `P2` | `IMPLEMENTED` | Sheet Summary completion emits self-reported summary_submitted event | — |
| `LI-0038` | `P0` | `IMPLEMENTED` | Review Bank and Weekly Recall emit review_recalled for versioned MCQs | — |
| `LI-0040` | `P2` | `IMPLEMENTED` | Explain self-review emits weight=0.0 explain_self_reviewed event without raw text | — |
| `LI-0041` | `P2` | `PARTIALLY IMPLEMENTED` | Focus Solo, Team, and Lock-in Mode session completion emits session_completed (exposure) | — |

#### `LI-P06` — Partial, Disabled & Unsupported Event Sources (Written, Plan V3, Offline, Gaps) (مصادر الأحداث الجزئية والمعطّلة وغير المدعومة (المقالية وخطة V3 والعمل دون اتصال والفجوات))

- **Permanent Package ID:** `LI-P06`
- **Title:** Partial, Disabled & Unsupported Event Sources (Written, Plan V3, Offline, Gaps) / مصادر الأحداث الجزئية والمعطّلة وغير المدعومة (المقالية وخطة V3 والعمل دون اتصال والفجوات)
- **Total Item Count:** `14` (`P0`: 1 · `IMPLEMENTED`: 1 · `PARTIALLY IMPLEMENTED`: 3 · `NOT IMPLEMENTED`: 8 · `DISABLED`: 1 · `EXPERIMENTAL`: 0 · `LEGACY`: 1)
- **Included LI Checklist IDs:** `LI-0020`, `LI-0021`, `LI-0025`, `LI-0031`, `LI-0032`, `LI-0033`, `LI-0034`, `LI-0035`, `LI-0039`, `LI-0042`, `LI-0043`, `LI-0044`, `LI-0045`, `LI-0046`
- **Purpose:** Verify offline replay provenance/epoch propagation and empirically confirm every partial, disabled, legacy, or unsupported event source without inflating coverage.
- **Dependencies:** LI-P05
- **Related Study Plan Packages:** `SP-P14`, `SP-P15`, `SP-P17`, `SP-P24`
- **Direct Shared SP Item References:** `SP-0210`, `SP-0327`
- **Related Cross-System Scenarios:** `SC-24`, `SC-25`, `SC-44`
- **Required Test Environment:** PostgreSQL + Written 1.0/2.0 fixtures, Active Study ReviewItem, Study Plan V3 progress, offline sync endpoint
- **Required Synthetic Student Profiles:** student_active, admin_qa
- **Required Feature Flags:** intelligence_core=ON; WRITTEN_EXAMS_ENABLED=True/False
- **Required AI Provider Access:** Mocked Cloudflare Written AI for Written 2.0
- **Estimated Complexity:** `Medium`
- **Testing Requirements:** Verify offline replay OFFLINE_REPLAY provenance + claimed_memory_epoch; confirm silent drop-offs (Review Bank Active Study, Study Plan V3 progress, Admin written re-grading) and verify unsupported sources emit 0 events.
- **Expected Outcomes:** Honest evidence-backed classification of every partial/missing/disabled/unsupported producer.
- **Completion Criteria:** All 14 items verified and classified with DB query proof.

| LI ID | Priority | Implementation Status | Capability | Shared SP Refs |
|---|---|---|---|---|
| `LI-0020` | `P3` | `NOT IMPLEMENTED` | Personal uploaded PDF workspace does not emit learning events | — |
| `LI-0021` | `P1` | `PARTIALLY IMPLEMENTED` | Active Reading opt-in preference and missing backend event ingestion | — |
| `LI-0025` | `P3` | `LEGACY` | Legacy Active Study and Rescue endpoints do not emit LearningEvents | `SP-0210` |
| `LI-0031` | `P1` | `PARTIALLY IMPLEMENTED` | Written Questions 1.0 emit grade_finalized only when status is final | — |
| `LI-0032` | `P1` | `NOT IMPLEMENTED` | Written Questions 1.0 admin manual grading does not emit grade_finalized or grade_corrected | — |
| `LI-0033` | `P1` | `DISABLED` | Written Exams 2.0 completion emits per-question grade_finalized events | — |
| `LI-0034` | `P2` | `NOT IMPLEMENTED` | Written Exams 2.0 admin re-grading does not emit grade_corrected event | — |
| `LI-0035` | `P3` | `NOT IMPLEMENTED` | Standalone Flashcards learning source is explicitly unsupported by policy | — |
| `LI-0039` | `P1` | `NOT IMPLEMENTED` | Review Bank silently drops Active Study mistakes lacking question_version_id | — |
| `LI-0042` | `P2` | `PARTIALLY IMPLEMENTED` | Study Plan V3 manual task completion emits plan_task_completed (other completions emit nothing) | — |
| `LI-0043` | `P3` | `NOT IMPLEMENTED` | Paper Workspace has no direct Intelligence event producer | — |
| `LI-0044` | `P3` | `NOT IMPLEMENTED` | Interactive Course and Video Lesson event types have zero producers | — |
| `LI-0045` | `P3` | `NOT IMPLEMENTED` | Practice Sets (Image Slides) do not emit LearningEvents | — |
| `LI-0046` | `P0` | `IMPLEMENTED` | Offline sync replay propagates OFFLINE_REPLAY provenance and claimed_memory_epoch | `SP-0327` |

#### `LI-P07` — Transactional Outbox, Worker Fairness, Concurrency & Dead-Letter Recovery (صندوق الإرسال المضمون (Outbox) وعدالة العمال والتزامن واستعادة الرسائل الميتة)

- **Permanent Package ID:** `LI-P07`
- **Title:** Transactional Outbox, Worker Fairness, Concurrency & Dead-Letter Recovery / صندوق الإرسال المضمون (Outbox) وعدالة العمال والتزامن واستعادة الرسائل الميتة
- **Total Item Count:** `14` (`P0`: 12 · `IMPLEMENTED`: 14 · `PARTIALLY IMPLEMENTED`: 0 · `NOT IMPLEMENTED`: 0 · `DISABLED`: 0 · `EXPERIMENTAL`: 0 · `LEGACY`: 0)
- **Included LI Checklist IDs:** `LI-0050`, `LI-0051`, `LI-0052`, `LI-0059`, `LI-0410`, `LI-0423`, `LI-0447`, `LI-0448`, `LI-0456`, `LI-0463`, `LI-0464`, `LI-0466`, `LI-0467`, `LI-0469`
- **Purpose:** Verify PostgreSQL transactional outbox atomicity, 10x replay idempotency, 409 digest conflict, SKIP LOCKED parallel workers, 60s crash lease recovery, exponential backoff to DEAD_LETTER, 25/user fairness cap, and account_email_delivery #1 priority.
- **Dependencies:** LI-P05
- **Related Study Plan Packages:** `SP-P03`, `SP-P16`, `SP-P18`
- **Direct Shared SP Item References:** `SP-0216`, `SP-0217`, `SP-0288`, `SP-0315`, `SP-0318`
- **Related Cross-System Scenarios:** `SC-16`, `SC-19`, `SC-20`, `SC-40`
- **Required Test Environment:** PostgreSQL (mandatory for SKIP LOCKED & CTE fast-path) + 2 concurrent worker processes
- **Required Synthetic Student Profiles:** student_heavy (200 events), student_normal (5 events), admin_qa
- **Required Feature Flags:** intelligence_core=ON
- **Required AI Provider Access:** None ($0 AI)
- **Estimated Complexity:** `High`
- **Testing Requirements:** 10x replay idempotency; 409 conflict; atomic rollback; parallel SKIP LOCKED claim; 60s lease recovery; backoff->DEAD_LETTER + admin retry; 25/user cap; account_email_delivery #1 priority; domain hook fault isolation.
- **Expected Outcomes:** Zero double-processing, zero ghost events on rollback, zero email starvation, clean DLQ recovery.
- **Completion Criteria:** All 14 items verified on live PostgreSQL with concurrency logs.

| LI ID | Priority | Implementation Status | Capability | Shared SP Refs |
|---|---|---|---|---|
| `LI-0050` | `P0` | `IMPLEMENTED` | Exact duplicate event emission is idempotent across both unique keys | `SP-0216` |
| `LI-0051` | `P0` | `IMPLEMENTED` | Idempotency key reuse with altered payload raises HTTP 409 EventConflictError | `SP-0216` |
| `LI-0052` | `P1` | `IMPLEMENTED` | PostgreSQL single-roundtrip atomic CTE fast path vs SQLite fallback parity | — |
| `LI-0059` | `P0` | `IMPLEMENTED` | Per-consumer ProcessedEvent idempotency guarantees 10x replay safety | `SP-0217` |
| `LI-0410` | `P1` | `IMPLEMENTED` | Admin Outbox dead-letter retry control | `SP-0217` |
| `LI-0423` | `P0` | `IMPLEMENTED` | Admin Operations Scheduler management & lane health visibility | `SP-0288`, `SP-0315` |
| `LI-0447` | `P0` | `IMPLEMENTED` | Outbox worker bounded batch, time-budget, and per-user fairness cap (batch=250, 3.5s, 4 batches, 25/user) | `SP-0217`, `SP-0315`, `SP-0318` |
| `LI-0448` | `P0` | `IMPLEMENTED` | Outbox concurrent worker claiming via SELECT FOR UPDATE SKIP LOCKED + 60s lease | `SP-0217` |
| `LI-0456` | `P0` | `IMPLEMENTED` | Operations scheduler email-delivery priority preservation (account_email_delivery strictly #1) | — |
| `LI-0463` | `P0` | `IMPLEMENTED` | Outbox exponential backoff (min(300, 5*2^(attempt-1))) and dead-lettering at max_attempts=5 | `SP-0217` |
| `LI-0464` | `P0` | `IMPLEMENTED` | Outbox worker crash mid-batch lease expiration & safe recovery (60s lease) | `SP-0217` |
| `LI-0466` | `P0` | `IMPLEMENTED` | Transactional outbox atomicity (domain write rollback rolls back LearningEvent + Outbox) | `SP-0216` |
| `LI-0467` | `P0` | `IMPLEMENTED` | Duplicate learning event / webhook / retry idempotency (idempotency_key + ProcessedEvent) | `SP-0216`, `SP-0217` |
| `LI-0469` | `P0` | `IMPLEMENTED` | Lost-event / silent-failure isolation in domain hooks (never breaks student MCQ submission) | — |

#### `LI-P08` — Evidence Validation, Payload Hygiene, Weighting & 24h Repeat Decay (التحقق من الأدلة ونظافة البيانات وأوزان المحاولات وتناقص التكرار خلال 24 ساعة)

- **Permanent Package ID:** `LI-P08`
- **Title:** Evidence Validation, Payload Hygiene, Weighting & 24h Repeat Decay / التحقق من الأدلة ونظافة البيانات وأوزان المحاولات وتناقص التكرار خلال 24 ساعة
- **Total Item Count:** `12` (`P0`: 5 · `IMPLEMENTED`: 11 · `PARTIALLY IMPLEMENTED`: 0 · `NOT IMPLEMENTED`: 1 · `DISABLED`: 0 · `EXPERIMENTAL`: 0 · `LEGACY`: 0)
- **Included LI Checklist IDs:** `LI-0047`, `LI-0048`, `LI-0049`, `LI-0053`, `LI-0054`, `LI-0055`, `LI-0056`, `LI-0057`, `LI-0058`, `LI-0067`, `LI-0468`, `LI-0472`
- **Purpose:** Verify payload PII/length validation, strict weight=0.0 for exposure/self-reported signals, attempt weighting by source/hint/retry/difficulty/recall, 24h same-item repeat decay (1.0->0.25->0.0), DB check constraints, out-of-order arrival commutativity, and conflicting evidence handling.
- **Dependencies:** LI-P07
- **Related Study Plan Packages:** `SP-P02`, `SP-P03`, `SP-P18`
- **Direct Shared SP Item References:** `SP-0216`
- **Related Cross-System Scenarios:** `SC-04`, `SC-17`, `SC-38`
- **Required Test Environment:** PostgreSQL + deterministic evidence unit/integration suite
- **Required Synthetic Student Profiles:** student_fresh
- **Required Feature Flags:** intelligence_core=ON
- **Required AI Provider Access:** None ($0 AI)
- **Estimated Complexity:** `Medium`
- **Testing Requirements:** PII/free-text key rejection; >256-char string rejection; exposure/self-report weight=0.0; base weights; 24h repeat decay intra-batch & DB; check constraints; out-of-order commutativity; 5/5 conflicting evidence; confirm missing anti-guess latency detector.
- **Expected Outcomes:** Exact mathematical weights and strict PII/constraint enforcement.
- **Completion Criteria:** All 12 items verified with exact numeric LearningEvidence assertions.

| LI ID | Priority | Implementation Status | Capability | Shared SP Refs |
|---|---|---|---|---|
| `LI-0047` | `P0` | `IMPLEMENTED` | Structured payload validator rejects forbidden PII and raw free-text keys | `SP-0216` |
| `LI-0048` | `P1` | `IMPLEMENTED` | Structured payload validator rejects string values exceeding 256 characters | — |
| `LI-0049` | `P1` | `IMPLEMENTED` | Unsupported event_type and non-dict payload rejection | — |
| `LI-0053` | `P0` | `IMPLEMENTED` | Exposure-only events always carry weight=0.0 and outcome=None | — |
| `LI-0054` | `P0` | `IMPLEMENTED` | Self-reported events always carry weight=0.0 and never grant objective mastery | — |
| `LI-0055` | `P2` | `IMPLEMENTED` | Objective event missing score/was_correct/is_correct safely downgrades to exposure_only | — |
| `LI-0056` | `P0` | `IMPLEMENTED` | Evidence base attempt weighting by source, hint, retry, difficulty, and recall | — |
| `LI-0057` | `P0` | `IMPLEMENTED` | Same-item 24-hour repeat decay (1.0 -> 0.25 -> 0.0) across DB and intra-batch events | — |
| `LI-0058` | `P2` | `NOT IMPLEMENTED` | No guessed-answer or suspicious-speed anti-cheat detection in Intelligence | — |
| `LI-0067` | `P1` | `IMPLEMENTED` | DB check constraints enforce outcome in [0,1] and non-negative weight | — |
| `LI-0468` | `P1` | `IMPLEMENTED` | Out-of-order / delayed event arrival reconciliation | — |
| `LI-0472` | `P1` | `IMPLEMENTED` | Conflicting evidence handling (alternating pass/fail in same session) | — |

#### `LI-P09` — Content Quality Quarantine, Evidence Invalidation & Issue Reporting (عزل المحتوى المعيب (Quarantine) وإبطال الأدلة وتقارير أخطاء الأسئلة)

- **Permanent Package ID:** `LI-P09`
- **Title:** Content Quality Quarantine, Evidence Invalidation & Issue Reporting / عزل المحتوى المعيب (Quarantine) وإبطال الأدلة وتقارير أخطاء الأسئلة
- **Total Item Count:** `10` (`P0`: 6 · `IMPLEMENTED`: 9 · `PARTIALLY IMPLEMENTED`: 1 · `NOT IMPLEMENTED`: 0 · `DISABLED`: 0 · `EXPERIMENTAL`: 0 · `LEGACY`: 0)
- **Included LI Checklist IDs:** `LI-0060`, `LI-0061`, `LI-0062`, `LI-0063`, `LI-0064`, `LI-0068`, `LI-0129`, `LI-0145`, `LI-0403`, `LI-0412`
- **Purpose:** Verify student issue reporting bridge, automatic/manual ContentQualityFlag quarantine, retroactive mastery restoration, weakness invalidation, resolve vs dismiss semantics, and EVIDENCE_INVALIDATED outbox handling.
- **Dependencies:** LI-P08
- **Related Study Plan Packages:** `SP-P18`, `SP-P19`
- **Direct Shared SP Item References:** `SP-0220`, `SP-0224`
- **Related Cross-System Scenarios:** `SC-36`
- **Required Test Environment:** PostgreSQL + seeded Question + QuestionIssueReport + ContentQualityFlag
- **Required Synthetic Student Profiles:** student_active, admin_qa
- **Required Feature Flags:** intelligence_core=ON, content_quality_quarantine=ON
- **Required AI Provider Access:** None ($0 AI)
- **Estimated Complexity:** `Medium`
- **Testing Requirements:** Report broken question -> auto OPEN flag -> Admin quarantine -> retroactive mastery restoration & weakness invalidation -> resolve (stays invalid) vs dismiss (restores respecting overlapping flags & privacy fences); verify EVIDENCE_INVALIDATED.
- **Expected Outcomes:** Defective questions never unfairly penalize students; full audited admin triage lifecycle.
- **Completion Criteria:** All 10 items verified with before/after LearnerConceptState scores.

| LI ID | Priority | Implementation Status | Capability | Shared SP Refs |
|---|---|---|---|---|
| `LI-0060` | `P0` | `IMPLEMENTED` | Active ContentQualityFlag quarantine marks newly ingested evidence invalid at ingestion | `SP-0220` |
| `LI-0061` | `P0` | `IMPLEMENTED` | Retroactive quarantine invalidates existing evidence and restores student mastery upward | `SP-0220` |
| `LI-0062` | `P1` | `IMPLEMENTED` | Resolving a quality flag keeps historical faulty evidence permanently invalid | `SP-0220` |
| `LI-0063` | `P0` | `IMPLEMENTED` | Dismissing a false-positive quality flag respects overlapping flags and privacy fences | `SP-0220` |
| `LI-0064` | `P2` | `PARTIALLY IMPLEMENTED` | EVIDENCE_INVALIDATED outbox event handler invalidates matching user evidence | — |
| `LI-0068` | `P1` | `IMPLEMENTED` | Student QuestionIssueReport automatically creates OPEN ContentQualityFlag when flag enabled | `SP-0224` |
| `LI-0129` | `P0` | `IMPLEMENTED` | Invalidated/quarantined evidence strictly excluded from mastery computation | `SP-0220` |
| `LI-0145` | `P0` | `IMPLEMENTED` | Weakness invalidation when content quarantine leaves <2 valid negative evidences | — |
| `LI-0403` | `P1` | `IMPLEMENTED` | Content Quality Flag & Question Issue Reports analytics | `SP-0224` |
| `LI-0412` | `P0` | `IMPLEMENTED` | Admin Content Quality Flag manual creation, quarantine, resolve, and dismiss workflow | `SP-0220`, `SP-0224` |

### Phase 3: Knowledge Graph, Learner Memory, Mastery, Confidence, Decay & Weakness — المرحلة 3: الرسم البياني للمفاهيم وذاكرة التعلّم وحسابات الإتقان والنسيان والضعف

#### `LI-P10` — Knowledge Graph Canonical Concepts, Aliases, Merges & Prerequisite DAG (المفاهيم المرجعية والمرادفات والدمج وشجرة المتطلبات السابقة (DAG))

- **Permanent Package ID:** `LI-P10`
- **Title:** Knowledge Graph Canonical Concepts, Aliases, Merges & Prerequisite DAG / المفاهيم المرجعية والمرادفات والدمج وشجرة المتطلبات السابقة (DAG)
- **Total Item Count:** `14` (`P0`: 6 · `IMPLEMENTED`: 14 · `PARTIALLY IMPLEMENTED`: 0 · `NOT IMPLEMENTED`: 0 · `DISABLED`: 0 · `EXPERIMENTAL`: 0 · `LEGACY`: 0)
- **Included LI Checklist IDs:** `LI-0069`, `LI-0070`, `LI-0071`, `LI-0072`, `LI-0073`, `LI-0074`, `LI-0075`, `LI-0076`, `LI-0083`, `LI-0084`, `LI-0089`, `LI-0414`, `LI-0415`, `LI-0416`
- **Purpose:** Verify WP-02 Knowledge Graph integrity: DRAFT->PUBLISH bilingual gate, ConceptMergeRedirect, Arabic diacritic/tatweel alias normalization, PostgreSQL 18 native CYCLE CTE prerequisite cycle prevention, 2-hop traversal, and atomic bulk imports/approvals.
- **Dependencies:** LI-P01, LI-P03
- **Related Study Plan Packages:** `SP-P03`, `SP-P18`
- **Direct Shared SP Item References:** `SP-0223`
- **Related Cross-System Scenarios:** `SC-37`
- **Required Test Environment:** PostgreSQL 18 (required for native CYCLE CTE & advisory lock)
- **Required Synthetic Student Profiles:** admin_qa
- **Required Feature Flags:** intelligence_core=ON, knowledge_map=ON
- **Required AI Provider Access:** None ($0 AI)
- **Estimated Complexity:** `High`
- **Testing Requirements:** DRAFT->PUBLISH EN/AR gate; concept merge + redirect + prereq-linked merge rejection; Arabic normalization; 4 relation types; CYCLE CTE rejection on A->B->C->A; 2-hop traversal; atomic bulk import (<=500) & bulk approve; cross-subject sharing.
- **Expected Outcomes:** Acyclic, deduplicated, bilingual Knowledge Graph with zero orphaned anchors.
- **Completion Criteria:** All 14 items verified on PostgreSQL with cycle & merge tests.

| LI ID | Priority | Implementation Status | Capability | Shared SP Refs |
|---|---|---|---|---|
| `LI-0069` | `P0` | `IMPLEMENTED` | Create CanonicalConcept strictly in DRAFT status with unique canonical_key | — |
| `LI-0070` | `P0` | `IMPLEMENTED` | Explicit human publish gate requiring both EN and AR titles | — |
| `LI-0071` | `P1` | `IMPLEMENTED` | Human-approved concept merge creates ConceptMergeRedirect and re-points anchors | — |
| `LI-0072` | `P1` | `IMPLEMENTED` | Concept merge rejects collapsing concepts linked by a prerequisite path | — |
| `LI-0073` | `P2` | `IMPLEMENTED` | ConceptAlias Arabic diacritic/tatweel normalization and review workflow | — |
| `LI-0074` | `P0` | `IMPLEMENTED` | ConceptRelation supports 4 relation types starting in DRAFT status | — |
| `LI-0075` | `P0` | `IMPLEMENTED` | Unbounded prerequisite cycle prevention using PostgreSQL 18 native CYCLE CTE | — |
| `LI-0076` | `P0` | `IMPLEMENTED` | Bounded prerequisite neighborhood traversal (default max_depth=2) | `SP-0223` |
| `LI-0083` | `P1` | `IMPLEMENTED` | Atomic bulk import of concepts, aliases, and cycle-checked relations (max 500) | — |
| `LI-0084` | `P2` | `IMPLEMENTED` | Bulk approve concept relations atomically under DAG advisory lock | — |
| `LI-0089` | `P1` | `IMPLEMENTED` | Cross-year and cross-subject canonical concept sharing | — |
| `LI-0414` | `P1` | `IMPLEMENTED` | Admin Knowledge Graph CanonicalConcept CRUD & soft deprecation | — |
| `LI-0415` | `P1` | `IMPLEMENTED` | Admin Knowledge Graph Concept Merge with ConceptMergeRedirect | — |
| `LI-0416` | `P0` | `IMPLEMENTED` | Admin Knowledge Graph ConceptAlias & ConceptRelation (DAG prerequisite cycle guard) | — |

#### `LI-P11` — Content Anchors, Mapping Coverage, Re-verification & Active Study Mismatch (روابط المحتوى (ContentAnchors) وتغطية الربط وإعادة التحقق وعدم تطابق الدراسة النشطة)

- **Permanent Package ID:** `LI-P11`
- **Title:** Content Anchors, Mapping Coverage, Re-verification & Active Study Mismatch / روابط المحتوى (ContentAnchors) وتغطية الربط وإعادة التحقق وعدم تطابق الدراسة النشطة
- **Total Item Count:** `15` (`P0`: 6 · `IMPLEMENTED`: 13 · `PARTIALLY IMPLEMENTED`: 2 · `NOT IMPLEMENTED`: 0 · `DISABLED`: 0 · `EXPERIMENTAL`: 0 · `LEGACY`: 0)
- **Included LI Checklist IDs:** `LI-0077`, `LI-0078`, `LI-0079`, `LI-0080`, `LI-0081`, `LI-0082`, `LI-0085`, `LI-0086`, `LI-0087`, `LI-0088`, `LI-0090`, `LI-0091`, `LI-0092`, `LI-0402`, `LI-0417`
- **Purpose:** Verify ContentAnchor creation/approval across 7 target types, relevance_weight fan-out, merge resolution, cohort/entitlement filtering, deterministic 3-tier anchor suggester, coverage reporting, unwired mark_anchors_for_reverification, and active_study_question mismatch.
- **Dependencies:** LI-P10, LI-P07
- **Related Study Plan Packages:** `SP-P18`
- **Direct Shared SP Item References:** `SP-0223`
- **Related Cross-System Scenarios:** `SC-14`, `SC-23`
- **Required Test Environment:** PostgreSQL + seeded sheets, pages, MCQs, legacy Concept, ManagedFile SHA-256
- **Required Synthetic Student Profiles:** admin_qa, student_active, student_other_cohort
- **Required Feature Flags:** intelligence_core=ON, knowledge_map=ON
- **Required AI Provider Access:** None ($0 AI — deterministic 3-tier anchor suggester)
- **Estimated Complexity:** `High`
- **Testing Requirements:** Create/bulk-review anchors across 7 target types; verify only ACTIVE+APPROVED resolve; multi-concept fan-out; merge redirect resolution; cohort+entitlement filtering; 3-tier suggester; coverage report; reproduce active_study_question vs active_study_key bug & unwired mark_anchors_for_reverification.
- **Expected Outcomes:** Exact anchor resolution verified and both major mapping defects reproduced with evidence.
- **Completion Criteria:** All 15 items verified with outbox projection traces and coverage JSON.

| LI ID | Priority | Implementation Status | Capability | Shared SP Refs |
|---|---|---|---|---|
| `LI-0077` | `P0` | `IMPLEMENTED` | ContentAnchor creation across 7 target types with ManagedFile SHA-256 verification | — |
| `LI-0078` | `P0` | `IMPLEMENTED` | Only ACTIVE and APPROVED ContentAnchors resolve during outbox event projection | — |
| `LI-0079` | `P1` | `IMPLEMENTED` | Multi-concept anchor fan-out applies per-anchor relevance_weight | — |
| `LI-0080` | `P1` | `IMPLEMENTED` | Merged concept resolution during outbox event projection | — |
| `LI-0081` | `P0` | `IMPLEMENTED` | Authorized student anchors enforce both cohort and entitlement rules | `SP-0223` |
| `LI-0082` | `P2` | `IMPLEMENTED` | Link legacy sheet Concept to CanonicalConcept without breaking existing sheets | — |
| `LI-0085` | `P1` | `IMPLEMENTED` | Bulk approve or reject ContentAnchors atomically (max 200) | — |
| `LI-0086` | `P1` | `IMPLEMENTED` | Deterministic 3-tier ContentAnchor suggestion engine ($0 AI, draft-only) | — |
| `LI-0087` | `P1` | `IMPLEMENTED` | Mapping coverage report across questions, sheets, and live companion cards | — |
| `LI-0088` | `P1` | `PARTIALLY IMPLEMENTED` | mark_anchors_for_reverification is unwired when sheets or questions publish new versions | — |
| `LI-0090` | `P0` | `IMPLEMENTED` | Unmapped content events complete cleanly without error or dead-lettering | — |
| `LI-0091` | `P3` | `IMPLEMENTED` | No Flashcard target type in ContentAnchor enum | — |
| `LI-0092` | `P0` | `PARTIALLY IMPLEMENTED` | Target-type mismatch between Active Study events (active_study_question) and ContentAnchor (active_study_key) | — |
| `LI-0402` | `P1` | `IMPLEMENTED` | Knowledge Graph coverage analytics (mapped vs unmapped sheets/questions/concepts) | — |
| `LI-0417` | `P0` | `IMPLEMENTED` | Admin Knowledge Graph ContentAnchor CRUD & bulk mapping | — |

#### `LI-P12` — Learner Memory Profile, Concept Detail, Export & Post-Expiry Access (D20) (ملف ذاكرة التعلّم وتفاصيل المفهوم والتصدير والوصول بعد انتهاء الاشتراك (D20))

- **Permanent Package ID:** `LI-P12`
- **Title:** Learner Memory Profile, Concept Detail, Export & Post-Expiry Access (D20) / ملف ذاكرة التعلّم وتفاصيل المفهوم والتصدير والوصول بعد انتهاء الاشتراك (D20)
- **Total Item Count:** `12` (`P0`: 4 · `IMPLEMENTED`: 12 · `PARTIALLY IMPLEMENTED`: 0 · `NOT IMPLEMENTED`: 0 · `DISABLED`: 0 · `EXPERIMENTAL`: 0 · `LEGACY`: 0)
- **Included LI Checklist IDs:** `LI-0093`, `LI-0094`, `LI-0095`, `LI-0096`, `LI-0097`, `LI-0098`, `LI-0105`, `LI-0106`, `LI-0107`, `LI-0111`, `LI-0112`, `LI-0404`
- **Purpose:** Verify student-facing Learner Memory endpoints, bilingual search/filtering/pagination, profile preferences, personalization opt-out cascade, Concept Detail 30-evidence/2-hop payload, JSON export completeness, and post-expiry/flag-off D20 access.
- **Dependencies:** LI-P02, LI-P11
- **Related Study Plan Packages:** `SP-P18`, `SP-P19`, `SP-P22`
- **Direct Shared SP Item References:** `SP-0223`, `SP-0233`, `SP-0277`, `SP-0280`
- **Related Cross-System Scenarios:** `SC-01`, `SC-10`, `SC-15`
- **Required Test Environment:** PostgreSQL + populated LearnerConceptState across all status buckets & Africa/Tripoli sessions
- **Required Synthetic Student Profiles:** student_active, student_expired (D20 check)
- **Required Feature Flags:** intelligence_core=ON (and OFF for D20 privacy check)
- **Required AI Provider Access:** None ($0 AI)
- **Estimated Complexity:** `Medium`
- **Testing Requirements:** Memory overview pagination, domain/status filters, EN/AR search; D20 post-expiry/flag-off read/export/PATCH/reset; personalization opt-out cascades; Concept Detail last 30 evidences + 2-hop prereqs; JSON export schema; Libya session-day consistency.
- **Expected Outcomes:** Transparent, accurate, portable learner memory accessible even after subscription expiry.
- **Completion Criteria:** All 12 items verified against DB records and exported JSON.

| LI ID | Priority | Implementation Status | Capability | Shared SP Refs |
|---|---|---|---|---|
| `LI-0093` | `P0` | `IMPLEMENTED` | Student memory overview pagination, domain filter, status filter, and bilingual search | `SP-0233` |
| `LI-0094` | `P0` | `IMPLEMENTED` | Student memory read, export, profile PATCH, and reset work post-expiry and when flags OFF (D20) | `SP-0277` |
| `LI-0095` | `P0` | `IMPLEMENTED` | Update LearnerMemoryProfile preferences with strict validation | `SP-0280` |
| `LI-0096` | `P0` | `IMPLEMENTED` | Personalization opt-out immediately clears dirty queue, expires interventions, and reconciles plan tasks | `SP-0277` |
| `LI-0097` | `P1` | `IMPLEMENTED` | Concept detail endpoint returns state, last 30 evidences, prerequisites, and authorized anchors | `SP-0223` |
| `LI-0098` | `P1` | `IMPLEMENTED` | Learning memory JSON export includes bounded evidence, interventions, bundles, and calibration notice | `SP-0277`, `SP-0280` |
| `LI-0105` | `P2` | `IMPLEMENTED` | Persistent Learner Memory vs ephemeral session context separation | — |
| `LI-0106` | `P1` | `IMPLEMENTED` | Mistake history tracked via LearningEvidence and Review Bank without storing raw essays | — |
| `LI-0107` | `P1` | `IMPLEMENTED` | Study speed and study-hour preferences stored in Study Plan StudentLearningProfile (not LearnerMemoryProfile) | — |
| `LI-0111` | `P1` | `IMPLEMENTED` | Strengths and weaknesses surfaced via LearnerConceptState status buckets | — |
| `LI-0112` | `P1` | `IMPLEMENTED` | Learning consistency measured via distinct Africa/Tripoli session days | — |
| `LI-0404` | `P1` | `IMPLEMENTED` | Student Learning Memory JSON export completeness | `SP-0277` |

#### `LI-P13` — Mastery Engine (beta_v1) Posterior, Multipliers & Status Thresholds (محرك الإتقان (beta_v1) ومعاملات الصعوبة ونوع السؤال وعتبات الحالة)

- **Permanent Package ID:** `LI-P13`
- **Title:** Mastery Engine (beta_v1) Posterior, Multipliers & Status Thresholds / محرك الإتقان (beta_v1) ومعاملات الصعوبة ونوع السؤال وعتبات الحالة
- **Total Item Count:** `11` (`P0`: 8 · `IMPLEMENTED`: 11 · `PARTIALLY IMPLEMENTED`: 0 · `NOT IMPLEMENTED`: 0 · `DISABLED`: 0 · `EXPERIMENTAL`: 0 · `LEGACY`: 0)
- **Included LI Checklist IDs:** `LI-0113`, `LI-0114`, `LI-0115`, `LI-0116`, `LI-0117`, `LI-0118`, `LI-0121`, `LI-0123`, `LI-0124`, `LI-0127`, `LI-0409`
- **Purpose:** Verify exact mathematical fidelity of beta_v1 posterior updates: Beta(1,1) prior, NULL unassessed invariant, correct/incorrect updates, difficulty & item-type multipliers, 4D non-NULL average, status thresholds (0.58/0.78), conflicting evidence, and remediation recovery.
- **Dependencies:** LI-P08, LI-P11
- **Related Study Plan Packages:** `SP-P18`
- **Direct Shared SP Item References:** `SP-0218`
- **Related Cross-System Scenarios:** `SC-03`, `SC-17`
- **Required Test Environment:** PostgreSQL + deterministic numerical verification suite
- **Required Synthetic Student Profiles:** student_fresh, student_active
- **Required Feature Flags:** intelligence_core=ON; test intelligence_beta_v1_config overrides
- **Required AI Provider Access:** None ($0 AI)
- **Estimated Complexity:** `High`
- **Testing Requirements:** Hand-calculated 4-decimal verification of Beta(1,1) posterior, difficulty (0.85/1.0/1.25) & item-type (0.70/1.0/1.15/1.35) multipliers without double multiplication, NULL unassessed invariant, 4D composite, thresholds (<0.58, [0.58,0.78), >=0.78), conflicting 5/5 evidence, dynamic config fallback.
- **Expected Outcomes:** Exact 4-decimal mathematical match to memory_model.py.
- **Completion Criteria:** All 11 items pass exact numerical assertions.

| LI ID | Priority | Implementation Status | Capability | Shared SP Refs |
|---|---|---|---|---|
| `LI-0113` | `P0` | `IMPLEMENTED` | Beta_v1 initial prior alpha=1.0, beta=1.0 and unassessed NULL score invariant | `SP-0218` |
| `LI-0114` | `P0` | `IMPLEMENTED` | Mastery increase after verified correct answers (Beta posterior update) | `SP-0218` |
| `LI-0115` | `P0` | `IMPLEMENTED` | Mastery decrease after verified incorrect answers | `SP-0218` |
| `LI-0116` | `P0` | `IMPLEMENTED` | Difficulty multipliers (easy=0.85, medium=1.00, hard=1.25) applied once without double multiplication | — |
| `LI-0117` | `P0` | `IMPLEMENTED` | Item-type multipliers (true_false=0.70, single_choice=1.00, multiple_select=1.15, written_rubric=1.35) | — |
| `LI-0118` | `P0` | `IMPLEMENTED` | Independent 4D composite score averages only evaluated (non-NULL) dimensions | `SP-0218` |
| `LI-0121` | `P0` | `IMPLEMENTED` | Mastery status thresholds: needs_practice (<0.58), improving ([0.58,0.78)), good_evidence (>=0.78 & conf>=0.60 & sessions>=2) | — |
| `LI-0123` | `P1` | `IMPLEMENTED` | Conflicting evidence (mixed correct and incorrect) produces calibrated intermediate posterior | — |
| `LI-0124` | `P0` | `IMPLEMENTED` | Mastery recovery after remediation raises score and transitions out of needs_practice | — |
| `LI-0127` | `P1` | `IMPLEMENTED` | Dynamic versioned intelligence_beta_v1_config overrides defaults with safe fallback | — |
| `LI-0409` | `P2` | `IMPLEMENTED` | Admin Beta-v1 Mastery Config override (intelligence_beta_v1_config) | — |

#### `LI-P14` — Confidence Calculations, Sample-Size Gates, Concurrency & Deterministic Rebuild (حسابات الثقة وبوابات حجم العينة والتزامن وإعادة البناء الحتمية)

- **Permanent Package ID:** `LI-P14`
- **Title:** Confidence Calculations, Sample-Size Gates, Concurrency & Deterministic Rebuild / حسابات الثقة وبوابات حجم العينة والتزامن وإعادة البناء الحتمية
- **Total Item Count:** `10` (`P0`: 5 · `IMPLEMENTED`: 10 · `PARTIALLY IMPLEMENTED`: 0 · `NOT IMPLEMENTED`: 0 · `DISABLED`: 0 · `EXPERIMENTAL`: 0 · `LEGACY`: 0)
- **Included LI Checklist IDs:** `LI-0119`, `LI-0120`, `LI-0125`, `LI-0126`, `LI-0128`, `LI-0130`, `LI-0131`, `LI-0149`, `LI-0152`, `LI-0153`
- **Purpose:** Verify beta_v1 confidence formula (log1p volume, item diversity, session spread, 45d recency), sample-size gate (<4 evidences / <3 items), consecutive independent passes, full rebuild determinism, concurrent User row-lock serialization, and inactive/epoch guards.
- **Dependencies:** LI-P13
- **Related Study Plan Packages:** `SP-P18`
- **Direct Shared SP Item References:** None
- **Related Cross-System Scenarios:** `SC-04`, `SC-16`
- **Required Test Environment:** PostgreSQL + concurrent thread harness + frozen clock (day 0, 30, 90)
- **Required Synthetic Student Profiles:** student_active, student_inactive
- **Required Feature Flags:** intelligence_core=ON
- **Required AI Provider Access:** None ($0 AI)
- **Estimated Complexity:** `High`
- **Testing Requirements:** Verify exact 3-decimal confidence math & 45d recency decline; min_evidence=4 & min_distinct=3 gate; consecutive pass streak (>=0.75) & single-miss reset; retention vs recall routing; full rebuild reproducibility; concurrent User row-lock serialization; metric emission.
- **Expected Outcomes:** Calibrated confidence scores and race-free recomputations.
- **Completion Criteria:** All 10 items verified with numerical & concurrency logs.

| LI ID | Priority | Implementation Status | Capability | Shared SP Refs |
|---|---|---|---|---|
| `LI-0119` | `P0` | `IMPLEMENTED` | Confidence formula blends volume (log1p), item diversity, session spread, and 45d recency | — |
| `LI-0120` | `P0` | `IMPLEMENTED` | Sample-size gate enforces insufficient_data below 4 evidences or 3 distinct items | — |
| `LI-0125` | `P1` | `IMPLEMENTED` | Consecutive independent passes require outcome >= 0.75 on distinct item_keys | — |
| `LI-0126` | `P0` | `IMPLEMENTED` | Deterministic full rebuild reproduces exact LearnerConceptState from LearningEvidence | — |
| `LI-0128` | `P0` | `IMPLEMENTED` | Concurrent mastery recomputations serialize cleanly under User row lock | — |
| `LI-0130` | `P3` | `IMPLEMENTED` | Recompute latency observability metric emitted per concept recomputation | — |
| `LI-0131` | `P0` | `IMPLEMENTED` | Recompute skips inactive, deleted, or epoch-mismatched users | — |
| `LI-0149` | `P1` | `IMPLEMENTED` | Confidence 45-day recency decay component | — |
| `LI-0152` | `P1` | `IMPLEMENTED` | Single miss (<0.75) resets consecutive independent pass streak and review interval to 1 day | — |
| `LI-0153` | `P1` | `IMPLEMENTED` | REVIEW_RECALLED routes to Retention vs Recall dimension based on context | — |

#### `LI-P15` — Knowledge Decay, 30-Day Staleness & Deterministic Spaced Repetition (تناقص المعرفة (النسيان) وسياسة الـ 30 يومًا والتكرار المتباعد الحتمي)

- **Permanent Package ID:** `LI-P15`
- **Title:** Knowledge Decay, 30-Day Staleness & Deterministic Spaced Repetition / تناقص المعرفة (النسيان) وسياسة الـ 30 يومًا والتكرار المتباعد الحتمي
- **Total Item Count:** `12` (`P0`: 4 · `IMPLEMENTED`: 8 · `PARTIALLY IMPLEMENTED`: 1 · `NOT IMPLEMENTED`: 3 · `DISABLED`: 0 · `EXPERIMENTAL`: 0 · `LEGACY`: 0)
- **Included LI Checklist IDs:** `LI-0122`, `LI-0147`, `LI-0148`, `LI-0150`, `LI-0151`, `LI-0154`, `LI-0155`, `LI-0156`, `LI-0157`, `LI-0158`, `LI-0159`, `LI-0458`
- **Purpose:** Verify 45d vs 21d exponential decay taus, 30-day stale-evidence verification policy (distinct from 21d tau), deterministic (1,3,7,14,30) review spacing ladder, preventive review trigger, recovery from stale state, and missing periodic decay sweeper.
- **Dependencies:** LI-P14
- **Related Study Plan Packages:** `SP-P15`, `SP-P18`
- **Direct Shared SP Item References:** None
- **Related Cross-System Scenarios:** `SC-05`
- **Required Test Environment:** PostgreSQL + frozen-clock time-travel fixtures (day 0, 21, 22, 31, 45, 90)
- **Required Synthetic Student Profiles:** student_active (mastered concepts aged via frozen clock)
- **Required Feature Flags:** intelligence_core=ON, smart_recovery_v1=ON
- **Required AI Provider Access:** None ($0 AI)
- **Estimated Complexity:** `High`
- **Testing Requirements:** Verify exp(-age/45) vs exp(-age/21); day 22 vs day 31 needs_verification boundary without penalizing beta; (1,3,7,14,30) review ladder; preventive review (<=48h & exam <=14d); independent pass clears stale while passive reading does not; confirm missing periodic decay sweeper, overdue push, and FSRS.
- **Expected Outcomes:** Exact decay math verified; missing background decay sweeper clearly documented for owner decision.
- **Completion Criteria:** All 12 items verified with time-travel numeric tables.

| LI ID | Priority | Implementation Status | Capability | Shared SP Refs |
|---|---|---|---|---|
| `LI-0122` | `P0` | `IMPLEMENTED` | Absence >30 days transitions to needs_verification without penalizing beta | — |
| `LI-0147` | `P1` | `IMPLEMENTED` | 45-day exponential decay tau for Understanding and Application dimensions | — |
| `LI-0148` | `P1` | `IMPLEMENTED` | 21-day faster exponential decay tau for Retention and Recall dimensions | — |
| `LI-0150` | `P0` | `IMPLEMENTED` | 30-day stale-evidence verification policy distinct from 21-day retention tau | — |
| `LI-0151` | `P1` | `IMPLEMENTED` | Deterministic spaced review intervals (1, 3, 7, 14, 30 days) and next_review_at | — |
| `LI-0154` | `P1` | `IMPLEMENTED` | Preventive review triggered when next_review_at <= now+48h and exam within 14 days | — |
| `LI-0155` | `P0` | `IMPLEMENTED` | Recovery from stale needs_verification state via a fresh independent pass | — |
| `LI-0156` | `P1` | `IMPLEMENTED` | Passive reading alone does not clear needs_verification stale state | — |
| `LI-0157` | `P1` | `NOT IMPLEMENTED` | No periodic background decay sweeper recomputes idle LearnerConceptState rows | — |
| `LI-0158` | `P2` | `NOT IMPLEMENTED` | No overdue-knowledge push notification or automatic Study Plan review injection on decay | — |
| `LI-0159` | `P3` | `NOT IMPLEMENTED` | No personalized per-student forgetting curve or FSRS stability parameter | — |
| `LI-0458` | `P0` | `PARTIALLY IMPLEMENTED` | No periodic mastery-decay sweeper performance vs freshness tradeoff | — |

#### `LI-P16` — Weakness Detection, 14-Day Error Windows & Root-Cause Diagnostics (اكتشاف نقاط الضعف ونافذة الأخطاء (14 يومًا) وتشخيص الأسباب الجذرية)

- **Permanent Package ID:** `LI-P16`
- **Title:** Weakness Detection, 14-Day Error Windows & Root-Cause Diagnostics / اكتشاف نقاط الضعف ونافذة الأخطاء (14 يومًا) وتشخيص الأسباب الجذرية
- **Total Item Count:** `13` (`P0`: 11 · `IMPLEMENTED`: 12 · `PARTIALLY IMPLEMENTED`: 1 · `NOT IMPLEMENTED`: 0 · `DISABLED`: 0 · `EXPERIMENTAL`: 0 · `LEGACY`: 0)
- **Included LI Checklist IDs:** `LI-0133`, `LI-0134`, `LI-0135`, `LI-0136`, `LI-0137`, `LI-0138`, `LI-0139`, `LI-0140`, `LI-0141`, `LI-0142`, `LI-0143`, `LI-0144`, `LI-0146`
- **Purpose:** Verify 1-error abstention, 14-day diagnostic window, low/high priority error tiers (0.72 vs 1.0), conceptual/application/prerequisite/forgetting hypotheses, 3-item immediate recovery clear, 48h dismissal cooldown, >=2 failed remediation escalation, and anchor-based sheet/subject scoping.
- **Dependencies:** LI-P10, LI-P13, LI-P15
- **Related Study Plan Packages:** `SP-P19`
- **Direct Shared SP Item References:** `SP-0229`, `SP-0230`
- **Related Cross-System Scenarios:** `SC-03`, `SC-05`, `SC-36`
- **Required Test Environment:** PostgreSQL + multi-session error patterns + 2-hop prerequisite chain
- **Required Synthetic Student Profiles:** student_struggling (1-err, 2-err, 3-err multi-session, prereq gap, stale)
- **Required Feature Flags:** intelligence_core=ON, knowledge_map=ON, smart_recovery_v1=ON
- **Required AI Provider Access:** None ($0 AI)
- **Estimated Complexity:** `High`
- **Testing Requirements:** 1-error abstention; 14d window expiry; low (0.72) vs high (1.0) error tiers; all 4 weakness hypotheses; 3-item (>=0.80) recovery clear; 48h dismissal cooldown; >=2 failed remediation -> ContentQualityFlag; anchor scoping.
- **Expected Outcomes:** Educationally sound, non-alarmist weakness detection with root-cause prerequisite routing.
- **Completion Criteria:** All 13 items verified with DiagnosticHypothesis & LearningDecision records.

| LI ID | Priority | Implementation Status | Capability | Shared SP Refs |
|---|---|---|---|---|
| `LI-0133` | `P0` | `IMPLEMENTED` | Single isolated mistake never diagnoses weakness (emits optional SHORT_DIAGNOSTIC_CHECK) | `SP-0229` |
| `LI-0134` | `P0` | `IMPLEMENTED` | 14-day diagnostic window excludes old historical mistakes from weakness triggering | — |
| `LI-0135` | `P0` | `IMPLEMENTED` | Low-priority weakness candidate (>=2 errors on >=2 distinct items in 14d) scales priority by 0.72 | `SP-0229` |
| `LI-0136` | `P0` | `IMPLEMENTED` | High-priority weakness candidate (>=3 errors across >=2 sessions or >=2 sources) gets full 1.0 scale | `SP-0229` |
| `LI-0137` | `P0` | `IMPLEMENTED` | Conceptual gap weakness detection (CONCEPTUAL_GAP -> TARGETED_RECOVERY) | — |
| `LI-0138` | `P1` | `IMPLEMENTED` | Application gap weakness detection (APPLICATION_GAP -> TARGETED_RECOVERY) | — |
| `LI-0139` | `P0` | `IMPLEMENTED` | Prerequisite gap root-cause detection (PREREQUISITE_GAP -> PREREQUISITE_RECOVERY) | — |
| `LI-0140` | `P0` | `IMPLEMENTED` | Forgetting decay detection for stale concepts (>30 days) without false conceptual weakness | — |
| `LI-0141` | `P0` | `IMPLEMENTED` | Recent 3-item recovery (>=0.80 average) immediately clears historical weakness label | — |
| `LI-0142` | `P0` | `IMPLEMENTED` | Weakness dismissal enforces 48-hour cooldown before reactivation | — |
| `LI-0143` | `P0` | `IMPLEMENTED` | Weakness resolution via two-stage unseen + delayed (3-7d) verification | `SP-0230` |
| `LI-0144` | `P0` | `IMPLEMENTED` | Repeated failed remediation (>=2) escalates weakness to ContentQualityFlag | `SP-0230` |
| `LI-0146` | `P1` | `PARTIALLY IMPLEMENTED` | Sheet-level and subject-level weakness scoping via ContentAnchor lookup (no separate weak-page/weak-sheet model) | — |

### Phase 4: Decision Engine, Adaptive Strategies, Recommendations & Recovery — المرحلة 4: محرك القرار والاستراتيجيات التكيفية والتوصيات وحزم التعافي

#### `LI-P17` — Decision Engine Core — Priority Formula, Arbitration, Policies & Queue (نواة محرك القرار وحساب الأولويات والتحكيم وإصدارات السياسات وطابور التقييم)

- **Permanent Package ID:** `LI-P17`
- **Title:** Decision Engine Core — Priority Formula, Arbitration, Policies & Queue / نواة محرك القرار وحساب الأولويات والتحكيم وإصدارات السياسات وطابور التقييم
- **Total Item Count:** `18` (`P0`: 7 · `IMPLEMENTED`: 16 · `PARTIALLY IMPLEMENTED`: 2 · `NOT IMPLEMENTED`: 0 · `DISABLED`: 0 · `EXPERIMENTAL`: 0 · `LEGACY`: 0)
- **Included LI Checklist IDs:** `LI-0161`, `LI-0162`, `LI-0163`, `LI-0164`, `LI-0165`, `LI-0166`, `LI-0167`, `LI-0168`, `LI-0169`, `LI-0170`, `LI-0171`, `LI-0172`, `LI-0173`, `LI-0174`, `LI-0175`, `LI-0176`, `LI-0177`, `LI-0178`
- **Purpose:** Verify 5-factor priority formula, all 8 DecisionTypes & 9 HypothesisTypes, versioned DecisionPolicyVersion lifecycle, scoped/legacy exam urgency, <=35m limited_time, single-arbitrator deduplication, DirtyConceptQueue coalescing & SKIP LOCKED draining, and $0 deterministic invariant.
- **Dependencies:** LI-P16
- **Related Study Plan Packages:** `SP-P16`, `SP-P19`, `SP-P23`
- **Direct Shared SP Item References:** `SP-0229`, `SP-0250`, `SP-0292`, `SP-0315`
- **Related Cross-System Scenarios:** `SC-12`, `SC-13`, `SC-19`
- **Required Test Environment:** PostgreSQL + active StudyPlan scopes + outbound HTTP blocked (assert $0 AI)
- **Required Synthetic Student Profiles:** student_active, student_low_budget (<=35m), student_opted_out, admin_qa
- **Required Feature Flags:** intelligence_core=ON, smart_recovery_v1=ON
- **Required AI Provider Access:** None (strictly $0 deterministic)
- **Estimated Complexity:** `High`
- **Testing Requirements:** 5-factor priority score math; 8 DecisionTypes & 9 HypothesisTypes; policy draft/publish/rollback; scoped vs legacy exam urgency; <=35m limited_time; 48h cooldown; DB unique active dedup & single arbitrator; DirtyConceptQueue coalescing & SKIP LOCKED; evaluate=true.
- **Expected Outcomes:** 100% deterministic, auditable, non-conflicting decisions with zero LLM calls.
- **Completion Criteria:** All 18 items verified with priority math tables and policy version logs.

| LI ID | Priority | Implementation Status | Capability | Shared SP Refs |
|---|---|---|---|---|
| `LI-0161` | `P0` | `IMPLEMENTED` | 5-factor weighted priority score calculation and [0.0, 1.0] clamping | `SP-0229` |
| `LI-0162` | `P1` | `PARTIALLY IMPLEMENTED` | All 8 LearningDecision.DecisionType outcomes reachable or documented | — |
| `LI-0163` | `P2` | `PARTIALLY IMPLEMENTED` | All 9 DiagnosticHypothesis.HypothesisType values verified | — |
| `LI-0164` | `P1` | `IMPLEMENTED` | DecisionPolicyVersion draft creation, publish, rollback, and merge with defaults | `SP-0292` |
| `LI-0165` | `P0` | `IMPLEMENTED` | Scoped exam urgency stepped score from active StudyPlan PlanScope deadlines | — |
| `LI-0166` | `P2` | `IMPLEMENTED` | Unscoped StudyPlan legacy deadline fallback when no upcoming PlanScopes exist | — |
| `LI-0167` | `P1` | `IMPLEMENTED` | Limited daily study time (<=35 min) scales expected_value and shortens intervention duration | — |
| `LI-0168` | `P1` | `IMPLEMENTED` | 48-hour cooldown after VERIFIED or CANCELLED intervention suppresses immediate regeneration | `SP-0250` |
| `LI-0169` | `P0` | `IMPLEMENTED` | DB-enforced active deduplication on (user, concept, goal) updates in-place instead of duplicating | `SP-0250` |
| `LI-0170` | `P0` | `IMPLEMENTED` | Single-arbitrator cross-goal conflict prevention prevents competing interventions on same concept | `SP-0250` |
| `LI-0171` | `P1` | `IMPLEMENTED` | DirtyConceptQueue coalesces multiple evidence updates per (user, concept) into 1 queue row | — |
| `LI-0172` | `P0` | `IMPLEMENTED` | process_dirty_concepts_batch drains queue with SKIP LOCKED, 60s lease, and bounded time budget | `SP-0315` |
| `LI-0173` | `P1` | `IMPLEMENTED` | On-demand synchronous decision evaluation via GET /recommendations?evaluate=true | — |
| `LI-0174` | `P0` | `IMPLEMENTED` | Decision Engine strictly $0 deterministic (zero LLM/external network calls) | — |
| `LI-0175` | `P0` | `IMPLEMENTED` | Personalization opt-out suppresses DecisionEngine evaluation | — |
| `LI-0176` | `P1` | `IMPLEMENTED` | Inactive, deleted, or unpublished concept skipped safely by DecisionEngine | — |
| `LI-0177` | `P2` | `IMPLEMENTED` | Decision history and rationale persisted immutably with policy_version and memory_epoch | — |
| `LI-0178` | `P3` | `IMPLEMENTED` | DecisionEngine emits zero-PII metric intelligence.decision.evaluated | — |

#### `LI-P18` — Decision Fallbacks, Dirty Queue Limits & Adaptive Learning Strategies (بدائل محرك القرار وحدود طابور التقييم واستراتيجيات التعلّم التكيفية (غير VARK))

- **Permanent Package ID:** `LI-P18`
- **Title:** Decision Fallbacks, Dirty Queue Limits & Adaptive Learning Strategies / بدائل محرك القرار وحدود طابور التقييم واستراتيجيات التعلّم التكيفية (غير VARK)
- **Total Item Count:** `17` (`P0`: 1 · `IMPLEMENTED`: 12 · `PARTIALLY IMPLEMENTED`: 4 · `NOT IMPLEMENTED`: 1 · `DISABLED`: 0 · `EXPERIMENTAL`: 0 · `LEGACY`: 0)
- **Included LI Checklist IDs:** `LI-0179`, `LI-0180`, `LI-0233`, `LI-0234`, `LI-0235`, `LI-0236`, `LI-0237`, `LI-0238`, `LI-0239`, `LI-0240`, `LI-0241`, `LI-0242`, `LI-0243`, `LI-0244`, `LI-0393`, `LI-0449`, `LI-0465`
- **Purpose:** Verify DecisionEngine flag-off & intermediate band fallbacks, DirtyConceptQueue budget & missing DLQ cap, non-VARK observational Adaptive Strategy profile (StrategyOutcomeRecord, >=24h delay, >=4 samples, ±0.25 shift), strategy reset, and adaptive difficulty boundaries.
- **Dependencies:** LI-P17
- **Related Study Plan Packages:** `SP-P19`, `SP-P23`
- **Direct Shared SP Item References:** `SP-0231`, `SP-0234`, `SP-0287`, `SP-0291`, `SP-0315`
- **Related Cross-System Scenarios:** `SC-19`
- **Required Test Environment:** PostgreSQL + StrategyOutcomeRecord fixtures (<4 & >=4 delayed records)
- **Required Synthetic Student Profiles:** student_active, admin_qa
- **Required Feature Flags:** smart_recovery_v1=ON (and OFF for LI-0179)
- **Required AI Provider Access:** None ($0 AI)
- **Estimated Complexity:** `Medium`
- **Testing Requirements:** Flag-OFF disable & [0.55,0.78) fallback; non-VARK StrategyOutcomeRecord (>=24h, non-exposure, >=4 samples, adjusted effectiveness index); strategy reset; confirm unwired downstream consumption, missing IRT engine, and DirtyConceptQueue missing DLQ cap.
- **Expected Outcomes:** Exact adaptive-strategy math verified and all unwired/missing adaptive pieces clearly classified.
- **Completion Criteria:** All 17 items verified with unit/API outputs.

| LI ID | Priority | Implementation Status | Capability | Shared SP Refs |
|---|---|---|---|---|
| `LI-0179` | `P0` | `IMPLEMENTED` | DecisionEngine disabled when smart_recovery_v1 flag is OFF | — |
| `LI-0180` | `P1` | `IMPLEMENTED` | Fallback decision behavior when concept has sufficient evidence in intermediate score band [0.55, 0.78) | — |
| `LI-0233` | `P1` | `IMPLEMENTED` | StrategyOutcomeRecord records observational delayed-recall gain only when delay >= 24h and not exposure-only | `SP-0231`, `SP-0234` |
| `LI-0234` | `P1` | `IMPLEMENTED` | Adaptive Strategy requires minimum sample size (>=4) before adjusting activity weights | `SP-0231` |
| `LI-0235` | `P1` | `IMPLEMENTED` | Adjusted effectiveness index normalizes recall gain by headroom, difficulty, and duration | — |
| `LI-0236` | `P1` | `IMPLEMENTED` | Adaptive Strategy explicitly rejects VARK learning styles and causal claims | — |
| `LI-0237` | `P1` | `IMPLEMENTED` | Student strategy reset endpoint wipes StrategyOutcomeRecords independent of flags/subscription | `SP-0231` |
| `LI-0238` | `P1` | `PARTIALLY IMPLEMENTED` | Adaptive Strategy recommended_weights are NOT yet consumed by DecisionEngine or PersonalBundle | — |
| `LI-0239` | `P2` | `NOT IMPLEMENTED` | No dynamic adaptive question-difficulty selection engine exists inside Intelligence | — |
| `LI-0240` | `P1` | `IMPLEMENTED` | Review frequency adapts deterministically via consecutive independent passes (1/3/7/14/30d) | — |
| `LI-0241` | `P1` | `IMPLEMENTED` | Study Plan V3 workload adapts study duration via Bayesian shrinkage residual Delta_H and speed multipliers | — |
| `LI-0242` | `P2` | `IMPLEMENTED` | Active Study difficulty level is student-selected manually (easy/medium/hard), not auto-escalated | — |
| `LI-0243` | `P2` | `IMPLEMENTED` | Admin Study Plan 4-level sheet difficulty calibration overrides (easy/medium/advanced/hard) | `SP-0287`, `SP-0291` |
| `LI-0244` | `P1` | `PARTIALLY IMPLEMENTED` | StrategyOutcomeRecord only auto-populated by Verification Gate (not by general reading/MCQ/review) | — |
| `LI-0393` | `P2` | `PARTIALLY IMPLEMENTED` | Student Adaptive Strategy analytics view (GET /api/v1/intelligence/strategy) | `SP-0231` |
| `LI-0449` | `P1` | `IMPLEMENTED` | DecisionEngine worker bounded batch & time-budget (30s interval, batch=50, 2.5s budget) | `SP-0315` |
| `LI-0465` | `P1` | `PARTIALLY IMPLEMENTED` | DirtyConceptQueue missing dead-letter / max-retry cap defect | — |

#### `LI-P19` — Recommendation Lifecycle, Two-Stage Verification & Cross-Surface Sync (دورة حياة التوصيات والتحقق ثنائي المراحل (3–7 أيام) ومزامنة الواجهات)

- **Permanent Package ID:** `LI-P19`
- **Title:** Recommendation Lifecycle, Two-Stage Verification & Cross-Surface Sync / دورة حياة التوصيات والتحقق ثنائي المراحل (3–7 أيام) ومزامنة الواجهات
- **Total Item Count:** `18` (`P0`: 7 · `IMPLEMENTED`: 15 · `PARTIALLY IMPLEMENTED`: 2 · `NOT IMPLEMENTED`: 1 · `DISABLED`: 0 · `EXPERIMENTAL`: 0 · `LEGACY`: 0)
- **Included LI Checklist IDs:** `LI-0181`, `LI-0182`, `LI-0183`, `LI-0184`, `LI-0185`, `LI-0186`, `LI-0187`, `LI-0188`, `LI-0189`, `LI-0190`, `LI-0191`, `LI-0192`, `LI-0193`, `LI-0194`, `LI-0195`, `LI-0196`, `LI-0197`, `LI-0198`
- **Purpose:** Verify all 7 InterventionTypes, ranking/clamping, accept/dismiss/snooze/complete transitions, snooze auto-resurfacing defect, two-stage unseen verification (Stage 1 >=0.70, Stage 2 [72h,168h]), effectiveness_delta, authorized_resources, and cross-surface sync.
- **Dependencies:** LI-P17
- **Related Study Plan Packages:** `SP-P19`
- **Direct Shared SP Item References:** `SP-0230`, `SP-0249`, `SP-0250`, `SP-0251`, `SP-0252`, `SP-0253`
- **Related Cross-System Scenarios:** `SC-06`, `SC-07`, `SC-08`, `SC-22`
- **Required Test Environment:** PostgreSQL + frozen-clock (T, T+24h, T+72h, T+168h) + browser for custom event sync
- **Required Synthetic Student Profiles:** student_active
- **Required Feature Flags:** smart_recovery_v1=ON
- **Required AI Provider Access:** None ($0 AI)
- **Estimated Complexity:** `High`
- **Testing Requirements:** Ranking & limit (1..30); accept/dismiss (48h)/snooze (1..168h)/complete; reproduce snooze resurfacing trap; Stage 1 unseen >=0.70; Stage 2 [72h,168h] pass/fail/indeterminate; effectiveness_delta; authorized_resources; lockin:starmo-state-changed; missing PROPOSED TTL.
- **Expected Outcomes:** Full recommendation & two-stage verification loop verified; snooze trap & missing TTL documented.
- **Completion Criteria:** All 18 items verified with time-travel transitions and API responses.

| LI ID | Priority | Implementation Status | Capability | Shared SP Refs |
|---|---|---|---|---|
| `LI-0181` | `P2` | `PARTIALLY IMPLEMENTED` | All 7 InterventionType values and canonical goal mapping verified | — |
| `LI-0182` | `P0` | `IMPLEMENTED` | GET /intelligence/recommendations ranking, status filtering, and limit clamping (1..30) | `SP-0251` |
| `LI-0183` | `P0` | `IMPLEMENTED` | Accepting a recommendation transitions status to ACCEPTED and clears snoozed_until | `SP-0252`, `SP-0253` |
| `LI-0184` | `P0` | `IMPLEMENTED` | Dismissing a recommendation sets DISMISSED and 48-hour cooldown_until | `SP-0250`, `SP-0252`, `SP-0253` |
| `LI-0185` | `P0` | `IMPLEMENTED` | Snoozing a recommendation sets SNOOZED with snooze_hours clamped to [1, 168] | `SP-0252` |
| `LI-0186` | `P1` | `PARTIALLY IMPLEMENTED` | Snoozed recommendation auto-resurfacing gap after snoozed_until elapses | — |
| `LI-0187` | `P1` | `IMPLEMENTED` | Completing a recommendation transitions status to COMPLETED awaiting delayed verification | `SP-0252` |
| `LI-0188` | `P1` | `IMPLEMENTED` | Invalid recommendation respond action returns HTTP 400; missing/foreign ID returns HTTP 404 | — |
| `LI-0189` | `P0` | `IMPLEMENTED` | Two-stage verification Stage 1 requires an unseen item with outcome >= 0.70 | `SP-0230` |
| `LI-0190` | `P0` | `IMPLEMENTED` | Two-stage verification Stage 2 rejects 24-hour repeats (<72h) and verifies only inside 3-7 day window | `SP-0230` |
| `LI-0191` | `P0` | `IMPLEMENTED` | Two-stage verification Stage 2 failure (<0.50) transitions to FAILED_REMEDIATION | `SP-0230` |
| `LI-0192` | `P2` | `IMPLEMENTED` | Two-stage verification indeterminate band [0.50, 0.70) leaves intervention open | — |
| `LI-0193` | `P1` | `IMPLEMENTED` | Recommendation effectiveness_delta computed as post_score - baseline_score | — |
| `LI-0194` | `P1` | `IMPLEMENTED` | Recommendation payload attaches authorized_resources without leaking copyrighted content | — |
| `LI-0195` | `P1` | `IMPLEMENTED` | Recommendations cover reading/revising/questions/mistakes/companion cards via PersonalBundles and Study Plan patches | — |
| `LI-0196` | `P2` | `NOT IMPLEMENTED` | No automatic TTL expiration job for old unresponded PROPOSED recommendations | — |
| `LI-0197` | `P2` | `IMPLEMENTED` | Cross-surface recommendation state sync via custom event lockin:starmo-state-changed | `SP-0249` |
| `LI-0198` | `P3` | `IMPLEMENTED` | Channel field on DecisionEngine-created interventions always defaults to MEMORY_PANEL | — |

#### `LI-P20` — Smart Recovery Workflows, Remediation Routing & Auto-Superseding (مسارات التعافي الذكي (Smart Recovery) وتوجيه العلاج والتجاوز التلقائي)

- **Permanent Package ID:** `LI-P20`
- **Title:** Smart Recovery Workflows, Remediation Routing & Auto-Superseding / مسارات التعافي الذكي (Smart Recovery) وتوجيه العلاج والتجاوز التلقائي
- **Total Item Count:** `15` (`P0`: 7 · `IMPLEMENTED`: 13 · `PARTIALLY IMPLEMENTED`: 0 · `NOT IMPLEMENTED`: 2 · `DISABLED`: 0 · `EXPERIMENTAL`: 0 · `LEGACY`: 0)
- **Included LI Checklist IDs:** `LI-0199`, `LI-0201`, `LI-0202`, `LI-0203`, `LI-0204`, `LI-0205`, `LI-0206`, `LI-0207`, `LI-0208`, `LI-0209`, `LI-0210`, `LI-0211`, `LI-0212`, `LI-0213`, `LI-0471`
- **Purpose:** Verify 4-flag DAG Smart Recovery eligibility, automatic bundle attachment, all 6 recovery tracks (prerequisite, conceptual, application, diagnostic, delayed verification, preventive), post_mastery delta, 2-failure regeneration cap, auto-superseding on independent mastery, and 10 strip mounts.
- **Dependencies:** LI-P19
- **Related Study Plan Packages:** `SP-P19`, `SP-P20`
- **Direct Shared SP Item References:** `SP-0175`, `SP-0230`, `SP-0249`, `SP-0254`, `SP-0256`, `SP-0257`, `SP-0258`, `SP-0259`, `SP-0264`
- **Related Cross-System Scenarios:** `SC-06`, `SC-36`
- **Required Test Environment:** PostgreSQL + Browser (10 ContextualIntelligenceStrip mount points)
- **Required Synthetic Student Profiles:** student_active, student_expired (D20 progress preservation)
- **Required Feature Flags:** 4-flag DAG ON + personal_bundle_deterministic=ON
- **Required AI Provider Access:** None ($0 AI)
- **Estimated Complexity:** `High`
- **Testing Requirements:** 4-flag DAG eligibility; auto bundle attachment; all 6 recovery tracks; post_mastery delta; 2-failure cap; auto-superseding on independent mastery; 10 strip mounts; confirm missing dynamic difficulty & bundle TTL.
- **Expected Outcomes:** End-to-end remediation routing verified across all intervention goals.
- **Completion Criteria:** All 15 items verified with DB + UI evidence.

| LI ID | Priority | Implementation Status | Capability | Shared SP Refs |
|---|---|---|---|---|
| `LI-0199` | `P0` | `IMPLEMENTED` | Smart Recovery eligibility requires 4-flag DAG (core -> quarantine + knowledge_map -> smart_recovery_v1) | — |
| `LI-0201` | `P0` | `IMPLEMENTED` | Automatic Tier 0/1 PersonalBundle attachment on TARGETED_RECOVERY and PREREQUISITE_RECOVERY | `SP-0257` |
| `LI-0202` | `P0` | `IMPLEMENTED` | Prerequisite recovery routes student to root prerequisite resources before advanced concept | — |
| `LI-0203` | `P0` | `IMPLEMENTED` | Conceptual gap recovery assembles targeted sheet, companion, review, MCQ, and verification steps | — |
| `LI-0204` | `P1` | `IMPLEMENTED` | Application gap recovery targets clinical/written weakness | — |
| `LI-0205` | `P1` | `IMPLEMENTED` | Short diagnostic check recovery for single isolated mistake | — |
| `LI-0206` | `P1` | `IMPLEMENTED` | Delayed verification recovery for stale concepts (>30 days) | — |
| `LI-0207` | `P1` | `IMPLEMENTED` | Preventive readiness recovery near upcoming exams | — |
| `LI-0208` | `P0` | `IMPLEMENTED` | Recovery bundle item completion tracks progress and computes post_mastery delta on final item | `SP-0258` |
| `LI-0209` | `P0` | `IMPLEMENTED` | Recovery progress preserved across interruptions and post-expiry (D20) | `SP-0256`, `SP-0259` |
| `LI-0210` | `P0` | `IMPLEMENTED` | Repeated recovery capped at 2 failed attempts before halting auto-regeneration | `SP-0230` |
| `LI-0211` | `P2` | `NOT IMPLEMENTED` | Smart Recovery bundle difficulty is not dynamically adapted per student | — |
| `LI-0212` | `P3` | `NOT IMPLEMENTED` | No automatic expiration TTL on abandoned ACTIVE PersonalBundles | — |
| `LI-0213` | `P1` | `IMPLEMENTED` | ContextualIntelligenceStrip mounts Smart Recovery entry point across 10 student surfaces | `SP-0249`, `SP-0254`, `SP-0175`, `SP-0264` |
| `LI-0471` | `P1` | `IMPLEMENTED` | Outdated recommendation auto-superseding when student independently masters concept | — |

#### `LI-P21` — Personalized Learning Bundles (Tier 0/1) & Live Revalidation (حزم التعلّم الشخصية (Tier 0/1) وإعادة التحقق الحيّ من الصلاحية)

- **Permanent Package ID:** `LI-P21`
- **Title:** Personalized Learning Bundles (Tier 0/1) & Live Revalidation / حزم التعلّم الشخصية (Tier 0/1) وإعادة التحقق الحيّ من الصلاحية
- **Total Item Count:** `16` (`P0`: 7 · `IMPLEMENTED`: 13 · `PARTIALLY IMPLEMENTED`: 2 · `NOT IMPLEMENTED`: 0 · `DISABLED`: 1 · `EXPERIMENTAL`: 0 · `LEGACY`: 0)
- **Included LI Checklist IDs:** `LI-0215`, `LI-0216`, `LI-0217`, `LI-0218`, `LI-0219`, `LI-0220`, `LI-0221`, `LI-0222`, `LI-0223`, `LI-0224`, `LI-0225`, `LI-0226`, `LI-0227`, `LI-0228`, `LI-0229`, `LI-0230`
- **Purpose:** Verify deterministic Tier 0 ($0 AI, SHA-256 manifest) & Tier 1 SharedBundleCache assembly, zero-PII validator, Tier 2/3 disabled status, unseen MCQ key mismatch & unfiltered review bugs, live revalidation on quarantine/delete/version-update/cohort-change, SheetSummary personal_free step, and D20 list access.
- **Dependencies:** LI-P20
- **Related Study Plan Packages:** `SP-P20`
- **Direct Shared SP Item References:** `SP-0255`, `SP-0256`, `SP-0259`, `SP-0293`
- **Related Cross-System Scenarios:** `SC-06`, `SC-26`, `SC-39`
- **Required Test Environment:** PostgreSQL + seeded SharedBundleCache, MCQs, ReviewItems, SheetSummary, quarantine/delete fixtures
- **Required Synthetic Student Profiles:** student_active, student_other_cohort, student_expired
- **Required Feature Flags:** personal_bundle_deterministic=ON
- **Required AI Provider Access:** None (Tier 2/3 AI explicitly disabled)
- **Estimated Complexity:** `High`
- **Testing Requirements:** Tier 0 SHA-256 manifest; Tier 1 SharedBundleCache hit & zero-PII validator; Tier 2/3 disabled check; reproduce bundles.py:386 unseen key mismatch & :496 unfiltered review items; live revalidation on quarantine/delete/version-update/cohort-change; post-expiry D20 list; SheetSummary step; minute clamping.
- **Expected Outcomes:** Bundle integrity & live invalidation verified; both assembly bugs reproduced with DB evidence.
- **Completion Criteria:** All 16 items verified with bundle JSON & DB transitions.

| LI ID | Priority | Implementation Status | Capability | Shared SP Refs |
|---|---|---|---|---|
| `LI-0215` | `P0` | `IMPLEMENTED` | Tier 0 deterministic PersonalBundle assembly with $0 AI and immutable SHA-256 manifest | `SP-0255` |
| `LI-0216` | `P0` | `IMPLEMENTED` | Tier 1 SharedBundleCache hit increments hit_count and live-filters cohort & quarantine | `SP-0255` |
| `LI-0217` | `P0` | `IMPLEMENTED` | Tier 1 SharedBundleCache zero-PII validator rejects emails, phones, and PII keys while allowing UUIDs | `SP-0293` |
| `LI-0218` | `P1` | `DISABLED` | Tier 2 and Tier 3 AI-generated PersonalBundles remain explicitly disabled | — |
| `LI-0219` | `P1` | `IMPLEMENTED` | PersonalBundle assembly rejects unpublished concepts and disabled flag | — |
| `LI-0220` | `P1` | `IMPLEMENTED` | PersonalBundle distinguishes UNSEEN_MCQ from seen VERIFICATION_CHECK questions | — |
| `LI-0221` | `P1` | `PARTIALLY IMPLEMENTED` | Potential key-format mismatch in PersonalBundle unseen question detection | — |
| `LI-0222` | `P1` | `PARTIALLY IMPLEMENTED` | PersonalBundle attaches up to 2 user active ReviewItems without concept filtering | — |
| `LI-0223` | `P0` | `IMPLEMENTED` | Live quarantine detection on bundle read transitions status to INVALIDATED and strips item | `SP-0256` |
| `LI-0224` | `P0` | `IMPLEMENTED` | Live source deletion/unpublish detection transitions bundle to INVALIDATED | `SP-0256` |
| `LI-0225` | `P1` | `IMPLEMENTED` | Live source version update detection transitions ACTIVE bundle to STALE | `SP-0256` |
| `LI-0226` | `P0` | `IMPLEMENTED` | Live cohort change revalidation locks cross-cohort bundle items | `SP-0256` |
| `LI-0227` | `P1` | `IMPLEMENTED` | PersonalBundle list endpoint preserves post-expiry metadata access (capped at 30) | `SP-0259` |
| `LI-0228` | `P0` | `IMPLEMENTED` | PersonalBundle detail enforces strict owner isolation (HTTP 404 for other users) | — |
| `LI-0229` | `P1` | `IMPLEMENTED` | PersonalBundle includes student's own SheetSummary as personal_free unlocked step | — |
| `LI-0230` | `P3` | `IMPLEMENTED` | PersonalBundle estimated_minutes clamped to [5, 90] total and [2, 30] per Tier 1 item | — |

### Phase 5: Examination Readiness & Study Plan 3.0 Integration — المرحلة 5: الجاهزية للامتحان وتكامل خطة الدراسة 3.0

#### `LI-P22` — Examination Readiness, Study Plan V3 Mastery & Workload Estimators (الجاهزية للامتحان ومحرك الإتقان الموازي (V3) وحسابات عبء العمل وسرعة التعلّم)

- **Permanent Package ID:** `LI-P22`
- **Title:** Examination Readiness, Study Plan V3 Mastery & Workload Estimators / الجاهزية للامتحان ومحرك الإتقان الموازي (V3) وحسابات عبء العمل وسرعة التعلّم
- **Total Item Count:** `18` (`P0`: 4 · `IMPLEMENTED`: 15 · `PARTIALLY IMPLEMENTED`: 2 · `NOT IMPLEMENTED`: 1 · `DISABLED`: 0 · `EXPERIMENTAL`: 0 · `LEGACY`: 0)
- **Included LI Checklist IDs:** `LI-0132`, `LI-0160`, `LI-0245`, `LI-0246`, `LI-0247`, `LI-0248`, `LI-0249`, `LI-0250`, `LI-0251`, `LI-0252`, `LI-0253`, `LI-0254`, `LI-0255`, `LI-0256`, `LI-0268`, `LI-0269`, `LI-0270`, `LI-0445`
- **Purpose:** Verify Study Plan V3 readiness formula (0.35/0.40/0.15/0.10), metric separation, <10 insufficient guard, risk/level bands, calibration disclaimer, Bayesian workload shrinkage with N>=20 k-anonymity, exam-tomorrow urgency=1.0, multi-plan contention, and divergence from beta_v1.
- **Dependencies:** LI-P13, LI-P17
- **Related Study Plan Packages:** `SP-P06`, `SP-P09`, `SP-P17`, `SP-P21`
- **Direct Shared SP Item References:** `SP-0203`, `SP-0218`, `SP-0260`, `SP-0261`, `SP-0265`, `SP-0284`
- **Related Cross-System Scenarios:** `SC-12`, `SC-13`
- **Required Test Environment:** PostgreSQL + active StudyPlan V3 (<10 and >=10 answers) + 20 synthetic cohort users (N=19 vs N=20)
- **Required Synthetic Student Profiles:** student_exam_tomorrow, student_multi_plan, 20 cohort users
- **Required Feature Flags:** STUDY_PLAN_V3_ENABLED=ON, smart_recovery_v1=ON
- **Required AI Provider Access:** Mocked Cloudflare Study Plan AI for 48h report
- **Estimated Complexity:** `High`
- **Testing Requirements:** Verify V3 readiness formula, metric separation, <10 insufficient guard, risk/level bands, disclaimer, Bayesian workload shrinkage + N>=20 k-anonymity, exam-tomorrow urgency=1.0, multi-plan contention, and beta_v1 vs mastery_v3 divergence.
- **Expected Outcomes:** Complete mathematical verification of readiness & V3 parallel mastery/workload engines with clear divergence report.
- **Completion Criteria:** All 18 items verified with side-by-side numeric tables.

| LI ID | Priority | Implementation Status | Capability | Shared SP Refs |
|---|---|---|---|---|
| `LI-0132` | `P1` | `PARTIALLY IMPLEMENTED` | Parallel Study Plan 3.0 Bayesian mastery engine diverges from Intelligence beta_v1 | `SP-0218`, `SP-0260` |
| `LI-0160` | `P2` | `IMPLEMENTED` | Study Plan V3 mastery_v3 uses independent 30-day decay half-life | `SP-0260` |
| `LI-0245` | `P0` | `IMPLEMENTED` | Study Plan V3 composite Examination Readiness formula (0.35/0.40/0.15/0.10) | `SP-0260` |
| `LI-0246` | `P0` | `IMPLEMENTED` | Strict separation of Verified Coverage, Task Completion, Bayesian Mastery, and Declared External Study | `SP-0260` |
| `LI-0247` | `P0` | `IMPLEMENTED` | Insufficient evidence (<10 graded answers) returns mastery_score=None and calibration disclaimer | `SP-0260` |
| `LI-0248` | `P1` | `IMPLEMENTED` | Schedule risk classification (on_track >=1.05, tight >=0.90, at_risk >=0.70, critical <0.70) | — |
| `LI-0249` | `P2` | `IMPLEMENTED` | Student level bands (<55 weak, <72 average, <86 good, >=86 excellent) in Study Plan V3 | — |
| `LI-0250` | `P1` | `NOT IMPLEMENTED` | No unified concept-graph Examination Readiness score endpoint in apps/intelligence | — |
| `LI-0251` | `P1` | `IMPLEMENTED` | Explicit bilingual calibration notice disclaims clinical or exam-score prediction | — |
| `LI-0252` | `P1` | `IMPLEMENTED` | 48-hour Study Plan readiness explanation report with AI-Assisted vs Deterministic Fallback badge | `SP-0261`, `SP-0265` |
| `LI-0253` | `P0` | `IMPLEMENTED` | Exam proximity tomorrow (<=3 days) maximizes DecisionEngine exam_urgency=1.0 | — |
| `LI-0254` | `P1` | `IMPLEMENTED` | Multi-plan deadline contention picks nearest upcoming scoped deadline for a concept | `SP-0203` |
| `LI-0255` | `P2` | `IMPLEMENTED` | Past-deadline StudyPlan excluded from exam urgency and rejected for new plan patches | — |
| `LI-0256` | `P1` | `IMPLEMENTED` | PlanWizardModal non-mutating feasibility preview predicts rescue risk before creating plan | — |
| `LI-0268` | `P1` | `PARTIALLY IMPLEMENTED` | Study Plan V3 independent mastery engine (mastery_v3.py) vs Intelligence LearnerConceptState | `SP-0260` |
| `LI-0269` | `P1` | `IMPLEMENTED` | Study Plan V3 Bayesian learning-speed and workload shrinkage estimator (workload_v3.py) | — |
| `LI-0270` | `P1` | `IMPLEMENTED` | Study Plan V3 Exam Readiness formula (0.35/0.40/0.15/0.10 weights & risk bands) | `SP-0260` |
| `LI-0445` | `P2` | `IMPLEMENTED` | Cohort k-anonymity threshold (N>=20) in Study Plan V3 workload speed estimation | `SP-0284` |

#### `LI-P23` — Study Plan V3 Integration — 12h Rebalancing, PlanPatchProposal & Rollback (تكامل خطة الدراسة 3.0 — سياسة الـ 12 ساعة ومقترحات التعديل (PlanPatchProposal) والتراجع الآمن)

- **Permanent Package ID:** `LI-P23`
- **Title:** Study Plan V3 Integration — 12h Rebalancing, PlanPatchProposal & Rollback / تكامل خطة الدراسة 3.0 — سياسة الـ 12 ساعة ومقترحات التعديل (PlanPatchProposal) والتراجع الآمن
- **Total Item Count:** `18` (`P0`: 10 · `IMPLEMENTED`: 16 · `PARTIALLY IMPLEMENTED`: 2 · `NOT IMPLEMENTED`: 0 · `DISABLED`: 0 · `EXPERIMENTAL`: 0 · `LEGACY`: 0)
- **Included LI Checklist IDs:** `LI-0257`, `LI-0258`, `LI-0259`, `LI-0260`, `LI-0261`, `LI-0262`, `LI-0263`, `LI-0264`, `LI-0265`, `LI-0266`, `LI-0267`, `LI-0271`, `LI-0272`, `LI-0273`, `LI-0276`, `LI-0277`, `LI-0278`, `LI-0470`
- **Purpose:** Verify approved 12-hour automatic rebalancing preservation, PlanPatchProposal creation/apply/revision-conflict/rollback lifecycle, completed-task immutability, daily capacity preservation, concurrent double-submit protection, and V3 progress emission gap.
- **Dependencies:** LI-P19, LI-P22
- **Related Study Plan Packages:** `SP-P08`, `SP-P13`, `SP-P16`, `SP-P17`, `SP-P19`
- **Direct Shared SP Item References:** `SP-0183`, `SP-0184`, `SP-0185`, `SP-0186`, `SP-0199`, `SP-0203`, `SP-0232`, `SP-0235`, `SP-0236`, `SP-0249`, `SP-0261`, `SP-0315`
- **Related Cross-System Scenarios:** `SC-12`, `SC-25`, `SC-27`, `SC-28`
- **Required Test Environment:** PostgreSQL + active StudyPlan V3 with completed tasks & daily_minutes cap + concurrent patch threads
- **Required Synthetic Student Profiles:** student_active, student_multi_plan, student_low_budget (30m)
- **Required Feature Flags:** STUDY_PLAN_V3_ENABLED=ON, smart_recovery_v1=ON
- **Required AI Provider Access:** Mocked Cloudflare for 48h study_plan_ai_tick
- **Estimated Complexity:** `High`
- **Testing Requirements:** Verify AUTO_REPLAN_INTERVAL_HOURS=12; PlanPatchProposal propose -> diff -> explicit apply -> 409 revision conflict -> rollback undo; completed-task immutability; daily_minutes guard; expiry; concurrent double-submit; PlanWizard -> urgency; StudyPlanSettings -> revision bump.
- **Expected Outcomes:** Zero silent plan mutation, preserved 12h rebalancing, intact completed tasks, clean undo.
- **Completion Criteria:** All 18 items verified with pre/post StudyPlanTask DB checksums.

| LI ID | Priority | Implementation Status | Capability | Shared SP Refs |
|---|---|---|---|---|
| `LI-0257` | `P0` | `IMPLEMENTED` | 12-hour automatic rebalancing policy preservation (AUTO_REPLAN_INTERVAL_HOURS=12) | `SP-0183`, `SP-0184`, `SP-0185`, `SP-0186` |
| `LI-0258` | `P0` | `IMPLEMENTED` | PlanPatchProposal creation from Intelligence intervention (propose_remediation_patch) | `SP-0232`, `SP-0235` |
| `LI-0259` | `P0` | `IMPLEMENTED` | PlanPatchProposal listing with ownership isolation | — |
| `LI-0260` | `P0` | `IMPLEMENTED` | Explicit student confirmation to apply PlanPatchProposal | `SP-0232`, `SP-0236` |
| `LI-0261` | `P0` | `IMPLEMENTED` | PlanPatchProposal revision-conflict guard (optimistic locking) | `SP-0232` |
| `LI-0262` | `P0` | `IMPLEMENTED` | PlanPatchProposal rollback / undo to pre-patch state | `SP-0232` |
| `LI-0263` | `P0` | `IMPLEMENTED` | Completed-task immutability during PlanPatchProposal apply and rollback | `SP-0186`, `SP-0232` |
| `LI-0264` | `P0` | `IMPLEMENTED` | Daily study-capacity preservation during remediation patch insertion | `SP-0199`, `SP-0232` |
| `LI-0265` | `P1` | `IMPLEMENTED` | PlanPatchProposal expiration enforcement | — |
| `LI-0266` | `P1` | `IMPLEMENTED` | Multiple active Study Plans handling in Intelligence exam urgency & patch targeting | `SP-0199`, `SP-0203` |
| `LI-0267` | `P0` | `PARTIALLY IMPLEMENTED` | Study Plan V3 task completion emits plan_task_completed event (v2/legacy toggle path) | — |
| `LI-0271` | `P1` | `PARTIALLY IMPLEMENTED` | Study Plan V3 task priority injection from Intelligence decisions | — |
| `LI-0272` | `P1` | `IMPLEMENTED` | Study Plan V3 ContextualIntelligenceStrip mount and cross-surface sync | `SP-0249` |
| `LI-0273` | `P1` | `IMPLEMENTED` | Study Plan V3 PlanWizardModal exam date feeding Intelligence urgency | — |
| `LI-0276` | `P2` | `IMPLEMENTED` | Study Plan V3 daily_minutes <= 35m sets DecisionEngine limited_time constraint | — |
| `LI-0277` | `P2` | `IMPLEMENTED` | Study Plan V3 AI background analysis tick (48h cadence, study_plan_ai_tick) | `SP-0261`, `SP-0315` |
| `LI-0278` | `P1` | `IMPLEMENTED` | Study Plan V3 settings controls (StudyPlanSettings.jsx) for auto-rebalance and capacity | — |
| `LI-0470` | `P0` | `IMPLEMENTED` | Concurrent student actions on same Intervention / Bundle / PlanPatch | — |

### Phase 6: Starmo & Starsea, Proactive Intelligence & Starmo Living 3.0 — المرحلة 6: ستارمو وستارسي والذكاء الاستباقي والحركة الحية 3.0

#### `LI-P24` — Starmo & Starsea Core — Context Packet, Deterministic Chat, 8 Actions & Undo (نواة ستارمو وستارسي — حزمة السياق (<=800) والمحادثة الحتمية والإجراءات الـ 8 والتراجع)

- **Permanent Package ID:** `LI-P24`
- **Title:** Starmo & Starsea Core — Context Packet, Deterministic Chat, 8 Actions & Undo / نواة ستارمو وستارسي — حزمة السياق (<=800) والمحادثة الحتمية والإجراءات الـ 8 والتراجع
- **Total Item Count:** `14` (`P0`: 6 · `IMPLEMENTED`: 14 · `PARTIALLY IMPLEMENTED`: 0 · `NOT IMPLEMENTED`: 0 · `DISABLED`: 0 · `EXPERIMENTAL`: 0 · `LEGACY`: 0)
- **Included LI Checklist IDs:** `LI-0279`, `LI-0280`, `LI-0281`, `LI-0282`, `LI-0283`, `LI-0285`, `LI-0286`, `LI-0288`, `LI-0291`, `LI-0293`, `LI-0297`, `LI-0298`, `LI-0299`, `LI-0300`
- **Purpose:** Verify bounded <=800-token context packet, deterministic baseline Starmo chat with optional AI enhancement/fallback, 8 allowlisted typed actions, plan-mutation confirmation gate, undo_plan_patch, authorized sheet grounding, bilingual replies, and paused-memory handling.
- **Dependencies:** LI-P20, LI-P23
- **Related Study Plan Packages:** `SP-P20`
- **Direct Shared SP Item References:** `SP-0239`, `SP-0240`, `SP-0241`, `SP-0242`
- **Related Cross-System Scenarios:** `SC-10`, `SC-30`
- **Required Test Environment:** PostgreSQL + Focus Workspace + outbound AI blocked for deterministic baseline
- **Required Synthetic Student Profiles:** student_active, student_paused, student_other_cohort
- **Required Feature Flags:** smart_recovery_v1=ON; google_ai_starmo=OFF & ON (mocked)
- **Required AI Provider Access:** Mocked Google AI (deterministic $0 baseline verified first)
- **Estimated Complexity:** `High`
- **Testing Requirements:** <=800 token context cap with 50+ concepts; deterministic baseline + AI fallback; 8 allowlisted typed actions + unknown 400; confirmation gate; undo_plan_patch; authorized sheet grounding; malformed payload 400; AR/EN replies; paused-memory response.
- **Expected Outcomes:** Safe, grounded, deterministic Starmo/Starsea interaction with zero unauthorized actions or sheet leaks.
- **Completion Criteria:** All 14 items verified with token counts, action tests, and bilingual captures.

| LI ID | Priority | Implementation Status | Capability | Shared SP Refs |
|---|---|---|---|---|
| `LI-0279` | `P0` | `IMPLEMENTED` | Starmo/Starsea bounded <=800-token deterministic context packet builder | `SP-0241` |
| `LI-0280` | `P0` | `IMPLEMENTED` | Starmo/Starsea unified message endpoint (deterministic baseline + optional Google AI enhancement) | — |
| `LI-0281` | `P0` | `IMPLEMENTED` | Starmo/Starsea 8 allowlisted typed actions enforcement | `SP-0242` |
| `LI-0282` | `P0` | `IMPLEMENTED` | Starmo/Starsea confirmation gate before plan-mutating actions | `SP-0239`, `SP-0242` |
| `LI-0283` | `P1` | `IMPLEMENTED` | Starmo/Starsea undo_plan_patch action execution | `SP-0242` |
| `LI-0285` | `P0` | `IMPLEMENTED` | Starmo/Starsea sheet-specific conversation & authorized sheet grounding | — |
| `LI-0286` | `P1` | `IMPLEMENTED` | Starmo/Starsea page explanations and content summarization | — |
| `LI-0288` | `P1` | `IMPLEMENTED` | Starmo/Starsea general conversation & non-sheet study guidance | — |
| `LI-0291` | `P1` | `IMPLEMENTED` | Starmo/Starsea daily AI usage limits enforcement (20/day Google AI; 5/day StudyPlan V3 Assistant) | `SP-0240` |
| `LI-0293` | `P1` | `IMPLEMENTED` | Starmo/Starsea error handling on malformed payloads, missing targets, and timeouts | — |
| `LI-0297` | `P1` | `IMPLEMENTED` | Starmo/Starsea recommendation explanation (why this recommendation?) | — |
| `LI-0298` | `P0` | `IMPLEMENTED` | Starmo/Starsea recovery suggestion & one-click PersonalBundle launch | — |
| `LI-0299` | `P2` | `IMPLEMENTED` | Starmo/Starsea Arabic RTL & English LTR bilingual response rendering | — |
| `LI-0300` | `P1` | `IMPLEMENTED` | Starmo/Starsea privacy-paused student graceful response | — |

#### `LI-P25` — Unified Starmo/Starsea Experience, Study Plan Assistant & Persona Parity (تجربة ستارمو وستارسي الموحّدة ومساعد خطة الدراسة وتطابق الشخصية)

- **Permanent Package ID:** `LI-P25`
- **Title:** Unified Starmo/Starsea Experience, Study Plan Assistant & Persona Parity / تجربة ستارمو وستارسي الموحّدة ومساعد خطة الدراسة وتطابق الشخصية
- **Total Item Count:** `10` (`P0`: 0 · `IMPLEMENTED`: 2 · `PARTIALLY IMPLEMENTED`: 8 · `NOT IMPLEMENTED`: 0 · `DISABLED`: 0 · `EXPERIMENTAL`: 0 · `LEGACY`: 0)
- **Included LI Checklist IDs:** `LI-0274`, `LI-0275`, `LI-0284`, `LI-0287`, `LI-0289`, `LI-0290`, `LI-0294`, `LI-0295`, `LI-0296`, `LI-0489`
- **Purpose:** Audit unified Starmo/Starsea policy across Focus Workspace and Study Plan V3: separate Focus 'Smart Guidance' modal discrepancy, StudyPlanV3/AssistantDrawer hardcoded 'boy' bug, conversation history split, Companion Cards, and 10 unwired api/intelligence.js methods.
- **Dependencies:** LI-P24
- **Related Study Plan Packages:** `SP-P20`, `SP-P22`
- **Direct Shared SP Item References:** `SP-0237`, `SP-0238`, `SP-0239`, `SP-0240`, `SP-0243`, `SP-0244`, `SP-0272`, `SP-0337`
- **Related Cross-System Scenarios:** `SC-10`, `SC-43`
- **Required Test Environment:** Browser (Focus Workspace + StudyPlanV3 + Profile) + API inspection
- **Required Synthetic Student Profiles:** student_active (Starsea/girl), student_fresh (Starmo/boy)
- **Required Feature Flags:** smart_recovery_v1=ON, STUDY_PLAN_V3_ENABLED=ON
- **Required AI Provider Access:** Mocked Cloudflare (AssistantDrawer) + Mocked Google AI
- **Estimated Complexity:** `Medium`
- **Testing Requirements:** Audit Focus StudyCompanion Settings->'Smart Guidance' modal; verify StudyPlanV3/AssistantDrawer hardcoded 'boy' bug for Starsea; verify conversation persistence split; audit Companion Cards; verify 10 unwired api/intelligence.js methods.
- **Expected Outcomes:** Exact owner-actionable evidence of every UX/persona/architecture split between Focus and Study Plan V3.
- **Completion Criteria:** All 10 items verified with screenshots and network traces.

| LI ID | Priority | Implementation Status | Capability | Shared SP Refs |
|---|---|---|---|---|
| `LI-0274` | `P1` | `IMPLEMENTED` | Study Plan V3 AssistantDrawer unified chat & action execution | `SP-0237`, `SP-0238`, `SP-0239`, `SP-0240`, `SP-0337` |
| `LI-0275` | `P2` | `PARTIALLY IMPLEMENTED` | Study Plan V3 AssistantDrawer & StudyPlanV3 companion persona bug (hardcoded boy/Starmo) | `SP-0237`, `SP-0243` |
| `LI-0284` | `P1` | `PARTIALLY IMPLEMENTED` | Unified Starmo experience check — Focus Workspace still exposes separate Smart Guidance dialog | `SP-0244` |
| `LI-0287` | `P1` | `PARTIALLY IMPLEMENTED` | Starmo/Starsea question generation from authorized sheet | — |
| `LI-0289` | `P1` | `PARTIALLY IMPLEMENTED` | Starmo/Starsea conversation history persistence & isolation | — |
| `LI-0290` | `P2` | `IMPLEMENTED` | Starmo/Starsea Starsea persona selection & preference persistence (useCompanionPreferences) | `SP-0243`, `SP-0272` |
| `LI-0294` | `P1` | `PARTIALLY IMPLEMENTED` | Starmo/Starsea shared architecture verification across Focus Workspace and Study Plan V3 | `SP-0244` |
| `LI-0295` | `P1` | `PARTIALLY IMPLEMENTED` | Starmo/Starsea explain-mistake endpoint (AI + deterministic fallback) | — |
| `LI-0296` | `P2` | `PARTIALLY IMPLEMENTED` | Starmo/Starsea Companion Cards retrieval & import integration | — |
| `LI-0489` | `P1` | `PARTIALLY IMPLEMENTED` | Unwired frontend API client methods inventory (3 student AI + 7 admin/P2 methods in api/intelligence.js) | — |

#### `LI-P26` — Proactive Intelligence — Autonomy Modes, Quiet Hours, Caps & Concurrency (الذكاء الاستباقي — أوضاع الاستقلالية وساعات الهدوء والحدود اليومية والتزامن)

- **Permanent Package ID:** `LI-P26`
- **Title:** Proactive Intelligence — Autonomy Modes, Quiet Hours, Caps & Concurrency / الذكاء الاستباقي — أوضاع الاستقلالية وساعات الهدوء والحدود اليومية والتزامن
- **Total Item Count:** `14` (`P0`: 5 · `IMPLEMENTED`: 11 · `PARTIALLY IMPLEMENTED`: 3 · `NOT IMPLEMENTED`: 0 · `DISABLED`: 0 · `EXPERIMENTAL`: 0 · `LEGACY`: 0)
- **Included LI Checklist IDs:** `LI-0301`, `LI-0302`, `LI-0303`, `LI-0304`, `LI-0305`, `LI-0306`, `LI-0307`, `LI-0308`, `LI-0309`, `LI-0310`, `LI-0311`, `LI-0312`, `LI-0313`, `LI-0314`
- **Purpose:** Verify quiet/balanced/proactive autonomy modes, StudyReminder quiet hours (incl. midnight wrap), distraction-free surface suppression, atomic Tripoli per-day cap under concurrency, Tripoli midnight rollover, same-day duplicate nudge & snooze traps, and eligible-only filtering.
- **Dependencies:** LI-P19, LI-P24
- **Related Study Plan Packages:** `SP-P20`, `SP-P21`
- **Direct Shared SP Item References:** `SP-0241`, `SP-0245`, `SP-0266`, `SP-0270`
- **Related Cross-System Scenarios:** `SC-07`, `SC-08`, `SC-09`, `SC-21`, `SC-22`
- **Required Test Environment:** PostgreSQL (mandatory for atomic row lock) + frozen Tripoli clock (23:55 / 00:05) + 5 concurrent threads
- **Required Synthetic Student Profiles:** student_quiet, student_balanced, student_proactive
- **Required Feature Flags:** smart_recovery_v1=ON, starmo_proactive=ON (and OFF fallback test)
- **Required AI Provider Access:** None ($0 AI)
- **Estimated Complexity:** `High`
- **Testing Requirements:** Verify quiet(0,1.01), balanced(2,0.72), proactive(4,0.45 -> balanced fallback); quiet hours incl. midnight wrap; 4 distraction-free surfaces + DB LockInSession check gap; 5-thread concurrent cap; reproduce same-day duplicate intervention_id & snooze trap; Tripoli midnight rollover.
- **Expected Outcomes:** Zero intrusive nudges during exams/quiet hours; exact concurrency cap proven; same-day dedup & snooze gaps recorded.
- **Completion Criteria:** All 14 items verified on PostgreSQL with frozen-clock & concurrency logs.

| LI ID | Priority | Implementation Status | Capability | Shared SP Refs |
|---|---|---|---|---|
| `LI-0301` | `P0` | `IMPLEMENTED` | Quiet guidance mode (0 daily nudges, threshold 1.01) | `SP-0241` |
| `LI-0302` | `P0` | `IMPLEMENTED` | Balanced guidance mode (max 2/day, min priority 0.72) | `SP-0241` |
| `LI-0303` | `P1` | `IMPLEMENTED` | Proactive guidance mode (max 4/day, min priority 0.45) gated by starmo_proactive flag | `SP-0241`, `SP-0245` |
| `LI-0304` | `P1` | `IMPLEMENTED` | StudyReminder quiet-hours suppression in Africa/Tripoli local time | `SP-0241`, `SP-0266`, `SP-0270` |
| `LI-0305` | `P0` | `IMPLEMENTED` | Distraction-free surface suppression (quiz, video, exam, focus_lockin) | `SP-0241` |
| `LI-0306` | `P1` | `PARTIALLY IMPLEMENTED` | Active Lock-in Mode server-side check during nudge evaluation | — |
| `LI-0307` | `P0` | `IMPLEMENTED` | Atomic per-day Tripoli delivery cap concurrency protection | — |
| `LI-0308` | `P1` | `PARTIALLY IMPLEMENTED` | Same-day duplicate nudge delivery prevention for identical intervention_id | — |
| `LI-0309` | `P2` | `IMPLEMENTED` | Africa/Tripoli midnight rollover resets daily nudge budget | — |
| `LI-0310` | `P0` | `PARTIALLY IMPLEMENTED` | Snoozed recommendation resurfacing gap (SNOOZED never flips back to PROPOSED) | — |
| `LI-0311` | `P1` | `IMPLEMENTED` | 48-hour dismissal cooldown prevents immediate re-nudging of dismissed concept | — |
| `LI-0312` | `P2` | `IMPLEMENTED` | Multi-device cross-tab synchronization of recommendation actions (lockin:intelligence-sync) | — |
| `LI-0313` | `P2` | `IMPLEMENTED` | Proactive delivery tracking & engagement analytics (StarmoNudgeDelivery) | — |
| `LI-0314` | `P1` | `IMPLEMENTED` | Eligible-only filtering prevents nudging expired, completed, or quarantined interventions | — |

#### `LI-P27` — Starmo Living 3.0 Character Engine, Safe Anchoring & Staging Lab Isolation (محرك الشخصية الحية Starmo Living 3.0 والتموضع الآمن وعزل مختبر التجارب)

- **Permanent Package ID:** `LI-P27`
- **Title:** Starmo Living 3.0 Character Engine, Safe Anchoring & Staging Lab Isolation / محرك الشخصية الحية Starmo Living 3.0 والتموضع الآمن وعزل مختبر التجارب
- **Total Item Count:** `16` (`P0`: 0 · `IMPLEMENTED`: 12 · `PARTIALLY IMPLEMENTED`: 2 · `NOT IMPLEMENTED`: 1 · `DISABLED`: 0 · `EXPERIMENTAL`: 1 · `LEGACY`: 0)
- **Included LI Checklist IDs:** `LI-0315`, `LI-0316`, `LI-0317`, `LI-0318`, `LI-0319`, `LI-0320`, `LI-0321`, `LI-0322`, `LI-0323`, `LI-0324`, `LI-0325`, `LI-0326`, `LI-0327`, `LI-0328`, `LI-0329`, `LI-0330`
- **Purpose:** Verify Starmo Living 3.0 character state machine, motion/expression engines, pointer/touch non-blocking hit areas, safe viewport anchoring (LTR & RTL), prefers-reduced-motion, Lock-in calm mode, unmount cleanup, /starmo-lab 100% simulation isolation, and unwired STARMO_LIVING_MOTION_V2 Active Study hooks.
- **Dependencies:** LI-P24
- **Related Study Plan Packages:** `SP-P20`, `SP-P25`
- **Direct Shared SP Item References:** `SP-0247`, `SP-0248`, `SP-0316`
- **Related Cross-System Scenarios:** `SC-42`
- **Required Test Environment:** Browser (Desktop 1440px, iPad 1024/768px, Mobile 390px) + Focus Workspace + /starmo-lab
- **Required Synthetic Student Profiles:** student_active (Starmo & Starsea)
- **Required Feature Flags:** smart_recovery_v1=ON
- **Required AI Provider Access:** None ($0 AI)
- **Estimated Complexity:** `Medium`
- **Testing Requirements:** Verify 8 living states, motion physics, expressions, pointer/touch hit areas, viewport collision clamping (LTR & RTL), idle->sit->sleep->wake, chat thinking/talking/error reset, celebration scope, prefers-reduced-motion, Lock-in calm mode, unmount RAF cleanup; verify /starmo-lab 0 backend calls.
- **Expected Outcomes:** Smooth non-distracting companion physics & clear distinction between live integration and simulated /starmo-lab.
- **Completion Criteria:** All 16 items verified with browser state logs and multi-viewport captures.

| LI ID | Priority | Implementation Status | Capability | Shared SP Refs |
|---|---|---|---|---|
| `LI-0315` | `P1` | `IMPLEMENTED` | Living Companion character state machine (idle, walking, sitting, sleeping, waking, thinking, talking, celebrating) | `SP-0247`, `SP-0316` |
| `LI-0316` | `P2` | `IMPLEMENTED` | Motion engine & refined companion motion physics | — |
| `LI-0317` | `P2` | `IMPLEMENTED` | Expression engine (eye tracking, blink, mood facial expressions) | — |
| `LI-0318` | `P1` | `IMPLEMENTED` | Pointer & touch interaction (hover, tap, drag/nudge response) | `SP-0248` |
| `LI-0319` | `P1` | `IMPLEMENTED` | Safe anchoring & viewport collision avoidance (PDF content & toolbars) | — |
| `LI-0320` | `P2` | `IMPLEMENTED` | Idle-to-sit-to-sleep progression & wake interruption handling | — |
| `LI-0321` | `P1` | `IMPLEMENTED` | Thinking & talking states synced to CompanionAiChat lifecycle | — |
| `LI-0322` | `P2` | `PARTIALLY IMPLEMENTED` | Celebration state trigger behavior | — |
| `LI-0323` | `P1` | `IMPLEMENTED` | prefers-reduced-motion accessibility compliance in Starmo Living 3.0 | — |
| `LI-0324` | `P2` | `EXPERIMENTAL` | Starmo Living Lab (/starmo-lab) strictly isolated as Staging simulation sandbox | `SP-0247` |
| `LI-0325` | `P3` | `NOT IMPLEMENTED` | STARMO_LIVING_MOTION_V2 extra Active Study motions (unwired gap) | — |
| `LI-0326` | `P2` | `PARTIALLY IMPLEMENTED` | Integration with live Intelligence recommendations badge/indicator | — |
| `LI-0327` | `P3` | `IMPLEMENTED` | Original vs Living Companion mode toggle / fallback (originalCompanion.js) | — |
| `LI-0328` | `P1` | `IMPLEMENTED` | Companion behavior during Focus Lock-in Mode (calm / non-distracting) | — |
| `LI-0329` | `P2` | `IMPLEMENTED` | Companion RTL mirroring and orientation | — |
| `LI-0330` | `P2` | `IMPLEMENTED` | Companion unmount & memory-leak cleanup on route navigation | — |

### Phase 7: Unified AI Gateway, Provider Routing & AI Safety — المرحلة 7: بوابة الذكاء الاصطناعي الموحّدة والتوجيه والسلامة التعليمية

#### `LI-P28` — Unified AI Gateway — Model Registry, Free-Tier Compliance, Quotas & Cache (بوابة الذكاء الاصطناعي الموحّدة — سجل النماذج وحظر الطلاب المجاني والحصص والكاش)

- **Permanent Package ID:** `LI-P28`
- **Title:** Unified AI Gateway — Model Registry, Free-Tier Compliance, Quotas & Cache / بوابة الذكاء الاصطناعي الموحّدة — سجل النماذج وحظر الطلاب المجاني والحصص والكاش
- **Total Item Count:** `12` (`P0`: 6 · `IMPLEMENTED`: 11 · `PARTIALLY IMPLEMENTED`: 0 · `NOT IMPLEMENTED`: 0 · `DISABLED`: 1 · `EXPERIMENTAL`: 0 · `LEGACY`: 0)
- **Included LI Checklist IDs:** `LI-0331`, `LI-0332`, `LI-0333`, `LI-0334`, `LI-0339`, `LI-0340`, `LI-0341`, `LI-0342`, `LI-0346`, `LI-0351`, `LI-0353`, `LI-0354`
- **Purpose:** Verify 12 seeded AI models, GOOGLE_AI_STUDENT_APPROVED=False hard block, x-goog-api-key header-only auth, model discovery/update/probe, 5-window AIQuotaLedger with 15% reserve, SHA-256 AIResponseCache TTL, JSON parsing, artifact ownership, audit logging, and 100% deterministic core with AI OFF.
- **Dependencies:** LI-P01, LI-P03
- **Related Study Plan Packages:** `SP-P18`, `SP-P23`
- **Direct Shared SP Item References:** `SP-0222`, `SP-0225`, `SP-0226`, `SP-0227`, `SP-0228`, `SP-0289`
- **Related Cross-System Scenarios:** `SC-32`, `SC-33`
- **Required Test Environment:** PostgreSQL + mocked Google AI HTTP transport (0 paid live calls unless explicitly authorized)
- **Required Synthetic Student Profiles:** student_active, admin_qa
- **Required Feature Flags:** google_ai_gateway=ON + sub-flags (and all OFF for deterministic test)
- **Required AI Provider Access:** Mocked HTTP transport (optional authorized staging probe for LI-0334/LI-0354)
- **Estimated Complexity:** `High`
- **Testing Requirements:** 12 seeded models; hard GOOGLE_AI_STUDENT_APPROVED=False block; x-goog-api-key header-only; ListModels discovery; 5-window AIQuotaLedger; SHA-256 AIResponseCache; JSON parser; artifact owner delete; audit log; 100% deterministic core with AI OFF.
- **Expected Outcomes:** Zero accidental student free-tier leak, accurate multi-window quota enforcement, 100% offline-of-AI core lifecycle.
- **Completion Criteria:** All 12 items verified with mocked transport captures and ledger assertions.

| LI ID | Priority | Implementation Status | Capability | Shared SP Refs |
|---|---|---|---|---|
| `LI-0331` | `P1` | `IMPLEMENTED` | AIModelRegistry 12 seeded models (11 Google AI Free Tier + 1 Cloudflare Written Gemma 4 26B) | `SP-0222`, `SP-0225` |
| `LI-0332` | `P0` | `DISABLED` | Google AI Free Tier hard student block (GOOGLE_AI_STUDENT_APPROVED=False) | `SP-0222` |
| `LI-0333` | `P0` | `IMPLEMENTED` | Google AI API key authentication via x-goog-api-key header (never URL query param) | — |
| `LI-0334` | `P1` | `IMPLEMENTED` | Model discovery via Google AI ListModels endpoint | `SP-0228`, `SP-0289` |
| `LI-0339` | `P0` | `IMPLEMENTED` | AIQuotaLedger multi-window enforcement (UTC RPM/TPM, Pacific RPD, shared pool, Tripoli user 20/day, 15% safety reserve) | `SP-0222` |
| `LI-0340` | `P1` | `IMPLEMENTED` | SHA-256 AIResponseCache deduplication and TTL (3600s default) | `SP-0226` |
| `LI-0341` | `P0` | `IMPLEMENTED` | Structured JSON response parsing & schema validation in Unified AI Gateway | — |
| `LI-0342` | `P0` | `IMPLEMENTED` | AI output ownership & student deletion of AIGeneratedArtifact | `SP-0227` |
| `LI-0346` | `P1` | `IMPLEMENTED` | AIGatewayAuditLog complete telemetry and cost/token accounting | — |
| `LI-0351` | `P0` | `IMPLEMENTED` | Deterministic vs Paid-AI boundary preservation across Core Intelligence | — |
| `LI-0353` | `P1` | `IMPLEMENTED` | Admin AI model enable/disable & priority weight update | — |
| `LI-0354` | `P1` | `IMPLEMENTED` | Admin AI model health probe endpoint | `SP-0289` |

#### `LI-P29` — AI Provider Routing, Failover, Circuit Breakers & Parallel AI Stacks (توجيه مزوّدي الذكاء الاصطناعي والتحويل التلقائي وقواطع الدائرة والمنصات الموازية)

- **Permanent Package ID:** `LI-P29`
- **Title:** AI Provider Routing, Failover, Circuit Breakers & Parallel AI Stacks / توجيه مزوّدي الذكاء الاصطناعي والتحويل التلقائي وقواطع الدائرة والمنصات الموازية
- **Total Item Count:** `15` (`P0`: 5 · `IMPLEMENTED`: 10 · `PARTIALLY IMPLEMENTED`: 4 · `NOT IMPLEMENTED`: 0 · `DISABLED`: 0 · `EXPERIMENTAL`: 1 · `LEGACY`: 0)
- **Included LI Checklist IDs:** `LI-0335`, `LI-0336`, `LI-0337`, `LI-0338`, `LI-0343`, `LI-0344`, `LI-0345`, `LI-0347`, `LI-0348`, `LI-0349`, `LI-0350`, `LI-0352`, `LI-0453`, `LI-0461`, `LI-0462`
- **Purpose:** Verify top-3 failover, circuit breaker (3 fails/429 -> 90s OPEN), 404 auto-deprecation, 128KB/25s/retry matrix, Decisions API fallback, hybrid smart search (0.75*cos+0.25*lex, 500 cap) & unwired indexer, Parallel AI Stacks #2–#5, compose/env config drift, and complete provider outage recovery.
- **Dependencies:** LI-P28
- **Related Study Plan Packages:** `SP-P15`, `SP-P18`, `SP-P21`
- **Direct Shared SP Item References:** `SP-0222`, `SP-0362`
- **Related Cross-System Scenarios:** `SC-18`, `SC-44`
- **Required Test Environment:** PostgreSQL + mocked Google AI & Cloudflare fault injection (503/504/429/404/timeout/bad JSON)
- **Required Synthetic Student Profiles:** student_active, admin_qa
- **Required Feature Flags:** google_ai_gateway=ON, google_ai_decisions=ON, google_ai_embeddings=ON; WRITTEN_EXAMS_ENABLED=True
- **Required AI Provider Access:** Mocked Google AI + Mocked Cloudflare Workers AI ($0 AI)
- **Estimated Complexity:** `High`
- **Testing Requirements:** Top-3 failover; circuit breaker; 404 deprecation; 128KB/25s/retry matrix; Decisions fallback; hybrid search & unwired index_content_embedding; Written 9000 neuron, StudyPlan 5-fail/120s, Explain 50/300, offline agy CLI; compose/env drift; total outage resilience.
- **Expected Outcomes:** Bulletproof failover & graceful deterministic degradation across all 5 AI stacks.
- **Completion Criteria:** All 15 items verified with fault-injection logs and config diffs.

| LI ID | Priority | Implementation Status | Capability | Shared SP Refs |
|---|---|---|---|---|
| `LI-0335` | `P0` | `IMPLEMENTED` | Capability-based model routing & top-3 automatic failover | — |
| `LI-0336` | `P0` | `IMPLEMENTED` | Circuit breaker state machine (OPEN at 3 failures or 429, 90s cooldown, quarantine probe) | `SP-0222` |
| `LI-0337` | `P1` | `IMPLEMENTED` | HTTP 404 model auto-deprecation | — |
| `LI-0338` | `P0` | `IMPLEMENTED` | Wire payload 128KB cap, 25s timeout, and strict retry matrix (1 retry on 503/504, 0 on 429/4xx/502) | — |
| `LI-0343` | `P1` | `PARTIALLY IMPLEMENTED` | Hybrid semantic + lexical Smart Search (0.75*cosine + 0.25*lexical, threshold >0.15, top 500) | — |
| `LI-0344` | `P1` | `PARTIALLY IMPLEMENTED` | ContentSemanticEmbedding indexing pipeline (index_content_embedding) | — |
| `LI-0345` | `P1` | `IMPLEMENTED` | Google AI Decisions API concept-mapping suggestions with deterministic fallback | — |
| `LI-0347` | `P1` | `IMPLEMENTED` | Parallel AI Stack #2 — Written Exam AI Grading (Cloudflare /ai/v1/chat/completions, 9000 neuron cap) | — |
| `LI-0348` | `P1` | `IMPLEMENTED` | Parallel AI Stack #3 — Study Plan V3 AI Gateway (Cloudflare /ai/run, 5/day assistant, 500/1000/2M caps, 5-fail/120s breaker) | `SP-0362` |
| `LI-0349` | `P2` | `IMPLEMENTED` | Parallel AI Stack #4 — Knowledge Explain AI Evaluation (Cloudflare /ai/run, 50/200/300 budgets) | — |
| `LI-0350` | `P3` | `EXPERIMENTAL` | Parallel AI Stack #5 — Local CLI AI scripts (sheet_translation_batch & generate_companion_cards via agy CLI) | — |
| `LI-0352` | `P1` | `PARTIALLY IMPLEMENTED` | Production compose & .env.example AI configuration completeness gap | — |
| `LI-0453` | `P2` | `PARTIALLY IMPLEMENTED` | Smart Search vector scan ceiling (top 500 embeddings in Python) | — |
| `LI-0461` | `P0` | `IMPLEMENTED` | AI provider complete outage (503/timeout/DNS failure) degrades cleanly to deterministic Intelligence | `SP-0222`, `SP-0362` |
| `LI-0462` | `P0` | `IMPLEMENTED` | Invalid / truncated / non-JSON AI provider response recovery | — |

#### `LI-P30` — AI Privacy Sanitization, Prompt Injection, Grounding & Educational Accuracy (تنظيف الخصوصية والحماية من حقن الأوامر والتأصيل المنهجي والدقة التعليمية للذكاء الاصطناعي)

- **Permanent Package ID:** `LI-P30`
- **Title:** AI Privacy Sanitization, Prompt Injection, Grounding & Educational Accuracy / تنظيف الخصوصية والحماية من حقن الأوامر والتأصيل المنهجي والدقة التعليمية للذكاء الاصطناعي
- **Total Item Count:** `18` (`P0`: 11 · `IMPLEMENTED`: 17 · `PARTIALLY IMPLEMENTED`: 1 · `NOT IMPLEMENTED`: 0 · `DISABLED`: 0 · `EXPERIMENTAL`: 0 · `LEGACY`: 0)
- **Included LI Checklist IDs:** `LI-0357`, `LI-0358`, `LI-0359`, `LI-0360`, `LI-0361`, `LI-0362`, `LI-0363`, `LI-0364`, `LI-0365`, `LI-0366`, `LI-0367`, `LI-0368`, `LI-0369`, `LI-0370`, `LI-0371`, `LI-0372`, `LI-0440`, `LI-0441`
- **Purpose:** Verify pre-transmission PII hard-blocking & regex redaction, EN/AR prompt-injection blocking, personal clinical medical-advice refusal, curriculum-authorized grounding, MCQ/Decisions/Explain rubric validators, admin artifact review, Written <0.80 uncertain escalation, XSS escaping, cache tenant isolation, and honest hallucination-boundary check.
- **Dependencies:** LI-P28
- **Related Study Plan Packages:** `SP-P18`, `SP-P20`, `SP-P23`
- **Direct Shared SP Item References:** `SP-0222`, `SP-0240`, `SP-0289`
- **Related Cross-System Scenarios:** `SC-30`, `SC-31`, `SC-32`, `SC-44`
- **Required Test Environment:** PostgreSQL + adversarial mocked AI suite (PII, EN/AR injection, clinical dosing, XSS, SAFETY empty, wrong medical fact, conf=0.72)
- **Required Synthetic Student Profiles:** student_active, student_other_cohort, admin_qa
- **Required Feature Flags:** google_ai_gateway=ON + sub-flags
- **Required AI Provider Access:** Mocked providers (adversarial test suite, $0 AI)
- **Estimated Complexity:** `High`
- **Testing Requirements:** Hard-block PII keys; regex redact email/UUID/phone/secrets; EN+AR prompt injection; clinical advice refusal vs academic allow; authorized-only sheet grounding; MCQ/Decisions/Explain validators; admin review; Written <0.80 uncertain; XSS escape; cache tenant isolation; audit zero-PII; verify no automated medical NLI fact-checker.
- **Expected Outcomes:** Zero PII/secret leakage, zero XSS, zero cross-student cache leak, transparent documentation of hallucination boundaries.
- **Completion Criteria:** All 18 items verified with adversarial test suite evidence.

| LI ID | Priority | Implementation Status | Capability | Shared SP Refs |
|---|---|---|---|---|
| `LI-0357` | `P0` | `IMPLEMENTED` | Free-tier PII key & restricted-field hard blocker (ai_privacy.py) | `SP-0222` |
| `LI-0358` | `P0` | `IMPLEMENTED` | Inline regex PII redaction (emails, UUIDs, phone numbers, secrets) | — |
| `LI-0359` | `P0` | `IMPLEMENTED` | Prompt injection pattern detection and blocking | `SP-0240` |
| `LI-0360` | `P0` | `IMPLEMENTED` | Clinical / patient-specific medical advice safety guard | — |
| `LI-0361` | `P0` | `IMPLEMENTED` | Authorized content grounding & zero cross-student context leakage | — |
| `LI-0362` | `P1` | `IMPLEMENTED` | Generated MCQ structural & duplicate-stem validation (_validate_generated_mcq) | — |
| `LI-0363` | `P1` | `IMPLEMENTED` | Source citation / reference preservation on AI-generated artifacts | — |
| `LI-0364` | `P1` | `IMPLEMENTED` | Admin human-in-the-loop review workflow for AIGeneratedArtifact (approve / reject / promote) | `SP-0289` |
| `LI-0365` | `P1` | `PARTIALLY IMPLEMENTED` | Hallucination & unsupported-answer automated verification status | — |
| `LI-0366` | `P0` | `IMPLEMENTED` | Written Exam AI grading confidence<0.80 uncertain escalation & human-override safety | — |
| `LI-0367` | `P2` | `IMPLEMENTED` | Explain AI rubric point validation (_validate_feedback in knowledge/ai_evaluation.py) | — |
| `LI-0368` | `P0` | `IMPLEMENTED` | Safe deterministic fallback when AI provider returns blocked/safety-filtered/empty response | — |
| `LI-0369` | `P2` | `IMPLEMENTED` | Duplicate artifact generation prevention / caching | — |
| `LI-0370` | `P0` | `IMPLEMENTED` | AI-generated artifact NEVER mutates LearnerConceptState or canonical Question bank automatically | — |
| `LI-0371` | `P1` | `IMPLEMENTED` | Decisions API semantic validation (choice key allowlist + probability clamping) | — |
| `LI-0372` | `P0` | `IMPLEMENTED` | Output filtering & raw HTML/script XSS safety on AI replies | — |
| `LI-0440` | `P0` | `IMPLEMENTED` | Zero PII in AIGatewayAuditLog and application logs | — |
| `LI-0441` | `P0` | `IMPLEMENTED` | AIResponseCache tenant/personalization isolation | — |

### Phase 8: Smart Session, Active Reading, Analytics & Admin Panel 3.0 — المرحلة 8: الجلسة الذكية والقراءة النشطة والتحليلات ولوحة الإدارة 3.0

#### `LI-P31` — Smart Session Status & Active Reading / Study Intelligence Integrations (حالة الجلسة الذكية وتكامل القراءة النشطة والدراسة داخل مساحة التركيز)

- **Permanent Package ID:** `LI-P31`
- **Title:** Smart Session Status & Active Reading / Study Intelligence Integrations / حالة الجلسة الذكية وتكامل القراءة النشطة والدراسة داخل مساحة التركيز
- **Total Item Count:** `18` (`P0`: 3 · `IMPLEMENTED`: 5 · `PARTIALLY IMPLEMENTED`: 5 · `NOT IMPLEMENTED`: 7 · `DISABLED`: 1 · `EXPERIMENTAL`: 0 · `LEGACY`: 0)
- **Included LI Checklist IDs:** `LI-0373`, `LI-0374`, `LI-0375`, `LI-0376`, `LI-0377`, `LI-0378`, `LI-0379`, `LI-0380`, `LI-0381`, `LI-0382`, `LI-0383`, `LI-0384`, `LI-0385`, `LI-0386`, `LI-0387`, `LI-0388`, `LI-0389`, `LI-0390`
- **Purpose:** Verify Smart Session unbuilt status vs PersonalBundle reload resumption, Focus reading_progress, weak-page anchors, ContextualIntelligenceStrip, offline Focus resilience, disabled STUDY_TOOLS_ENABLED=false, Active Study target_type bug, and silent drop-offs.
- **Dependencies:** LI-P05, LI-P11, LI-P21
- **Related Study Plan Packages:** `SP-P14`, `SP-P15`, `SP-P17`, `SP-P20`
- **Direct Shared SP Item References:** `SP-0209`, `SP-0210`, `SP-0249`, `SP-0254`
- **Related Cross-System Scenarios:** `SC-14`, `SC-23`, `SC-24`, `SC-41`
- **Required Test Environment:** PostgreSQL + Focus Workspace + PersonalBundleView + offline network toggle
- **Required Synthetic Student Profiles:** student_active
- **Required Feature Flags:** intelligence_core=ON, smart_recovery_v1=ON, personal_bundle_deterministic=ON
- **Required AI Provider Access:** None ($0 AI)
- **Estimated Complexity:** `Medium`
- **Testing Requirements:** Confirm SmartSession (generator, mid-session adaptation, time-box) is NOT IMPLEMENTED; verify PersonalBundle reload resumption & missing jump links; verify Focus reading_progress, weak-page anchors, strip, offline reading; confirm STUDY_TOOLS_ENABLED=false, Active Study target_type bug, Rescue/Annotations/PersonalSheet/Paper/Interactive/Review-ActiveStudy gaps.
- **Expected Outcomes:** Clear separation of working Focus/Bundle capabilities from unbuilt Smart Session and disabled Study Tools.
- **Completion Criteria:** All 18 items independently verified and accurately classified.

| LI ID | Priority | Implementation Status | Capability | Shared SP Refs |
|---|---|---|---|---|
| `LI-0373` | `P1` | `NOT IMPLEMENTED` | Dedicated Smart Session generator & endpoint availability check | — |
| `LI-0374` | `P2` | `NOT IMPLEMENTED` | Real-time mid-session adaptive activity re-sequencing | — |
| `LI-0375` | `P2` | `NOT IMPLEMENTED` | Time-boxed dynamic session builder (e.g. 'I have 20 minutes right now') | — |
| `LI-0376` | `P1` | `IMPLEMENTED` | Interrupted PersonalBundle session resumption & progress preservation | — |
| `LI-0377` | `P1` | `PARTIALLY IMPLEMENTED` | Session completion feedback loop into LearnerMemory & StrategyOutcomeRecord | — |
| `LI-0378` | `P0` | `PARTIALLY IMPLEMENTED` | Cross-activity Smart Session orchestration (mixing reading + flashcards + questions + review) | — |
| `LI-0379` | `P1` | `IMPLEMENTED` | Focus Workspace PDF page-reading dwell & progress event emission (reading_progress) | — |
| `LI-0380` | `P0` | `PARTIALLY IMPLEMENTED` | Active Study question attempt ingestion & target_type mismatch bug | — |
| `LI-0381` | `P1` | `NOT IMPLEMENTED` | Focus Active Study helper & Rescue mode silent event drop-off (focus/active_study.py & focus/rescue.py) | `SP-0209`, `SP-0210` |
| `LI-0382` | `P1` | `DISABLED` | Knowledge Study Tools / Explain-in-your-own-words frontend kill-gate (STUDY_TOOLS_ENABLED=false) | — |
| `LI-0383` | `P1` | `IMPLEMENTED` | Weak-page detection via page-anchored LearningEvidence | — |
| `LI-0384` | `P1` | `IMPLEMENTED` | ContextualIntelligenceStrip mounting on Focus Workspace & Study Pages | `SP-0249`, `SP-0254` |
| `LI-0385` | `P3` | `NOT IMPLEMENTED` | Active Reading highlight/note/bookmark signals (StudentArtifact & PDF annotations) | — |
| `LI-0386` | `P1` | `PARTIALLY IMPLEMENTED` | Sheet PDF edition/content update anchor re-verification hook (unwired gap) | — |
| `LI-0387` | `P3` | `NOT IMPLEMENTED` | PersonalSheet (student-uploaded PDF) Intelligence integration status | — |
| `LI-0388` | `P2` | `NOT IMPLEMENTED` | Paper Workspace & Interactive Course Intelligence integration status | — |
| `LI-0389` | `P1` | `IMPLEMENTED` | Focus Workspace interruption handling (offline/network drop during reading) | — |
| `LI-0390` | `P0` | `PARTIALLY IMPLEMENTED` | Review Bank Active Study mistake silent drop-off (question_version_id is None) | — |

#### `LI-P32` — Student & Admin Intelligence Analytics, Reporting & Legacy Decoupling (تحليلات وتقارير الطالب والإدارة ومطابقة الأرقام وعزل التحليلات القديمة)

- **Permanent Package ID:** `LI-P32`
- **Title:** Student & Admin Intelligence Analytics, Reporting & Legacy Decoupling / تحليلات وتقارير الطالب والإدارة ومطابقة الأرقام وعزل التحليلات القديمة
- **Total Item Count:** `11` (`P0`: 1 · `IMPLEMENTED`: 6 · `PARTIALLY IMPLEMENTED`: 2 · `NOT IMPLEMENTED`: 3 · `DISABLED`: 0 · `EXPERIMENTAL`: 0 · `LEGACY`: 0)
- **Included LI Checklist IDs:** `LI-0391`, `LI-0392`, `LI-0394`, `LI-0395`, `LI-0396`, `LI-0397`, `LI-0398`, `LI-0399`, `LI-0400`, `LI-0401`, `LI-0490`
- **Purpose:** Reconcile student Learning Memory, Concept Detail, StudyPlanV3 AnalyticsPanel, and Admin P1/P2/AI dashboards 100% against SQL; verify Progress.jsx:139 RTL lag, /memory Shell discoverability gap, missing mastery trend history, unbuilt P5 collective analytics, and legacy analytics decoupling.
- **Dependencies:** LI-P12, LI-P17, LI-P28
- **Related Study Plan Packages:** `SP-P21`, `SP-P23`
- **Direct Shared SP Item References:** `SP-0233`, `SP-0260`, `SP-0262`, `SP-0263`, `SP-0264`
- **Related Cross-System Scenarios:** `SC-02`
- **Required Test Environment:** PostgreSQL + Browser (LearningMemory, Progress, StudyPlanV3 AnalyticsPanel, Admin 3.0)
- **Required Synthetic Student Profiles:** student_active, admin_qa
- **Required Feature Flags:** intelligence_core=ON, smart_recovery_v1=ON, google_ai_gateway=ON
- **Required AI Provider Access:** None ($0 AI)
- **Estimated Complexity:** `Medium`
- **Testing Requirements:** Reconcile every metric in /memory, /concepts/<id>, Admin P1/P2/AI overviews, and StudyPlanV3 AnalyticsPanel against raw SQL; test Progress.jsx live language toggle; confirm /memory nav gap, missing trend history, P5 unbuilt, and legacy analytics decoupling.
- **Expected Outcomes:** 100% numeric accuracy on active dashboards and documented analytics roadmap gaps.
- **Completion Criteria:** All 11 items verified with SQL-vs-API reconciliation tables.

| LI ID | Priority | Implementation Status | Capability | Shared SP Refs |
|---|---|---|---|---|
| `LI-0391` | `P0` | `IMPLEMENTED` | Student Learning Memory dashboard overview (GET /api/v1/intelligence/memory) | `SP-0233` |
| `LI-0392` | `P1` | `IMPLEMENTED` | Student Concept Detail breakdown (4 dimensions, confidence, evidence count, next review, evidence timeline) | — |
| `LI-0394` | `P1` | `IMPLEMENTED` | Admin Intelligence P1 Overview telemetry (outbox backlog, dead-letters, backfill cursors, flags) | — |
| `LI-0395` | `P1` | `IMPLEMENTED` | Admin Intelligence P2 Analytics (recommendations, acceptance/dismissal rates, verification outcomes, nudges, bundles) | — |
| `LI-0396` | `P1` | `IMPLEMENTED` | Admin AI Management Overview (usage, quotas, cache hits, circuit states, latencies, errors) | — |
| `LI-0397` | `P1` | `IMPLEMENTED` | Study Plan V3 AnalyticsPanel metrics (readiness, mastery, pace, schedule adherence) | `SP-0260`, `SP-0262`, `SP-0263` |
| `LI-0398` | `P2` | `PARTIALLY IMPLEMENTED` | Progress page link to Learning Memory & RTL detection defect (Progress.jsx:139) | `SP-0264` |
| `LI-0399` | `P3` | `NOT IMPLEMENTED` | Historical mastery trend / time-series visualization | — |
| `LI-0400` | `P2` | `NOT IMPLEMENTED` | Legacy platform analytics/progress/reporting apps decoupled from Intelligence | — |
| `LI-0401` | `P3` | `NOT IMPLEMENTED` | Instructor / Cohort Collective Intelligence analytics (P5) | — |
| `LI-0490` | `P2` | `PARTIALLY IMPLEMENTED` | Shell top-level navigation discoverability gap for /memory | `SP-0264` |

#### `LI-P33` — Admin Panel 3.0 Intelligence Consoles, Shared Cache & Ops Governance (لوحة الإدارة Admin Panel 3.0 وذاكرة الحزم المشتركة والحوكمة التشغيلية)

- **Permanent Package ID:** `LI-P33`
- **Title:** Admin Panel 3.0 Intelligence Consoles, Shared Cache & Ops Governance / لوحة الإدارة Admin Panel 3.0 وذاكرة الحزم المشتركة والحوكمة التشغيلية
- **Total Item Count:** `11` (`P0`: 0 · `IMPLEMENTED`: 7 · `PARTIALLY IMPLEMENTED`: 3 · `NOT IMPLEMENTED`: 1 · `DISABLED`: 0 · `EXPERIMENTAL`: 0 · `LEGACY`: 0)
- **Included LI Checklist IDs:** `LI-0232`, `LI-0405`, `LI-0408`, `LI-0413`, `LI-0418`, `LI-0419`, `LI-0421`, `LI-0422`, `LI-0424`, `LI-0444`, `LI-0481`
- **Purpose:** Verify Admin Panel 3.0 routing & functionality for all 4 Intelligence consoles + StudyPlanAdmin + Active Study settings, DecisionPolicyVersion UI, SharedBundleCache approval/non-PII governance, undefined .a3-* CSS classes defect, 8/25 Django Admin registration, missing per-student diagnostics, and validate.py scheduler omission.
- **Dependencies:** LI-P01, LI-P21, LI-P32
- **Related Study Plan Packages:** `SP-P23`
- **Direct Shared SP Item References:** `SP-0283`, `SP-0285`, `SP-0286`, `SP-0288`, `SP-0292`, `SP-0293`
- **Related Cross-System Scenarios:** `SC-42`
- **Required Test Environment:** PostgreSQL + Browser (Admin Panel 3.0 desktop & tablet) + Django Admin
- **Required Synthetic Student Profiles:** admin_qa, superuser
- **Required Feature Flags:** intelligence_core=ON, smart_recovery_v1=ON, personal_bundle_deterministic=ON, google_ai_gateway=ON
- **Required AI Provider Access:** None ($0 AI)
- **Estimated Complexity:** `Medium`
- **Testing Requirements:** Navigate all 4 Admin 3.0 Intelligence consoles + StudyPlanAdmin + ActiveStudySettings; test policy publish & SharedBundleCache review/non-PII; inspect undefined .a3-* CSS classes; audit Django Admin 8/25 registration, missing student diagnostics, and scripts/staging/validate.py.
- **Expected Outcomes:** Complete functional & visual audit of Admin 3.0 operational governance.
- **Completion Criteria:** All 11 items verified with admin console screenshots & API responses.

| LI ID | Priority | Implementation Status | Capability | Shared SP Refs |
|---|---|---|---|---|
| `LI-0232` | `P1` | `IMPLEMENTED` | Admin SharedBundleCache approval and invalidation workflow with AuditRecord | `SP-0293` |
| `LI-0405` | `P1` | `IMPLEMENTED` | Admin Panel 3.0 navigation & routing for all 4 Intelligence consoles | — |
| `LI-0408` | `P1` | `IMPLEMENTED` | Admin DecisionPolicyVersion CRUD & publish workflow | `SP-0292` |
| `LI-0413` | `P2` | `IMPLEMENTED` | Admin SharedBundleCache creation and review/approval workflow | `SP-0293` |
| `LI-0418` | `P2` | `NOT IMPLEMENTED` | Admin Student Intelligence Diagnostics inspection capability | — |
| `LI-0419` | `P2` | `PARTIALLY IMPLEMENTED` | Django Admin registration completeness (only 8 of 25 intelligence models registered) | — |
| `LI-0421` | `P2` | `IMPLEMENTED` | Admin Study Plan 3.0 management console (StudyPlanAdmin.jsx) | `SP-0283`, `SP-0285`, `SP-0286`, `SP-0288` |
| `LI-0422` | `P3` | `IMPLEMENTED` | Admin Active Study settings & Question Audit controls | — |
| `LI-0424` | `P2` | `PARTIALLY IMPLEMENTED` | Admin staging validation script gap (scripts/staging/validate.py omits intelligence-scheduler) | — |
| `LI-0444` | `P1` | `IMPLEMENTED` | SharedBundleCache non-PII enforcement | `SP-0293` |
| `LI-0481` | `P1` | `PARTIALLY IMPLEMENTED` | Admin Panel 3.0 Intelligence consoles undefined .a3-* CSS classes defect | — |

### Phase 9: Performance, Failure/Offline, Frontend A11y, Motion 6.0 & Legacy Compatibility — المرحلة 9: الأداء والاستعادة والعمل دون اتصال والواجهة وMotion 6.0 والتوافق القديم

#### `LI-P34` — Performance, Scalability, PostgreSQL Indexes, Failure Recovery & Offline/PWA (الأداء والتوسع وفهارس PostgreSQL ومرونة الفشل والعمل دون اتصال (PWA))

- **Permanent Package ID:** `LI-P34`
- **Title:** Performance, Scalability, PostgreSQL Indexes, Failure Recovery & Offline/PWA / الأداء والتوسع وفهارس PostgreSQL ومرونة الفشل والعمل دون اتصال (PWA)
- **Total Item Count:** `10` (`P0`: 1 · `IMPLEMENTED`: 9 · `PARTIALLY IMPLEMENTED`: 1 · `NOT IMPLEMENTED`: 0 · `DISABLED`: 0 · `EXPERIMENTAL`: 0 · `LEGACY`: 0)
- **Included LI Checklist IDs:** `LI-0450`, `LI-0451`, `LI-0455`, `LI-0459`, `LI-0460`, `LI-0475`, `LI-0476`, `LI-0477`, `LI-0492`, `LI-0494`
- **Purpose:** Verify 5,000-row query budgets & EXPLAIN ANALYZE on PostgreSQL, all 25-model indexes/partial unique constraints, worker transient DB survival, deleted target content resilience, strip abort/error retry UX, offline LearningMemory/Bundle retry, PWA SW dynamic API no-cache safety, and benchmark/CI reconciliation.
- **Dependencies:** LI-P07, LI-P17, LI-P21
- **Related Study Plan Packages:** `SP-P03`, `SP-P24`, `SP-P25`
- **Direct Shared SP Item References:** `SP-0319`, `SP-0326`
- **Related Cross-System Scenarios:** `SC-02`, `SC-19`, `SC-39`, `SC-41`
- **Required Test Environment:** PostgreSQL (5,000-row synthetic student + EXPLAIN ANALYZE) + PWA production build
- **Required Synthetic Student Profiles:** student_5000 (5,000 LearningEvidence rows across 100 concepts)
- **Required Feature Flags:** intelligence_core=ON, smart_recovery_v1=ON
- **Required AI Provider Access:** None ($0 AI)
- **Estimated Complexity:** `High`
- **Testing Requirements:** SQL query counts & EXPLAIN ANALYZE at 5,000 rows; pg_indexes/pg_constraint audit; transient DB OperationalError survival; deleted sheet/question resilience; strip abort & error retry; offline LearningMemory/Bundle retry; PWA SW zero-cache on /api/v1/intelligence/*; benchmark & CI workflow audit.
- **Expected Outcomes:** Measured PostgreSQL performance without fabricated numbers, resilient offline/worker recovery, safe PWA caching.
- **Completion Criteria:** All 10 items verified with EXPLAIN output, fault-injection logs, and PWA SW audit.

| LI ID | Priority | Implementation Status | Capability | Shared SP Refs |
|---|---|---|---|---|
| `LI-0450` | `P1` | `IMPLEMENTED` | High-volume student history scalability (thousands of LearningEvidence rows per student) | — |
| `LI-0451` | `P1` | `IMPLEMENTED` | Database index & partial unique constraint verification across all 25 Intelligence models | — |
| `LI-0455` | `P2` | `IMPLEMENTED` | Frontend ContextualIntelligenceStrip request deduplication & abort-on-unmount | — |
| `LI-0459` | `P2` | `IMPLEMENTED` | Benchmark & ramp-test evidence reconciliation (rampclean.json vs final acceptance benchmark) | — |
| `LI-0460` | `P2` | `PARTIALLY IMPLEMENTED` | CI workflow test-coverage gap for Intelligence migrations & WebKit | — |
| `LI-0475` | `P2` | `IMPLEMENTED` | Network disconnection & offline retry behavior on LearningMemory and PersonalBundleView | `SP-0319`, `SP-0326` |
| `LI-0476` | `P1` | `IMPLEMENTED` | Database transient failure / lock timeout handling in background workers | — |
| `LI-0477` | `P1` | `IMPLEMENTED` | Deleted target content (Sheet/Question deleted after Anchor or BundleItem created) | — |
| `LI-0492` | `P2` | `IMPLEMENTED` | Error state & retry UX on ContextualIntelligenceStrip action failure | — |
| `LI-0494` | `P0` | `IMPLEMENTED` | PWA service worker cache safety for dynamic Intelligence API responses | — |

#### `LI-P35` — Frontend UX, Arabic RTL, Dark Mode, Accessibility, Motion 6.0, iPad & Legacy (تجربة الواجهة والعربية (RTL) والوضع الداكن وإمكانية الوصول وMotion 6.0 والآيباد والتوافق القديم)

- **Permanent Package ID:** `LI-P35`
- **Title:** Frontend UX, Arabic RTL, Dark Mode, Accessibility, Motion 6.0, iPad & Legacy / تجربة الواجهة والعربية (RTL) والوضع الداكن وإمكانية الوصول وMotion 6.0 والآيباد والتوافق القديم
- **Total Item Count:** `15` (`P0`: 2 · `IMPLEMENTED`: 12 · `PARTIALLY IMPLEMENTED`: 2 · `NOT IMPLEMENTED`: 0 · `DISABLED`: 0 · `EXPERIMENTAL`: 0 · `LEGACY`: 1)
- **Included LI Checklist IDs:** `LI-0214`, `LI-0231`, `LI-0479`, `LI-0480`, `LI-0482`, `LI-0483`, `LI-0484`, `LI-0485`, `LI-0486`, `LI-0487`, `LI-0488`, `LI-0491`, `LI-0493`, `LI-0495`, `LI-0496`
- **Purpose:** Verify every student Intelligence UI across phone (390px), iPad portrait/landscape (768/1024px), desktop (1440px), Arabic RTL & English LTR, dark/light contrast, keyboard focus trapping, ARIA live regions, Motion 6.0 preservation, iPad PDF pinch-zoom coexistence, unassessed vs 0% visual distinction, reset friction, PersonalBundleView CSS/link defects, and legacy RecoveryPass.jsx isolation.
- **Dependencies:** LI-P21, LI-P27, LI-P32
- **Related Study Plan Packages:** `SP-P25`, `SP-P26`, `SP-P27`
- **Direct Shared SP Item References:** `SP-0333`, `SP-0338`, `SP-0339`, `SP-0340`, `SP-0341`, `SP-0342`, `SP-0345`, `SP-0346`, `SP-0348`, `SP-0350`, `SP-0351`, `SP-0353`, `SP-0355`, `SP-0356`, `SP-0357`, `SP-0358`, `SP-0359`, `SP-0360`
- **Related Cross-System Scenarios:** `SC-01`, `SC-09`, `SC-11`, `SC-42`
- **Required Test Environment:** Browser (Chrome + Safari/WebKit viewports: 390x844, 768x1024, 1024x768, 1440x900; RTL/LTR; Dark/Light; Reduced Motion)
- **Required Synthetic Student Profiles:** student_fresh, student_active
- **Required Feature Flags:** intelligence_core=ON, smart_recovery_v1=ON, personal_bundle_deterministic=ON, STUDY_PLAN_V3_ENABLED=ON
- **Required AI Provider Access:** None ($0 AI)
- **Estimated Complexity:** `Medium`
- **Testing Requirements:** Full UI state sweep on LearningMemory, PersonalBundleView, ContextualIntelligenceStrip, StudyPlanV3; confirm PersonalBundleView undefined .lm-* classes & missing jump links; keyboard-only Tab/Escape audit; ARIA/axe audit; Motion 6.0 + reduced-motion check; iPad PDF pinch-zoom coexistence; unassessed vs 0% check; 2-step reset confirmation; legacy RecoveryPass.jsx check.
- **Expected Outcomes:** Verified inclusive, responsive, Motion 6.0-compliant bilingual student experience with exact UI defect evidence.
- **Completion Criteria:** All 15 items verified with multi-viewport RTL/LTR & dark/light screenshots.

| LI ID | Priority | Implementation Status | Capability | Shared SP Refs |
|---|---|---|---|---|
| `LI-0214` | `P3` | `LEGACY` | Legacy Review RecoveryPass.jsx is local-only and disconnected from Smart Recovery | — |
| `LI-0231` | `P2` | `PARTIALLY IMPLEMENTED` | PersonalBundleView.jsx lacks direct navigation links to referenced sheets/questions/reviews | — |
| `LI-0479` | `P1` | `IMPLEMENTED` | LearningMemory.jsx full UI states (loading, empty, paused, error, populated, reset modal) | — |
| `LI-0480` | `P0` | `PARTIALLY IMPLEMENTED` | PersonalBundleView.jsx undefined CSS classes (.lm-banner--warn, .lm-pill, .lm-card) & missing resource links | — |
| `LI-0482` | `P1` | `IMPLEMENTED` | ContextualIntelligenceStrip responsive layout across mobile (390px), tablet/iPad (768-1024px), and desktop (1440px) | `SP-0356`, `SP-0360` |
| `LI-0483` | `P1` | `IMPLEMENTED` | Arabic RTL & English LTR full Intelligence interface verification | `SP-0351`, `SP-0353`, `SP-0355` |
| `LI-0484` | `P2` | `IMPLEMENTED` | Dark mode & light mode contrast across Intelligence interfaces | — |
| `LI-0485` | `P1` | `IMPLEMENTED` | Keyboard navigation & focus trapping in Intelligence modals and drawers | `SP-0345`, `SP-0346`, `SP-0350` |
| `LI-0486` | `P2` | `IMPLEMENTED` | ARIA semantics & screen-reader live regions on Intelligence updates | `SP-0348` |
| `LI-0487` | `P1` | `IMPLEMENTED` | Motion 6.0 architecture preservation across Intelligence surfaces | `SP-0338`, `SP-0339`, `SP-0340`, `SP-0341`, `SP-0342` |
| `LI-0488` | `P1` | `IMPLEMENTED` | iPad / tablet touch & Focus PDF pinch-zoom coexistence with Intelligence overlays | `SP-0358` |
| `LI-0491` | `P1` | `IMPLEMENTED` | Loading & empty states on StudyPlanV3, AssistantDrawer, and AnalyticsPanel | `SP-0333` |
| `LI-0493` | `P1` | `IMPLEMENTED` | Mobile bottom-nav / drawer safe-area compatibility with Starmo & Intelligence Strip | `SP-0357`, `SP-0359`, `SP-0360` |
| `LI-0495` | `P0` | `IMPLEMENTED` | Unassessed vs Zero-Mastery visual distinction across all student UIs | — |
| `LI-0496` | `P1` | `IMPLEMENTED` | Student memory reset confirmation friction (two-step destructive confirmation) | — |
