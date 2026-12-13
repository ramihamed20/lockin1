# Lock-in Intelligence readiness audit

**Decision — hold production rollout.** The original audit started at `8fdc83c3`. This update covers the local checks through commit `236210e9` on `0.1.6`, including the concurrent Study Plan update at `ca9f0088`. Audit date 13 December 2026 in Tripoli. No external student calls, real imports, remote flag changes, deployments or main merge performed.

## Owner scope update

The owner deferred all courses and video-related work from the current release, including course authoring, the interactive video player and timelines, video assessments and recommendations, and their exclusive licensing requirements. Existing code is retained. P3 acceptance covers optional Active Reading, adaptive Smart Sessions and integration of existing educational activities without video dependencies. The non-video portion of T03 retains optional interaction, skip semantics, progress continuity and reader compatibility.

Three existing rows are excluded from the denominator. The mixed P0.04 and P3.04 rows remain in scope with their video clauses removed. Counts below reflect complete requirements only. See the [baseline handoff](docs/intelligence-readiness/completion-handoff.md) and the [resume evidence](docs/intelligence-readiness/resume-verification.md).

## Evidence boundary

The owner supplied the 47-page Lock-in Intelligence Master Plan v1.0 PDF and Complete Research Package v1.0 Markdown. See the decision register D01–D20, roadmap near lines 737–747, T01–T06 near lines 753–763 and evaluation guidance from line 769. The v1 roadmap proposes P0 audit, P1 foundations, P2 adaptation, P3 interactive learning, P4 limited AI and P5 collective and instructor intelligence. No later numbered phase was recovered. The owner's current request confirms the named workstreams. P3–P5 assignments here are historical v1 references, **not evidence of v3 approval**.

Fetched all advertised branches, tags and pull heads, unshallowed history and searched 2,258 commits across 295 remote refs. Neither `Lock-in_Intelligence_FINAL_MASTER_PLAN_v3.0.md` nor `Lock-in_Intelligence_v3.0_ARCHITECTURE_ADDENDUM.md` surfaced in reachable paths or Markdown references. GitHub issue search also gave no matching plan. Unreachable, deleted or private external records remain unknown. Reproduce with `git rev-list --all --objects` and `git log --all -i -G 'FINAL_MASTER_PLAN|ARCHITECTURE_ADDENDUM' -- '*.md'`. Relevant implementation history includes ca7d319e, dee84d7e, f0c4de9f, aa2a944d, 7f830b36 and 0f12624b. Both root integration reports were used as leads only. In particular, observed source count is ten and historic VPS model results were not carried forward.

D01–04 cover human-led optional interactions and visible memory. D05–08 cover prior-year knowledge, personal material, bounded replanning and three assistant modes. D09–12 cover learning goals, low initial cost, full subscription and shared improvement. D13–16 cover strategy, proactive help, history and instructor quality signals. D17–20 cover optional reading, editable sessions, gradual access and post-expiry retention. The historical acceptance groups cover replay and invalidation (T01), cautious personalization (T02), media and multi-device interaction (T03), scheduling autonomy (T04), security and cost (T05), and release tests, restore and rollback (T06). T03, T05 and T06 remain open in particular.

## Counting rules

Each inventory row counts once, equally. V means fully implemented and verified for the narrow assertion shown, D implemented but disabled by policy or default, I implemented but insufficiently tested, P partially implemented, M missing from inspected paths, B blocked by an external dependency. Implementation counts V+D+I only. Verification counts V only. No fractional credit. B is retained in the denominator. These are measures of this reconstructed inventory only. They cannot establish an original v3 percentage. A passing mocked contract is not verification of a live service.

|Phase|Rows|Implementation|Verification|Partial|Missing|Blocked|
|---|---:|---:|---:|---:|---:|---:|
|P0|5|2/5 (40.0%)|2/5 (40.0%)|2|0|1|
|P1|19|16/19 (84.2%)|12/19 (63.2%)|3|0|0|
|P2|18|16/18 (88.9%)|10/18 (55.6%)|2|0|0|
|P3|2|0/2 (0.0%)|0/2 (0.0%)|2|0|0|
|P4|15|11/15 (73.3%)|3/15 (20.0%)|3|0|1|
|P5|4|0/4 (0.0%)|0/4 (0.0%)|2|1|1|
|Total|63|45/63 (71.4%)|27/63 (42.9%)|14|1|3|

Deployment readiness is separately measured by the release gates below. Feature presence and the number of files carry no release credit.

## Requirement register

Paths are relative to `backend/apps` unless otherwise indicated. Test stems refer to `intelligence/tests`, `study_plans/tests` and `knowledge/tests`. The evidence directory contains individual test names. P0–P2 labels are supported by branch tests and history. Details beyond branch evidence are based on the owner request and v1, with gaps stated explicitly.

|ID|State|Requirement|Evidence or remaining gap|
|---|---|---|---|
|P0.01|P|Baseline audit, ADR and compatible release branch|v1 §37, history bbeb01a8. No approved v3 comparison or complete rights register.|
|P0.02|V|Cross-cohort student anchors|test_wp02_knowledge_graph, test_final_acceptance_journeys. Check learner and cohort boundaries.|
|P0.03|V|Reset and post-expiry memory rights|test_wp03_memory_privacy_backfill checks export, reset and expiry.|
|P0.04|P|Stable sources across reader, questions and editions|test_full_platform_integration covers question and exam IDs. Reader edition replacement remains unverified.|
|P0.05|B|Staging parity, resource envelope and content rights|No authorized remote inventory, rights decision or Compose runtime here.|
|P1.01|V|Transactional event identity, ten replays and digest conflict|test_wp01_events_outbox.|
|P1.02|V|Outbox concurrency, backoff, dead letters and retry|test_wp01_events_outbox and test_p2_decision_engine_scenarios.|
|P1.03|V|Answer hook through projection and flag-off behavior|test_domain_hooks_integration.|
|P1.04|V|Passive exposure excluded from mastery|test_full_platform_integration covers reading, summaries and companion.|
|P1.05|V|Rebuildable four-dimensional beta memory, repeat decay|test_wp03_memory_privacy_backfill and test_p1_final_hardening worked examples.|
|P1.06|V|Privacy suppression across deletion, reset, stale messages and restore gaps|test_p2_final_hardening_audit §7 and test_wp03. Actual backup restore tracked separately.|
|P1.07|V|Canonical concepts, aliases, approval, merge and prerequisite DAG|graph_services and test_wp02_knowledge_graph including opposing edges.|
|P1.08|P|Curriculum, year, subject and prerequisite coverage|Graph supports anchors and relations. No authoritative course-wide denominators.|
|P1.09|I|Question, sheet, page and companion mapping coverage|test_p1_final_hardening bulk import, suggestion and coverage. No representative precision audit.|
|P1.10|P|Flashcard mapping|Companion coverage and suggestions now use the current published source version and exact card/version identity. PostgreSQL verifies superseded cards and mismatched anchors are excluded. Dedicated personal flashcard inventory is still open.|
|P1.11|V|Quality quarantine, evidence invalidation, restoration and overlap|test_wp02b_content_quality and test_p1_final_hardening.|
|P1.12|I|Ten historical sources, matching live payloads|Written Exams and Focus now scan on completion time. A PostgreSQL regression verifies late Focus completion beyond a saved cursor. Other late completion and replay paths still need direct fixtures.|
|P1.13|V|Read-only scan, duplicate prevention, resume and suppression|test_wp03 and test_p1_final_hardening. Admin writes a separate audit receipt.|
|P1.14|V|Scoped account replay and Focus participant isolation|test_wp03 and test_p1_final_hardening. Scoped runs replay from start.|
|P1.15|V|Bounded global batches, saved progress and between-batch disable|test_wp03 interruption and resume. In-flight transaction can finish.|
|P1.16|P|Resource-aware throttling and concurrent backfill ownership|Backfill adjusts batch size against a transaction-time target and takes a per-source PostgreSQL session lock. An independent-session test proves contention preserves the cursor and permits read-only preview. Resource-envelope testing remains open.|
|P1.17|D|Historical imports on Staging|config/settings/staging.py hard-off. No bulk run.|
|P1.18|I|Admin progress and bounded preview|views.py cursor counters, p2_views.py single-batch preview, mocked Admin UI. No live worker reconciliation.|
|P1.19|V|Configuration persistence, DAG and cache invalidation|test_p2_final_hardening_audit §2 and test_staging_google_ai_flags.|
|P2.01|V|Personalization from evidence, mistakes and cautious diagnosis|decision_engine and test_p2_decision_engine_scenarios 01–13.|
|P2.02|V|Exam urgency and deadline relevance|PostgreSQL tests exercise multiple upcoming deadlines, unrelated and draft mappings, paused and past exams, local date, and legacy plan fallback. Legacy targets cannot override upcoming scoped exams.|
|P2.03|V|Calendar budget, zero-day protection and manual patch confirmation|available_study_minutes, scenario 20 in test_p2_study_plan_bundles_starmo.|
|P2.04|V|Retention, stale evidence and delayed unseen verification|test_p2_final_hardening_audit §3.|
|P2.05|P|Adaptive task difficulty and dynamic prioritization|Decision types and planner priorities exist. No complete calibrated mastery-to-difficulty progression for every activity.|
|P2.06|V|80 active tasks, backlog, locks and pin preservation|scenario 20 and test_p0_reconciliation.|
|P2.07|I|48-hour automatic rebalancing, preferences and exam schedule|test_p0_reconciliation passes cadence, locks and disabled auto-replan. Validate worker cadence, overlap and deadlines in Staging.|
|P2.08|V|PlanPatchProposal ownership, token, stale revision and rollback|scenario 20, test_final_acceptance_journeys and hardening §4. Undo preserves completed work.|
|P2.09|I|Active Study, Review Bank and Written Questions completion|integrations_v3 and task_progress. Check exact versions, reopen and calendar rollover in release QA.|
|P2.10|P|Flashcards to Study Plan|Saved companion and bundle material exists. Independent scheduling and graded feedback loop not established.|
|P2.11|V|Intervention response, cooldown, escalation and measured outcomes|test_p2_decision_engine_scenarios 14–18.|
|P2.12|V|Personal recovery bundles, provenance, stale source and entitlement isolation|bundles.py, hardening §5 and scenarios 19/21.|
|P2.13|V|Starmo and Starsea modes, quiet hours, daily limits and typed plan actions|starmo.py, hardening §6 and scenario 22.|
|P2.14|I|Always reachable assistant and deterministic fallback|StarmoIntelligencePanel, Study Plan drawer, assistant_v3 and starmo.py. Premium server checks remain. Device and outage responsiveness unmeasured.|
|P2.15|V|Activity through event, outbox, memory, graph, decision, bundle and plan|test_final_acceptance_journeys. Delayed outcome tested separately.|
|P2.16|I|Adaptive strategy measurement|record_strategy_outcome and compute_adaptive_strategy_profile are observational. No longitudinal effectiveness evidence.|
|P2.17|I|Full platform UI and Admin 3.0 management|Mocked browser journeys and separate DRF permissions tests. No combined live stack signoff.|
|P2.18|D|Staging P2 controlled activation|Default off, isolated PostgreSQL flags exercised. Live state unknown.|
|P3.01|DEFERRED_OUT_OF_CURRENT_SCOPE|Instructor-authored Active Course editor and versioned interaction timeline|v1 §§20–21. No matching integrated authoring workflow found.|
|P3.02|DEFERRED_OUT_OF_CURRENT_SCOPE|Optional course player with seek, speed changes, skips and resume|v1 T03. Existing reader does not establish this contract.|
|P3.03|P|Optional Active Reading and saved multi-device progress|The normal Focus reader Study menu offers opt-in recall from reviewed cards on the current page and source version. Chromium and WebKit verify activation, reveal, deactivation and rejection of a stale response. Concept links, difficulty feedback, practice recommendations and cross-device continuity still need acceptance evidence.|
|P3.04|P|Editable adaptive Smart Session using existing educational activities|Active Study, Focus and recovery activities exist. No complete mixed session workflow identified.|
|P3.05|DEFERRED_OUT_OF_CURRENT_SCOPE|Human-selected clips and permissions|Course and video licensing deferred by the owner.|
|P4.01|I|Google discovery, capabilities and approved free models|Discovery follows every page before reconciling models. Mocked checks cover page tokens and preservation of verification on incomplete responses. Live model capabilities, quotas and eligibility still require authorized project evidence.|
|P4.02|I|RPM, TPM, RPD, reserve, shared pools and per-user limits|ai_quota, retry and probe reservations. No live limit reconciliation or concurrent Google quota stress.|
|P4.03|I|Health, latency routing, circuit recovery and failover|ai_router and mocked test_google_ai_integration. No provider performance evidence.|
|P4.04|I|Response caching and privacy filtering|ai_privacy, scoped keys and mocked cache. Free text is not proven anonymous.|
|P4.05|D|Student conversation, grounded generative explanations and search embeddings|Student approval hard-off. Local deterministic flows remain.|
|P4.06|B|Live model availability, free eligibility, compliance and actual zero spend|No authorized project, billing proof or age, privacy, region and provider signoff.|
|P4.07|V|Admin Google emergency disable and audit|test_google_ai_integration verifies flags and model shutdown. Cloudflare transport unchanged.|
|P4.08|P|Personal Sheets, Questions and Flashcards on demand and automatically|generate_grounded_artifact supports drafts. Automatic delivery, review and lifecycle incomplete.|
|P4.09|P|Scientific validation, deduplication and publication controls|Admin validation before publication and MCQ checks. No comprehensive scientific or semantic duplicate evaluation.|
|P4.10|V|Authorized provenance and isolation of generated drafts|Personal drafts persist an owner and published source version. PostgreSQL tests cover owner-only export and deletion, memory reset, generation epoch fencing and source provenance. Historical rows have no inferred owner or student access.|
|P4.11|I|Unverified generations isolated from grades and authoritative memory|Draft creation does not emit scored evidence. Verify every downstream importer.|
|P4.12|I|Smart Search lexical and semantic relevance|Published target checks, cohort filters and mocked embeddings. Evaluate recall, revocation and stale previews.|
|P4.13|V|Mapping drafts and deterministic candidate binding|test_medical_dental_mapping_selection_and_abstention. No approval or auto-publication by ranking.|
|P4.14|P|Mapping confidence and unseen medical/dental accuracy|Six simple cases only. No held-out clinician-rated set.|
|P4.15|I|Existing Written Questions Cloudflare path|Unchanged written_ai_transport. No live provider regression check.|
|P5.01|P|Collective improvement and avoiding repeated generation|Reviewed shared bundles and quality signals exist. No validated privacy-preserving collective optimizer.|
|P5.02|M|Instructor intelligence with aggregate analytics and small-cell suppression|Admin analytics do not establish instructor access, thresholds or disclosure controls.|
|P5.03|P|Advanced analytics and continuous optimization|Outcome records and delayed verification exist. No validated feedback policy or recall gain per study minute.|
|P5.04|B|Effectiveness study design and rollout|Owner must approve cohort, metrics, minimum cells and evaluation windows.|


## Controls and integration findings

|Switch|Direct parents|Staging rule on this branch|
|---|---|---|
|intelligence_core|none|Default on, stored false wins|
|content_quality_quarantine|intelligence_core|Default on, stored false wins|
|knowledge_map|intelligence_core|Default on, stored false wins|
|history_backfill|intelligence_core, content_quality_quarantine|Forced off|
|smart_recovery_v1|intelligence_core, content_quality_quarantine, knowledge_map|P2 opt-in required|
|personal_bundle_deterministic|smart_recovery_v1|P2 opt-in required|
|starmo_proactive|smart_recovery_v1|P2 opt-in required|
|google_ai_gateway|intelligence_core|Google default opt-in, separate transport gate|
|google_ai_starmo|google_ai_gateway|Google default opt-in, student gate closed|
|google_ai_generation|google_ai_gateway, personal_bundle_deterministic|No default enable|
|google_ai_decisions|google_ai_gateway, knowledge_map|No default enable|
|google_ai_embeddings|google_ai_gateway, knowledge_map|No default enable|

The P2 environment prerequisite is `STAGING_INTELLIGENCE_P2_ENABLED`. With opt-in true the three defaults are on only for missing rows. **Set explicit false rows before opt-in** if enabling one at a time. With opt-in false all three are forced off. Use the effective DAG, not a successful toggle response, as the check. P2 Admin mutations require content management permission. Student interventions and bundles retain server entitlement checks. Export, reset and plan rollback remain independent of activation. Cache fallback is one second when the shared epoch file cannot be updated. Live Staging values and deployment identity were not read.

### Changes and residual risks

* **a3f92c98** accepts a correct Review Bank answer recorded on the task creation clock tick, while keeping strictly newer evidence mandatory after manual reopen.

* **90df8e62** connects the Staging settings to Compose and prevents environment opt-in from overriding emergency disable. Strict booleans prevent the string “false” from enabling flags, AI consent or personalization.
* **97bd6830** isolates filtered imports from global checkpoints. Focus groups owners and participants in session order, avoids filtering an already sliced query and keeps participant-only accounts in scope. A fresh flag read between pages can stop without losing the last committed checkpoint. Cursor errors retain exception classes rather than raw data.
* **fbcd9211** uses Study Plan 3.0's own capacity policy, including date overrides, weekly preferences, exams and beginner limits. Confirms against the saved revision, rechecks opt-in, entitlement, exclusions, deadline and manual capacity. Blocks cross-account intervention references. Retains the 80-item pool and existing scheduler. No second planning engine was added. Review the automatic branch against simultaneous plans, manual reopens, changed deadlines and rollback after intervening edits before rollout. A rejected atomic transaction may roll back an attempted expired/cancelled status update. Do not equate rejection with persisted cancellation.
* **13a23865** requires independent free-model approval, discovery method compatibility and a separate transport gate. Reserves quota for probes and retries, checks shutdown between attempts and scopes cached responses by account, schema and operation. Requires published question and sheet sources in the learner's cohort, rechecks search targets, strengthens MCQ checks, blocks direct draft publication and binds mapping drafts to the selected concept. These controls do not certify scientific truth.
* Backfill supports `questions`, `question_retries`, `assessments`, `active_study`, `learn_from_others`, `review`, `written`, `written_exams`, `explain_attempts` and `focus_sessions`. Passive event builders are not automatically historical sources. Dry-run checks database suppression but does not reconcile the external ledger. Live execution reconciles first. Use one controller per source until simultaneous runners and late completions before a saved timestamp have been evaluated.
* The separate Study Plan assistant and its Cloudflare budget checks remain. Existing Written Questions 2.0 transport was untouched. No obsolete path was proven removable. Starmo and Starsea keep their on-demand UI and mode-specific nudges. Google chat and search can assemble raw free text, so **do not open the student gate** without consent, regional and age rules, effective redaction and per-request eligibility. Retest all legacy provider paths before any rollout.
* External Google execution needs `GOOGLE_AI_ENABLED=true`, an effective gateway, free-only policy, credentials and a model on the operator-maintained `GOOGLE_AI_FREE_MODELS` list. Student calls additionally require `GOOGLE_AI_STUDENT_APPROVED`, fixed false in base settings. No keys, paid account, live discovery, quota dashboard or provider traffic were used. Discovery is limited to a page and may retain earlier state for omitted models on a partial response. Validate all pages and each provider method, including the decisions endpoint, against a project with independently verified billing disabled. Registry defaults and local counters cannot prove current provider pricing or limits.

### Knowledge Graph

The six deterministic cases selected the expected candidate in four direct English/Arabic examples (renal filtration, cardiac output, enamel prism and dental pulp) and abstained for two unrelated or tied examples. All remained drafts. This is a regression check for candidate selection, not scientific accuracy. No real curriculum coverage percentage was measured. Before activation, export counts of eligible current versions and approved non-quarantined anchors by cohort, year, subject, target kind and language. Separate missing, stale and ambiguous links. Prioritize exam-critical unmapped questions, page ranges and flashcards. Have two reviewers label a held-out set containing synonyms, look-alikes, cross-year prerequisites and negative examples. Adjudicate disagreements and report precision, recall, abstention, confidence calibration and sample size per group. Publish only approved links and recheck after source replacement.


## Executed evidence

See [reproduction steps and logs](docs/intelligence-readiness/README.md). Tests ran locally on Windows with Python 3.12.16, Django 5.2.20, PostgreSQL 18.4 and Node 24.22.3. Docker was absent. This is neither a VPS measurement nor a Production-equivalent acceptance run.

|Check|Observed result|
|---|---|
|Migration-backed Intelligence and graph|56 passed, including scenario tests, flag persistence, privacy, entitlement and PostgreSQL concurrency. Provider transport mocked.|
|Broader database run|278 passed across Intelligence, Knowledge and Study Plan excluding the separately executed apply-preview file. This run began before the last adapter edits. Targeted tests were repeated on the updated code.|
|Study Plan preview and Review Bank|9 passed after a3f92c98. Creation and first correct answer may share a timestamp. Reopening still requires a strictly later answer.|
|Schema and lint|Fresh test databases migrated on PG18.4. Django makemigrations --check --dry-run reported no changes. Ruff checks passed on changed backend Python.|
|Frontend|4/4 targeted Node tests passed. Release runner 1,037/1,051 passed, 14 failures including Admin codes navigation, reader, service worker, public pages, checkout and split-view checks.|
|Browser|Vite development server and API fixtures. 21/22 first run, Chromium Admin preview timed out. Serial rerun 11 Chromium and 11 WebKit passed. No built-bundle or live API claim.|
|Staging scripts|4 passed and 1 failed plus 17 subtests passed. With OpenSSL available the private-directory mode check observed 0777 vs 0700 on Windows. Repeat on Linux.|
|Vite release build|Blocked by public-knowledge evidence for MaterialsDirectory.jsx and Materials.jsx. Review the affected public claims, test and regenerate evidence through the existing workflow. No hash bypass.|

Earlier experiments matter. First broader run had 283 passes and one Review Bank failure. A fresh preview-only run reproduced it with seven passes and one failure. Diagnostic reruns sometimes passed. A fixed timestamp regression reproduced the missed completion before the fix. Skipping migrations yielded 129 passes, 36 failures and 121 setup errors. Reused databases also lost role and product seeds after transactional flushes. These runs were not used for signoff. The final preview rerun used the migrated isolated database with role, catalog and entitlement seeds restored. The 56-test subset overlaps the larger run. No repository-wide Django, all-browser, CI, release-image, remote backup-restore or live Google acceptance result is claimed.

### Performance

The 65.74-second local service benchmark used 12 synthetic students and 120 answer writes per arm. P95 increased from 52.24 to 55.53 ms (+6.30%, within that script's 10% check in this run only). 290 events drained, zero dead letters. Outbox and decision tick p95 were 1,014.76 and 1,690.97 ms respectively across 15 observations. Recommendation/Starmo read p95 was 53.77 ms. Only one timed queue snapshot was captured. It cannot establish sustained lag or resource headroom.

HTTP used loopback Waitress with 12 threads, a separate in-process polling thread and 200 synthetic subscribers. The original retry workload returned 187 HTTP 400s, all retries. It did not ensure prior answers or supply retry keys. Commit 3a3301a5 corrects both. The corrected run recorded:

|Clients|Timed requests|2xx|Throughput/s|P95 ms|Combined process RSS at tier end, bytes|
|---:|---:|---:|---:|---:|---:|
|20|120|120|11.56|2,581.68|142254080|
|100|400|400|12.41|8,636.85|148201472|
|200|600|600|12.38|16,323.94|150880256|

Throughput plateaued while latency increased. 196 outbox entries and 39 dirty concepts remained before drain. After draining, 511 events were processed with zero dead letters and zero dirty rows, 477 decisions and 294 interventions. These totals include setup activity. Database size grew 3,768,320 bytes over the measured interval. RSS includes both client and server and excludes PostgreSQL. The database used a schema-only test template for benchmarks. Test contention, Windows filesystem overhead, local WSGI, and absent container caps prevent direct comparison to Staging. No claim of long-term growth, memory safety, optimal query plans or production responsiveness. Repeat in an isolated Compose stack under the existing 512 MiB DB, 768 MiB backend and 256 MiB intelligence scheduler limits. Capture per-endpoint SQL counts, slow queries, lock waits, cache hits, backlog age and process RSS before choosing indexes or worker changes.

## Deployment gates

**4/10 passed (40%)** on this audit's release checklist. All gates are required for broad activation.

|Gate|Outcome|
|---|---|
|PostgreSQL migrations and drift|Pass|
|Focused backend regression including locks, privacy and journey|Pass. Full Django regression remains open. The reused database showed missing seed data and the run was interrupted.|
|Targeted frontend and both browser engines in local fixtures|Pass. 78/78 targeted Chromium and WebKit tests at 236210e9. The full browser matrix remains open.|
|Complete frontend release tests and artifact build|Pass. 1,051 release tests and the production build passed at ca9f0088.|
|Isolated Staging deployment identity, permissions and effective flag smoke test|Open|
|Production-equivalent load, latency, backlog and resource limits|Open|
|Authorized historical reconciliation, recovery and backup restore drill|Open|
|Live AI capabilities, project eligibility and compliance approval|Blocked|
|Representative mapping, scientific accuracy and delayed outcome evaluation|Open|
|Confirmed scope, remaining phase acceptance and owner release decision|Open|

## Activation and rollback runbook

1. Use a disposable synthetic Staging project. Verify branch SHA and image digest, DB identity, backups and isolated storage first. Run the existing staging validator through `scripts/staging/control.sh status`. Do not use a production environment file. No step below was applied remotely.
2. Leave Google transport, Google defaults and historical writes off. Record raw and effective flags plus prior configuration. Set all P2 rows explicitly false in Admin before setting `STAGING_INTELLIGENCE_P2_ENABLED=true` in the isolated .env.staging. Recreate the backend and scheduler services through the existing approved Staging process. Confirm matching settings and shared epoch storage on every worker.
3. Confirm core, quality and knowledge are effective. With a content manager enable recovery, deterministic bundles and proactive mode one at a time. These are system-wide flags in that environment. Use synthetic premium, expired and unrelated cohort accounts. Verify persistence after restart, checkout-free entitlement decisions, quiet hours, dismissal cooldown, source quarantine, explicit patch preview, stale conflict, undo, reset and delayed unseen verification. Inspect pending, dead-letter and dirty queues. Stop if latency rises, isolation fails or repeated interventions appear.
4. For a permitted synthetic dry-run use Admin 3.0 Decision Engine preview. It is bounded to one page per source and writes only an audit receipt. In an isolated test fixture with the history gate enabled, run `python manage.py backfill_intelligence_events --dry-run --batch-size 50 --max-batches 1`. Verify suppression reconciliation and source counts before any separately approved live operation. No real backfill authorization is implied. To pause, disable history or a parent and let the current batch commit. After validation resume without resetting the global cursor. Single-account scans replay idempotently from the beginning. Never use force to circumvent an operational stop.
5. For P2 rollback use the Admin emergency disable, verify the three effective states on every worker and remove Staging opt-in. Use student rollback for previously applied proposals where appropriate. For AI, use Admin emergency kill, turn off transport, clear eligibility and confirm no outgoing traffic. Keep Cloudflare Written Questions separate. For a code rollback redeploy the prior verified digest only through the established Staging workflow. No new schema migration is required. Keep events and privacy suppression records intact.
6. Before wider release, obtain the missing original v3 signoff or approve a reconciled inventory. Confirm remaining Active Reading, Smart Session and instructor acceptance details and who may publish. Approve evidence thresholds for mapping and delayed-recall improvement, aggregate disclosure limits and pilot cohorts. Separately authorize any real backfill scope, rate and maintenance window. Require project-level billing proof and privacy, age, regional and provider clearance before reconsidering student AI. No price change or paid model is proposed.

## Remaining engineering work

Resolve the failing release tests and stale public knowledge, then rerun a bundled browser suite and the full Django suite on Linux. Rehearse the operational gates above. Test simultaneous backfills, late completions, opt-out during work, restoration from backup and quota contention. Confirm question and sheet scope with descendant and added-subject policies, handle stale embedding text and revalidate per-student artifact ownership, deletion and consent before serving saved drafts. Validate actual study time and exam relevance on multi-plan timelines. Compare repeated-intervention rates and independent delayed recall per study minute against a baseline with sample sizes. Existing strategy records do not demonstrate causal improvement. Keep P3 and P5 workflows that lack confirmed specifications outside activation until reconciled.
