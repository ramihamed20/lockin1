import { expect, test } from "@playwright/test";
import { withoutServiceWorker } from "./helpers/serviceWorker.js";
import { studentSession, fulfillAccessContract } from "./fixtures/productionApi.js";
import { POLICY_VERSION } from "../src/lib/policyContent.js";

test.skip(!process.env.LOCKIN_FREE_APPEARANCE_E2E, "Run against the preview or consumption-only build");
test("free themes are selectable and survive reload without a currency or purchase request", async ({ page }) => {
  test.setTimeout(60000);
  await withoutServiceWorker(page);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(() => {
    localStorage.setItem("lock-in.locale", "en");
    localStorage.setItem("lock-in.pwa-launch.dismissed-at", String(Date.now()));
  });
  const user = studentSession({
    id: "free-appearance-student", preferred_language: "en",
    theme_settings: { theme: "night", character: "white", autoTheme: false },
    policy_version: POLICY_VERSION, policy_accepted_at: "2026-12-01T12:00:00Z"
  });
  const financialCalls = [];
  await page.route("**/api/v1/**", async route => {
    const path = new URL(route.request().url()).pathname;
    if (/\/api\/v1\/(store|cosmetics|payments|wallet)(?:\/|$)/.test(path)) financialCalls.push(path);
    if (await fulfillAccessContract(route, path)) return;
    if (path === "/api/v1/auth/session" || path === "/api/v1/account/profile") return route.fulfill({json:{user}});
    if (path === "/api/v1/operations/session") return route.fulfill({status:403,json:{detail:"Student"}});
    if (path === "/api/v1/notifications/summary") return route.fulfill({json:{revision:1,unread_count:0}});
    return route.fulfill({status:404,json:{error:{code:"not_found",message:"Not used by fixture"}}});
  });
  await page.goto("/#/themes");
  const gallery = page.getByTestId("free-appearance-themes");
  await expect(gallery.getByRole("button")).toHaveCount(15, { timeout: 20000 });
  const arctic = gallery.getByRole("button", {name:"Arctic", exact:true});
  await arctic.click();
  await expect(arctic).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("html")).toHaveAttribute("data-store-theme", "arctic");
  await page.reload();
  await expect(arctic).toHaveAttribute("aria-pressed", "true", {timeout:20000});
  await expect(page.locator("html")).toHaveAttribute("data-store-theme", "arctic");
  await expect(page.getByRole("link", {name:"Store", exact:true})).toHaveCount(0);
  await expect(page.locator("main")).not.toContainText(/Lock Coin|750 LOCK|Purchase theme/i);
  expect(financialCalls).toEqual([]);
  const wallet = page.getByRole("link", {name:"My wallet", exact:true});
  await expect(wallet).toHaveCount(process.env.LOCKIN_FREE_APPEARANCE_E2E === "play" ? 0 : 1);
});
