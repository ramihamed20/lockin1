import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { fulfillAccessContract } from "./fixtures/productionApi.js";
import { withoutServiceWorker } from "./helpers/serviceWorker.js";

const destination = "8aff2c56-be77-4bb2-a46f-88baa04629d6";
const primary = "6455219e-9cb6-4496-8ea3-905f5455588f";
const optionsPath = "/api/v1/catalog/learn-from-others/options";
const routePath = `/api/v1/catalog/learn-from-others/${destination}`;
const documentId = "fc8c1042-ee34-41cb-a2a1-ba35b5420e7e";
const pdf = readFile(new URL("./fixtures/pdf/sheet-17.pdf", import.meta.url));
const available = {
  id: destination, program_name_ar: "طب أسنان بنغازي", program_name_en: "Benghazi Dentistry",
  question_sources: ["exam"], sheets: true
};

test("the account preference gives Materials and Questions independent curriculum choices", async ({ page }) => {
  let selected = null;
  await withoutServiceWorker(page);
  await page.addInitScript(() => localStorage.setItem("lock-in.pwa-launch.dismissed-at", String(Date.now())));
  await page.route("**/api/v1/**", async (route) => {
    const { pathname } = new URL(route.request().url());
    const json = payload => route.fulfill({ json: payload });
    if (await fulfillAccessContract(route, pathname)) return;
    if (pathname === "/api/v1/auth/session") {
      await json({ user: { id: "pilot-user", full_name: "Pilot Reader", email: "pilot@example.test", is_email_verified: true, preferred_language: "en", status: "active", roles: ["student"], cohort: { id: primary, program: { code: "dentistry-tripoli" }, code: "year-2" } } });
    } else if (pathname === "/api/v1/auth/csrf") {
      await json({ csrf_token: "csrf" });
    } else if (pathname === optionsPath) {
      if (route.request().method() === "PUT") {
        selected = route.request().postDataJSON().destination_id ? available : null;
      }
      await json({ results: [available], selected });
    } else if (pathname === "/api/v1/catalog/materials") {
      await json({ results: [{ slug: "tripoli", title: "Tripoli materials", sheets: [] }] });
    } else if (pathname === `${routePath}/sheets`) {
      await json({ results: [{ slug: "benghazi", title: "Benghazi materials", sheets: [{ id: documentId, title: "Benghazi Histology", edition: "university" }] }] });
    } else if (pathname === `${routePath}/sheets/${documentId}/view`) {
      await route.fulfill({ body: await pdf, contentType: "application/pdf" });
    } else if (pathname === `${routePath}/questions/exam`) {
      await json({ results: [{ slug: "benghazi", title: "Benghazi exams", sheets: [{ id: "sheet-id", title: "Benghazi Year Two Exam", questionCount: 1 }] }] });
    } else {
      await route.fulfill({ status: 404, json: { error: { code: "not_found", message: "Not used by this test" } } });
    }
  });

  await page.goto("/#/settings?section=personalization");
  const feature = page.getByRole("switch", { name: "Learn from Others" });
  await expect(feature).not.toBeChecked();
  await feature.click();
  await expect(feature).toBeChecked();
  await page.goto("/#/materials");
  await expect(page.getByText("Tripoli materials", { exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Benghazi Dentistry", exact: true }).click();
  await expect(page.getByText("Benghazi Histology", { exact: true })).toBeVisible();
  await expect(page.getByText("Tripoli materials", { exact: true })).toHaveCount(0);
  await page.getByRole("link", { name: /Benghazi Histology/ }).click();
  await expect(page.locator(".pilot-sheet-preview .workspace-v2-a4-canvas.is-visible").first()).toBeVisible();

  await page.goto(`/#/questions?curriculum=${destination}&source=exam`);
  await expect(page.getByText("Benghazi Year Two Exam", { exact: true })).toBeVisible();
  await page.goto("/#/materials");
  await expect(page.getByText("Tripoli materials", { exact: true })).toBeVisible();
  await expect(page.getByText("Benghazi Histology", { exact: true })).toHaveCount(0);
});
