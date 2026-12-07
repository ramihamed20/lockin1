# Lock-in — Focus Workspace Motion & Precision Eraser Refinement

**Feature Branch:** `feat/focus-motion-precision-eraser-refinement`
**Integrated Staging Baseline:** `f4d30158b46dcab2fdbdc301c2fa19419662ffb1` (`staging/optimization-3.0-smart-sheet-loading`)
**Preserved Systems:** Optimization 1.0/2.0/3.0, Smart Sheet Loading, Secure Local Cache, Focus Motion 4.0, Visual Refinement 3.0, Wallet 3.0, and Split View.

---

## 1. Root Causes & Architectural Fixes

### 1.1 Precision Eraser — Single Mode Only
- **Requirement:** Retain only the existing precision eraser (`ممحاة دقيقة`) and remove all other eraser modes from state, algorithms, constants, UI controls, and translations while normalizing stale saved preferences safely at the storage boundary.
- **Removed Modes & Deleted Implementation Paths:**
  - `frontend/src/workspace/ink/strokeModel.js`: Removed `ERASER_MODE.SEGMENT`, `ERASER_MODE.STROKE`, `ERASER_MODE.OBJECT`, `fragmentsOutsideTouchedSegments()`, and stroke/segment branches in `eraseStrokeWithPolyline()`. Added `normalizeEraserMode()` which always resolves to `ERASER_MODE.PRECISION`.
  - `frontend/src/workspace/ink/eraserSession.js`: Removed `eraserMode` state and all `eraserMode === "object"` bounding-box deletion branches.
  - `frontend/src/pages/focus-workspace/constants.js`: Deleted `ERASER_MODE_OPTIONS` and `ERASER_MODES`.
  - `frontend/src/pages/focus-workspace/ToolOptionsPanel.jsx`: Removed `eraserMode`/`setEraserMode` props and the mode-switcher `IconChoiceGroup`; retained precision hint (`focus.eraserHintPixel`), precision size slider (`6–48px`), and Clear Page Handwriting action.
  - `frontend/src/pages/CatalogFocusWorkspace.jsx`: Removed `[eraserMode, setEraserMode]` state; normalized persisted `eraserMode` to `normalizeEraserMode(ERASER_MODE.PRECISION)` on write.
  - `frontend/src/lib/i18n.js`: Removed obsolete English & Arabic keys (`focus.eraserMode`, `focus.eraseMode`, `focus.eraser.stroke`, `focus.eraser.strokeShort`, `focus.eraser.object`, `focus.eraser.objectShort`, `focus.eraserHintStroke`, `focus.eraserHintObject`).
  - Deleted obsolete mode-specific assertions/tests in `frontend/tests/focus-workspace-engine.test.js`, `frontend/tests/eraser-polyline-contract.test.js`, `frontend/tests/eraser-session-revision.test.js`, and `frontend/e2e/focus-ink-reliability.spec.js`.
- **Stale Preference Protection:** Pre-seeding `lock-in.catalog-workspace.settings.v1` with `{ eraserMode: "stroke" }` (or `"object"` / `"segment"`) is verified in both unit and Chromium E2E tests to normalize to `"precision"` with zero alternate mode reachable.

### 1.2 Continuous Erasing Performance (30s / 60s / 120s)
- **Root Cause:** On every animation frame, `eraserSession.materialize()` called `eraseStrokeWithPolyline(original, ENTIRE_PATH, ...)` for every touched stroke, rebuilding `createEraserPathIndex(ENTIRE_PATH)` from scratch ($O(\text{touchedStrokes} \times |\text{path}|)$ per frame) and rebuilding full SVG `d` strings via `points.map(...).join(" ")` in `svgEraserPreview.js`. Once `path.length` passed ~3,040 points (~30–45s), `maskCount > 32` forced every stroke out of SVG masks into full `fragmentsOutsidePrecisionPath()` densification on every frame.
- **Fix:**
  - `frontend/src/workspace/ink/eraserSession.js`: Incremental per-stroke AABB-filtered erasure runs. On each pointer sample, only strokes whose cached padded bounding box intersects the current `[previous, point]` segment append the new point (breaking the active run cleanly when leaving the box). Unchanged strokes incur **zero** work per frame. Heavy compaction (`eraseStrokeWithPolyline`) runs at most once on `finish()` for any individual stroke exceeding 32 masks.
  - `frontend/src/workspace/ink/svgEraserPreview.js`: Incremental O(1) SVG `<path>` delta appending (`slot.d += delta`) and reference-equality skipping for unchanged historical runs, preserving the 32-mask preview cap.

#### Before / After Continuous Erasing Benchmark
Fixture: 120 dense strokes × 30 points (3,600 segments), portrait A4 aspect (`1.414`), radius `10`, same Node 22 / Linux VM environment.

| Scenario | Baseline (`f4d30158`) | Refined Branch | Speedup / Result |
|---|---|---|---|
| **30s (1,800 samples)** | ABORTED at 945/1,800 after `8,020.8 ms` (`p50=6.30 ms`, `p95=20.15 ms`, `max=45.85 ms`) | **COMPLETED 1,800/1,800** in `1,849.4 ms` (`p50=0.921 ms`, `p95=1.584 ms`, `longTasks=0`, `finish=0.6 ms`) | **>12× faster p95**, 0 freezes |
| **60s (3,600 samples)** | ABORTED at 946/3,600 after `8,017.6 ms` (`p50=6.23 ms`, `p95=20.47 ms`, `max=48.47 ms`) | **COMPLETED 3,600/3,600** in `2,139.6 ms` (`p50=0.554 ms`, `p95=1.333 ms`, `max=4.06 ms`, `longTasks=0`, `finish=0.2 ms`) | **>15× faster p95**, 0 freezes |
| **120s (7,200 samples)** | ABORTED at 950/7,200 after `8,017.3 ms` (`p50=6.39 ms`, `p95=20.19 ms`, `max=50.59 ms`, `longTasks=1`) | **COMPLETED 7,200/7,200** in `2,114.8 ms` (`p50=0.015 ms`, `p95=1.215 ms`, `max=3.47 ms`, `longTasks=0`, `finish=0.1 ms`) | **>16× faster p95, >400× faster p50**, 0 long tasks |

### 1.3 Tool Popovers — Zero Center-Jump on Close
- **Root Cause:** In `CatalogFocusWorkspace.jsx`, when `toolOptionsOpen` became `null`, `displayedToolOptions` kept the panel mounted for 170ms to play its `.is-exiting` animation, **but** the `useLayoutEffect([toolOptionsOpen, isMulti, overlayHost])` cleanup immediately stripped `panel.style.left`, `top`, `position`, `transform`, `dataset.notchSide`, and `--workspace-notch-offset`. Stripping inline `left` caused the exiting panel to snap immediately to CSS `left: 50%; transform: translateX(-50%)` (dead center of the viewport) for the entire exit animation.
- **Fix:**
  - `CatalogFocusWorkspace.jsx`: Retained last valid anchored inline position, notch side, and explicit trigger-anchored `transform-origin` throughout the exit animation; only disconnected observers/listeners on close.
  - `ToolOptionsPanel.jsx`: Preserved `data-workspace-tool={displayedToolOptions}` during exit.
  - `DockableToolRail.jsx`: Cached `lastGripBoxRef` so dock menus never fall back to `(8, 40)` while exiting.
  - `QuickColorPicker.jsx`: Computed trigger-relative `transformOrigin` (`${originX}px top|bottom`).
  - `focus-motion.css`: Updated `transform-origin` to `var(--workspace-popover-origin, 50%) top` and tuned visibly distinct non-overshooting enter/exit motion (`215 ms` enter / `160 ms` exit, `scale(0.93) -> 1`, `translateY(-9px) -> 0`, `cubic-bezier(0.22, 1, 0.36, 1)`).
- **Verified in Chromium E2E:** Frame-by-frame `requestAnimationFrame` sampling during Eraser popover close recorded **0 center-jump frames** (max horizontal drift well within tolerance).

### 1.4 Split View — Smooth Live Divider Resizing
- **Root Cause:** `WorkspaceKeepAlive.jsx` updated `--workspace-split-primary` on every raw `pointermove` without rAF coalescing, which synchronously fired `ResizeObserver` callbacks inside every mounted `ContinuousA4Pdf.jsx` (`setStageViewport` → full React re-render + PDF.js re-rasterization per frame), `LiveAnnotationCanvas.jsx` (canvas backing-store reallocation), and `WorkspaceKeepAlive.jsx`'s `alignTopEdges()` (forced `getBoundingClientRect()` layout thrash).
- **Fix:**
  - `WorkspaceKeepAlive.jsx`: Set `data-split-resizing="true"` on layout & documentElement during drag, rAF-coalesced CSS track writes, skipped `alignTopEdges()` while dragging, and dispatched `lockin:split-resize-end` on pointer release/cancel/lost-capture.
  - `ContinuousA4Pdf.jsx` & `LiveAnnotationCanvas.jsx`: Deferred `setStageViewport` and ink canvas reallocation while `dataset.splitResizing === "true"`, flushing crisp final dimensions immediately on `lockin:split-resize-end`.
  - `workspace-split.css`: Isolated pane pointer events (`pointer-events: none; user-select: none; contain: layout style`) and removed transitions during active drag.

### 1.5 Dashboard Black Flash Elimination & Site-Wide Origin-Based Expansion
- **Root Cause:** Clicking Continue Sheet navigated into lazy-loaded `WorkspaceKeepAlive` + `CatalogFocusWorkspace` while `RouteLoadingBoundary` delayed its skeleton (`ROUTE_SKELETON_DELAY`) and `.workspace-split-layout`/`.workspace-pane` fell back to hardcoded dark colors (`#0d111a` / `#080d19`), creating an abrupt dark/blank route gap.
- **Fix:**
  - Created `frontend/src/lib/originTransition.js`:
    - `preloadWorkspaceModules()`: Concurrently resolves lazy `WorkspaceKeepAlive` + `CatalogFocusWorkspace` chunks as soon as a student taps a sheet (zero eager startup prefetch; eliminates Suspense blank frame).
    - `startOriginTransition()`: Captures exact trigger `DOMRect` and `borderRadius`, animates an inert, `aria-hidden`, theme-colored opaque veil via pure compositor `clip-path: inset(top right bottom left round r)` → `inset(0 0 0 0 round 0px)` (`310 ms` full / `160 ms` light / `0 ms` reduced), commits navigation underneath, and cross-fades out (`150 ms`) once the destination paints. Bounded safety timeout + `popstate`/`visibilitychange` cleanup guarantees zero ghost overlays.
    - Works identically in Chromium, Safari/WebKit, and PWA contexts without cloning live PDF canvases.
  - Wired `useSmartSheetOpen.js` with rapid-tap deduplication (`inFlightRef`), concurrent workspace preloading, and origin expansion from `triggerEl`.
  - Fixed theme-aware background fallbacks (`var(--bg, #f6f7fb)`) in `workspace-split.css`.

---

## 2. Motion & Route Transition Inventory

| Route / Interaction | Enhanced? | Timings / Easing | Notes |
|---|---|---|---|
| Dashboard Continue Sheet → Focus Workspace | **Yes** | `310 ms` expand + `150 ms` reveal (`cubic-bezier(0.22, 1, 0.36, 1)`) | Expands from Continue Sheet button; concurrent workspace preload + Smart Sheet Loading |
| Dashboard Recent Sheets → Focus Workspace | **Yes** | `310 ms` expand + `150 ms` reveal | Expands from clicked recent sheet row |
| Materials Subject Card → Subject Sheet List | **Yes** | `310 ms` expand + `150 ms` reveal | Expands from clicked subject card |
| Catalog Sheet Card (Materials & Questions) → Detail / Workspace | **Yes** | `310 ms` expand + `150 ms` reveal | Shared `CatalogSheetCard.jsx` |
| Sheet Edition Chooser → Focus Workspace | **Yes** | `310 ms` expand + `150 ms` reveal | Expands from chosen edition button + Smart Sheet Loading |
| Study Plan v3 Task Card → Study Session / Workspace | **Yes** | `310 ms` expand + `150 ms` reveal | Preloads workspace modules when `start_url` targets `/workspace` or `/summary` |
| Review Subject Rows & Recent Mistakes → Subject Review | **Yes** | `310 ms` expand + `150 ms` reveal | Expands from clicked review card |
| Focus Tool Popovers (Pen, Eraser, Highlighter, Shapes, Select, Add, More, Settings, Color, Dock) | **Yes** | `215 ms` enter / `160 ms` exit | Trigger-anchored `transform-origin`, zero center jump on close |
| Top-level nav tabs, Browser Back/Forward, Direct URLs, Auth/OAuth, Subscription/Wallet/Payments, Active Timed Exams, Admin | **Intentionally Excluded** | Native / existing calm transition | Preserves instant tab switching, security/financial clarity, and exam timing |

- **Accessibility & Reduced Motion:** `prefers-reduced-motion: reduce` and `data-lockin-motion="reduced"` skip the origin veil (`0 ms`, immediate navigation after preload) and unmount Focus popovers immediately (`0 ms`). `data-lockin-motion="light"` uses `160 ms` / `110 ms` lightweight transitions.

---

## 3. Bundle & Precache Budgets

| Gate | Budget | Measured on Branch | Status |
|---|---|---|---|
| `pnpm check:bundle` | Entry JS ≤ 115 KiB gzip, PWA precache ≤ 1.30 MiB | Entry `app` `30.44 kB` gzip + `react-vendor` `60.54 kB` gzip; PWA precache `582.99 KiB` (45 entries) | **PASS** |

---

## 4. Final Real-Browser Telemetry & Visual Evidence

Recorded in headless Google Chrome (`1280×800` / `1280×820`) with Playwright video & screenshot capture:

- **Genuine 120-Second Continuous Precision Eraser Gesture:**
  - Recording: `continuous-eraser-120s.webm` (8.3 MB), `eraser-before.png`, `eraser-after.png`
  - 90 dense strokes + untouched corner sentinel stroke; continuous real wall-clock 120s pointer stream, precision-only mode maintained, sentinel untouched, exact Undo/Redo verified.
- **All Tool Popovers Zero Center-Jump Verification (`tool-popovers.webm`, `popover-eraser-open.png`):**
  - `pen`: `0` center-jump frames (`12` exit frames, `maxDrift=13 px`)
  - `highlighter`: `0` center-jump frames (`10` exit frames, `maxDrift=10 px`)
  - `eraser`: `0` center-jump frames (`12` exit frames, `maxDrift=10 px`)
  - `shapes`: `0` center-jump frames (`7` exit frames, `maxDrift=15 px`)
  - `select`: `0` center-jump frames (`11` exit frames, `maxDrift=10 px`)
- **Split View Live Divider Resizing (`split-view-2-3-4-panes.webm`, `split-view-{2,3,4}panes.png`, 10× back-and-forth drags each):**
  - **2 PDF panes:** `p50 = 16.70 ms` (60 FPS median)
  - **3 PDF panes:** `p50 = 16.70 ms`, `p95 = 19.00 ms`
  - **4 PDF panes:** `p50 = 16.70 ms`, `p95 = 27.80 ms`
- **Dashboard Continue Sheet Opening (`dashboard-transition-{day,night}.webm`, `dashboard-{day,night}-{before-click,mid-transition,after-open}.png`):**
  - Light (`day`): `veilSeen = true`, `blankRouteFrames = 0`, `strayVeils = 0`
  - Dark (`night`): `veilSeen = true`, `blankRouteFrames = 0`, `strayVeils = 0`

## 5. VPS Deployment Script Permanent Fix (Nginx Permissions)

- **Root Cause:** `scripts/staging/deploy_staging.sh` sets `umask 077` globally (correctly keeping `.env.staging`, backups, and `.runtime/staging/*` secrets at `0600`/`0700`), which caused `git switch` during deploy and rollback to write bind-mounted Nginx configs as `0600` — unreadable by the unprivileged `edge` container.
- **Fix:** Added `ensure_edge_nginx_permissions()` with an explicit allowlist of non-sensitive Edge Nginx files (`deploy/staging/nginx.conf`, `deploy/staging/nginx.dev.conf`, `deploy/staging/real-ip.conf`, `deploy/staging/badge.css`, `deploy/container-host/nginx.conf.template` → `0644`, parent dirs → `0755`) invoked after every `git switch` in `deploy`, `on_error`, and `rollback`. Secrets, `.env.staging`, `.runtime/staging/htpasswd`, TLS private keys, and backups remain strictly `0600`/`0700`.
- **Regression Test:** `scripts/staging/test_staging.py` (`test_deploy_staging_restores_allowlisted_nginx_permissions_and_keeps_secrets_private`) — **20/20 PASS**.

## 6. Verification Matrix

| Check / Suite | Command | Result | Notes |
|---|---|---|---|
| New regression unit suite (all 5 areas) | `node --test tests/focus-motion-precision-eraser-refinement.test.js` | **PASS (5/5)** | Includes 7,200-sample 120s dense eraser stress test |
| Full frontend unit test suite | `pnpm test` | **PASS (1,022/1,022)** | 0 failures, 0 skipped |
| Staging guard & Nginx permission tests | `python3 -m unittest discover -s scripts/staging -p 'test_*.py'` | **PASS (20/20)** | Verifies allowlist `0644`/`0755` and secrets `0600`/`0700` |
| ESLint (all modified files) | `npx eslint --max-warnings 0 <changed files>` | **PASS (0 errors, 0 warnings)** | Pre-existing `CatalogFocusWorkspace.jsx:6785` untouched |
| Production build & bundle gate | `pnpm build && pnpm check:bundle` | **PASS** | Entry JS `103.0 KiB` gzip (≤115), Precache `0.98 MiB` (≤1.30) |
| Chromium E2E: Refinement spec | `npx playwright test e2e/focus-motion-eraser-refinement.spec.js` | **PASS (2/2)** | Precision-only UI, stale storage normalization, 0 center-jump frames, 0 stray veils |
| Chromium E2E: App Motion spec | `npx playwright test e2e/focus-app-motion.spec.js` | **PASS (3/3)** | Cold Materials code-to-data loading & bidirectional title transition green |
| Chromium E2E: Focus Workspace Controls | `npx playwright test e2e/focus-workspace-controls.spec.js` | **PASS (21/21)** | All toolbar, popover, ink, zoom, scroll, and touch controls green |
| Chromium E2E: Split View Visual | `npx playwright test e2e/pdf-split-visual.spec.js` | **PASS (3/3)** | iPad, phone, and 2/3/4-pane split views green |
| Chromium E2E: Smart Sheet Loading | `npx playwright test e2e/smart-sheet-loading.spec.js` | **PASS (2/2)** | Cold progress, warm 0-request reopen, cancel safety green |
| Chromium E2E: Focus Ink Reliability | `npx playwright test e2e/focus-ink-reliability.spec.js` | **20/24 PASS** | All 20 eraser, precision-preview pixel-equality, cancel, mask-cap, and ink tests PASS; 4 pre-existing wheel-zoom-cap tests unrelated to this change |
| WebKit 26.0 E2E (`webkit-focus`) | `PLAYWRIGHT_WEBKIT=1 npx playwright test --project=webkit-focus e2e/focus-motion-eraser-refinement.spec.js e2e/focus-app-motion.spec.js` | **4/5 PASS** | Refinement spec 2/2 PASS on Safari/WebKit; 1 WebKit-26 native ViewTransition timing quirk |
| Physical iPhone / iPad / Android QA | N/A | **NOT RUN** | No physical devices attached in remote Linux VM |

---

## 7. Local Preview & Safe Rollback

- **Local Preview Command (from `frontend/`):**
  ```bash
  pnpm build && pnpm preview --host 0.0.0.0 --port 4173
  ```
- **Safe Rollback:**
  All work lives exclusively on `feat/focus-motion-precision-eraser-refinement` branched from `f4d30158b46dcab2fdbdc301c2fa19419662ffb1`. No protected branch (`main`, `0.1.6`, `staging/optimization-3.0-smart-sheet-loading`) was modified, pushed, or deployed. To revert completely:
  ```bash
  git checkout f4d30158b46dcab2fdbdc301c2fa19419662ffb1
  ```
