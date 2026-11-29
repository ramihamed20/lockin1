# Study Plan 3.0 repair evidence

Draft [PR #130](https://github.com/ramihamed20/lockin1/pull/130) targets `fix/stage01-ci-baseline`. Initial code head: `461a3fc5`. Repaired code head: `01ca1219`. Release status: open acceptance gates.

| Commit | Scope | Verification |
|---|---|---|
| `a57b9f65` | Ruff formatting across the four files that stopped backend CI. | The following hosted run reached the PostgreSQL tests. |
| `b0c6d749` | Plan creation derives shared reading work from published catalog content and schedules it during the original API request. | API checks cover all three modes, exclusions, edition availability, and retry-safe creation. |
| `50ab8d1d` | Whole-page schedule projections, exact remaining coverage, capacity checks, and rollout/entitlement rechecks. | Partial progress retains the outstanding pages during a replan. |
| `99d163ab` | Offline uses the expected 80% contract of 12/15 and 40/50. Static index compression and the Arabic Card canonical are scope-limited. | The [real edge runtime](https://github.com/ramihamed20/lockin1/actions/runs/46314860417) passed. |
| `c8af3a31` | Published Active Study checkpoints and normal/past-years batches. Exact attempt matching, objective completion, and capacity measured before each deadline. | Scoped PostgreSQL and PWA tests. |
| `01ca1219` | Capacity-aware pause/resume and pinning, weak-page remediation with a three-failure limit, idempotent retry logs, and one in-flight AI analysis per window. | 106 local PostgreSQL 18.6 tests, plus an isolated concurrent question submission test. Frontend and PWA contract suite: 53 passed. |

## Repair findings

| Finding | Status | Evidence and open acceptance |
|---|---|---|
| R01 | PARTIAL | `curriculum_v3.py` produces reading, page-bank checkpoints, and normal/past-years practice. Written, companion, final and review inventory are not verified on this code head. |
| R02 | PARTIAL | `runner_v3.py` feeds reading/checkpoint/practice prerequisites into the scheduler. The full cycle through written, final and review is open. |
| R03 | PARTIAL | `mastery_v3.py` unions verified reading by current file, edition and version. It counts unique current question outcomes. Further compatibility checks for migrated evidence and mastery remain open. |
| R04–R05 | PASS, scoped | `test_v3_curriculum.py` checks disjoint page slices, an exact question batch, partial completion, replan of the outstanding range, and rejection of a changed replay. |
| R06 | PARTIAL | Pull-next protects capacity, exams, active links, pins and reading prerequisites. Broader activity promotion and simultaneous edits remain unverified. |
| R07–R08 | PARTIAL | Real grading events reconcile exact Active Study and fixed question batches. The scope still needs durable event replay, persisted question-version snapshots and the remaining activity types. |
| R09 | PARTIAL | Replan rechecks account entitlement, rollout and due time under lock. A repeated tick and shadow denial are covered. Mixed auto-on/off active plans and distributed worker stress remain open. |
| R10 | PARTIAL | Cumulative feasibility shows a 0.25 ratio for the near-exam regression even with spare capacity later. Combined final-review, Welcome-Back and simultaneous-exam load need validation. |

## SP01–SP40

| Scope | State |
|---|---|
| SP01–SP11 | Core branch, API, entitlement and lifecycle checks were exercised locally. Full hosted and migration rehearsal acceptance on the repaired head remains open. |
| SP12–SP24 | Reading, Active Study and question flows have scoped regression evidence. Written, comprehensive final, companion, scheduled review, and strict historical version transfer remain incomplete or unverified on the PR. |
| SP25–SP34 | AI uses mocked or blocked provider calls. Student and PWA contracts have local results. Full interaction and device checks remain open. |
| SP35–SP37 | Local PostgreSQL 18.6 lab passed the scoped checks. The hosted PostgreSQL 18.4 gate reported failure without accessible logs for sampled jobs. Staging load, physical iOS/iPad and live cost checks remain blocked. |
| SP38–SP40 | Shadow, Pilot and release require the preceding acceptance evidence and owner approval. |

Same workload benchmark at 5,000 scheduler units: original 38.01 ms p50 / 42.42 ms p95, repaired 38.37 ms p50 / 41.37 ms p95 across 25 trials. The synthetic PostgreSQL 18.6 question-sampler benchmark used 100,000 questions and returned batches of 20 in 7.57 ms p50 / 7.76 ms p95 with six SQL queries per batch. The first captured query used `qver_sampler_strat_idx`, with 27 shared hits and 0.049 ms execution time. This fixture does not establish production throughput or a speedup over the earlier, different PostgreSQL 18.4 benchmark.

The [latest code-head CI](https://github.com/ramihamed20/lockin1/actions/runs/46316645801) reported failure. The repair has not established a 95/100 release score.
