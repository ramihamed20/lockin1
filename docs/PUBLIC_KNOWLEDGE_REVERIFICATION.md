## 27 December 2026 — Drawer activity calendar

Reviewed the exact changes to the watched calendar helper and its tests. The
existing progress calendar calculation is unchanged; the new drawer helper
selects the seven dates ending on the server's today and marks recorded days
from the server's qualified-day list. Missing or uncovered dates remain
unknown; duplicate and future records do not produce phantom activity. This
preserves the published progress claim in both languages: recorded activity,
not a guarantee of grades or ranking. The existing progress tests and new
drawer calendar tests passed (53 targeted frontend tests total). The previous
normalized LF digests matched before refreshing the two watched files.
Browser execution and physical-device verification remain required.

## 27 December 2026 — Staging Google layout preview

Reviewed the exact AuthPage diff against the verified 0.1.7 source. The disabled
Google button is rendered only for immutable staging builds when the provider
is not configured. Actual authorization still requires provider availability and
the existing backend sign-in flow; production hides an unconfigured Google
provider as before. The account, need-account and account-security entries
remain accurate in Arabic and English: study data stays account-scoped, access
remains permission-gated, and no public provider availability claim was added.
The auth unit suite (52 passed) and focused account OAuth/connected-account
backend suite (53 passed, 2 skipped on SQLite) were run. Reviewed the prior
verified digest and refreshed only AuthPage to `6d03dc26f03fcbfc2b3ec51aee21bb4842dfd23b9f5af0943995435350b0f049`
(normalized LF SHA-256). Browser and full CI verification remain required.

## 15 December 2026 — Review browser startup synchronization evidence

Compared the complete watched `frontend/e2e/review-bank.spec.js` at `0d33e825` and `b5fe2d7c`. Removing the single helper import and eleven added readiness waits reproduces the prior file byte-for-byte. The helper only waits for the actual root inert state to clear and the startup overlay to disappear; it does not alter application state or suppress motion. All original review assertions, mocked API data, actions and conditions remain intact. Reviewed the review feature and find-mistakes, saved-mistakes, repeat-mistake, mastered-question and empty-review help claims. No production review code, grading, persistence, eligibility, scheduling, published copy or availability changed.

Verified the previous normalized UTF-8/LF SHA-256 against the registry before updating only the watched test digest to `b8e53b3926f49c6b5d3515b22b59be2d2dbe2025477fe00cd140964e626ff771`. This is an exact test-diff and claims review, not a successful rerun; the two previously failing review browser cases still require CI execution. All required evidence and browser gates remain enabled.

## 15 December 2026 — Touch pinch release evidence review (pre-deployment)

Compared `5b24ccb7` against the previous verified reader source. Its only runtime
changes suppress touch-pinch release velocity, require existing gesture-intent
distance before the remaining finger starts panning, and prevent that continuation
from triggering inertial scroll or horizontal page turning. Wheel zoom and normal
single-finger scroll retain their existing paths.

Reviewed the published reader, private notes, original PDF and conditional
Active Study / custom study / Pomodoro help entries watching
`frontend/src/pages/CatalogFocusWorkspace.jsx`. The patch does not change
content entitlement, study-mode readiness, grading, question availability, PDF
bytes, annotation persistence, sharing or synchronization semantics. No public
copy, availability, or crawler policy has changed. The existing digest was
recomputed and matched before replacing only that watched SHA-256 with
`bfbd8746b053105f259352ccd4d6c50a0085325071a8ca83aaadde95ac912e0e`
(UTF-8, normalized LF).

This is a source-diff and claims review, not an executed browser test or device
acceptance. The new staggered-release regression test still requires execution.
The public evidence gate and all required CI checks remain enabled.

## 15 December 2026 — Pinch focal Y and orientation reading-position review (pre-deployment)

Reviewed the exact diff in `frontend/src/pages/CatalogFocusWorkspace.jsx`:
1. In `keepPdfFitted`, tracked stage height alongside stage width and preserved the vertical viewport midpoint when both dimensions change (tablet orientation rotation) at unchanged manual zoom in vertical mode.
2. In live pinch zoom-in, restored focal-exact vertical tracking (`renderedScale <= pinch.initialScale + Number.EPSILON`) while keeping zoom-out elastic and deferring physical scroll-bound reconciliation to release.

No annotation persistence, ownership, original PDF bytes, content entitlement, Active Study readiness, grading, question inventory, Notes sync, or Pomodoro logic changed. All 22 affected public knowledge entries retain their existing scope and wording. Refreshed only the watched `frontend/src/pages/CatalogFocusWorkspace.jsx` digest (UTF-8, normalized LF) to `9e709172bd9a2be6bae0046bb41b7aede69aaf8cebe6c4843ac2c7a3afbf58c8` in `frontend/content/public-knowledge.json`. The evidence verifier remains enabled and mandatory.

## 14 December 2026 — Wheel input and zoom-lock source review (pre-deployment)

Compared the complete watched reader file against the preceding verified evidence.
The only changes are bounded wheel delta normalization, an early zoom-lock guard,
and passing the existing zoom-lock state to the two zoom control components.
No annotation persistence, ownership, original PDF bytes, content entitlement,
Active Study readiness, grading, question inventory, or Pomodoro logic changed.
The published notes, eraser, privacy, PDF-original and conditional Active Study
help claims therefore retain their existing scope. Only the watched reader digest
was refreshed to `147d63b4ae2d608697ae5f9a4fb2540f0a885976c602617240f1426ba4b49543` (UTF-8, normalized LF). Wheel sensitivity remains
within the existing motion unit-test ceiling. This is an exact source-diff review,
not a browser test pass or certification of production. The evidence verifier and
all mandatory CI gates remain in force; browser verification is still pending.

## 20 November 2026 — Per-sheet download/export administration (pre-deployment)

Reviewed the new logical-sheet `LearningObject.block_file_export` policy and the
actual reader and delivery paths. This feature does **not** remove the ability to
read a published PDF or write/erase private notes, change Active Study readiness,
unlock unpublished questions, or publish student annotations. The new admin toggle
applies to both University and Lock-in editions and their summary PDFs; it persists
across document revisions and future uploads of secondary editions. On a blocked
sheet, protected `/files/<uuid>/download` rejects student requests, and the Focus
reader removes Share/Export UI and checks the current server policy again before
assembling PDF or PNG exports. Personal user-owned documents remain separately
exportable. Screenshots, developer access to already-delivered viewing bytes, and
previously downloaded files cannot be revoked by a web application; this is an
app-level export control, not DRM.

Cross-checked the published public knowledge evidence that watches
`frontend/src/pages/CatalogFocusWorkspace.jsx`: notes/pen/highlighter/eraser/text
and private-note guidance remain accurate because editing/saving notes is not
disabled; the `pdf-original` answer only states that marks do not modify the
original, and does **not** promise unrestricted PDF export. The qualified
Active Study, page-bank, Pomodoro, and readiness claims remain unchanged.
No student-facing public knowledge copy, availability, or sitemap route needs
expanding. Updated only the reviewed source SHA-256 digest (normalized LF) to
`52f71c5c652ceb6ef1c6ab40432b3dcb0dd532fb6f830816adfd67e385ea9f14`
in `frontend/content/public-knowledge.json`. The verifier remains enabled.
This is code/evidence review; a production release still requires all backend,
frontend, browser, and container CI gates to pass for the exact commit.

## 8 November 2026 — Follow-up Focus reader evidence verification

The unified release changed `frontend/src/pages/CatalogFocusWorkspace.jsx` after the previous evidence review, mainly for responsive PDF zoom and its minimum zoom scale; the subsequent lint-only removal of an unused FIT_READING_WIDTH import changes no runtime behavior. The browser-width guard was then corrected so a 1280px desktop viewport retains the 120% zoom floor even when its document stage is narrower; this does not change the conditional public availability statements. Reviewed the current source against the existing published help inventory and relevant code paths before refreshing the single source digest. Normal Study remains available independently of server-gated Active Study; custom Active Study is still bounded to 10 pages, 30 questions, and per-page question inventory; Pomodoro remains conditional on a prepared run, with a 40-question page test maximum and its separate presets. Notes remain local-first with explicit error state and deferred server synchronization, not a guarantee of immediate multi-device sync. Reader annotations do not modify the original PDF and sharing still requires explicit action.

The source SHA-256 for `CatalogFocusWorkspace.jsx` is `e4aa36f5fe1272143ec44f283f641c791a52c5500e4834e2eaf40740472a5219` (UTF-8, normalized LF). Only that watched digest was refreshed in `frontend/content/public-knowledge.json`; no public answers, availability claims, gates or crawler routes were broadened, and no verifier was bypassed. This is a source-and-claims review, **not** proof that browser tests, Docker images, production deploy or staging smoke tests passed. CI remains required for the exact new head.

## Follow-up release evidence review — 8 November 2026 (inspector prop cleanup)

Reviewed the exact diff in `frontend/src/pages/CatalogFocusWorkspace.jsx` after removing three unused props
(`activeFavoritePen`, `favoritePenCount`, `onToggleFavoritePen`) from the
`ToolOptionsPanel` call. The corresponding duplicate favorite-pen control had
already been removed in the inspector; the `FavoritePens` panel strip still
owns save, apply, replace and remove actions. No PDF bytes, annotation persistence,
access gates, grading, Review, question availability, privacy or Pomodoro logic
changed. Consequently the existing qualified public help for notes, pens,
Active Study and reader availability remains accurate; no new capability is
advertised. Only this reviewed source digest was refreshed. This is a source
review, **not** a browser pass or authorization to merge; the independent CI
and staging checks remain mandatory.

## Unified release source-evidence review — 8 November 2026

This review applies only to the unified release branch. The source evidence gate
remains enforced; no public marketing capability was added by this change.

- `frontend/src/lib/i18n.js`: reader, account, Active Study and Review strings
  are still UI text. None is used to grant cohort or content permissions. Public
  availability statements remain limited by the existing published-content,
  cohort and subscription conditions.
- `frontend/src/pages/CatalogFocusWorkspace.jsx`: reviewed focus toolbar,
  annotations, page navigation and Active Study integration. Reader tools do
  not replace the underlying PDF, unlock unpublished banks or share a student's
  private notes by default. Existing conditional Active Study and Pomodoro
  statements remain qualified in the public knowledge inventory.
- `frontend/src/pages/Review.jsx`: reviewed use of the account-scoped Review,
  daily and Weekly Recall API endpoints, the bounded daily question selector,
  optional Knowledge surfaces and the conditional weekly flow. The public
  Review/Weekly Recall wording remains conditional, not a guarantee that any
  specific student has eligible questions.

Only these three changed source-evidence digests were updated following that
claim review. The gate was **not disabled**. This is a source-level review, not
proof of live deployment, browser compatibility, PDF rendering, notification
delivery or completion of backend/CI tests. Required regression tests, image
builds and staging acceptance still gate any production merge. If these source
files change again, this review and their digests must be repeated.

# Public knowledge evidence review — 14 October 2026

## 8 November 2026 — unified-release source evidence review (pre-deployment)

Review scope: the five drifted evidence paths in the public registry, not live production.
The full-file verifier is intentionally retained. Changes were cross-checked
against the registry's published, conditional feature claims and associated
repository tests; these checks **do not** establish physical-device behavior,
production PDF durability or an external mail-delivery guarantee.

- `frontend/tests/materials-catalog.test.js`: reviewed cohort/catalog assertions,
  including medicine and dentistry-specific catalogs and account-scoped access;
  the public registry still limits availability to the user's published cohort.
- `frontend/src/lib/i18n.js`: new interface and assistance wording is not a
  public promise that every cohort has AI translation, flashcards or other tools;
  the published help remains conditional on actual access and prepared content.
- `frontend/src/pages/CatalogFocusWorkspace.jsx`: reader, annotation,
  customization and Split Screen changes reviewed against conditional PDF,
  private annotations and prepared-question help; these still describe the
  original file as unchanged and do not guarantee uninterrupted sync.
- `frontend/src/pages/Review.jsx`: review and Weekly Recall interface changes
  retain the source-of-truth server queue and readiness constraints in the
  existing published help. The public claim is not generalized to every item.
- `backend/apps/study_plans/review_priorities.py`: exam awareness is explicitly
  gated on Study Plan V2 enablement, user cohort and optional allowlist, with a
  14-day horizon. The publicly documented Review Bank remains due-item based;
  no universal exam-readiness recommendation is advertised.

The refreshed source digests are a code-review acknowledgment only. The release
remains blocked until CI browser, backend, container builds and staging checks
pass for the exact release commit, with migration/rollback review. Any later
change to these evidence files must trigger a fresh verification.


## Automatic PDF downloads — 29 October 2026

The follow-up hardening review covers two additional source changes: App waits
for account cleanup before starting the first sync and cancels obsolete effect
callbacks; i18n's existing Clear Downloads confirmation now explicitly says
automatic downloads will be turned off. Reviewed published feature requirements
and account/materials/reader/privacy/support Help claims retain their meaning:
publication, subscription, account isolation, original PDF content and server
grading rules are unchanged. Refreshed only these two affected source digests.
The evidence verifier remains enabled. Timeout, truncated/oversized content,
rollback, removal, session-race and shared-file authorization regression tests
cover this iteration. Browser execution remains unverified in this environment.

Reviewed the affected published feature requirements and Help answers before refreshing
only the App.jsx and i18n.js evidence digests. App now polls the authorized offline
manifest while visible; its existing authenticated and subscription routes are retained.
The two changed translations describe automatic sheet/summary downloads while Lockin
is open. No published account, cohort, edition, annotation, question, Review, XP or
support claim changes. Downloading a PDF does not prepare an Active Study bank;
question bundles remain separately selectable. Signed offline leases, current-session
checks, private account caches and authoritative access denials remain enforced.

The public evidence verifier is retained unchanged. Unit checks cover default downloads,
new/replaced files, local reopens, interruption, foreground reader priority, account
switches and uploads during a large download. Browser execution is pending because
the browser download returned an incomplete archive in this environment. This review
does not certify live deployment, unlimited storage retention or closed-app downloads.

The production gate was correctly rejecting changed source digests. It remains enabled, with the same verifier and mandatory evidence checks. This review does not certify a release or turn the new Knowledge tools on.

## Reviewed source changes and affected claims

| Evidence paths | Actual change reviewed | Public claim assessment |
| --- | --- | --- |
| App.jsx | Deferred operations-session loading; optional dashboard trial | Public pages remain independent of account study routes; study still requires a session. |
| materialCatalog.js and materials-catalog.test.js | Account-scoped recent sheet history | Cohort/published catalog access and edition availability claims remain bounded; no universal-content claim. |
| Materials.jsx | Removed eager per-sheet Active Study availability fetching | Availability is resolved when opening a sheet; PDF publication still does not imply a prepared bank. |
| i18n.js | Added account error copy and optional Knowledge translations | Translation additions do not enable tools or promise AI. |
| CatalogFocusWorkspace.jsx | Existing Focus/performance and explicit annotation sharing changes; optional Knowledge panel and read-only MCQ links | Pen/eraser/text and Active Study rules remain documented as conditional; the privacy answer now explicitly describes deliberate sharing of a copy. |
| Review.jsx | Optional owned Knowledge shelf | Existing Review/Weekly Recall history and scheduling remain authoritative. |
| api/motivation.js | AbortSignal support for XP fetch | XP remains server-authoritative and is not an academic-grade guarantee. |
| AuthPage.jsx, Settings.jsx and accounts/tests/test_api.py | Field-aware errors and email/verification behavior | Account access remains authenticated; actual outbound delivery remains explicitly uncertified. |

Paths in this table are repository-relative under frontend/src, frontend/tests or backend/apps, as recorded in public-knowledge.json. Only the eleven changed paths identified by the gate were refreshed. Unchanged evidence digests were retained. Published help text was read before the refresh. No new Summary/Map/AI marketing capability was published.

## Evidence and limits

The complete frontend run before this refresh had 667 passing cases and three public-evidence failures. These failures matched the stale-gate rejection. Direct Knowledge tests, account isolation tests, existing catalog/reader/Review node tests and strict lint were included. The full frontend suite, generated-page checks and ordinary production build must be rerun after regeneration; final results live in UNIFIED_LEARNING_NEXT_INCREMENT.md.

The isolated PostgreSQL migration and 21 Knowledge tests passed, including first-save locking and the new owner/current-bank MCQ link contract. The native Windows PostgreSQL runtime later panicked during fsync; full PostgreSQL verification remains blocked. The complete backend behavior run uses the repository's explicit SQLite mode with its coverage gate, and its final successes/failures are reported separately. This review does not reinterpret SQLite as locking or durability evidence.

The gate was not disabled or narrowed. Public help still states that permissions, published content and account availability control access. Production rollout, real-device Pencil/dictation, provider AI and outbound email delivery remain outside this evidence.

## Final re-review

Concurrent dashboard changes were reviewed again: App imports dashboard styling and presents offline status inline on dashboard routes; other routes retain OfflineIndicator. The current English/Arabic copy and annotation-sharing copy were reviewed without modifying them. The reader's restored-result shortcut reads the owned run/attempt and opens a prepared Explain question; it does not change scoring or progression. Only these three newly changed evidence paths were reverified in this pass.

Final complete suites passed: frontend 674/674; backend 1093 passed and 26 skipped in explicit SQLite mode, with 85.99% coverage. Both frontend type projects, strict lint, the unchanged public generator --check, ordinary production build and existing bundle budgets passed. The final PostgreSQL/real-browser limits are recorded in UNIFIED_LEARNING_NEXT_INCREMENT.md; no release or paid AI enablement is certified here.

## Study Plan review — 16 October 2026

The published Arabic answers for product access, PDF tools, annotation privacy and Active Study were read again before refreshing evidence. Current `CatalogFocusWorkspace.jsx` still opens the authenticated Normal/Active selector, gates questions by the server range, confirms restarts, keeps original PDF bytes separate from annotations, and exposes annotation sharing only as an explicit user action. The earlier reader change adds a prepared explanation link to restored results; it does not change these claims. The complete frontend behavior run passed 689 tests; its three failures were two stale-evidence checks and an outdated expected document payload. The latter now asserts the existing `fileId` and `offline` fields, also reflected in the corrected return type. Reader/Active Study/annotation unit checks passed in that run. Reader browser validation and final build results are recorded in `STUDY_PLAN_V2_RELEASE.md`.

The current changes to `App.jsx` only load and route Study Plan; the changes to `i18n.js` add planner translations. Authentication, published-content gating, answer storage and the other published feature instructions were reviewed as unaffected. The feature registry now opens Study Plan. Its inventory record is updated to account-owned planning with self-reported completion; `publicDocumentable` remains false, and no public Study Plan guide, AI or academic-outcome claim is added.

Only these reviewed digests were refreshed: `App.jsx`, `i18n.js`, `CatalogFocusWorkspace.jsx`, and `featureAvailability.js`. In particular the changed, withheld email-delivery evidence was not re-certified. The public verifier remains mandatory and unchanged. This review does not certify live deployment, PostgreSQL concurrency, actual-device input or outbound mail.

## Combined feature review — 17 October 2026

Study Plan V2 is integrated after the page-based Active Study and Pomodoro changes. The shared translation catalog retains All Questions, Pomodoro and planner messages in both locales. Existing Active Study help keeps its new-sheet eligibility, page selection and question limits; planner routing remains account-owned, with self-reported completion and no XP or AI promise. Only the combined translation and feature-availability evidence digests were refreshed after resolving their merge conflicts. The other evidence and generated pages retain the reviewed changes from both branches. The public verifier remains unchanged.


## Page-bank question limits — 18 October 2026

Re-reviewed the published Arabic and English Active Study capability and Help answers against the new page-bank import and selection behavior. They already describe the count per page as **up to 15**, the custom 30-question cap, the Pomodoro 40-question cap, and the requirement for a prepared sheet. Those are limits rather than promises of that many available questions; the updated bank accepts 1–15 supported questions per eligible page and chooses no more than the number actually available. Empty pages and over-cap new pages are rejected. Legacy uniform 20-question banks continue to serve only their first 15 questions. Final exams retain exact configured totals; existing questions, permissions and stored progress are unchanged. Neither published text nor translations require changes. Only the two affected source digests were refreshed after inspecting the relevant answers and validation tests, without relaxing the evidence gate. These code-level checks do not certify a production deployment.

## Active Study custom inventory review — 18 October 2026

The public help's Active Study wording and student access boundaries were reviewed for the per-page question inventory change. This update does **not** claim more questions are generated or that a course has new questions. The server reveals only an ordered list of usable counts (capped at fifteen per source PDF page) for an already-ready bank, not its question text or answer keys. Both the student UI and offline runtime use these counts to cap **new** custom checkpoints at the least-stocked group, never more than 30 total. The server enforces the same cap and does so before replacing existing progress. Previously started custom runs may resume their stored settings; their delivered questions remain bounded by the available bank. Standard runs, published access rules, legacy banks, exam totals and XP policies were not changed here.

Changed evidence files `frontend/src/lib/i18n.js`, `frontend/src/components/shared/ActiveStudyCustomization.jsx`, `frontend/e2e/focus-active-study-customization.spec.js`, `backend/apps/focus/managed_active_study.py` and `backend/apps/focus/tests/test_page_active_study.py` had their source digests refreshed in the public-knowledge registry after reviewing these contract details. New unit, backend and browser regression cases exercise sparse banks, a short last checkpoint and old-session resume behavior. A passing GitHub production quality gate remains required for release; no VPS production deployment is asserted by this review.

## Focus release integration review — 24 October 2026

Reviewed the published help answers and source changes while integrating `codex/lockin0.1.4` with current `main`. The workspace extraction preserves sheet/edition/account scoping, access gates, source PDF immutability and annotation sharing boundaries. Phone tool cards, preset pens, page thumbnails and the zoom window change presentation rather than published content availability. The persistence browser spec now selects the renamed “Add text” menu item; its persistence assertions are retained. Material-catalog tests read the extracted workspace modules and cover the revised toolbar and reading-width layout. App bootstrap reuses the initial session request without bypassing session/access checks; auth language changes await the locale bundle before rebuilding validation messages. Translation additions label those controls and localize profile statuses; they do not publish unavailable product features.

The Active Study merge retains main's real question-inventory cap for new custom runs and its ability to resume older saved settings. It removes the superseded theoretical cap from `_runtime_plan`; the available-question check still runs before replacing existing progress. No answer text or keys are added to availability responses. Existing public guidance about prepared banks, per-page limits and conditional customization remains applicable.

Only the six changed evidence sources used by published entries were refreshed after this review: `frontend/src/App.jsx`, `frontend/tests/materials-catalog.test.js`, `frontend/src/lib/i18n.js`, `frontend/src/pages/CatalogFocusWorkspace.jsx`, `frontend/e2e/focus-workspace-persistence.spec.js` and `frontend/src/components/auth/AuthPage.jsx`. Non-public email/password/group-study items remain withheld; no delivery or deployment certification is claimed. The evidence verifier remains enabled and unchanged. Validation details are recorded in PR #67.


## Local-first PDF reader — 24 October 2026

Reviewed published Focus, annotation and Active Study guidance against the reader change. CatalogFocusWorkspace now remounts the reader when the document version changes, keeping annotations and study state attached to that version. Original PDF bytes remain separate from student work; account ownership, prepared-bank eligibility, progression and public feature availability remain unchanged. Only this reviewed source digest is refreshed; the mandatory verifier remains unchanged.

Explicitly opening a managed PDF now saves its fully received transport bytes after manifest size/signature/SHA-256 validation, without a second file fetch. Subsequent opens use the account's stored copy under a valid signed offline lease while metadata revalidates in the background. A known permission denial hides and blocks the cached reader without deleting notes; without a valid lease, a fresh server grant is required before local reuse. This does not predownload question banks or guarantee permanent browser storage, instant rendering, or a deployment. Unit coverage includes local-before-network resolution, corruption recovery, version identity and login fencing; real-browser coverage asserts automatic saving and no additional PDF transfer under the production CSP.


## Answer feedback and grading performance — 24 October 2026

Re-reviewed the published Questions, Review and Active Study guidance against these changes. Practice replay can show a verdict immediately only when a server-revealed correct-choice set belongs to the current question's offered option IDs. First answers still wait for authoritative server grading; retries still call the authorized server endpoint to count mistakes and earn no XP. No new answer keys are disclosed in question-list responses.

Active Study submissions retain the existing run/attempt row locks, transaction, immutable answers, progression, Review events and XP ledger. The batch path validates selections, loads held answers once and bulk-inserts new rows. Review validates correct attempts without creating an unnecessary write transaction; wrong-attempt writes retain their transaction and user lock. Published thresholds, eligibility, mastery and public availability remain unchanged. Regular answer endpoints also join the question version’s review context in the authorized question lookup; idempotent answer responses preload their recorded version and options. This removes repeat context queries without changing the request or answer payload. Refresh only the four reviewed changed evidence digests; the mandatory verifier remains enabled. Validation covers batch grading, rollback, replay, final-exam reward and concurrent duplicate submission, plus a browser test with the retry response deliberately stalled. No production latency guarantee or deployment is claimed.


## Optional device notifications — 24 October 2026

Reviewed the published guidance using App.jsx, Settings.jsx, i18n.js and the Active Study regression evidence. Settings only adds the device opt-in panel and the mobile-safe local notification call; account editing, session management, account-security instructions and support links remain unchanged. App changes only clear an account's push binding on sign-out/account switch and route existing foreground reminders through a service worker where supported. New bilingual settings labels do not publish new question, grading, payment or academic-outcome claims. The concurrent-batch fixture now recreates its administrator role after transactional test database flushes; its assertions and runtime behavior are unchanged. Only those four reviewed source digests are refreshed, and the verifier remains mandatory.

Web Push defaults off until keys and the deployment flag are configured. It forwards existing notifications to explicit device opt-ins, keeps private APIs uncached, and checks a session/account binding before showing or opening a notification. Existing daily reminders remain foreground-only. The public help is not rewritten to promise provider delivery, universal browser support or device verification. Setup and limits are documented in WEB_PUSH.md.

## Study Plan availability review — 25 October 2026

The normal Study Plan route is reopened through the product availability registry; its E2E-only query bypass is removed. Account-owned planning still requires an authenticated eligible account and connection. Completion remains self reported, without XP, automatic grading or elapsed-time certification. The inventory now describes Beginning/Normal/Custom accurately; publicDocumentable remains false, so no new public guide or outcome claim is published. App routing and the registry are the only changed published evidence sources. Other feature gates, authentication and content permissions remain unchanged. Regression tests now use the ordinary route and cover overdue navigation and stale editing/preview recovery. Evidence hashes are updated only for the reviewed App and registry files; the verifier is unchanged.


## Settings review — 26 October 2026

Reviewed the published account/access, account-security, About and Support answers against the Settings reorganization. The account list now links to separate Security, Devices, Billing and Privacy screens; existing About/Support/Suggestion routes remain available. Single-use deletion links open Privacy; old theme/reminder and account-password deep links retain their destinations. The i18n change imports only a bilingual settings catalogue and does not change other features or their availability. Only Settings.jsx and i18n.js evidence hashes are refreshed. Account/support entries and their four directly affected answers carry today's review date; other source evidence and dates are unchanged.

New settings remain account-owned API consumers: money/refund states come from the payment endpoint, session revocation and deletion remain server-enforced, and requesting an email change does not claim the address has changed. Device silhouettes are approximate browser/device classifications, not verified hardware identities. Public wording still does not promise universal notification support, outbound delivery, complete erasure, or a deployed release. The mandatory public-evidence verifier is unchanged. Validation and remaining limits are recorded in SETTINGS_REDESIGN_AR.md.


## Compact student interface — 27 October 2026

Reviewed published materials/cohort/edition/reader, Review/Weekly Recall, progress, account and support guidance against this visual-only refinement. Repeated route headings are now screen-reader titles beneath the existing toolbar identity; subject/sheet titles and navigation remain. Settings removes promotional preview copy and redundant descriptions, keeps field labels and security/payment/deletion notices, and makes the device-classification explanation available through a native disclosure. Dashboard keeps its real continuation target and uses a shorter first-study entry. The global palette, title scale and loading chrome change presentation only; no route, permission, entitlement, scoring, retention or delivery behavior is changed. Refreshed only changed existing evidence sources after reading the affected answers. Capability verification dates and public claims are retained; the generated token asset is regenerated from the same source. The mandatory verifier stays enabled. Validation is documented in APPLE_UI_REFINEMENT_AR.md.


## Rank Mode review — 26 October 2026

Reviewed the diff of App.jsx, i18n.js, api/motivation.js and featureAvailability.js against the published product and progress claims. The App diff only adds the lazy Ranked page and replaces its coming-soon route; authentication and other routes are unchanged. The API addition only fetches live ranking data. Existing XP/streak/achievement methods and existing translations are unchanged; the translation additions describe cohort-based ranking, privacy and periods. Existing published account/content/reader/Review instructions therefore retain their meaning. Only these four evidence digests were refreshed. The mandatory verifier is unchanged.

The withheld rankings inventory is updated to the implemented availability; publicDocumentable remains false, and no public marketing page or production rollout is claimed. The new endpoint reads ranking-owned evidence, enforces cohort boundaries, and provides current privacy filtering. Tests and deployment limits are recorded in RANK_MODE_REBUILD_AR.md.


## Rank Mode interface review — 26 October 2026

Reviewed the additional Rank Mode translations: they label the existing individual leaderboard, a points-to-next-rank meter, keyboard-accessible period tabs, participation controls and progressive disclosure. No published help instruction or existing translation is changed. Ranking/XP rules, account authentication and content access are unchanged. Refreshed only the reviewed i18n.js evidence digest; the mandatory public verifier remains enabled. Rank Mode remains withheld from public marketing. Browser validation is documented in RANK_MODE_REBUILD_AR.md.


## Rank Mode concise copy — 26 October 2026

Reviewed the revised Rank Mode copy and labels. The page now names the ranking and cohort directly, removes motivational/repeated copy, and moves update/reset timestamps into the existing rules disclosure. Existing public help instructions and all other translations retain their meaning; only the reviewed i18n.js digest was refreshed. No scoring, API, access or public marketing availability changed.


## 27 October 2026 — manual Arabic sheet translations

Reviewed the additive diff in i18n.js and CatalogFocusWorkspace.jsx. It adds localized
labels and an independent translation panel only for authorized catalog documents,
inside the active pane and outside mode dialogs/quizzes. Existing reading state,
annotation ownership, Active Study restrictions and published help claims are unchanged.
The admin can import complete translations by physical page; there is no external
translation provider or automatic content generation. No new marketing claim is added.

Validation: 29 targeted backend cases (SQLite) and 37 frontend cases passed, including
catalog authorization, admin imports, source identity, stale revisions, CSRF and edition
isolation. Type checking and lint are included. Only the two reviewed changed evidence
digests are refreshed; the gate and unrelated evidence remain intact. See
SHEET_TRANSLATION_AR.md for operational and verification limits.

## Study Plan server-authorized trial — 25 October 2026

Reviewed the App route change and the five affected public product/identity/audience/private-content entries. Public product, academic placement and private/public boundaries remain unchanged: the existing authenticated/subscription ProtectedRoute still encloses Study Plan, and only its coming-soon branch delegates to a server-authorized trial entry. The trial requires an explicit versioned capability response from the existing account-protected V2 exams endpoint. A generic successful response, denied pilot, missing capability or malformed envelope cannot unlock it. No browser storage or query-string toggle enables the trial.

The ordinary student sees coming soon; the private inventory is corrected to that state and stays non-publicDocumentable. Trial users see a reading-only preview with an initial estimate, incomplete-content warnings, unplaced work and explicit non-persistence. It does not advertise automatic completion, a mastery percentage, a full adaptive plan, or exam-grade outcomes. Reviewed App's changed digest only; public copy requires no factual change. Targeted route/registry/translation/API checks pass. Full public evidence tests and production build remain required; the verifier is not disabled.


## Focus tab interaction fixes — 27 October 2026

Reviewed the CatalogFocusWorkspace.jsx diff against the notes and Active Study
help entries that cite it. Its only change is to scope popover keyboard/pointer
listeners to the visible reader and respect an already-handled Escape event.
Reading, annotation persistence, sharing, quiz restrictions and the study-mode
entry paths are unchanged. Existing published copy and capability dates remain
valid. Only this reviewed source digest is refreshed; the verifier stays enabled.

Validation: 23 targeted tab/scroll/reader/ink/video unit checks and targeted lint
passed. Added browser regressions for hidden-reader picker events, modal focus,
picker cleanup on tab switch and thumbnail column changes. Browser execution
remains unverified because the local Playwright browser is unavailable; the
previous attempt to download it returned an unavailable-site response.


## Lockin team discussion beside Focus — 28 October 2026

Reviewed the additive i18n labels and the one-line CatalogFocusWorkspace diff.
StudyDock now receives the existing reader root for its team-panel portal. No
annotation ownership, PDF permissions, study progression or public claim changes.
The team room reuses authorized team messages and code-based invitations; it
does not claim a persistent friendship graph. The existing real Focus reader
opens the authorized sheet, with an optional team panel; no iframe, duplicate PDF
reader or relaxed framing/security policy is introduced. Only these reviewed
evidence digests are refreshed. Lockin launch remains controlled by the server.


## Lockin native room styling — 28 October 2026

Reviewed the additive live-status label in i18n.js against published help text.
This change adds presentation labels only. The existing Lockin, Focus, notes and
Active Study capability wording and all API contracts remain intact. The room
now uses the app palette, a decorative clock ring, segmented chat/member views,
compact invitations and responsive setup. A sheet change clears the page-range
inputs before submitting the same authorized version-2 contract. No independent
friendship system or new production rollout is claimed. Only the reviewed i18n
evidence digest is refreshed; verification stays enabled.


## Lockin release resilience — 28 October 2026

Reviewed additive translations for unsaved notes and manual code copying. Existing
public capability claims and verification dates are unchanged; only the reviewed
i18n digest is refreshed. Session APIs, launch gate, permissions and private
annotation data are unchanged.

Backend follow-up: reviewed the one-line initialization of the optional session
participant in _live_lock_in_payload. Solo responses previously raised an
UnboundLocalError; they now follow the existing non-team note branch. No
authorization, accounting, scoring or published capability statement changed.


## Lockin studio redesign — 28 October 2026

Reviewed the two additive composer placeholder translations in i18n.js. They
shorten the visible prompt only; the existing accessible label and all published
capability/help text are unchanged. No session, membership, friendship, note,
Focus, permission or rollout capability was added. Only the reviewed i18n
evidence digest is refreshed; verification remains enabled.


## Error handling review — 28 October 2026

Read the affected published Arabic feature requirements and help answers, including
reader-unavailable, notes-not-synced and active-start-error. The matching English
answers remain factually applicable. Changed list pages only pass the existing
error object to ErrorPanel; catalog, question availability, Review scheduling,
XP, access requirements and published routes retain their behavior. The reader
changes classify local-save failures and remove a false out-of-space diagnosis;
they do not change annotation scope, synchronization ownership or source PDFs.
The translation catalog only adds error/recovery strings. No new product
capability, outbound-delivery claim, AI promise or automatic-sync guarantee was
added to public copy. In particular the existing advice to preserve unsynced
work and not clear browser data remains correct.

Only changed paths already present in evidenceDigests were refreshed following
this review. The public verifier and publication allowlist remain mandatory and
unchanged; public text and its last substantive verification dates are retained.
Validation and runtime limits for this change are recorded in ERROR_HANDLING_FIXES.md.

## 2026-11-01 — study companion translations

Rechecked `custom-active-study` and `first-year-subjects` against their existing evidence. The only `i18n.js` changes add the study companion's independent Arabic/English keys; the existing claims and labels are unchanged. Updated that file's evidence digest.

Reviewed the reader diff: it adds a lazy decorative overlay and excludes its controls from reader keyboard shortcuts. Existing PDF navigation, annotation tools, export, page ranges and Active Study transitions are unchanged. Their evidence digest was renewed after this review and the scoped regression checks.

## Team lobby and study screen translations — 3 November 2026

Compared i18n.js to the recorded evidence baseline at 4bb2330. The original file's
SHA-256 matches the previously reviewed digest. A line-level comparison verified
that every difference is an insertion of a `lockIn.*` label: friend invitation
states, filtering, the three-open-team notice, request headings, and team activity.
No existing message, interpolation, translation function or public Help answer changed.
Published product, materials, notes, assessment, Review, account/privacy and support
claims therefore keep their reviewed meaning. Group study's public feature record
is still non-documentable; this review does not declare a public launch.

Only the i18n.js evidence digest was refreshed after this scoped comparison.
English/Arabic catalogue parity, public search/evidence and generated-page checks
are rerun along with the live-session tests. The evidence verifier stays enabled.
The current functional checks cover invitation consent and capacity, private notes,
public presence projection, room versus personal time, responsive layouts, and RTL.
This is repository verification, not real-device Safari or production certification.

## Team page goals — 3 November 2026

Compared i18n.js against commit 5397a01: exactly 18 inserted lockIn.* lines,
English/Arabic strings for optional per-session page goals; no existing strings
or logic changed. Reviewed the public account, materials, reader, questions,
privacy and support claims: their meaning and access requirements are unchanged.
Only the i18n.js evidence digest was refreshed. Group study remains withheld
(publicDocumentable=false); this work does not enable its public launch. The
private goals are self-reported and provide no XP, accuracy or leaderboard credit.
The evidence gate remains enabled.


## Carried First Year exam priorities — 4 November 2026

Reviewed the Arabic and English public Review requirements. They still describe
up to 20 due questions from the owned mistake bank and prioritization of repeated
mistakes; they do not claim general access to another cohort. The planner adapter
now also resolves a selected First Year subject through the existing addition
rules and an explicit compatible exam-period link. It never adds future-due items
or changes the Review schedule. Removed/draft/inactive/foreign-program sources
stop contributing priorities. The existing pilot and subscription gates remain.

The focused carried-subject tests and three daily Review adaptation tests passed
with the explicit SQLite fast-test setting. Only the review_priorities.py evidence
digest and the Review verification date were updated. Public Arabic/English copy
is unchanged. PostgreSQL and browser/device validation were not run for this change.

## Reader zoom floor and navigation verification — 8 November 2026

Compared `CatalogFocusWorkspace.jsx` against the previously reviewed 7f4cf56
baseline. Its only change reads the stage width in the touch zoom-floor callback;
reader access, notes, Active Study, and Pomodoro claims and availability are
unchanged. The materials catalogue test now asserts the current desktop 120%
baseline instead of the superseded desktop fit formula. The Pomodoro browser test
measures the page position against the visible edge below the floating toolbar.
These test-only changes do not alter catalogue or study behavior.

On the verification branch, Chromium passed 54 reader, Active Study, Pomodoro,
notes, toolbar and split-screen cases on phone, tablet and desktop fixtures, plus
both desktop zoom-boundary cases (Actions run 42469134185). This is fixture-based
browser evidence, not a live production or physical Safari-device certification.
Only the three affected evidence digests are updated; public answers, availability,
and their previous substantive verification dates remain unchanged. The verifier
and full release gates remain enabled.

## PDF text annotation verification — 27 November 2026

Compared the editor change in `CatalogFocusWorkspace.jsx` with the published
Arabic and English text-note instructions. The reader hides the selection
toolbar while the text or card editor is open and restores it after the editor
closes. The existing instructions still describe the text tool next to the
drawing tools. Chromium confirmed that saving an edited annotation updates its
text and preserves its position. Refreshed the reader source digest and the
text-note verification date, then regenerated the public guide.
## 13 December 2026 — Optional Active Reading checkpoint

Reviewed the Focus reader changes against the published notes, PDF and Active Study guidance. The change adds a Study menu item in Normal Study and uses the existing versioned help endpoint. The page navigator, annotation and export paths, and Active Study launch, resume and progression checks are outside the changed code. The new optional recall case passed in Chromium and WebKit, and the affected reader unit suites passed 72 checks. The evidence registry updates only the Focus reader source digest. The public guidance and route inventory keep their current scope.

## 13 December 2026 — Starmo Living Lab (staging only)

Reviewed App.jsx and Settings.jsx against the previously verified dddde92b
baseline. Both baseline SHA-256 digests match the evidence registry. App adds
only a lazy lab route guarded by MOTION_LAB; Settings adds its guarded entry
and extends the lab search terms. The Vite production build excludes the lab
unless it is a staging-tagged preview (development serve is also allowed).
The affected published product, cohort availability, account, privacy and
support claims and their routes remain unchanged. The lab uses simulated
suggestions and is not a public product capability. Only these two evidence
digests were updated; existing public copy, publication status and review dates
remain unchanged. The full source, container and browser-related release
checks must still complete in CI; this is a source review, not a device test.

### Reader re-verification — 2026-12-15
Source-only review of the reader delta against e74c30c7: inspector spacing is 20px; kept panes suspend the temporary precision mask without discarding the gesture; explicitly enabled deliberate scribble erasure takes precedence over auto-shape cleanup. No public claim text, entitlement, PDF access, Active Study, export or persistence contract is changed. Browser pixel/history and interaction gates remain required; no runtime pass is claimed here.

### Reader re-verification — zoom lock and inspector sizing
Reviewed the exact source delta against 67a17b3d: zoom lock commits pending legal zoom and clears transient compensation before locking, and compact inspectors retain their height cap. The public claims for annotation, study, access, persistence and export are unchanged. No browser test pass is asserted; required gates remain enabled.

### Reader wheel settlement — 2026-12-15
Reviewed the source-only diff from ac9df59e: wheel interpolation now advances by at least one CSS pixel and snaps the final pixel, preventing a quantized scroll position from leaving the animation running indefinitely. Public feature descriptions and access, persistence, export and Active Study contracts are unchanged. Runtime browser verification remains required.

### Google OAuth start reliability — 19 December 2026
Reviewed the AuthPage source delta against the previously registered digest and compared the published Arabic and English entries `account`, `need-account`, and `account-security`. The changes only suppress duplicated or stale OAuth-start requests, preserve provider consent and return the controls to an actionable state after an error or restored navigation. Account access, password and recovery advice, public availability and verification dates remain unchanged. Isolated executable checks passed for duplicate suppression, error recovery and successful handoff, and the updated frontend regression assertions cover both form and Google submission guards. Only the AuthPage source digest is refreshed. Full CI and runtime browser verification remain required; no live deployment is claimed.

### Review Bank E2E locator alignment — 25 December 2026
Reviewed the single-line delta in `frontend/e2e/review-bank.spec.js` (`dashboard starts the existing daily review route directly`) against the Lock-in Visual Refresh Dashboard (`289ca635`): the test now targets the Visual Refresh Review summary link (`data-testid="dashboard-review-link"`) while preserving the exact `#/review/daily` route attribute and Review Bank question heading assertions. Published Arabic and English Review Bank copy (`review`, `find-mistakes`, `saved-mistakes`, `repeat-mistake`), routes, and verification dates remain unchanged. Full CI browser verification remains required.

## 1 January 2027 — Closed testing financial exclusion (source review)

Reviewed the exact App and Settings diffs: only Play financial and store
surfaces are removed; account, support, privacy, educational visibility and
progress semantics are unchanged. The published web claims retain their scope.
Verified the previous LF digests before replacing only the two affected
evidence entries. This is a source review, not physical-device acceptance.

### 1 January 2027 — Reader page-navigation regression (source review)

Reviewed the two changed evidence paths against 82bfc8ae. The thumbnail jump and close actions now close the page popovers and restore focus to the persistent page indicator. A programmatic page-centering scroll no longer auto-dismisses freshly reopened transient controls; no access, annotation, PDF rendering, or Active Study progression changes. The Pomodoro assertion verifies the existing accessible question-count label rather than outdated visible wording. No public Arabic or English claims or verification dates change. Only these two evidence digests are refreshed; runtime CI remains required.


## 0.1.7 free appearance in Staging and Play
The changed App and Settings behavior is limited to account-local appearance preferences, disabling the old currency catalog in those distributions and preserving the existing web finance preview. The i18n and navigation changes add only the Themes route and label; they do not change existing public questions, curriculum availability, reader, review, authentication, or published support claims. Reviewed the changed evidence and refreshed only the four corresponding digests. Production appearance and payment behavior is unchanged. Regression tests cover free appearance metadata, account isolation, and runtime restoration; Android build and device verification remain separate.
