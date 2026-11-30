# Study Plan 3.0 repair evidence

Draft [PR #130](https://github.com/ramihamed20/lockin1/pull/130) targets `fix/stage01-ci-baseline`. Repair began at `461a3fc5`. This matrix records the latest tested development batches and outstanding release checks.

| Commit | Scope | Verification |
|---|---|---|
| `a57b9f65` | Ruff formatting across the four files that stopped backend CI. | The following hosted run reached the PostgreSQL tests. |
| `b0c6d749` | Plan creation derives shared reading work from published catalog content and schedules it during the original API request. | API checks cover all three modes, exclusions, edition availability, and retry-safe creation. |
| `50ab8d1d` | Whole-page schedule projections, exact remaining coverage, capacity checks, and rollout/entitlement rechecks. | Partial progress retains the outstanding pages during a replan. |
| `99d163ab` | Offline uses the expected 80% contract of 12/15 and 40/50. Static index compression and the Arabic Card canonical are scope-limited. | The [real edge runtime](https://github.com/ramihamed20/lockin1/actions/runs/46314860417) passed. |
| `c8af3a31` | Published Active Study checkpoints and normal/past-years batches. Exact attempt matching, objective completion, and capacity measured before each deadline. | Scoped PostgreSQL and PWA tests. |
| `01ca1219` | Capacity-aware pause/resume and pinning, weak-page remediation with a three-failure limit, idempotent retry logs, and one in-flight AI analysis per window. | 106 local PostgreSQL 18.6 tests, plus an isolated concurrent question submission test. Frontend and PWA contract suite: 53 passed. |
| `b6b69f5c` | Scheduled written practice, due review, and optional Study Companion from published sources. | 10 PostgreSQL student journey tests passed, including written grading and review completion. |
| `28878fd2` | Scheduled comprehensive exams from published subject-level Mastery assessments. | 58 scoped PostgreSQL tests passed. The real assessment start, answer and submit flow completed the matching task. |
| `6471fdce` | Kept non-due and opted-out plan schedules fixed during automatic replans and checked every simultaneous exam end time. | 28 scoped PostgreSQL tests passed, including shared capacity and repeat ticks. |
| `816e52d8` | Pinned exact question version IDs in normal and past-years batches. A republished question invalidates the old launch and can be issued in a fresh batch. | 31 scoped PostgreSQL tests passed, including replacement and grading through learner APIs. |
| `970239fe` | Calculated preview minutes from available activities and used the published calendar for each exam subject. | 51 scoped PostgreSQL tests, 30 frontend tests, ESLint for the wizard, and type checks for 47 Python files passed. The preview stayed within its existing 20-query API budget on the baseline fixture. |
| `7a063b2e` | Extended pull-next to published study activities while enforcing reading, checkpoint, practice and written prerequisites. | 233 study-plan and Active Study tests passed on PostgreSQL 18.6. |
| `feaf9def` | Recovered persisted objective results before replacing schedule projections. | 30 scoped PostgreSQL tests passed. A review answer with a missed callback was recovered on replan and the late callback left the completed revision intact. |
| `78fb56b4` | Preserved explicit reading progress when a catalog revision keeps the same file and edition. | 235 study-plan and Active Study tests passed on PostgreSQL 18.6. The regression covers an unchanged file and a replacement file. |
| `2ee134e1` | Fixed the written-task route's TypeScript contract and updated Active Study and Review source digests after checking the published help claims. | The local active release suite passed all 949 frontend tests. Both TypeScript projects, the Vite/PWA build and bundle budgets passed. 87 PostgreSQL Review and Active Study tests passed. |

## Repair findings

| Finding | Status | Evidence and open acceptance |
|---|---|---|
| R01 | PASS, scoped | Published reading, page-bank checkpoints, normal and past-years practice, written practice, due reviews, optional Companion and available subject-level Mastery assessments have working task sources. |
| R02 | PASS, scoped | Schedule generation links reading, Active Study, questions, written practice and comprehensive exams through source and subject prerequisites. Review and optional Companion are independently schedulable. |
| R03 | PARTIAL | Reading evidence carries across catalog revisions that retain the same file and edition. Replacement PDFs reopen reading; automatic transfer across genuinely changed PDFs is still open. Mastery counts unique current question outcomes. |
| R04–R05 | PASS, scoped | `test_v3_curriculum.py` checks disjoint page slices, an exact question batch, partial completion, replan of the outstanding range, and rejection of a changed replay. |
| R06 | PASS, scoped | Pull-next protects capacity, exams, active links, pins and activity prerequisites. An API test blocks written practice until reading is complete and then pulls it into today. |
| R07–R08 | PASS, scoped | New normal and past-years batches persist exact question version IDs. The next replan can recover persisted completion evidence for practice, written grades, review, checkpoint passes and Mastery submissions. Failed-checkpoint remediation still uses its live event callback. |
| R09 | PASS, scoped | Automatic ticks recheck entitlement, rollout and due time under lock. Repeated ticks, shadow denial and a second active plan with automatic replanning disabled are covered locally. Distributed worker stress remains an acceptance check. |
| R10 | PASS, scoped | The scheduler shows a 0.25 ratio for near-exam demand with spare capacity later. The wizard uses per-subject exam dates, exam-day capacity and published activity minutes. Staging-scale combined final review, Welcome-Back and concurrent exams remain acceptance checks. |

## SP01–SP40

| Scope | State |
|---|---|
| SP01–SP11 | Core branch, API, entitlement and lifecycle checks were exercised locally. Full hosted and migration rehearsal acceptance on the repaired head remains open. |
| SP12–SP24 | Reading, Active Study, question batches, written practice, Mastery, Companion and scheduled review have scoped regression evidence. Strict historical version transfer remains open. |
| SP25–SP34 | AI uses mocked or blocked provider calls. Student and PWA contracts have local results. Full interaction and device checks remain open. |
| SP35–SP37 | The PostgreSQL 18.6 lab passed the scoped checks. GitHub blocked hosted jobs before startup due to account payments or a spending limit. Staging load, physical iOS/iPad and live cost checks remain open. |
| SP38–SP40 | Shadow, Pilot and release require the preceding acceptance evidence and owner approval. |

Same workload benchmark at 5,000 scheduler units: original 38.01 ms p50 / 42.42 ms p95, repaired 38.37 ms p50 / 41.37 ms p95 across 25 trials. The synthetic PostgreSQL 18.6 question-sampler benchmark used 100,000 questions and returned batches of 20 in 7.57 ms p50 / 7.76 ms p95 with six SQL queries per batch. The first captured query used `qver_sampler_strat_idx`, with 27 shared hits and 0.049 ms execution time. This fixture does not establish production throughput or a speedup over the earlier, different PostgreSQL 18.4 benchmark.

The local release build measured 173.7 KiB gzip for the initial JavaScript entry and 98.5 KiB gzip for its CSS. The workspace was reconstructed from the PR files and their dependencies over a local repository snapshot. The worker, Vite config and required build plugin were matched to the PR head before the final run. Backend suite counts overlap.

GitHub Actions reported that hosted jobs could not start and directed the account owner to Billing & plans. A 95/100 release score remains unverified. [GitHub Actions billing annotation](https://github.com/ramihamed20/lockin1/actions/runs/46325380108).
