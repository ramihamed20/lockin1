import { defineConfig, devices } from "@playwright/test";

// Other Safari suites are opt-in; CI also runs webkit-startup for recovery.
// Local example: `pnpm exec playwright test --project=webkit-focus`.
const webkitRequested = process.env.PLAYWRIGHT_WEBKIT === "1"
  || process.argv.some((argument) => argument.includes("webkit-"));
const externalServer = process.env.PLAYWRIGHT_EXTERNAL_SERVER === "1";
const baseURL = process.env.PLAYWRIGHT_BASE_URL || "http://127.0.0.1:4173";
// Test workers reload this config in child processes that do not receive the
// original CLI arguments, so the choice is published through the environment.
if (webkitRequested) process.env.PLAYWRIGHT_WEBKIT = "1";

export default defineConfig({
  testDir: "./e2e",
  // Defer feature-only behavior suites until My Knowledge, Concept Map,
  // My Summary and Lock-in Mode are released. Reader and safety tests remain.
  testIgnore: [
    "**/focus-knowledge.spec.js",
    "**/focus-knowledge-live.spec.js",
    "**/lock-in-friends.spec.js",
    "**/lock-in-live.spec.js",
    "**/lock-in-lobby.spec.js",
    "**/lock-in-rankings.spec.js"
  ],
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  // Keep GitHub annotations while also streaming progress. The GitHub reporter
  // alone is intentionally quiet until completion, which makes a normal
  // several-minute browser suite look stalled in Actions logs.
  reporter: process.env.CI ? [["github"], ["line"]] : "list",
  use: {
    baseURL,
    // Match real browser defaults. Accessibility specs opt into reduced motion
    // explicitly; forcing it globally suppresses gesture settlement and motion.
    trace: "on-first-retry"
  },
  projects: webkitRequested
    ? [
      // Safari drives the iPad and iPhone experience and diverges from Chromium
      // on touch, pointer capture, canvas blending, and animation frame rates,
      // so the Focus Workspace specs also run on WebKit.
      //
      // Tests tagged @chromium-only navigate to the workspace more than once.
      // Playwright cannot keep a mocked API alive across a second navigation of
      // a service-worker controlled page on WebKit, which is a limitation of the
      // harness rather than of the workspace.
      { name: "webkit-focus", testMatch: /focus-.*\.spec\.js/, grepInvert: /@chromium-only/, use: { ...devices["Desktop Safari"] } },
      { name: "webkit-study-plan", testMatch: /study-plan-v3\.spec\.js/, use: { ...devices["Desktop Safari"] } },
      { name: "webkit-wallet", testMatch: /(?:wallet-libyana|student-settings-checkout)\.spec\.js/, use: { ...devices["iPad (gen 7)"] } },
      { name: "webkit-startup", testMatch: /startup-recovery\.spec\.js/, use: { ...devices["iPad (gen 7)"] } },
      { name: "webkit-navigation", testMatch: /(?:shell-navigation|interaction-states|store-v1-and-curriculum)\.spec\.js/, use: { ...devices["iPad (gen 7)"] } }
    ]
    : [{ name: "chromium", use: { ...devices["Desktop Chrome"], channel: "chromium" } }],
  webServer: externalServer ? undefined : {
    command: "node scripts/serve-dist.mjs",
    url: "http://127.0.0.1:4173",
    reuseExistingServer: !process.env.CI,
    timeout: 30_000
  }
});
