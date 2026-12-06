import crypto from "node:crypto";
import { expect, test } from "@playwright/test";

test.use({ serviceWorkers: "block" });

function makeMinimalPdf(pages = 2, padBytes = 64 * 1024) {
  const header = "%PDF-1.4\n";
  const objs = [
    "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
    `2 0 obj\n<< /Type /Pages /Kids [${Array.from({ length: pages }, (_, i) => `${4 + i * 2} 0 R`).join(" ")}] /Count ${pages} >>\nendobj\n`,
    "3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n"
  ];
  for (let i = 0; i < pages; i += 1) {
    const pageObjNum = 4 + i * 2;
    const contentObjNum = pageObjNum + 1;
    const stream = `BT /F1 18 Tf 50 750 Td (Smart Sheet E2E Page ${i + 1}) Tj ET\n`;
    objs.push(`${pageObjNum} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentObjNum} 0 R >>\nendobj\n`);
    objs.push(`${contentObjNum} 0 obj\n<< /Length ${stream.length} >>\nstream\n${stream}endstream\nendobj\n`);
  }
  const padNum = 4 + pages * 2;
  const padBody = " ".repeat(padBytes);
  objs.push(`${padNum} 0 obj\n<< /Length ${padBody.length} >>\nstream\n${padBody}\nendstream\nendobj\n`);

  let body = header;
  const offsets = [0];
  for (const obj of objs) {
    offsets.push(body.length);
    body += obj;
  }
  const xrefOffset = body.length;
  body += `xref\n0 ${offsets.length}\n0000000000 65535 f \n`;
  for (let i = 1; i < offsets.length; i += 1) {
    body += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }
  body += `trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(body, "binary");
}

async function mockSmartSheetApi(page, { delayMs = 250 } = {}) {
  const pdfA = makeMinimalPdf(2, 64 * 1024);
  const pdfB = makeMinimalPdf(2, 32 * 1024);
  const shaA = crypto.createHash("sha256").update(pdfA).digest("hex");
  const shaB = crypto.createHash("sha256").update(pdfB).digest("hex");
  const fileA = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
  const fileB = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
  const counts = { [fileA]: 0, [fileB]: 0 };

  await page.addInitScript(() => {
    localStorage.setItem("lock-in.session", "1");
    localStorage.setItem("lock-in.locale", "ar");
    localStorage.setItem("lock-in.offline-current-user-id", "e2e-smart-student");
  });

  await page.route("**/api/v1/**", async (route) => {
    const url = new URL(route.request().url());
    const p = url.pathname;
    const json = (data, status = 200) => route.fulfill({
      status,
      contentType: "application/json",
      headers: { "Cache-Control": "no-store" },
      body: JSON.stringify(data)
    });

    if (p === `/api/v1/files/${fileA}/view`) {
      counts[fileA] += 1;
      if (delayMs > 0) await new Promise((r) => setTimeout(r, delayMs));
      return route.fulfill({
        status: 200,
        contentType: "application/pdf",
        headers: {
          "Content-Length": String(pdfA.length),
          "Accept-Ranges": "bytes",
          "ETag": '"e2e-a-v1"',
          "Cache-Control": "private, no-store"
        },
        body: pdfA
      });
    }
    if (p === `/api/v1/files/${fileB}/view`) {
      counts[fileB] += 1;
      return route.fulfill({
        status: 200,
        contentType: "application/pdf",
        headers: {
          "Content-Length": String(pdfB.length),
          "Accept-Ranges": "bytes",
          "ETag": '"e2e-b-v1"',
          "Cache-Control": "private, no-store"
        },
        body: pdfB
      });
    }
    const clean = p.replace(/\/$/, "");
    if (clean === "/api/v1/auth/session") {
      return json({
        user: {
          id: "e2e-smart-student",
          email: "smart@lockin.test",
          full_name: "Smart Student",
          preferred_language: "ar",
          status: "active",
          is_email_verified: true,
          onboarding_required: false,
          required_profile_fields: [],
          roles: ["student"],
          date_joined: "2026-01-01T00:00:00Z",
          policy_version: "2026.10",
          policy_accepted_at: "2026-10-16T00:00:00Z"
        }
      });
    }
    if (clean === "/api/v1/operations/session") {
      return json({ error: { code: "permission_denied", message: "Synthetic student" } }, 403);
    }
    if (clean === "/api/v1/auth/csrf") return json({ csrf_token: "e2e-csrf" });
    if (clean === "/api/v1/subscriptions/current") {
      return json({
        subscription: {
          id: "sub-1",
          status: "active",
          access_allowed: true,
          current_period_ends_at: "2999-01-01T00:00:00Z",
          expires_at: "2999-01-01T00:00:00Z",
          cancel_at_period_end: false,
          plan: { id: "plan-student", code: "student-monthly", title: "Student Monthly" }
        },
        free_access_v1_enabled: true,
        access_tier: "paid"
      });
    }
    if (clean === "/api/v1/entitlements/me") return json({ results: [] });
    if (clean === "/api/v1/catalog/materials") {
      return json({
        count: 1,
        results: [{
          id: "mat-e2e-1",
          slug: "anatomy",
          title: "Anatomy",
          sheets: [{
            id: "sh-1",
            slug: "sheet-a",
            learningObjectId: "11111111-1111-1111-1111-111111111111",
            title: "Sheet A",
            number: 1,
            pageCount: 2,
            deliverable: true,
            is_locked: false,
            editions: [
              { edition: "university", label: "University Sheet", slug: "sheet-a", pageCount: 2, deliverable: true },
              { edition: "lockin", label: "Lockin Sheet", slug: "sheet-b", pageCount: 2, deliverable: true }
            ]
          }]
        }]
      });
    }
    if (/^\/api\/v1\/catalog\/documents\/[^/]+\/workspace$/.test(clean)) {
      return json({ document_id: "11111111-1111-1111-1111-111111111111", revision: 0, state: {} });
    }
    if (clean === "/api/v1/catalog/documents/anatomy/sheet-a") {
      return json({
        document: {
          id: "11111111-1111-1111-1111-111111111111",
          document_version_id: "11111111-1111-1111-1111-111111111111",
          file_id: fileA,
          view_url: `/api/v1/files/${fileA}/view`,
          checksum_sha256: shaA,
          allow_export: true,
          page_count: 2,
          title: "Sheet A"
        }
      });
    }
    if (clean === "/api/v1/catalog/documents/anatomy/sheet-b") {
      return json({
        document: {
          id: "22222222-2222-2222-2222-222222222222",
          document_version_id: "22222222-2222-2222-2222-222222222222",
          file_id: fileB,
          view_url: `/api/v1/files/${fileB}/view`,
          checksum_sha256: shaB,
          allow_export: true,
          page_count: 2,
          title: "Sheet B"
        }
      });
    }
    if (clean.startsWith("/api/v1/offline/manifest")) return json({ subjects: [], items: [] });
    if (clean.startsWith("/api/v1/progression/streak")) return json({ current_days: 3, longest_days: 5 });
    return json({ count: 0, next: null, previous: null, results: [] });
  });

  return { counts, fileA, fileB };
}

test("Smart Sheet Loading shows in-place progress bar on cold open, auto-opens reader, and reopens warm with 0 PDF requests", async ({ page }) => {
  const { counts, fileA } = await mockSmartSheetApi(page, { delayMs: 350 });

  await page.goto("/index.html#/materials/catalog/anatomy/sheets/sheet-a");
  const openBtn = page.locator(".catalog-edition-option").first();
  await expect(openBtn).toBeVisible({ timeout: 20_000 });

  // Cold open: progress bar appears below clicked card before navigating to workspace
  await openBtn.click();
  await expect(page.locator(".smart-sheet-progress [role='progressbar']").first()).toBeVisible({ timeout: 5_000 });
  await page.waitForFunction(() => /\/sheets\/sheet-a\/workspace$/.test(window.location.hash || window.location.pathname), null, { timeout: 20_000 });
  await page.waitForFunction(() => [...document.querySelectorAll(".workspace-v2-a4-canvas")].some((c) => c.width > 0 && c.height > 0), null, { timeout: 20_000 });
  expect(counts[fileA]).toBe(1);

  // Return to chooser and reopen: 0 additional PDF fetches, instant cached open
  await page.goto("/index.html#/materials/catalog/anatomy/sheets/sheet-a");
  await expect(openBtn).toBeVisible({ timeout: 15_000 });
  await openBtn.click();
  await page.waitForFunction(() => /\/sheets\/sheet-a\/workspace$/.test(window.location.hash || window.location.pathname), null, { timeout: 15_000 });
  await page.waitForFunction(() => [...document.querySelectorAll(".workspace-v2-a4-canvas")].some((c) => c.width > 0 && c.height > 0), null, { timeout: 15_000 });
  expect(counts[fileA]).toBe(1);
});

test("Cancelling an in-progress sheet download keeps student on sheet list and never opens the cancelled sheet", async ({ page }) => {
  await mockSmartSheetApi(page, { delayMs: 1200 });

  await page.goto("/index.html#/materials/catalog/anatomy/sheets/sheet-a");
  const openBtn = page.locator(".catalog-edition-option").first();
  await expect(openBtn).toBeVisible({ timeout: 20_000 });

  await openBtn.click();
  const cancelBtn = page.locator(".smart-sheet-progress__btn").first();
  await expect(cancelBtn).toBeVisible({ timeout: 5_000 });
  await cancelBtn.click();

  // Wait past the original network delay and verify we stayed on the sheet page
  await page.waitForTimeout(1500);
  expect(page.url()).toContain("/sheets/sheet-a");
  expect(page.url()).not.toContain("/workspace");
});
