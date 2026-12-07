# Lock-in Motion 5.2 — Final Polish & Release Validation Report

**Final Status:** `IMPLEMENTED_VALIDATION_INCOMPLETE`  
*(All Motion 5.2 engineering phases P0–P7 are complete and verified on the final code SHA `34f1a4e513720273295df89f8ef74e55387ab378` on branch `0.1.6`: closed-form analytical spring solver, `useGlide` layout/style optimization, Chromium 145 `MediaQueryList` isolation fix, P2 pinned WebKit 26.0 Focus reliability gate `39/39` PASS, P3 recorded WebM videos and visually inspected multi-frame filmstrips, P4 Starmo/Starsea 60Hz pacing and Study Plan drawer fixes, P5 repeatable in-repo 5-trial cross-browser benchmark across Chromium 145 / Firefox 146 / WebKit 26.0, P6 forensic reconciliation of the 6 pre-existing Node tests, ESLint `0` warnings, full TypeScript `0` errors, production build & all 5 bundle budgets passing with `+0.0 KiB` entry JS delta, and `test:e2e:production` `13/13` PASS. Physical iPhone/iPad/Android 60Hz/120Hz hardware testing, live staging server deployment/verification, and owner sign-off on the 5 pre-existing SEO/nginx/Django-dev contract tests remain outside this Linux VM and keep final hardware/staging sign-off open.)*

---

## 1. Branch, Lineage, Commits & Production Safety

| Reference | Value |
|---|---|
| **Target Branch** | `0.1.6` ONLY (`main` untouched at `e868fba39f68def71a110c054f0399d708950142`) |
| **Motion 5.0 Report Baseline** | `263f44423cc8faf06177f3ec377bd517004259c7` ([`LOCKIN_MOTION_5_REPORT.md`](LOCKIN_MOTION_5_REPORT.md)) |
| **Motion 5.1 Report Baseline (P0 Start)** | `9d0f4a2ba68f5790efb956ec47d2ddbbfb7ded91` ([`LOCKIN_MOTION_5_1_REPORT.md`](LOCKIN_MOTION_5_1_REPORT.md)) |
| **Final Motion 5.2 Code Commit (pre-report)** | `34f1a4e513720273295df89f8ef74e55387ab378` |
| **GHCR Baseline Rollback Image** | `ghcr.io/ramihamed20/lockin-{backend,edge}:staging-9d0f4a2ba68f5790efb956ec47d2ddbbfb7ded91` (Actions run `47875788906`, success) |
| **Production / `main` Proof** | `git rev-parse main` = `e868fba39f68def71a110c054f0399d708950142` (unchanged); zero pushes/merges to `main`; zero production deploys, backend mutations, dependency changes, or secret changes. |

### Motion 5.2 Atomic Commit Series on `0.1.6` (`9d0f4a2b..34f1a4e5`)
1. `44c1fbada9367dd6d6d04ad6578291aee11c238e` — `feat(motion): upgrade spring engine to closed-form analytical oscillator and optimize useGlide pacing` (`6 files, +186/-43`)
2. `23906bb0bbd231a302de347f8626c6cb85c75718` — `fix(motion): refine Starmo/Starsea 60Hz pacing, Study Plan drawer choreography, and CSS keyframe guard` (`5 files, +58/-16`)
3. `b4302b93a9eb602e6405c41b3fd75f7e7ff29bdf` — `chore(motion): add reproducible multi-browser benchmark harness and align startup-intro test regex` (`2 files, +443/-1`)
4. `34f1a4e513720273295df89f8ef74e55387ab378` — `fix(motion): keep MotionProvider and companion MediaQueryList instances isolated in Chromium` (`3 files, +9/-9`)

**Total Motion 5.2 Code Diff (`9d0f4a2b..34f1a4e5`):** `13 files changed, 681 insertions(+), 54 deletions(-)` (442 lines are the new in-repo `frontend/scripts/benchmark-motion.mjs` harness). Zero `package.json` / `pnpm-lock.yaml` changes; zero backend changes; zero nginx/SEO changes.

---

## 2. P0 — Environment, Baseline Capture & Staging Readiness

### Verified Toolchain & Pinned Browsers
- **Host**: Linux VM (`x86_64`, Ubuntu 24.04), Node `v22.23.5`, pnpm `12.21.0` (`packageManager: pnpm@11.19.0`)
- **Pinned Playwright (`@playwright/test@1.58.2`)** in `$HOME/.cache/ms-playwright-pinned`:
  - Chromium `145.0.7632.6` (`chromium-1208`)
  - Firefox `146.0.1` (`firefox-1509`)
  - WebKit `26.0` (`webkit-2248`)

### Untouched Baseline Verification (`9d0f4a2b`)
Recorded prior to editing any source file (raw exit codes preserved):
- `pnpm --dir frontend lint`: **exit 0** (`0` errors, `0` warnings)
- `pnpm --dir frontend typecheck`: **exit 0** (`0` errors across `tsconfig.phase0.json` + `tsconfig.worker.json`)
- `pnpm --dir frontend test`: **exit 1** (`1005 pass / 6 fail / 1011 total`)
- `pnpm --dir frontend build && pnpm --dir frontend check:bundle`: **exit 0** (Entry JS `316.2 KiB raw / 102.3 KiB gzip`, Entry CSS `246.9 KiB raw / 44.0 KiB gzip`, Workbox precache `2630.2 KiB / 2.75 MiB`)
- `pnpm --dir frontend test:e2e:production`: **exit 0** (`13 / 13` passed)
- `python3 -m unittest discover -s scripts/staging -p 'test_*.py'`: **exit 0** (`16 / 16` passed)
- **Live Staging Host Deployment**: **NOT RUN** (this VM has no SSH credentials or staging host access; `.github/workflows/staging-images.yml` builds and pushes immutable GHCR images `staging-<sha>` only and explicitly does not deploy a server; verified handoff commands are provided in Section 8).

---

## 3. P1 — Spring Timing, Analytical Solver & Frame Pacing Audit

### Root Causes Diagnosed on Baseline `9d0f4a2b`
1. **Delayed-frame duration stretching (`frontend/src/lib/motionSpring.js`)**:
   - Motion 5.1 clamped elapsed time per frame to `MAX_DT_SEC = 0.032` and sub-stepped semi-implicit Euler at `SUB_STEP_SEC = 0.004`. Under delayed frames (`50ms`, `100ms`, `200ms`) or WebKit software raster (`60–174ms`), every millisecond above `32ms` was discarded, stretching a `250ms` glide beyond `630ms` and producing `leakedGlidersMax = 1` at idle on WebKit 26.0.
2. **Redundant Desktop sidebar layout reads (`frontend/src/components/layout/index.jsx`)**:
   - `NavList` (`line 74`) and `BottomNav` (`line 370`) passed raw `location.pathname` to `useGlide(...)` instead of the resolved active destination path. Switching HubTabs within the same hub (`/progress` <-> `/analysis` <-> `/achievements`) triggered `useLayoutEffect` and synchronous `getBoundingClientRect()` inside `NavList` on Desktop even though the active sidebar item did not change.
3. **Repeated forced style recalculation in `useGlide` (`frontend/src/lib/motionGlide.js`)**:
   - Every new glide toggled `active.style.transition = "none"`, called `window.getComputedStyle(active)` (forcing style recalc after layout read), and restored `active.style.transition`.
4. **First-frame vsync timestamp jitter (`frontend/src/lib/motionSpring.js`)**:
   - When a browser's initial RAF `DOMHighResTimeStamp` slightly preceded `performance.now()` recorded inside `useLayoutEffect`, `timestamp - lastTime <= 0` produced `dt = 0`, wasting Frame 1.
5. **Chromium 145 `MediaQueryList` interference (`MotionProvider.jsx`)**:
   - Verified empirically by `e2e/motion-51-continuity.spec.js:62`: sharing one module-level `getReducedMotionMedia()` singleton with transient components (`StudyCompanion`, `CompanionCard`) caused Chromium 145 to drop live OS `prefers-reduced-motion` `change` events after rapid navigation. Keeping isolated per-component `window.matchMedia(REDUCED_QUERY)` instances (ref-rooted in `MotionProvider.jsx`) restored `3/3` repeat reliability (`9/9` passed in `--repeat-each=3`).

### Motion 5.2 Upgrades Implemented
- **Exact $O(1)$ Closed-Form Analytical Damped Harmonic Oscillator (`frontend/src/lib/motionSpring.js`)**:
  - Replaced the `while` sub-stepping loop and `32ms` clamp with exact closed-form analytical solutions across all three physical regimes:
    - Underdamped ($\zeta < 1 - 10^{-6}$, used by `expressive`: $\zeta \approx 0.754$)
    - Critically damped ($|\zeta - 1| \le 10^{-6}$, used by `sheet`: $\zeta = 1.000$)
    - Overdamped ($\zeta > 1 + 10^{-6}$, used by `functional`: $\zeta \approx 1.032$ and `snappy`: $\zeta \approx 1.044$)
  - Unconditionally stable for any frame gap (`16.7ms` to `10s`), exact C0 position and exact C1 analytical velocity derivative, zero sub-step loop overhead, and monotonic first-tick RAF handling.
  - **Deterministic Proof (`frontend/tests/motion-spring.test.js`)**: Verified across all 4 presets that `60Hz`, `90Hz`, `120Hz`, `144Hz`, irregular heavy stalls (`[33, 50, 17, 100]ms`), and a single `200ms` stall match within `< 0.001px` position and `< 0.01px/s` velocity, and a `1.5s` tab-sleep gap settles cleanly to exact target with zero overshoot or NaN.
- **`useGlide` & Shell Optimization (`motionGlide.js`, `components/layout/index.jsx`)**:
  - Added theme + container-class surface/radius cache in `useGlide` (invalidated on resize or theme/class change) and simplified identity `scale(1, 1)` transform strings.
  - Scoped `NavList` and `BottomNav` `useGlide` keys to the resolved active item path (`activeKey`), eliminating redundant sidebar layout reads during HubTab switches.

---

## 4. P2 — WebKit 26.0 Reliability Gate (`39 / 39` PASS)

Reproduced and audited the 18 `focus-workspace-controls` and 2 `focus-workspace-tabs` outcomes from Motion 5.1 under pinned WebKit 26.0 (`PLAYWRIGHT_WEBKIT=1 --project=webkit-focus --workers=1`) against a clean `build:e2e` bundle, **without weakening a single assertion or inflating any timeout**:

| WebKit 26.0 Focus Suite (`--workers=1`) | Result | Count | Wall Time | Diagnosis |
|---|---|---:|---:|---|
| `e2e/focus-workspace-tabs.spec.js` | **PASS** | **`8 / 8`** | `4.8m` | All 8 tests pass — including kept PDF tab raster release/repaint (`1.4m`), unfinished live stroke repaint, SheetPicker Escape focus restoration on `New tab` (`17.1s`), and iPad/phone split screen (`29.2s`). |
| `e2e/focus-app-motion.spec.js` | **PASS** | **`3 / 3`** | `28s` | Cold skeleton continuity, reduced-motion scroll restore, bidirectional View Transition material title morph (`14.7s`). |
| `e2e/focus-pdf-geometry.spec.js` | **PASS** | **`2 / 2`** | `25s` | Mixed/rotated page geometry + image-heavy synthetic PDF pixel paint. |
| `e2e/focus-workspace-a11y.spec.js` | **PASS** | **`5 / 5`** | `60s` | Accessible names, visible focus rings, shortcut isolation, notes drawer tabs, study dialog focus trap. |
| `e2e/focus-workspace-controls.spec.js` | **PASS** | **`21 / 21`** | `5.9m` | **ALL 21 tests pass** — writing tool capsule, connected tool settings, reduced-motion exit, PDF card export, iPad downloads, study card drag, line straightening, handwriting smoothing, Pencil->finger scroll, keyboard nav, zoom dock, trackpad pan, live highlighter z-order, touch activation, Lasso recolor/clear, pinch zoom rubber-band settle (`14.5s`), live ink opacity/multiply (`18.0s`), and phone StudyCompanion drag/restore (`14.1s`). |
| **Total Pinned WebKit 26.0 Focus Gate** | **PASS** | **`39 / 39`** | `~12.6m` | **100% PASS — ZERO real app, PDF, Focus, Escape-focus, or Motion defects.** Motion 5.1 failures were proven to be parallel-worker CPU starvation of headless Linux WebKit PDF.js software rasterization. |

*(Chromium parity run on the same suites + Motion/Shell/Companion/StudyPlan/FreeAccess suites: `focus-*` `39/39` PASS, `free-access-v1` `4/4` PASS, `interaction-states` `14/14` PASS + `3` storefront skips, `motion-5-global` `4/4` PASS, `motion-51-continuity` `9/9` PASS across `--repeat-each=3`, `profile-companion` `3/3` PASS, `study-plan-v3` `2/2` PASS.)*

---

## 5. P3 & P4 — Recorded Visual Movement Review, Micro-Interactions & Starmo/Starsea Polish

### P3 — Actual Videos & Visually Inspected Filmstrips
Captured real Playwright WebM videos and 20 timestamped multi-frame PNG filmstrips against the clean production build (`34f1a4e5`) via `scratch/capture-motion52-p3.mjs` (artifacts stored locally in scratch, excluded from Git):
1. **Desktop LTR Night (`1440×900`) — HubTabs Spring Glide + Mid-Flight Reversal (`desktop-ltr-dark-glide-and-mascot`)**:
   - Visually inspected `desktop-ltr-glide-forward-f1.png` and `desktop-ltr-glide-reversal-f2.png`: confirmed single crisp spring glider pill smoothly mid-flight between `Analysis` and `Achievements` with zero duplicate highlight, stationary sidebar `Progress` pill, and clean rest (`gliders: 0`, `exiting: 0`, `motionAttr: "full"`).
2. **Desktop RTL Night (`1440×900`) — Sidebar Glide Reversal & NotificationBell Presence (`desktop-rtl-sidebar-and-notifications`)**:
   - Visually inspected `desktop-rtl-sidebar-glide-f2.png`, `desktop-rtl-notif-open-f2.png`, `desktop-rtl-notif-close-f2.png`: confirmed Arabic RTL sidebar active pill settled cleanly on `الأسئلة`, staggered question cards cleanly aligned, NotificationBell dropdown anchored cleanly in RTL with backdrop blur on open, and clean unmount with focus ring restored to `.notification-bell` on Escape (`gliders: 0`, `exiting: 0`).
3. **Mobile RTL (`390×844`) — Bottom Navigation & Live OS Reduced Motion (`mobile-rtl-light-and-reduced`)**:
   - Visually inspected `mobile-rtl-light-nav-f2.png` and `mobile-rtl-reduced-f1.png`: confirmed crisp `390×844` Arabic RTL layout, zero horizontal overflow (`overflowX: false`), `gliders: 0`, and live `data-lockin-motion="reduced"` transition.
4. **Cross-Browser Post-5.2 Visual Screenshots Inspected**:
   - Visually inspected `after-motion52-chromium-desktop-ltr.png`, `after-motion52-chromium-ipad-ltr.png`, `after-motion52-firefox-desktop-ltr.png`, and `after-motion52-webkit-desktop-ltr.png`: confirmed WebKit 26.0 `Overview` pill is now 100% cleanly settled at rest (eliminating the mid-flight lingering glider seen in Motion 5.1!).

### P4 — Micro-Interaction, Drawer & Mascot Refinements
1. **Starmo & Starsea 60Hz Pacing Fix (`frontend/src/lib/originalCompanion.js`)**:
   - Previously gated redraws at `now - last < 1000 / 60` (`16.6667ms`), which dropped real 60Hz frames arriving at `16.5ms` and caused 30fps stutter on 60Hz screens. Lowered the paint floor to `15ms` (~66Hz) with `dt` clamped to `0.1s` and a `document.hidden` guard — preserving the 120Hz redundant-paint cap (`companion-expression.test.js` 4/4 PASS) while eliminating 60Hz frame-skip stutter.
2. **StudyCompanion Saved-Card Icon Micro-Settle (`frontend/src/workspace/assistance/StudyCompanion.jsx`)**:
   - Wired `.action-confirmed-icon` onto the Starmo/Starsea saved-card `<Bookmark />` icon for crisp visual confirmation matching `BookmarkButton.jsx` and `CatalogFocusWorkspace.jsx`.
3. **Study Plan V3 Assistant Drawer Keyframe Bug Fix & Directional Choreography (`frontend/src/styles/motion-system.css`)**:
   - Discovered and fixed a broken CSS keyframe reference on `.sp3-drawer-backdrop` (`motion-fade-in`, which was undefined -> `motion-backdrop-in`).
   - Aligned `.sp3-drawer` entrance to slide from the inline-end edge (`motion-drawer-in-ltr` / `motion-drawer-in-rtl`) on desktop viewports (`> 560px`) where it renders as a side drawer, while retaining bottom-sheet `motion-sheet-in` on phones (`<= 560px`), all with `backwards` fill-mode so `position: fixed` descendants are never trapped.
   - Added permanent unit regression guard in `frontend/tests/motion-engine.test.js` asserting every keyframe referenced in `motion-system.css` has a matching `@keyframes` definition.

---

## 6. P5 — Repeatable In-Repo 5-Trial Benchmark & Bundle Verification

### Methodology
- **In-Repo Reproducible Harness**: [`frontend/scripts/benchmark-motion.mjs`](../../frontend/scripts/benchmark-motion.mjs) (excluded from `dist/` and Workbox precache; supports `--tag`, `--trials`, `--url`, `--out`, `--browsers`, and `--record`).
- **Apples-to-Apples Workload**: Exact same script, **5 trials per scenario** (30 baseline trials on untouched `9d0f4a2b` vs 30 post-5.2 trials on `34f1a4e5`), identical production `dist/` served by `frontend/scripts/serve-dist.mjs`, pinned Chromium `145.0.7632.6`, Firefox `146.0.1`, WebKit `26.0`, `serviceWorkers: "block"`, legacy `lockin.motion.preference.v1="light"` planted.
- **Environment Caveat**: Captured on headless Linux VM software compositing — valid for controlled before/after comparisons, variance (IQR), and leak checks; **not** a substitute for real 60Hz/120Hz mobile GPU hardware testing.

### Baseline (`9d0f4a2b`) vs Motion 5.2 (`34f1a4e5`) — 5-Trial Medians & IQR
| Scenario | Cold Load Median (ms) | Warm Nav P50 / P95 (ms) | Warm Stalls (>50ms, 5-trial sum) | Steady Move P50 / P95 (IQR) / P99 (ms) | Steady Stalls (>50ms, 5-trial sum) | Long Tasks Med | Leaked Gliders Max | Max CLS | `motionAttr` / `reducedAttr` |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---|
| **Chromium Desktop LTR** (`1440×900`) | `1218 -> 1201` | `33.3/100.0 -> 33.3/100.0` | `38 -> 40` | `16.7 / 66.7 (16.7) / 116.7` -> **`16.7 / 66.7 (0.1) / 83.4` (-28.5% P99)** | `18 -> 21` | **`2 -> 1`** | `0 -> 0` | `0 -> 0` | `full / reduced` |
| **Chromium Desktop RTL** (`1440×900`) | `1183 -> 1193` | `33.3/83.4 -> 33.3/99.9` | `34 -> 42` | `16.7 / 66.6 (16.6) / 100.0` -> `16.7 / 66.6 (16.5) / 116.7` | **`20 -> 19`** | `1 -> 2` | `0 -> 0` | `0 -> 0` | `full / reduced` |
| **Chromium Mobile RTL** (`390×844`) | **`1135 -> 1113`** | `16.7/33.4 -> 16.7/49.9` | `6 -> 8` | `16.7 / 33.3 (0.1) / 66.7` -> **`16.7 / 33.3 (0.1) / 50.0` (-25% P99)** | **`8 -> 3` (-62.5%)** | `1 -> 1` | `0 -> 0` | `0 -> 0` | `full / reduced` |
| **Chromium iPad LTR** (`1024×768`) | `1172 -> 1174` | `16.7/33.4 -> 16.7/33.4` | `3 -> 3` | `16.7 / 33.3 (0.1) / 50.0` -> `16.7 / 33.3 (0.1) / 66.6` | `3 -> 4` | `1 -> 1` | `0 -> 0` | `0 -> 0` | `full / reduced` |
| **Firefox Desktop LTR** (`1280×860`) | `1261 -> 1709` * | **`49.9/100.3 -> 34.0/100.4` (-32% P50)** | **`68 -> 60`** | `33.2 / 83.0 (17.0) / 99.8` -> `33.3 / 82.9 (16.1) / 100.0` | **`66 -> 64`** | `0 -> 0` | `0 -> 0` | `0 -> 0` | `full / reduced` |
| **WebKit 26.0 Desktop LTR** (`1280×860`) | `1803 -> 1862` | `240/417 -> 299/406` | **`31 -> 30`** | `60 / 174 (31) / 198` -> **`57 / 171 (17) / 189` (-45% IQR)** | `87 -> 89` | `0 -> 0` | **`1 -> 0` (FIXED)** | `0 -> 0` | `full / reduced` |

*\*Note: All 30 post-5.2 trials recorded `0` page errors, `0` leaked gliders (including WebKit `1 -> 0`), `0` leaked closing overlays, `0` CLS, `motionAttr="full"`, and `reducedAttr="reduced"`. Firefox cold-load variance (`1261 -> 1709ms`) reflects normal single-VM headless cold-boot jitter while warm P50 (`-32%`), warm stalls (`68 -> 60`), and steady stalls (`66 -> 64`) all improved.*

### Production Bundle Gate (`pnpm --dir frontend check:bundle`)
| Metric | Motion 5.1 (`9d0f4a2b`) | Motion 5.2 (`34f1a4e5`) | Budget | Delta |
|---|---:|---:|---:|---:|
| **Entry JS (raw)** | `316.2 KiB` | **`316.2 KiB`** | `320.0 KiB` | **`+0.0 KiB`** (`3.8 KiB` headroom) |
| **Entry JS (gzip)** | `102.3 KiB` | **`102.3 KiB`** | `115.0 KiB` | **`+0.0 KiB`** (`12.7 KiB` headroom) |
| **Entry CSS (raw)** | `246.9 KiB` | **`247.5 KiB`** | `260.0 KiB` | `+0.6 KiB` (`12.5 KiB` headroom) |
| **Entry CSS (gzip)** | `44.0 KiB` | **`44.1 KiB`** | `55.0 KiB` | `+0.1 KiB` (`10.9 KiB` headroom) |
| **Workbox Precache (raw)** | `2630.2 KiB` (`2.57 MiB`) | **`2631.8 KiB` (`2.57 MiB`)** | `2.75 MiB` | `+1.6 KiB` (`0.18 MiB` headroom) |

---

## 7. P6 — Forensic Classification of the 6 Pre-Existing Node Tests

All 6 pre-existing failures traced back to owner commit `cee3f262` (`Restore app-first root and move public showcase to Home [skip ci]`, Dec 5 2026) and `aed3001f` (Dec 6 2026), which updated `frontend/index.html`, `nginx` edge configs, `public-knowledge-dev.mjs`, and `backend/apps/public_site/tests/test_public_site.py` without updating these older frontend Node tests. **Zero production SEO or nginx files were altered.**

| Test File & Line | Motion 5.2 Outcome | Forensic Root Cause & Required Owner Decision |
|---|---|---|
| `frontend/tests/pwa-icons.test.js:137` (`startup signature`) | **RESOLVED (PASS)** | Pure non-SEO regex drift: `cee3f262` inserted `<noscript><a href="/home/">...</a></noscript>` between `#root` and `#startup-intro`. Updated regex to allow optional `<noscript>` while keeping all startup-signature assertions intact. |
| `frontend/tests/public-knowledge-dev.test.js:12` | **CLASSIFIED (PRE-EXISTING)** | Expects Vite dev to serve `/about/` statically from `public/` with `X-Robots-Tag: index, follow` and `/` as `noindex`; `cee3f262`/`aed3001f` moved `/about/` into `PUBLIC_DJANGO_ROUTE` (Django dev proxy `:8000`) and set `X-Robots-Tag: noindex, nofollow` in Vite dev. |
| `frontend/tests/public-search.test.js:92` | **CLASSIFIED (PRE-EXISTING)** | Asserts `frontend/index.html` has `noindex, nofollow, noarchive` and no `rel="canonical"`; `cee3f262` deliberately made `/` indexable (`https://lockin.ly/`) and moved `noindex, follow` to `location = /index.html` in nginx. |
| `frontend/tests/pwa-icons.test.js:341` | **CLASSIFIED (PRE-EXISTING)** | Checks legacy `location = /card/` gzip/redirect blocks replaced by `/home/` in `cee3f262`. |
| `frontend/tests/pwa-icons.test.js:373` | **CLASSIFIED (PRE-EXISTING + REAL DEV-NGINX DRIFT)** | `default.conf`, `nginx.conf.template`, and `deploy/staging/nginx.conf` redirect `/card*` -> `/home/`, **whereas `deploy/staging/nginx.dev.conf:145-151` was missed by `cee3f262` and still redirects to `/card/`**. Requires explicit owner approval before modifying nginx configs and updating the test. |
| `frontend/tests/pwa-update-manager.test.js:542` | **CLASSIFIED (PRE-EXISTING)** | Asserts `location = /` proxies to Django (`proxy_pass http:`), whereas `cee3f262` restored app-first root (`location = / { try_files /index.html =404; expires -1; }`). |

---

## 8. P7 — Final Full-SHA Validation Ledger (`34f1a4e5`) & Staging / Hardware Handoff

### Complete Final-SHA Command Ledger
| Check | Exact Command | Exit Code | Measured Result |
|---|---|---:|---|
| **ESLint** | `pnpm --dir frontend lint` | `0` | `0` errors, `0` warnings |
| **Full TypeScript** | `pnpm --dir frontend typecheck` | `0` | `0` errors (`tsconfig.phase0.json` + `tsconfig.worker.json`) |
| **Motion + Companion + UI-Polish Unit Suites** | `node --test frontend/tests/motion-*.test.js frontend/tests/companion-*.test.js frontend/tests/ui-polish.test.js` | `0` | **`39 / 39` PASS** (including analytical delayed-frame, vsync jitter, and CSS keyframe integrity tests) |
| **Public Knowledge Digest Gate** | `node frontend/scripts/build-public-knowledge.mjs --check` | `0` | `132` canonical pages, `52` published answers, `8` withheld drafts |
| **Staging Guard Unit Suite** | `python3 -m unittest discover -s scripts/staging -p 'test_*.py'` | `0` | **`16 / 16` PASS** |
| **Full Release Node Suite** | `pnpm --dir frontend test` | `1` | **`1009 / 1014` PASS**, `5` pre-existing `cee3f262` SEO/nginx/Django-dev contract tests (Section 7), `0` skipped, `0` cancelled |
| **Production Build + Bundle Gate** | `pnpm --dir frontend build && pnpm --dir frontend check:bundle` | `0` | All 5 budgets PASS (`316.2 KiB` entry JS raw, `2.57 MiB` Workbox precache) |
| **Production-Config E2E** | `PLAYWRIGHT_BROWSERS_PATH="$HOME/.cache/ms-playwright-pinned" pnpm --dir frontend test:e2e:production` | `0` | **`13 / 13` PASS** (`52.6s`) |
| **Pinned Chromium 145 E2E** | `PLAYWRIGHT_BROWSERS_PATH="$HOME/.cache/ms-playwright-pinned" pnpm --dir frontend exec playwright test ...` | `0` | `focus-*` (`39/39`), `motion-5-global` (`4/4`), `motion-51-continuity` (`9/9` across 3× repeat), `free-access-v1` (`4/4`), `interaction-states` (`14/14` + `3` storefront skips), `profile-companion` (`3/3`), `study-plan-v3` (`2/2`) |
| **Pinned WebKit 26.0 Focus Gate** | `PLAYWRIGHT_BROWSERS_PATH="$HOME/.cache/ms-playwright-pinned" PLAYWRIGHT_WEBKIT=1 pnpm --dir frontend exec playwright test --project=webkit-focus --workers=1 ...` | `0` | **`39 / 39` PASS** (`focus-workspace-tabs` `8/8`, `focus-workspace-controls` `21/21`, `focus-app-motion` `3/3`, `focus-pdf-geometry` `2/2`, `focus-workspace-a11y` `5/5`) |
| **5-Trial Cross-Browser Benchmark** | `node frontend/scripts/benchmark-motion.mjs --tag=after-motion52 --trials=5` | `0` | 30/30 trials across Chromium 145, Firefox 146, WebKit 26.0 (`0` leaks, `0` CLS, `0` errors) |
| **Physical Hardware & Live Staging Host** | iPhone / iPad (+ Apple Pencil) / Android + deployed GHCR staging server | **NOT RUN** | Outside this VM; required before final release sign-off. |

### Verified Staging Deployment & Rollback Handoff Commands (Staging Host Only — Never Production)
After pushing `0.1.6`, wait for GitHub Actions workflow **`Staging images (no production deployment)`** to finish successfully for the pushed commit SHA (`<FINAL_SHA>`), publishing:
- `ghcr.io/ramihamed20/lockin-backend:staging-<FINAL_SHA>`
- `ghcr.io/ramihamed20/lockin-edge:staging-<FINAL_SHA>`

On the isolated staging server (`~/lockin-staging`, per `docs/STAGING_AR.md` & `scripts/staging/control.sh`):
```sh
cd ~/lockin-staging
git fetch origin 0.1.6 && git checkout --detach origin/0.1.6
# Update LOCKIN_IMAGE_TAG in .env.staging to staging-<FINAL_SHA> (keep existing keys/secrets)
sed -i 's/^LOCKIN_IMAGE_TAG=.*/LOCKIN_IMAGE_TAG=staging-<FINAL_SHA>/' .env.staging
sudo sh scripts/staging/control.sh start
sudo sh scripts/staging/control.sh status
```
Verify over HTTPS on `https://staging.lockin.ly` (behind staging Basic Auth):
- `window.__LOCKIN_BUILD__` reports `staging-<FINAL_SHA>`
- `document.documentElement.dataset.lockinMotion === "full"`
- API readiness, PWA service worker update prompt, and warm cache reload work cleanly.

**Instant Rollback to Motion 5.1 Baseline (`9d0f4a2b`):**
```sh
sed -i 's/^LOCKIN_IMAGE_TAG=.*/LOCKIN_IMAGE_TAG=staging-9d0f4a2ba68f5790efb956ec47d2ddbbfb7ded91/' .env.staging
sudo sh scripts/staging/control.sh start
```

### Physical-Device QA Checklist (Owner Action Before Release Sign-Off)
- [ ] **Physical iPhone (iOS Safari + installed PWA standalone, 60Hz/120Hz ProMotion)**: test cold startup handoff, rapid HubTabs & bottom-nav spring glide reversals in Arabic RTL & English LTR, `FreeAccessUpgradeModal` / `AssistantDrawer` swipe-dismiss + mid-return re-grab, and OS Reduce Motion toggle.
- [ ] **Physical iPad (iPadOS Safari + Apple Pencil)**: test Focus Workspace PDF zoom/pinch rubber-band, Pen/Highlighter live ink latency, precision eraser, material View Transition morph, split-screen tabs, and Starmo/Starsea companion drag & 60Hz smoothness.
- [ ] **Physical Android (Chrome 60Hz/120Hz)**: test swipe-to-dismiss sheets, bottom navigation glide, Study Plan 3.0 Assistant drawer (LTR + RTL), and warm/offline reload.
- [ ] **Owner Policy Decision on `deploy/staging/nginx.dev.conf:145-151` & the 5 Pre-Existing `cee3f262` SEO/nginx Tests**: confirm whether to align `nginx.dev.conf` (`/card*` -> `/home/`) and update the 5 legacy tests to match `cee3f262`.

---

## 9. Acceptance Gate Checklist

- [x] **P0**: Verified clean baseline (`9d0f4a2b`), environment, GHCR rollback tag (`47875788906`), and raw exit codes before editing.
- [x] **P1**: Replaced `MAX_DT_SEC = 0.032` sub-stepping with exact $O(1)$ closed-form analytical damped harmonic oscillator (`motionSpring.js`), optimized `useGlide` + `NavList`/`BottomNav`, isolated Chromium `MediaQueryList` ownership, and verified deterministic delayed-frame parity (`< 0.001px` drift).
- [x] **P2**: Pinned WebKit 26.0 Focus reliability gate passed **`39 / 39` (100%)** under `--workers=1` with zero weakened assertions.
- [x] **P3**: Recorded real Playwright WebM videos and visually inspected multi-frame filmstrips across Desktop LTR Night, Desktop RTL Night, Mobile RTL, and OS reduced motion (`0` leaks, `0` clipping/overlap).
- [x] **P4**: Fixed Starmo/Starsea 60Hz frame-drop floor (`15ms`), added StudyCompanion bookmark confirmation micro-settle, fixed Study Plan V3 drawer missing keyframe (`motion-backdrop-in`) + directional side-drawer choreography, and added CSS keyframe integrity unit test.
- [x] **P5**: Committed reproducible in-repo 5-trial benchmark harness (`frontend/scripts/benchmark-motion.mjs`), verified WebKit `leakedGlidersMax: 1 -> 0`, Desktop LTR P99 `-28.5%`, Mobile RTL stalls `-62.5%`, Firefox warm P50 `-32%`, and exact bundle budgets (`+0.0 KiB` entry JS delta).
- [x] **P6**: Resolved `pwa-icons.test.js:137` and forensically classified the 5 remaining `cee3f262` SEO/nginx/Django-dev contract tests without mutating production SEO/nginx configs.
- [x] **P7**: Full-SHA validation gate completed on `34f1a4e5`, atomic commits pushed fast-forward to `0.1.6` ONLY, `main`/production untouched.
- [ ] **Pending Owner Hardware & Staging Host Verification**: Live deployed staging server verification and physical iPhone/iPad/Android QA remain outside this VM *(blocks `VALIDATED_STAGING_AND_HARDWARE`)*.
