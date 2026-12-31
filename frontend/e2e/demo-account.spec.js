import { expect, test } from "@playwright/test";
import { mockStudentApi } from "./helpers/mock-student-api.js";
import { studentSession } from "./fixtures/productionApi.js";
import { waitForStartupReady } from "./helpers/startupReady.js";
import { POLICY_VERSION } from "../src/lib/policyContent.js";

test.use({ serviceWorkers: "block", viewport: { width: 390, height: 844 } });

test("demo login, session reload and explicit self-deletion use the demo account UI", async ({ page }) => {
  await mockStudentApi(page);
  const user = studentSession({ id: "demo-student", is_demo: true, full_name: "Demo Student", policy_version: POLICY_VERSION, policy_accepted_at: "2026-10-26T10:00:00Z" });
  let signedIn = false;
  const logins = [];
  const deletions = [];
  await page.addInitScript(() => {
    localStorage.setItem("lock-in.locale", "en");
    localStorage.setItem("lock-in.pwa-launch.dismissed-at", String(Date.now()));
  });
  await page.route("**/api/v1/auth/session", route => signedIn
    ? route.fulfill({ json: { user } })
    : route.fulfill({ status: 403, json: { error: { code: "not_authenticated", message: "Authentication required." } } }));
  await page.route("**/api/v1/auth/csrf", route => route.fulfill({ json: { csrf_token: "synthetic-csrf" } }));
  await page.route("**/api/v1/auth/demo/status", route => route.fulfill({ json: { enabled: true } }));
  await page.route("**/api/v1/auth/demo", route => {
    logins.push(route.request().postDataJSON());
    signedIn = true;
    return route.fulfill({ json: { user, demo_restore_token: "synthetic-demo-restore", restored: false } });
  });
  await page.route("**/api/v1/account/deletion", route => {
    if (route.request().method() === "GET") return route.fulfill({ json: { status: "not_requested", request: null } });
    deletions.push(route.request().postDataJSON());
    signedIn = false;
    return route.fulfill({ json: { status: "confirmed", demo_access_revoked: true } });
  });
  await page.goto("/#/");
  await waitForStartupReady(page);
  const demo = page.getByTestId("use-demo-account-button");
  await expect(demo).toBeEnabled();
  expect((await demo.boundingBox()).height).toBeGreaterThanOrEqual(44);
  await demo.click();
  await expect.poll(() => logins.length).toBe(1);
  expect(logins[0]).toEqual({ preferred_language: "en" });
  await expect(demo).toHaveCount(0);
  await page.goto("/#/settings?section=privacy&focus=deletion");
  await waitForStartupReady(page);
  await expect(page.locator("#settings-deletion-form")).toBeVisible();
  await expect(page.locator("#settings-deletion-form input[type=password]")).toHaveCount(0);
  await page.reload();
  await waitForStartupReady(page);
  const checkbox = page.getByTestId("demo-delete-confirm-checkbox");
  const submit = page.getByTestId("demo-delete-submit-button");
  await expect(checkbox).toBeVisible();
  await expect(submit).toBeDisabled();
  await expect(page.locator("#settings-deletion-form input[type=password]")).toHaveCount(0);
  await checkbox.check();
  await submit.click();
  await expect.poll(() => deletions).toEqual([{ confirm_demo_deletion: true }]);
  await expect(demo).toBeVisible();
});
