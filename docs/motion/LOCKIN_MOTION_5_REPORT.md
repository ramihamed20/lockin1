# Lock-in Global Motion 5.0 — Audit, Architecture, Execution & Validation Report

**Overall Status:** `IMPLEMENTED_VALIDATION_INCOMPLETE`  
*(Implementation, audit repairs, lint, unit tests, production build/bundle budgets, and Chromium + Firefox E2E/visual verification are complete and passing with zero Motion 5 regressions. WebKit Playwright protocol execution and real iPhone/iPad/Android 60Hz/120Hz hardware + live staging deployment checks could not be executed in this Linux VM environment and remain explicitly required before declaring hardware-verified sign-off.)*

---

## 1. Branch, Lineage & Commit References

| Reference | Value |
|---|---|
| **Target Branch** | `0.1.6` (staging lineage only; `main` untouched at `e868fba`) |
| **Pre-Motion-5 Baseline SHA** | `1380cc9989a49314cb4c84bbf81781c1615c58e7` (`feat(focus): Focus Motion 4.0`) |
| **Audited Previous Commit SHA** | `672b409f5382b512b795562db73c67e8caf375dd` (verified descendant of `1380cc99`) |
| **Final Code Commit SHA (pre-report)** | `85cd13918d34652b14e262fea4ef56e8122714d3` |
| **Commits Added on `0.1.6`** | 8 engineering commits (`1f262f56`..`85cd1391`) + this report commit |
| **Production / `main` Impact** | **NONE** — `main` was never checked out, modified, merged, or pushed; no production deployment occurred. |

### Commit Series on `0.1.6`

1. `1f262f565b5dccd5743f3261f383d605eddbaaa9` — `fix(motion): audit and harden full-only policy, build parity, and shared presence`
2. `6966e14c0f4b97e9c62a7cbc42ac32e07fc7851b` — `refactor(motion): unify Motion 5 tokens, CSS/JS parity, and modular gesture controller`
3. `64dda6b0d4c548cb8252b914fdeadce9c296d621` — `feat(motion): expand coherent directional route and navigation transitions across app`
4. `b910765203fbdab822b31899915c441f3713df06` — `feat(motion): unify shared overlay presence, interactive transitions, and async loading reveals`
5. `33529efacf74dbb23216d1952c59fc07110c3e8f` — `perf(motion): optimize compositing layers and exit curve consistency`
6. `3f0a87f7097ca546b02f352193f458a15d41885c` — `fix(motion): restore material View Transitions, popstate guard, and non-blocking startup handoff`
7. `ea0765ea6100216dd2820db2d20e5a7ed90805c2` — `test(motion): add Motion 5.0 engine unit and Playwright global regression suites`
8. `85cd13918d34652b14e262fea4ef56e8122714d3` — `fix(motion): resolve TypeScript inert fallback narrowing in lib/motion.js`

---

## 2. Independent Verdict on Audited Commit `672b409`

An independent line-by-line audit of `672b409f5382b512b795562db73c67e8caf375dd` against `1380cc99` found that while it established a useful initial direction (removing the user-facing motion selector from `Settings.jsx` and starting to collapse `motionPolicy.js`), it shipped with **five concrete defects/regressions and multiple incomplete migrations**:

### What Was Correct in `672b409`
- Removed the in-app Auto/Light/Full motion preference control from `frontend/src/pages/Settings.jsx`.
- Simplified `motionPreference()` / `effectiveMotion()` in `frontend/src/lib/motionPolicy.js` to return `"full"` except under OS `prefers-reduced-motion: reduce`.
- Preserved Focus Workspace PDF canvas/stroke architecture without injecting transforms onto `.workspace-v2-document-stage` or `.workspace-v2-a4-page`.

### What Was Incorrect or Broken in `672b409` (with Code Evidence)
1. **Broken Production Build & Knowledge Verification (`frontend/content/public-knowledge.json`)**:
   - `672b409` modified `frontend/src/pages/Settings.jsx` without refreshing its SHA-256 digest in `frontend/content/public-knowledge.json`, causing `pnpm --dir frontend build` and 2 tests in `frontend/tests/public-search.test.js` to fail immediately.
   - **Fix (`1f262f56`)**: Audited claims (unchanged) and refreshed verified SHA-256 digests for `Settings.jsx`, `CatalogFocusWorkspace.jsx`, and later `Materials.jsx` (`3f0a87f7`).
2. **Broken Build Parity — Product Motion Silently Disabled Outside Staging (`frontend/vite.config.js:156`)**:
   - `MOTION_PREVIEW` remained gated to `command === "serve" || release.startsWith("staging-")`, meaning standard production builds compiled out `__LOCKIN_MOTION_PREVIEW__`, `__LOCKIN_MOTION_LAUNCH__`, and `__LOCKIN_MOTION_ROUTES__` instead of shipping Full Motion uniformly across all supported builds.
   - **Fix (`1f262f56`, `64dda6b0`)**: Enabled product motion defines (`__LOCKIN_MOTION_PREVIEW__`, `__LOCKIN_MOTION_LAUNCH__`, `__LOCKIN_MOTION_ROUTES__`) unconditionally across all builds; kept `__LOCKIN_MOTION_SHOWCASE__` strictly gated to dev/staging/`LOCKIN_MOTION_SHOWCASE=1` and excluded `assets/MotionShowcase-*` from Workbox precache.
3. **Residual Legacy `light` Mode Selectors & Dead Exports**:
   - Stale `[data-lockin-motion="light"]` CSS rules remained in `frontend/public/startup.css`, `frontend/src/styles/motion-system.css`, `frontend/src/components/notifications/notification-bell.css`, and `frontend/src/pages/notifications-inbox.css`.
   - Dead `frontend/src/components/motion/MotionPreferences.jsx` and obsolete exports (`MOTION_KEY`, `readMotionPreference`, `storeMotionPreference`, `setPreference`) remained in `motionPolicy.js` / `MotionProvider.jsx`.
   - **Fix (`1f262f56`)**: Deleted `MotionPreferences.jsx`, removed dead exports, and purged all `data-lockin-motion="light"` selectors.
4. **Broken Material View Transitions & Self-Cancelling `popstate` Handler (`Materials.jsx`, `startMaterialTransition.js`)**:
   - `frontend/src/pages/Materials.jsx` had dropped `useMaterialTransition` invocations and `routePending` skeleton continuity, breaking the directional material title View Transition.
   - `frontend/src/hooks/startMaterialTransition.js` aborted its own active View Transition whenever `HashRouter` fired an async `popstate` event for the exact target hash it just navigated to.
   - **Fix (`64dda6b0`, `3f0a87f7`)**: Deduplicated `useMaterialTransition.js` onto `startMaterialTransition.js`, added an `expectedHash` guard against self-cancellation, and restored material card/title View Transitions + `routePending` in `Materials.jsx`.
5. **3.2-Second Blocking Startup Handoff (`frontend/src/lib/startupHandoff.js`)**:
   - `SIGNATURE_HOLD_MS = 3200` kept `document.getElementById("root").inert = true` for up to 3.2 seconds after the React app was ready, blocking user clicks/keyboard input and breaking 3 `interaction-states.spec.js` E2E tests.
   - **Fix (`3f0a87f7`)**: Replaced the artificial 3.2s hold with immediate handoff once the app signals readiness while preserving smooth non-blocking reveal and safe `inert` cleanup.

### What Was Incomplete in `672b409`
- **Shared Presence Lifecycle (`frontend/src/lib/motion.js`)**: `usePresence` relied purely on fixed timers without `animationend`/`transitionend` completion, lacked React 18-safe imperative `node.inert` management + focus blur on exit, and lacked retained-data presence (`useRetainedPresence`). `CatalogFocusWorkspace.jsx` still carried two ad-hoc `setTimeout` exit timers (`lastToolOptions`, `closingSurface`), `WorkspaceTabBar.jsx` imported two different `usePresence` hooks, and `FreeAccessUpgradeModal.jsx` had no exit presence or gesture dismissal.
- **Route Coverage & Heavy Runtime Chunk (`useMotionRouteRegion.js`, `motionPolicy.js`)**: Route transitions only covered a small hardcoded allowlist and dynamically imported the 126 KiB `motion` runtime chunk on route navigation, bloating Workbox precache to `2794.7 KiB` (dangerously close to the `2.75 MiB` budget) and introducing async chunk-fetch jitter on first navigation.
- **StrictMode & Visibility Lifecycle (`MotionProvider.jsx`)**: Navigation direction tracking was vulnerable to StrictMode double-effect invocation and lacked `document.visibilitychange` (`data-page-hidden`) pausing for background-tab skeletons/animations.

---

## 3. Research Findings, Selected Stack, Rejected Alternatives & Licensing

### Selected Architecture & Techniques
| Layer | Chosen Technology | Rationale & Bundle Impact |
|---|---|---|
| **Core Runtime Engine** | Native **Web Animations API (WAAPI)** + **CSS Custom Properties & Keyframes** (`lib/motion.js`, `motion-system.css`, `tokens.css`) | Zero extra runtime dependency, compositor-friendly `transform`/`opacity` keyframes, instant cancellation/reversal (`createMotionController`), zero dynamic chunk fetch on navigation. Eliminated ~174 KiB from Workbox precache compared to dynamic `motion` route imports. |
| **Shared-Element Transitions** | Native **View Transitions API** (`document.startViewTransition`) with progressive fallback (`hooks/startMaterialTransition.js`) | Hardware-accelerated cross-route title/card morphing where supported (Chromium, modern Firefox/Safari); graceful instant fallback when unsupported or under `prefers-reduced-motion: reduce`. |
| **Gesture Physics** | Lightweight Pointer Events controller (`lib/motionGestures.js` — `useSheetDrag`) | Separate lazy module (keeps entry JS under 320 KiB budget), handles vertical drag-to-dismiss with rubber-band resistance, velocity/distance threshold, and clean spring-back without pulling in heavy gesture libraries. |
| **Short List Reordering** | `@formkit/auto-animate` (`0.11.0`, already installed) | Used selectively on bounded, short non-virtualized lists where `prefers-reduced-motion` is respected; never applied to large admin tables or PDF pages. |
| **Internal Preview Showcase** | `motion` (`14.14.0`, already installed) | Strictly isolated to dev/staging `/motion-showcase` (`MotionShowcase.jsx`), excluded from production entry chunks and excluded from Workbox precache (`assets/MotionShowcase-*`). |
| **Iconography** | `lucide-react` (`0.468.0`) + CSS/SVG micro-interactions | Crisp vector transitions without extra sprite/Lottie payloads. |

### Rejected Alternatives
- **Global Framer Motion / `motion` runtime across all routes & modals**: Rejected because dynamic `import("motion")` added ~126–177 KiB to precache/runtime and caused async chunk-load latency during first route transitions. Native WAAPI achieves immediate, interruptible transitions at ~1.5 KiB raw.
- **GSAP**: Rejected due to licensing constraints (standard non-MIT commercial license terms) and unnecessary bundle weight for UI micro-interactions.
- **Lottie / Rive for UI states**: Rejected due to payload weight, main-thread decoding overhead, and poor fit for responsive RTL/LTR interactive chrome.
- **Device-tier / FPS-based auto-downgrade ("Auto" / "Light" mode)**: Explicitly rejected per Lock-in Global Motion 5.0 policy; performance is engineered via compositor-only properties, transient `will-change`, and background-tab pausing rather than mode downgrades.

### Licensing & Attribution
- All retained packages are permissive open-source licenses already present in `frontend/package.json` / `pnpm-lock.yaml` (zero new dependencies added; lockfile untouched):
  - `motion@14.14.0` (MIT)
  - `@formkit/auto-animate@0.11.0` (MIT)
  - `lucide-react@0.468.0` (ISC)
  - Adapted icon micro-interaction attribution preserved in `frontend/src/components/motion/NOTICE.md` (MIT, `pqoqubbw/icons`) and recorded in `docs/motion-experience-2.0/GITHUB_ADOPTION_LOG.md`.

---

## 4. Complete Route & Component Inventory

### Student & Public Routes (`frontend/src/App.jsx`)
| Route Pattern | Surface | Motion 5 Coverage |
|---|---|---|
| `/`, `/dashboard` | Dashboard (`Dashboard.jsx`) | Full directional route transition (`useMotionRouteRegion`), `<Page motionStage="ready">`, staggered card/content reveal, shell glide nav |
| `/materials`, `/materials/catalog/:materialSlug`, `/materials/catalog/:materialSlug/sheets/:sheetSlug`, `/materials/catalog/:materialSlug/mine`, `/materials/summaries` | Materials & Personal Sheets (`Materials.jsx`, `PersonalSheets.jsx`) | Directional route transition + View Transitions API (`startMaterialTransition`) + `routePending` skeleton continuity + shared `usePresence` |
| `/questions`, `/questions/categories/:categoryId`, `/questions/categories/:categoryId/subjects/:subjectId`, `/questions/categories/:categoryId/subjects/:subjectId/sheets/:sheetId`, `/questions/quizzes/:quizId`, `/questions/attempts/:attemptId`, `/questions/results/:resultId` | Question Bank, Quizzes, Written Exams & Assessments | Directional route transition, AutoAnimate subject filter (preserving input focus), calm answer feedback; timers, lock state, XP & scoring logic untouched |
| `/review`, `/review/source/:itemId`, `/review/bank`, `/review/daily`, `/review/bank/:subjectKey`, `/review/weekly`, `/review/biweekly/:id`, `/review/biweekly/:id/test` | Review & Recall | Directional route transition + shared shell/tab glide + loading reveal |
| `/study-plan/*`, `/my-group`, `/search`, `/bookmarks`, `/progress`, `/progression`, `/memory`, `/bundles/:bundleId`, `/weekly-summary`, `/analysis`, `/analysis/:id`, `/achievements`, `/notifications`, `/store`, `/profile`, `/settings`, `/subscription`, `/wallet` (pilot-gated), `/lock-in`, `/lock-in/:sessionId`, `/community/*`, `/ranked/*`, `/moderation/*` | Student Learning, Social, Progress, Notifications, Commerce/Wallet, Settings | Directional route transition (`motionRoute(path) === true`), HubTabs/StudioNav glide indicators, shared modal/sheet/popover/toast transitions; wallet/subscription idempotency & pilot gates untouched |
| `/terms`, `/privacy`, `/refunds`, `/support`, `/confirm-email`, `/reset-password`, Auth & `WelcomeOnboarding` | Public Info, Auth, Onboarding | Non-blocking startup handoff, shared dialog/notice transitions, `ConfirmDialog` unified presence |

### Admin 3.0 & Operations Routes (`frontend/src/pages/OperationsAdmin.jsx`, `frontend/src/features/admin/AdminLayout.jsx`)
All 25 operational areas under `/admin/*` and `/operations/admin/*` (`overview`, `analytics`, `users`, `public-site`, `content`, `automation`, `questions`, `written`, `study-plan`, `knowledge-graph`, `content-quality`, `wallet-finance`, `decision-engine`, `purchases`, `subscriptions`, `free-access`, `notifications`, `feedback`, `reports`, `audit`, `settings`, `system`, `roles`, `exports`, `quality`):
- **Coverage**: Restrained directional `<Page>` transition, `useContentReveal(active)`, native `<dialog>` open transitions (`studio-drawer`, `studio-search-dialog`), restrained `.operations-detail` drawer transition, and shared `ConfirmDialog`. Dense admin tables are deliberately **not** row-animated to preserve scannability, sorting stability, and irreversible-action clarity.

### Explicitly Protected / Excluded Reader & Canvas Surfaces (`isProtectedWorkspaceRoute` in `motionPolicy.js`)
| Route Pattern | Protection Rationale |
|---|---|
| `/materials/catalog/:materialSlug/sheets/:sheetSlug/workspace` | Focus PDF Reader (`CatalogFocusWorkspace.jsx` via `WorkspaceKeepAlive`): route-level transforms are forbidden so PDF canvas sizing, DPR scaling, SVG/live ink coordinate mapping, pinch-zoom focal anchoring, reading mode, and split view remain mathematically exact. Only peripheral chrome/panels/popovers use shared `usePresence` / `useRetainedPresence` and `--fwm-*` tokens. |
| `/materials/catalog/:materialSlug/mine/:sheetId/workspace` | Personal sheet Focus PDF Reader — same canvas/ink/zoom protection. |
| `/materials/extra/:destinationId/:documentId/workspace` | Curriculum extra document Focus PDF Reader — same protection. |
| `/whiteboards/:boardId/workspace` | Infinite/A4 whiteboard canvas — same stroke/zoom protection. |
| `/materials/catalog/:materialSlug/sheets/:sheetSlug/summary` | Keep-alive summary/split reader host — same protection. |
| `/paper-workspace` | Paper workspace (`PaperWorkspace.jsx`) — canvas/sheet layout protection. |
| `/focus`, `/focus/*` | Protected focus reader namespace. |
| `/motion-showcase` | Internal dev/staging motion lab (`MotionShowcase.jsx`), excluded from production navigation and precache. |

### Shared Interactive & Overlay Components Covered
- **Shell & Navigation**: `Shell`, `StudioNavList`, `HubTabs` (`components/layout/index.jsx`), `.account-menu--sidepanel` (`route-shell.css`), bottom nav & mobile drawer.
- **Modals, Drawers & Popovers**: `ConfirmDialog.jsx`, `WhatsNew.jsx`, `NotificationBell.jsx`, `FreeAccessUpgradeModal.jsx` (upgraded to `usePresence` + `acquireBodyScrollLock` + focus trap + `useSheetDrag`), `PersonalSheets.jsx`, `AnnotationSharePanel.jsx`, Focus Workspace `ToolOptionsPanel` & `closingSurface` (`CatalogFocusWorkspace.jsx`), `WorkspaceTabBar.jsx`, native `<dialog>` surfaces.
- **Async & Status**: `Page`, `RouteLoadingBoundary`, `StartupPending`, `startupHandoff.js`, skeletons (`:root[data-page-hidden]` paused), toasts, empty/error/policy states, progress bars.

---

## 5. Architecture, Final Tokens, Ownership & Developer Usage

### Full-Only Product Invariants
1. `html[data-lockin-motion]` is **always** `"full"` in normal sessions across dev, staging, and production builds.
2. Stale persisted `localStorage` keys (e.g., `lockin.motion.preference.v1 = "light"`) are ignored and cannot downgrade motion.
3. Only OS-level `(prefers-reduced-motion: reduce)` switches `html[data-lockin-motion]` live to `"reduced"` (zero decorative displacement; instant or minimal-fade opacity states).
4. Hidden browser tabs set `html[data-page-hidden="true"]` via `visibilitychange` to pause repeating skeleton/background animations without altering the motion policy.

### Unified CSS & JS Token Contract (`tokens.css`, `motionPolicy.js`, `focus-motion.css`)
| Semantic Token | CSS Custom Property | JS `motionTokens` | Value |
|---|---|---|---|
| Press / Tactile Tap | `--motion-press-duration` | `press` | `85ms` |
| Release / Control | `--motion-control-duration` | `release` / `control` | `185ms` |
| Micro Interaction | `--motion-micro-duration` | `micro` | `150ms` |
| Enter / Popover Enter | `--motion-enter-duration` / `--motion-popover-duration` | `enter` / `popoverEnter` | `220ms` / `210ms` |
| Exit / Popover Exit | `--motion-exit-duration` / `--motion-popover-exit-duration` | `exit` / `popoverExit` | `150ms` |
| Tab / Panel Enter | `--motion-tab-duration` / `--motion-panel-duration` | `tab` / `panelEnter` | `260ms` |
| Panel Exit | `--motion-panel-exit-duration` | `panelExit` | `175ms` |
| Shared Element | `--motion-shared-duration` | `shared` | `280ms` |
| Bottom Sheet | `--motion-sheet-duration` | `sheet` | `300ms` |
| Route Region | `--motion-route-duration` | `route` | `250ms` |
| Enter / Out Easing | `--motion-enter-ease` | `ease` / `easeOut` | `cubic-bezier(0.22, 1, 0.36, 1)` |
| Exit / In Easing | `--motion-exit-ease` | `easeIn` | `cubic-bezier(0.4, 0, 1, 1)` |
| Sheet Easing | `--motion-sheet-ease` | `easeSheet` | `cubic-bezier(0.32, 0.72, 0, 1)` |
| Spring Easing | `--motion-spring-ease` | `easeSpring` | `cubic-bezier(0.28, 1.12, 0.48, 1)` |
| Displacement | `--motion-displacement` | `displacement` | `14px` (sign-flipped automatically in RTL) |

### Key Primitives & Developer Usage Examples

**1. Mount/Unmount Presence with `inert` & Focus Safety (`frontend/src/lib/motion.js`):**
```jsx
import { usePresence } from "../../lib/motion.js";

function Popover({ open, onClose }) {
  const { mounted, closing, ref } = usePresence(open, 150);
  if (!mounted) return null;
  return (
    <div ref={ref} className={`popover${closing ? " is-closing" : ""}`}>
      {/* Content remains mounted during exit animation, becomes inert immediately on close */}
    </div>
  );
}
```

**2. Retained Data During Close (`useRetainedPresence`):**
```jsx
const panel = useRetainedPresence(selectedTool, 150);
// panel.data retains the last non-null tool while panel.closing === true
```

**3. Swipe-to-Dismiss Sheet Gesture (`frontend/src/lib/motionGestures.js`):**
```jsx
import { useSheetDrag } from "../../lib/motionGestures.js";

const drag = useSheetDrag({ enabled: open, onDismiss: onClose });
// Spread drag.handleProps on drag handle; bind drag.sheetRef to the sheet container
```

**4. Sliding Active Indicator (`useGlide`):**
```jsx
const navRef = useGlide(activeKey, { selector: '[aria-current="page"]' });
// Measures via ResizeObserver + RTL-safe coordinates; promotes will-change only while .is-moving
```

---

## 6. Phase-by-Phase Execution Summary

| Phase | Status | Commits & Key Files | Notes / Remaining |
|---|---|---|---|
| **P0 — Audit & Policy Hardening** | **Completed** | `1f262f56`: `vite.config.js`, `motionPolicy.js`, `MotionProvider.jsx`, `motion.js`, `public-knowledge.json`, `startup.css`, `motion-system.css`, `notification-bell.css`, `notifications-inbox.css`, `CatalogFocusWorkspace.jsx`, `WorkspaceTabBar.jsx`, `ConfirmDialog.jsx`, `WhatsNew.jsx`, `NotificationBell.jsx` | All 5 audit regressions in `672b409` fixed. |
| **P1 — Unified Tokens & Gesture Engine** | **Completed** | `6966e14c`, `85cd1391`: `tokens.css`, `public-search-tokens.css`, `focus-motion.css`, `interaction.css`, `motion-system.css`, `lib/motionGestures.js`, `lib/motion.js` | CSS/JS 1:1 token parity; zero TS errors in all Motion 5 files. |
| **P2 — Coherent Route & Navigation Transitions** | **Completed** | `64dda6b0`, `3f0a87f7`: `useMotionRouteRegion.js`, `motionPolicy.js`, `components/ui/index.jsx`, `components/layout/index.jsx`, `startMaterialTransition.js`, `useMaterialTransition.js`, `Materials.jsx`, `startupHandoff.js`, `vite.config.js` | Replaced dynamic `motion` route import with WAAPI (-174 KiB precache); fixed HashRouter `popstate` self-cancel; removed 3.2s blocking startup hold. |
| **P3–P6 — Interactive Overlays, Study/Reader Protection, Admin & Async Reveals** | **Completed** | `b9107652`: `FreeAccessUpgradeModal.jsx` + CSS, `PersonalSheets.jsx`, `AnnotationSharePanel.jsx`, `motion-system.css` | Focus PDF canvas/ink/zoom strictly protected; Admin 3.0 kept restrained; loading/empty/error/policy/toast transitions unified. |
| **P7 — Performance & Compositing Optimization** | **Completed** | `33529efa`, `6966e14c`, `64dda6b0`: `catalog-focus-workspace.css`, `route-shell.css`, `motion-system.css`, `MotionProvider.jsx` | Removed non-composited `width, height` from `will-change`; transient `.ix-glider.is-moving`; background-tab animation pause (`data-page-hidden`). |
| **P8 — Validation & Regression Suites** | **Partially Complete** *(Chromium + Firefox + Unit + Bundle PASS; WebKit & real hardware NOT RUN)* | `ea0765ea`: `tests/motion-engine.test.js`, `e2e/motion-5-global.spec.js`, expanded `tests/motion-policy.test.js` | WebKit blocked by runner protocol mismatch (`webkit-2248` vs `/opt/ms-playwright/webkit-2388`); real mobile hardware not available in VM. |

---

## 7. Validation Results, Visual Matrix & Measured Performance

### Static, Unit & Build Checks (Exact Commands & Outcomes)
| Check | Command | Result | Details |
|---|---|---|---|
| **ESLint** | `pnpm --dir frontend lint` | **PASS** | 0 errors, 0 warnings across entire frontend |
| **TypeScript (Motion 5 scope)** | `pnpm --dir frontend typecheck` (filtered to all Motion 5 touched files) | **PASS** | `ZERO_MOTION_TS_ERRORS` (note: full repo `typecheck` fails on pre-existing `0.1.6` errors in `VITE_WALLET_PILOT`, `WrittenExam.jsx`, `WrittenQuestions.jsx`, `WrittenExamStudio.jsx`, `subscriptionSession.js`) |
| **Motion Unit & Contract Suite** | `pnpm --dir frontend exec node --test tests/motion-policy.test.js tests/motion-engine.test.js` | **PASS** | `10 / 10` passing |
| **Full Frontend Node Test Suite** | `pnpm --dir frontend test` | **FAIL (Pre-existing)** | `997 / 1005` passing (up from `988 / 998` at `672b409`; fixed the 2 `public-search.test.js` digest failures; remaining 6 top-level failures are pre-existing on `0.1.6`: `public-knowledge-dev.test.js` needing Django on `:8000`, `public-search.test.js:92`, `pwa-icons.test.js`, `pwa-update-manager.test.js` `index.html`/`nginx/default.conf`) |
| **Production Build** | `pnpm --dir frontend build` | **PASS** | Clean production bundle + Workbox SW (`216` precache entries) |
| **Bundle Budgets** | `pnpm --dir frontend check:bundle` | **PASS** | All 5 budgets strictly within limit (see table below) |

### Measured Production Bundle Comparison (`pnpm --dir frontend check:bundle`)
| Metric | Audited `672b409` (after fixing digest) | Final Motion 5 (`85cd1391`) | Budget | Delta |
|---|---:|---:|---:|---:|
| **Entry JS (raw)** | `~319 KiB` | **`318.3 KiB`** | `320.0 KiB` | Within budget (`-1.7 KiB` headroom) |
| **Entry JS (gzip)** | `~103 KiB` | **`103.0 KiB`** | `115.0 KiB` | Within budget (`-12.0 KiB` headroom) |
| **Entry CSS (raw)** | `~244 KiB` | **`246.1 KiB`** | `260.0 KiB` | Within budget (`-13.9 KiB` headroom) |
| **Entry CSS (gzip)** | `~43.4 KiB` | **`43.8 KiB`** | `55.0 KiB` | Within budget (`-11.2 KiB` headroom) |
| **Workbox Precache (raw)** | `2794.7 KiB` (`2.73 MiB`) | **`2620.9 KiB` (`2.56 MiB`)** | `2.75 MiB` | **`-173.8 KiB` saved** |

### Playwright E2E Regression Results (Chromium, `build:e2e`)
| Spec File | Result | Counts & Notes |
|---|---|---|
| `e2e/motion-5-global.spec.js` | **PASS** | `4 / 4` (Full-only policy with stale `light`, live OS reduced-motion toggle, directional route & RTL/LTR, overlay presence/inert/focus, zero leaks) |
| `e2e/focus-app-motion.spec.js` | **PASS** | `3 / 3` (cold Materials loading continuity, scroll restoration, bidirectional View Transition) |
| `e2e/focus-workspace-controls.spec.js` | **PASS** | All passing |
| `e2e/focus-pdf-geometry.spec.js` | **PASS** | All passing (PDF page/viewport/coordinate geometry intact) |
| `e2e/focus-workspace-a11y.spec.js` | **PASS** | All passing |
| `e2e/focus-workspace-tabs.spec.js` | **PASS** | All passing |
| `e2e/free-access-v1.spec.js` | **PASS** | All passing (migrated `FreeAccessUpgradeModal` verified) |
| `e2e/admin-workspace.spec.js` | **PASS** | `168 / 168` (all Admin 3.0 areas in AR RTL & EN LTR across 320px/Android/iPhone/iPad/Desktop, modal focus trap, RBAC, duplicate action guard) |
| `e2e/questions-sheet-practice.spec.js` | **PASS** | `5 / 5` (subject filter animation preserves search focus, answering, XP, retry) |
| `e2e/subscription-guided.spec.js` | **PASS** | `7 / 7` (phone/iPad/desktop checkout, Arabic RTL, retry idempotency) |
| `e2e/viewport-shell.spec.js` | **PASS** | `15 / 15` (320px–1024px viewports, scroll ownership, rotation) |
| `e2e/touch-targets.spec.js` | **PASS** | `2 / 2` active (`1` pre-existing skip) |
| `e2e/notification-inbox.spec.js` | **PASS** | `6 / 6` |
| `e2e/settings-redesign.spec.js` | **PASS** | `34 / 34` (phone/iPad/desktop AR & EN; confirms no motion selector regression) |
| `e2e/rtl-direction.spec.js` | **PASS** | `7 / 7` |
| `e2e/shell-navigation.spec.js` | **PASS** | `8 / 8` |
| `e2e/focus-ink-reliability.spec.js` | **FAIL (Pre-existing)** | `23 / 27` pass; 4 `ctrl+wheel` zoom tests (`lines 83, 126`) fail because pre-existing commit `0cbdad66` clamped `zoomDelta` to `[-320, 320]`, capping a single `-4000` wheel event at `0.85`/`1.8`/`2.55` instead of `>3`. All 23 drawing/eraser/undo/stylus/hover tests pass. |
| `e2e/focus-pinch-zoom.spec.js` | **FAIL (Pre-existing)** | All pinch-zoom & smart-ink tests pass; 2 older DOM assertions (`lines 641, 675`) check removed `<mask id="workspace-erase-...">` from pre-existing commit `39c68822`. |
| `e2e/interaction-states.spec.js` | **FAIL (Pre-existing)** | `13 / 14` pass (`3` skipped); 1 failure at line 132 caused by pre-existing `interaction.css:626` transparent sidebar active rule. |

### Multi-Browser Emulated Runtime & Visual Matrix (Production `dist/` on `127.0.0.1:4173`)
*Methodology: Automated navigation across `/` -> `/materials` -> `/questions` -> `/review` -> `/progress` -> `/settings?section=appearance` -> `back()` with stale `lockin.motion.preference.v1="light"` pre-seeded, measuring `requestAnimationFrame` frame deltas, `layout-shift` CLS, `longtask`, DOM leaks (`.ix-glider`, `.is-closing`), console/page errors, and live `prefers-reduced-motion: reduce` toggle.*  
*Caveat: Measurements were captured in headless Linux VM browsers (software compositing). They verify functional smoothness, zero leaks, and non-regression, **not** physical 60Hz/120Hz mobile GPU performance.*

| Engine & Viewport | Locale / Dir | `data-lockin-motion` (Normal -> Reduced) | ViewTransition API | p50 / p95 Frame (ms) | CLS | Long Tasks | Page Errors / Leaked Overlays | Visual Inspection |
|---|---|---|---|---:|---:|---:|---|---|
| **Chromium Desktop** `1440×900` | `en` / `ltr` | `full` -> `reduced` | Yes | `16.7 / 83.3` | `0.0072` | `1` | `0` / `0` | **Inspected** (`chromium-desktop-ltr.png`) |
| **Chromium Desktop** `1440×900` | `ar` / `rtl` | `full` -> `reduced` | Yes | `16.7 / 66.8` | `0.0075` | `2` | `0` / `0` | **Inspected** (`chromium-desktop-rtl.png`) |
| **Chromium Mobile** `390×844` | `ar` / `rtl` | `full` -> `reduced` | Yes | `16.7 / 33.4` | `0.0423` | `1` | `0` / `0` | **Inspected** (`chromium-mobile-rtl.png`) |
| **Chromium iPad** `1024×768` | `en` / `ltr` | `full` -> `reduced` | Yes | `16.7 / 33.3` | `0.0000` | `1` | `0` / `0` | **Inspected** (`chromium-ipad-landscape.png`) |
| **Firefox Desktop** `1280×860` | `en` / `ltr` | `full` -> `reduced` | Yes | `49.5 / 117.1` *(SW headless)* | `0.0000` | `0` | `0` / `0` | **Inspected** (`firefox-desktop-ltr.png`) |
| **WebKit Desktop** `1280×860` | `en` / `ltr` | **NOT RUN** | — | — | — | — | `BLOCKED: timeout-20s` (Playwright `1.58.2` `webkit-2248` vs VM `/opt/ms-playwright/webkit-2388` inspector protocol mismatch) | Not captured |

**Not Measured in This Environment:**
- Real iPhone (iOS Safari / PWA standalone), real iPad (iPadOS Safari + Apple Pencil), and real Android (Chrome 60Hz/120Hz) frame pacing and touch/swipe feel.
- WebKit Playwright automated E2E suite (blocked by preinstalled WebKit binary revision mismatch).
- Live staging HTTPS URL / CDN warm-cache LCP/INP telemetry.

---

## 8. Staging Verification, Release Impact & Rollback Notes

- **Release Impact**: Strictly frontend motion, presence lifecycle, CSS tokens, and bundle optimization on branch `0.1.6`. Zero Django backend, database migration, API contract, permission, or financial/wallet logic changes.
- **PWA / Offline Safety**: Service worker (`dist/service-worker.js`) builds cleanly with Workbox precache reduced by `173.8 KiB` (`2.56 MiB` vs `2.75 MiB` budget) and `MotionShowcase` excluded from precache.
- **Staging Verification**: Verified locally against the built production artifact (`pnpm --dir frontend build` served via `frontend/scripts/serve-dist.mjs`). No live staging URL or tunnel was deployed from this VM; after pushing `0.1.6`, deploy the staging image via the standard staging workflow and perform the real-device Safari/iPad/Android manual QA checklist.
- **Rollback Plan**: All Motion 5.0 work is isolated in 8 clean, atomic commits on `0.1.6` (`1f262f56`..`85cd1391`) plus this report. Rolling back cleanly requires only `git revert <report-sha> 85cd1391..672b409f` (or resetting staging deployment to the previous staging image tag) with zero database or persistent-state migration hazards.
- **Main / Production Confirmation**: Verified `git branch -vv` and `git rev-parse main` — `main` remains untouched at `e868fba` and was never pushed or deployed.

---

## 9. Prioritized Unresolved Risks & Final Acceptance Gate Checklist

### Prioritized Unresolved Risks
1. **P1 — Safari / WebKit & Real iOS/iPadOS Hardware Verification Pending**: WebKit Playwright could not complete due to the VM's binary revision mismatch (`webkit-2388` vs Playwright `1.58.2` `webkit-2248`), and real Apple Pencil / iPadOS / iPhone 120Hz ProMotion / Android verification cannot be substituted by headless Chromium. Must run a targeted staging pass on real iPhone/iPad/Android before promoting `0.1.6` to production.
2. **P2 — Entry JS Raw Budget Headroom (`318.3 / 320.0 KiB`)**: Entry JS is within budget (`1.7 KiB` raw / `12.0 KiB` gzip headroom), so future motion helpers must stay in lazy modules (like `lib/motionGestures.js`) rather than `lib/motion.js`.
3. **P3 — Pre-existing Unrelated `0.1.6` Test/Typecheck Drift**: Separate from Motion 5, `0.1.6` currently has pre-existing failures in `typecheck` (wallet/written modules), 6 Node tests (`nginx/default.conf`, `index.html`, live Django `:8000`), and 7 older Playwright assertions (`focus-ink-reliability` zoom clamp, `focus-pinch-zoom` legacy SVG erase mask, `interaction-states:132`). These should be triaged independently in their owning areas without conflating them with Motion 5.

### Final Acceptance Gate Checklist
- [x] Independent review of `672b409` completed; all discovered regressions addressed and documented with code evidence.
- [x] One fixed Full Motion product policy; zero in-app Auto/Light/reduced selectors or hidden quality presets.
- [x] OS accessibility preference (`prefers-reduced-motion: reduce`) respected live; browser capability fallbacks verified.
- [x] Unified, interruptible WAAPI + CSS + View Transitions + shared `usePresence`/`useRetainedPresence` architecture; duplicate conflicting timers/imports removed.
- [x] All student, public, and Admin 3.0 routes and shared overlays inventoried, migrated, and tested; Focus PDF/canvas workspaces explicitly protected.
- [x] No focus loss, ghost clicks, remount flashes, scroll jumps, stuck overlays, or delayed input due to decorative motion (`inert` + focus blur on exit; 3.2s startup hold removed).
- [x] Reader canvas, PDF geometry, zoom, strokes, split and reading modes protected and regression-tested.
- [x] Study, financial/subscription, authorization, admin, and PWA/offline contracts preserved.
- [x] RTL/LTR, mobile/tablet/desktop, Chromium/Firefox matrix verified; WebKit blocker and real-device limitations documented honestly.
- [x] Actual lint, targeted typecheck, unit tests, production build, bundle budgets, and Playwright evidence reported with zero fabricated metrics.
- [x] No performance-based motion downgrade mode; no unmeasured 120 FPS claims.
- [x] Zero `main` or production changes; staging branch `0.1.6` only.
- [ ] Real iOS/iPadOS/Android hardware & WebKit verification on deployed staging build *(pending physical device / WebKit runner outside Linux VM)*.
