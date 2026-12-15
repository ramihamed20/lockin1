# Navigation & Loading Architecture 2.0

## Implementation

The student shell commits a destination on input. The existing Motion 6 compositor profile drives one entrance per ready destination. It uses the Dashboard route profile, which samples the approved spring parameters at the existing 300 ms page duration. The drawer keeps its independent spring. Protected reader workspaces retain their existing motion and gesture boundaries, and OS reduced motion remains supported.

| Surface | Change |
| --- | --- |
| Sidebar, bottom navigation, hub tabs, and browser back | One entrance owner. Removed the drawer commit timeout, geometry polling, outgoing DOM clones, and separate Materials entrance. |
| Materials | The hub reads subject summaries. Subject and sheet routes request one authorized subject. Offline reads still use the existing signed lease and saved catalogue. |
| Questions | Directory reads remain separate from assessment payloads. Shared reads now forward cancellation and curriculum options are reused with Materials. |
| Review | Dashboard, Review, and Review Bank share the bank read. The Review hub shares recent mistakes with Dashboard and builds those rows when the reader expands the list. |
| Paper Workspace | The setup projection keeps sheet identity, readiness, edition, and page count. The session, media, and checkpoint controls load when the student starts. |
| My Summaries | The directory uses the shared read cache. The PDF export module loads on export. |
| Progress | Dashboard and Progress share XP and streak data. The ledger waits for the resolved calendar timezone before making its first request. |
| Notifications | Full inbox and bell keep the same account feed across student routes, including round-trips through the workspace. |
| Subscription | The page reads the offers and payment rows it renders. Entitlements still come through the subscription session. |
| Bookmarks, Ranked, Settings | Revisits reuse account-scoped reads. Writes invalidate affected resources. Background refresh preserves an edited ranking draft. |
| Store | The open preview category can render while the other galleries remain unloaded. |
| Dashboard | Independent panels can load in place and share their results with the relevant destinations. |

The router and intent prefetch share module promises. On supported links a short pointer or keyboard dwell may warm one module and the Materials subject directory. Speculation is disabled in hidden tabs, when offline, and on data-saver or 2G connections. Cached reads use an eight-second freshness window by default, with an age limit for reuse and a 32-entry inactive cache bound. The active account, cohort, and locale define the cache scope. Session changes clear that scope and abort its outstanding requests. Recognized writes invalidate the matching resources. Subscription and sheet entitlement metadata revalidate on entry with a shorter retention limit.

## Local measurements

The baseline app sources were read from `e6624949`. The later upstream changes through `f1ce2ae7` did not overlap this patch. Measurements used the real route shell, motion boundary, loading components, drawer, and data hook with controlled fixture pages and API delays. Chromium 158 ran with a 390 × 844 touch viewport. Each version used four independent browser contexts. The cold Materials response waited 460 ms in the fixture. Values below are medians unless stated otherwise.

| Measurement | Before | After |
| --- | ---: | ---: |
| Drawer → cold Materials, input to first frame with the selected route | 260.4 ms | 13.2 ms |
| Drawer → cold Materials, input to first ready frame | 727.0 ms | 480.2 ms |
| Drawer → cold Materials, input to entrance | 753.3 ms | 480.2 ms |
| Bottom bar → warm Materials, input to first ready frame | 11.0 ms | 12.4 ms |
| Bottom bar → warm Materials, input to entrance | 38.0 ms | 12.4 ms |
| Hub → Paper Workspace, input to pending route frame | 12.1 ms | 11.2 ms |
| Drawer → Review, input to first ready frame | 379.3 ms | 13.8 ms |
| Subject-directory requests per test loop | 4 | 2 |
| Review Bank requests per test loop | 3–4 | 2 |
| Animation-window frame gaps over 25 ms, total across runs | 6 | 3 |
| Initial JavaScript heap after collection | 4,836 KiB | 4,858 KiB |
| Final JavaScript heap after collection | 6,260 KiB | 6,222 KiB |

The two requests per cached resource include the second account's read. The refreshed build showed the destination’s loading state on all four blocked Paper Workspace visits and no entrance on those placeholders. All four rapid exits and returns completed, including browser Back. The new account received fresh content without showing the previous account's Review result in all four runs.

These timings characterize the shell in a fixture. They do not establish real device performance, production bundle size, platform-wide memory usage, or latency against the staging backend. The heap figures are from Chromium's JavaScript heap and the frame-gap count is a coarse sample.

## Verification

- Local release unit suite on the partial workspace mirror completed with 1,005 passes and 34 failures, compared with 999 passes and 35 failures against the matching baseline mirror. Comparing failure names found zero new failures. The remaining failures also occurred on the baseline and include missing assets and tooling in the mirror and existing source assertions.
- The full frontend module graph passed an esbuild diagnostic compile with unavailable packages and Vite virtual modules externalized. Python syntax checks passed for the catalogue view and new API tests.
- The exact locked Vite build, PostgreSQL catalog tests, Playwright build suite, and iPadOS Safari or installed mobile PWA testing require the corresponding runtime. The local package cache did not contain the frozen lockfile's dependencies. The available Linux WebKit binary could not start with its missing WOFF2 library.

To run the staging Motion 6 browser regressions from a complete checkout:

```sh
cd frontend
pnpm install --frozen-lockfile
VITE_APP_VERSION="staging-$(git rev-parse HEAD)" pnpm run build:e2e
pnpm run test:e2e e2e/shell-navigation.spec.js e2e/interaction-states.spec.js
PLAYWRIGHT_WEBKIT=1 pnpm run test:e2e --project=webkit-navigation
```

The fixture build is for regression testing. Use the branch's ordinary staging build to validate the actual iPadOS Safari and installed PWA navigation on the device.
