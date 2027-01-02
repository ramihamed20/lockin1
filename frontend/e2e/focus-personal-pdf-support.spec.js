import { expect, test } from "@playwright/test";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { fulfillAccessContract } from "./fixtures/productionApi.js";
import { withoutServiceWorker } from "./helpers/serviceWorker.js";

const sheetId = "0f8c2f1e-6a7b-4c1d-9e2f-3a4b5c6d7e8f";
const viewUrl = `/api/v1/files/${sheetId}/view`;
const pdf = await readFile(new URL("./fixtures/jpx-personal-scan.pdf", import.meta.url));

for (const viewport of [{ width: 390, height: 844 }, { width: 834, height: 1194 }]) {
  test(`personal JPEG 2000 PDF actually draws at ${viewport.width}px`, async ({ page }) => {
    await withoutServiceWorker(page);
    await page.setViewportSize(viewport);
    await page.addInitScript(() => {
      localStorage.setItem("lock-in.pwa-launch.dismissed-at", String(Date.now()));
      localStorage.setItem("lock-in.offline-current-user-id", "pdf-student");
      document.cookie = "csrftoken=test-csrf; path=/";
    });
    let downloads = 0;
    let uploaded = viewport.width === 834;
    const descriptor = { id: sheetId, title: "Personal scan", page_count: 1, size_bytes: pdf.length, checksum_sha256: createHash("sha256").update(pdf).digest("hex"), status: "ready", view_url: viewUrl };
    const subject = { slug: "biochemistry-1", title: "Biochemistry 1" };
    await page.route("**/api/v1/**", async (route) => {
      const { pathname } = new URL(route.request().url());
      if (pathname === "/api/v1/auth/session") {
        return route.fulfill({ json: { user: { id: "pdf-student", email: "pdf@example.test", full_name: "PDF Student", preferred_language: "en", status: "active", is_email_verified: true, roles: ["student"], date_joined: "2026-01-01T00:00:00Z" } } });
      }
      if (pathname === `/api/v1/personal-sheets/${sheetId}`) {
        return route.fulfill({ json: { sheet: descriptor, subject } });
      }
      if (pathname === "/api/v1/catalog/materials/biochemistry-1/personal-sheets") {
        if (route.request().method() === "POST") {
          uploaded = true;
          return route.fulfill({ status: 201, json: { sheet: descriptor, subject, limits: { used: 1 } } });
        }
        return route.fulfill({ json: { subject, results: uploaded ? [descriptor] : [], limits: { used: uploaded ? 1 : 0 } } });
      }
      if (pathname === viewUrl) {
        downloads++;
        // Simulate a temporary server connection cap on a new device only.
        if (viewport.width === 834 && downloads === 1) return route.fulfill({ status: 429, body: "Too many connections" });
        expect(route.request().headers()["range"]).toBeUndefined();
        return route.fulfill({ contentType: "application/pdf", body: pdf });
      }
      if (await fulfillAccessContract(route, pathname)) return;
      if (pathname === "/api/v1/focus/lock-in") return route.fulfill({ json: { active_session: null } });
      return route.fulfill({ status: 404, json: { error: { code: "not_found", message: "Not used in this fixture" } } });
    });
    if (viewport.width === 390) {
      // The upload itself supplies the device bytes: the reader must not fetch them again.
      await page.goto("/#/materials/catalog/biochemistry-1/mine");
      await page.getByRole("button", { name: "Add your first sheet" }).click();
      await page.locator('input[type="file"]').setInputFiles({ name: "Personal scan.pdf", mimeType: "application/pdf", buffer: pdf });
      await page.getByLabel("Sheet name").fill("Personal scan");
      await page.getByRole("button", { name: "Add sheet", exact: true }).click();
      await expect(page.getByRole("button", { name: "Update Download: Personal scan" })).toBeVisible();
    } else {
      // An existing account on a new device downloads from its list first.
      await page.goto("/#/materials/catalog/biochemistry-1/mine");
      await page.getByRole("button", { name: "Download: Personal scan", exact: true }).click();
      await expect(page.getByRole("button", { name: "Update Download: Personal scan", exact: true })).toBeVisible();
      expect(downloads).toBe(2);
    }
    await page.getByRole("link", { name: /Open Personal scan/i }).click();
    const canvas = page.locator('[data-pdf-page="1"] .workspace-v2-a4-canvas.is-visible');
    // A canvas with nonzero dimensions can still be completely white.
    const drawnPixel = () => canvas.evaluate((node) => {
      if (!node.width || !node.height) return [];
      return [...node.getContext("2d").getImageData(Math.floor(node.width / 2), Math.floor(node.height / 2), 1, 1).data];
    });
    await expect.poll(drawnPixel, { timeout: 30_000 }).toEqual([220, 40, 40, 255]);
    expect(downloads).toBe(viewport.width === 390 ? 0 : 2);
    await page.reload();
    await expect.poll(drawnPixel, { timeout: 30_000 }).toEqual([220, 40, 40, 255]);
    expect(downloads).toBe(viewport.width === 390 ? 0 : 2);
    await expect(page.getByText("Page 1 could not be drawn.")).toHaveCount(0);
  });
}
