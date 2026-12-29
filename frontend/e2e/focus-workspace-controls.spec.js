import { waitForStartupReady } from "./helpers/startupReady.js";
import { openNormalReader } from "./helpers/openNormalReader.js";
import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { fulfillAccessContract } from "./fixtures/productionApi.js";

const ROUTE = "/#/materials/catalog/biochemistry-1/sheets/vitamin-1/workspace";

async function mockAuthenticatedWorkspace(page) {
  await page.addInitScript(() => localStorage.setItem("lock-in.pwa-launch.dismissed-at", String(Date.now())));
  await page.route("**/api/v1/**", async (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname === "/api/v1/auth/session") {
      await route.fulfill({
        contentType: "application/json",
        body: JSON.stringify({ user: { id: "controls-student", email: "controls@example.test", full_name: "Controls Student", preferred_language: "en", status: "active", is_email_verified: true, roles: ["student"], date_joined: "2026-01-01T00:00:00Z" } })
      });
      return;
    }
    if (pathname === "/api/v1/operations/session") {
      await route.fulfill({ status: 403, contentType: "application/json", body: JSON.stringify({ error: { code: "permission_denied", message: "Student account" } }) });
      return;
    }
    // The workspace sits behind the subscription gate, so the access contract
    // has to answer before the reader renders.
    if (await fulfillAccessContract(route, pathname)) return;
    if (pathname === "/api/v1/focus/lock-in" && route.request().method() === "GET") {
      await route.fulfill({ contentType: "application/json", body: JSON.stringify({ active_session: null }) });
      return;
    }
    await route.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ error: { code: "not_found", message: "Not used by control tests" } }) });
  });
}

async function openWorkspace(page, viewport = { width: 1280, height: 900 }) {
  await page.setViewportSize(viewport);
  await openNormalReader(page, ROUTE);
  await waitForStartupReady(page);
  await expect(page.locator(".workspace-v2-a4-canvas.is-visible").first()).toBeVisible({ timeout: 20_000 });
  await expect.poll(async () => page.locator(".workspace-v2-a4-canvas.is-visible").first().evaluate((canvas) => canvas.width > 0)).toBe(true);
}

async function dispatchPointer(stage, type, pointerId, x, y, pointerType = "pen") {
  await stage.dispatchEvent(type, {
    pointerId,
    pointerType,
    isPrimary: true,
    clientX: x,
    clientY: y,
    button: 0,
    buttons: type === "pointerup" ? 0 : 1,
    pressure: type === "pointerup" ? 0 : 0.5,
    width: pointerType === "pen" ? 2 : 9,
    height: pointerType === "pen" ? 2 : 9,
    bubbles: true,
    cancelable: true
  });
}

/** The lasso adds an invisible hit target per pen stroke; only count the painted ink. */
function visibleInk(page) {
  return page.locator(".workspace-v2-annotation-layer [data-annotation-type='pen']:not(.workspace-v2-annotation-hit)");
}

async function drawStroke(stage, pointerId, points) {
  await dispatchPointer(stage, "pointerdown", pointerId, points[0].x, points[0].y);
  for (let index = 1; index < points.length; index += 1) await dispatchPointer(stage, "pointermove", pointerId, points[index].x, points[index].y);
  await dispatchPointer(stage, "pointerup", pointerId, points.at(-1).x, points.at(-1).y);
}

test("the writing tool capsule follows its button and respects reduced motion", async ({ page }) => {
  await mockAuthenticatedWorkspace(page);
  await openWorkspace(page);
  const capsule = page.locator(".workspace-v2-tool-indicator");
  const highlighter = page.locator('[data-workspace-tool="highlighter"]').first();
  await highlighter.click();
  await expect.poll(async () => {
    const target = await highlighter.boundingBox();
    const indicator = await capsule.boundingBox();
    return Math.abs(target.x - indicator.x) < 2 && Math.abs(target.width - indicator.width) < 2;
  }).toBe(true);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect.poll(async () => Number.parseFloat(await capsule.evaluate((node) => getComputedStyle(node).transitionDuration))).toBeLessThan(0.001);
  await page.locator('[data-workspace-tool="eraser"]').first().click();
  await expect.poll(async () => {
    const target = await page.locator('[data-workspace-tool="eraser"]').first().boundingBox();
    const indicator = await capsule.boundingBox();
    return Math.abs(target.x - indicator.x) < 2;
  }).toBe(true);
});

test("tool settings stay connected while switching writing tools", async ({ page }) => {
  await mockAuthenticatedWorkspace(page);
  await openWorkspace(page);
  await page.getByRole("button", { name: "Pen", exact: true }).click();
  const inspector = page.getByRole("dialog", { name: "Pen options" });
  await expect(inspector).toBeVisible();
  const original = await inspector.elementHandle();
  await page.getByRole("button", { name: "Highlight", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Highlight options" })).toBeVisible();
  expect(await original.evaluate((element) => element.isConnected && element.getAttribute("data-workspace-tool") === "highlighter")).toBe(true);
});

test("tool settings exit sooner and unmount immediately with reduced motion", async ({ page }) => {
  await mockAuthenticatedWorkspace(page);
  await openWorkspace(page);
  const pen = page.getByRole("button", { name: "Pen", exact: true });
  await pen.click();
  const inspector = page.locator(".workspace-v2-tool-options");
  await expect(inspector).toBeVisible();
  await page.clock.install();
  await page.clock.pauseAt(new Date(Date.now() + 60_000));
  await pen.click();
  await expect(inspector).toHaveClass(/is-exiting/);
  await page.clock.fastForward(200);
  await expect(inspector).toHaveCount(0);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await pen.click();
  await expect(inspector).toBeVisible();
  await pen.click();
  await expect(inspector).toHaveCount(0);
});

test("a study card exports on the current PDF page", async ({ page }) => {
  await mockAuthenticatedWorkspace(page);
  await openWorkspace(page);
  await page.locator(".workspace-v2-toolbar [data-workspace-surface='add']").click();
  await page.getByRole("button", { name: /Add note card/i }).click();
  await page.getByRole("group", { name: "Card style" }).getByRole("button", { name: "Revision" }).click();
  await page.getByRole("textbox", { name: "Card text" }).fill("Review this concept before the exam");
  await page.getByRole("button", { name: "Add card" }).click();
  await expect(page.locator('[data-annotation-type="card"]')).toHaveCount(1);

  await page.getByRole("button", { name: "More workspace actions" }).click();
  await page.getByRole("button", { name: "Export", exact: false }).click();
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("dialog", { name: "Export workspace" }).getByRole("button", { name: /^Current page/i }).click();
  const download = await downloadPromise;
  const data = new Uint8Array(await readFile(await download.path()));
  const task = getDocument({ data, useSystemFonts: true });
  const document = await task.promise;
  expect(document.numPages).toBe(1);
  await task.destroy();
});

test("iPad downloads leave the workspace mounted for original PDF and page snapshot", async ({ page }) => {
  await mockAuthenticatedWorkspace(page);
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "platform", { configurable: true, value: "MacIntel" });
    Object.defineProperty(navigator, "maxTouchPoints", { configurable: true, value: 5 });
    localStorage.setItem("lock-in.pwa-launch.dismissed-at", String(Date.now()));
  });
  await openWorkspace(page, { width: 834, height: 1194 });
  const originalUrl = page.url();
  // Both downloads live in More > Export (the More menu no longer repeats them).
  for (const action of ["Original PDF", "Image (PNG)"]) {
    await page.getByRole("button", { name: "More workspace actions" }).click();
    await page.getByRole("dialog", { name: "More workspace actions" }).getByRole("button", { name: "Export", exact: true }).click();
    await page.getByRole("dialog", { name: "Export workspace" }).getByRole("button", { name: action, exact: true }).click();
    // iPadOS waits for the student's own tap to deliver the finished file.
    const sheet = page.locator(".workspace-v8-export-sheet");
    await expect(sheet).toHaveAttribute("data-export-status", "ready", { timeout: 30_000 });
    const downloadPromise = page.waitForEvent("download");
    await sheet.getByRole("link", { name: "Download" }).click();
    await downloadPromise;
    await sheet.getByRole("button", { name: "Close export" }).click();
    await expect(page.locator(".workspace-v2-document-stage")).toBeVisible();
    expect(page.url()).toBe(originalUrl);
  }
});

test("study cards move directly and settings open as a compact panel in each theme", async ({ page }) => {
  await mockAuthenticatedWorkspace(page);
  await openWorkspace(page);
  await page.locator(".workspace-v2-toolbar [data-workspace-surface='add']").click();
  await page.getByRole("button", { name: /Add note card/i }).click();
  await page.getByRole("textbox", { name: "Card text" }).fill("Move this note");
  await page.getByRole("button", { name: "Add card" }).click();
  const card = page.locator('.workspace-v2-annotation-layer [data-annotation-type="card"]').first();
  await expect(card).toBeVisible();
  // Adding a card closes the editor with an exit animation and scrolls the new
  // card into view. Grab it only once both have finished, or the press lands
  // where the card was a moment ago.
  await expect(page.getByRole("dialog", { name: "Add note card" })).toHaveCount(0);
  let settled = null;
  await expect.poll(async () => {
    const box = await card.boundingBox();
    const same = settled && box && Math.abs(box.x - settled.x) < 0.5 && Math.abs(box.y - settled.y) < 0.5;
    settled = box;
    return Boolean(same);
  }, { intervals: [150] }).toBe(true);
  const beforeX = Number(await card.locator(".workspace-note-card-paper").getAttribute("x"));
  const bounds = await card.boundingBox();
  await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + 20);
  await page.mouse.down();
  await page.mouse.move(bounds.x + bounds.width / 2 + 45, bounds.y + 45, { steps: 5 });
  await page.mouse.up();
  await expect.poll(async () => Number(await card.locator(".workspace-note-card-paper").getAttribute("x"))).toBeGreaterThan(beforeX + 20);
  const movedX = Number(await card.locator(".workspace-note-card-paper").getAttribute("x"));
  const movedBounds = await card.boundingBox();
  const touchX = movedBounds.x + movedBounds.width / 2;
  const touchY = movedBounds.y + 20;
  await dispatchPointer(card, "pointerdown", 32, touchX, touchY, "touch");
  await dispatchPointer(page.locator(".workspace-v2-document-stage"), "pointermove", 32, touchX + 35, touchY + 20, "touch");
  await dispatchPointer(page.locator(".workspace-v2-document-stage"), "pointerup", 32, touchX + 35, touchY + 20, "touch");
  await expect.poll(async () => Number(await card.locator(".workspace-note-card-paper").getAttribute("x"))).toBeGreaterThan(movedX + 10);

  await page.getByRole("button", { name: "More workspace actions" }).click();
  await page.getByRole("button", { name: "Workspace settings" }).click();
  const settings = page.locator(".workspace-v2-settings-popover");
  await expect(settings).toBeVisible();
  // A panel beside the page, not a screen over it.
  const workspace = await page.locator(".workspace-v2").boundingBox();
  await expect.poll(async () => (await settings.boundingBox()).width).toBeLessThanOrEqual(400);
  await expect.poll(async () => (await settings.boundingBox()).height).toBeLessThan(workspace.height - 40);
  const colors = await page.evaluate(() => {
    const panelNode = document.querySelector(".workspace-v2-settings-popover");
    document.documentElement.dataset.theme = "day";
    const day = getComputedStyle(panelNode).backgroundColor;
    document.documentElement.dataset.theme = "night";
    const night = getComputedStyle(panelNode).backgroundColor;
    return { day, night };
  });
  expect(colors.day).not.toBe(colors.night);
});

test("pen and highlighter lines straighten immediately on release", async ({ page }) => {
  await mockAuthenticatedWorkspace(page);
  await page.addInitScript(() => { Object.defineProperty(globalThis, "indexedDB", { configurable: true, value: undefined }); });
  await openWorkspace(page);
  const stage = page.locator(".workspace-v2-document-stage");
  const bounds = await page.locator(".workspace-v2-a4-page").first().boundingBox();
  const x = bounds.x + bounds.width * .2;
  const y = bounds.y + bounds.height * .4;
  for (const [tool, pointerId, offset] of [["pen", 21, 0], ["highlighter", 22, 130]]) {
    if (tool === "highlighter") await page.getByRole("button", { name: "Highlight", exact: true }).click();
    await dispatchPointer(stage, "pointerdown", pointerId, x, y + offset);
    for (let step = 1; step <= 5; step += 1) await dispatchPointer(stage, "pointermove", pointerId, x + step * 15, y + offset + step * 10);
    await dispatchPointer(stage, "pointermove", pointerId, x + 125, y + offset + 85);
    await dispatchPointer(stage, "pointerup", pointerId, x + 125, y + offset + 85);
    // A recognized line stays ink of the same tool, redrawn straight.
    const saved = () => page.evaluate(() => {
      const key = Object.keys(localStorage).find((entry) => entry.startsWith("lock-in.catalog-workspace.v1.user_controls-student."));
      const snapshot = key ? JSON.parse(localStorage.getItem(key)) : null;
      return snapshot?.annotations ?? [];
    });
    await expect.poll(async () => (await saved()).filter((item) => item.type === tool).length).toBe(1);
    const [line] = (await saved()).filter((item) => item.type === tool);
    const first = line.points[0];
    const last = line.points.at(-1);
    expect(last.y).toBeGreaterThan(first.y + 20);
    for (const point of line.points) {
      expect(Math.abs((last.x - first.x) * (point.y - first.y) - (last.y - first.y) * (point.x - first.x)) / Math.hypot(last.x - first.x, last.y - first.y)).toBeLessThan(.05);
    }
    expect((await saved()).filter((item) => item.type === "shape")).toHaveLength(0);
  }
});

test("handwriting improvement smooths new ink without replacing its saved points", async ({ page }) => {
  await mockAuthenticatedWorkspace(page);
  await page.addInitScript(() => { Object.defineProperty(globalThis, "indexedDB", { configurable: true, value: undefined }); });
  await openWorkspace(page);
  await page.getByRole("button", { name: "More workspace actions" }).click();
  await page.getByRole("button", { name: "Workspace settings" }).click();
  const improvement = page.getByRole("switch", { name: "Improve new handwriting" });
  await improvement.click();
  await expect(improvement).toHaveAttribute("aria-checked", "true");
  await page.getByRole("button", { name: "Close workspace settings" }).click();

  const stage = page.locator(".workspace-v2-document-stage");
  const bounds = await page.locator(".workspace-v2-a4-page").first().boundingBox();
  const x = bounds.x + bounds.width * .2;
  const y = bounds.y + bounds.height * .4;
  await dispatchPointer(stage, "pointerdown", 81, x, y);
  for (let index = 1; index <= 8; index += 1) await dispatchPointer(stage, "pointermove", 81, x + index * 14, y + (index % 2 ? 10 : -7) + index * 3);
  await dispatchPointer(stage, "pointerup", 81, x + 126, y + 30);
  await expect(visibleInk(page)).toHaveCount(1);
  await expect.poll(async () => page.evaluate(() => {
    const key = Object.keys(localStorage).find((entry) => entry.startsWith("lock-in.catalog-workspace.v1.user_controls-student."));
    const stroke = key ? JSON.parse(localStorage.getItem(key)).annotations.find((item) => item.type === "pen") : null;
    return { smoothing: stroke?.smoothing, pointCount: stroke?.points?.length ?? 0 };
  })).toMatchObject({ smoothing: .8, pointCount: expect.any(Number) });
  await expect.poll(async () => page.evaluate(() => {
    const key = Object.keys(localStorage).find((entry) => entry.startsWith("lock-in.catalog-workspace.v1.user_controls-student."));
    return key ? JSON.parse(localStorage.getItem(key)).annotations.find((item) => item.type === "pen")?.points?.length ?? 0 : 0;
  })).toBeGreaterThan(2);
  await page.reload();
  await page.getByRole("button", { name: "More workspace actions" }).click();
  await page.getByRole("button", { name: "Workspace settings" }).click();
  await expect(page.getByRole("switch", { name: "Improve new handwriting" })).toHaveAttribute("aria-checked", "true");
  await expect(visibleInk(page)).toHaveCount(1);
});

test("browser and OS shortcuts never hijack the tool palette", async ({ page }) => {
  await mockAuthenticatedWorkspace(page);
  await openWorkspace(page);
  await page.locator(".workspace-v2-toolbar [data-workspace-surface='add']").click();
  const pen = page.locator('[data-workspace-tool="pen"]');

  for (const combination of ["Control+s", "Control+p", "Control+e", "Control+l", "Alt+s"]) {
    await page.keyboard.press(combination);
  }
  await expect(page.locator(".workspace-v2-document-stage")).not.toHaveClass(/is-tool-shapes/);
  await expect(pen).toHaveAttribute("aria-pressed", "true");

  // Unmodified letters remain the fast tool switches.
  await page.keyboard.press("p");
  await expect(pen).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("s");
  await expect(page.locator(".workspace-v2-document-stage")).toHaveClass(/is-tool-shapes/);
});

test("Space activates the focused toolbar button and still pans elsewhere", async ({ page }) => {
  await mockAuthenticatedWorkspace(page);
  await openWorkspace(page);
  const highlighter = page.locator('[data-workspace-tool="highlighter"]');
  await highlighter.focus();
  await page.keyboard.press("Space");
  await expect(highlighter).toHaveAttribute("aria-pressed", "true");

  // With focus off any control, Space is the hold-to-pan modifier again.
  await page.locator(".workspace-v2-document-stage").evaluate((node) => node.focus?.());
  await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
  await page.keyboard.down("Space");
  await expect(page.locator(".workspace-v2-document-stage")).toHaveClass(/is-tool-hand/);
  await page.keyboard.up("Space");
  await expect(highlighter).toHaveAttribute("aria-pressed", "true");
});

test("a finger scroll starts immediately after a Pencil stroke ends", async ({ page }) => {
  await mockAuthenticatedWorkspace(page);
  await openWorkspace(page, { width: 834, height: 1194 });
  const stage = page.locator(".workspace-v2-document-stage");
  const bounds = await page.locator(".workspace-v2-a4-page").first().boundingBox();
  const x = bounds.x + bounds.width * .45;
  const y = bounds.y + bounds.height * .35;

  await drawStroke(stage, 301, [{ x, y }, { x: x + 70, y: y + 12 }]);
  const before = await stage.evaluate((node) => node.scrollTop);
  await dispatchPointer(stage, "pointerdown", 302, x + 4, y + 5, "touch");
  await dispatchPointer(stage, "pointermove", 302, x + 4, y - 170, "touch");
  await dispatchPointer(stage, "pointerup", 302, x + 4, y - 170, "touch");

  await expect.poll(async () => stage.evaluate((node) => node.scrollTop)).toBeGreaterThan(before + 40);
});

test("page keys move the reader instead of only relabelling the indicator", async ({ page }) => {
  await mockAuthenticatedWorkspace(page);
  await openWorkspace(page);
  const stage = page.locator(".workspace-v2-document-stage");
  const indicator = page.locator(".workspace-v2-page-number");
  await expect(indicator).toHaveAttribute("aria-label", "PDF page 1 of 41");
  const startScrollTop = await stage.evaluate((node) => node.scrollTop);

  await page.keyboard.press("ArrowRight");
  await expect(indicator).toHaveAttribute("aria-label", "PDF page 2 of 41");
  await expect.poll(async () => stage.evaluate((node) => node.scrollTop)).toBeGreaterThan(startScrollTop + 100);

  await page.keyboard.press("ArrowLeft");
  await expect(indicator).toHaveAttribute("aria-label", "PDF page 1 of 41");
  await expect.poll(async () => stage.evaluate((node) => node.scrollTop)).toBeLessThan(startScrollTop + 100);

  await page.keyboard.press("End");
  await expect(indicator).toHaveAttribute("aria-label", "PDF page 41 of 41");
  await page.keyboard.press("Home");
  await expect(indicator).toHaveAttribute("aria-label", "PDF page 1 of 41");
});

test("the page dock jumps to a typed page and steps the zoom", async ({ page }) => {
  await mockAuthenticatedWorkspace(page);
  await openWorkspace(page);
  const stage = page.locator(".workspace-v2-document-stage");
  const readerScale = () => page.locator(".workspace-v2-a4-document").evaluate((node) => Number(getComputedStyle(node).getPropertyValue("--workspace-a4-zoom")));

  await page.locator(".workspace-v2-page-number").click();
  const navigator = page.locator(".workspace-v2-page-navigator");
  await expect(navigator).toBeVisible();

  const startScrollTop = await stage.evaluate((node) => node.scrollTop);
  await navigator.locator("input[type='number']").fill("7");
  await navigator.locator("input[type='number']").press("Enter");
  await expect(page.locator(".workspace-v2-page-number")).toHaveAttribute("aria-label", "PDF page 7 of 41");
  await expect.poll(async () => stage.evaluate((node) => node.scrollTop)).toBeGreaterThan(startScrollTop + 500);

  const startScale = await readerScale();
  await page.getByRole("button", { name: "Zoom in", exact: true }).click();
  await expect.poll(readerScale).toBeGreaterThan(startScale + .1);
  await page.getByRole("button", { name: "Zoom out", exact: true }).click();
  await expect.poll(readerScale).toBeLessThan(startScale + .1);
  await page.getByRole("button", { name: "Fit width", exact: true }).click();
  await expect.poll(readerScale).toBeCloseTo(startScale, 1);
});

test("a horizontal trackpad gesture pans a zoomed page", async ({ page }) => {
  await mockAuthenticatedWorkspace(page);
  await openWorkspace(page);
  const stage = page.locator(".workspace-v2-document-stage");
  const box = await stage.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);

  // At fit width there is nothing to pan sideways, so the same gesture is inert.
  const fittedScrollLeft = await stage.evaluate((node) => node.scrollLeft);
  await page.mouse.wheel(240, 0);
  await page.waitForTimeout(120);
  expect(await stage.evaluate((node) => node.scrollLeft)).toBe(fittedScrollLeft);

  await page.keyboard.down("Control");
  // The initial reader scale is device-dependent. Send real wheel input
  // in bounded bursts until a horizontally pannable page exists.
  try {
    for (let burst = 0; burst < 5; burst += 1) {
      for (let step = 0; step < 12; step += 1) await page.mouse.wheel(0, -120);
      await expect.poll(() => page.locator(".workspace-v2-a4-live-layer").evaluate(node => node.style.transform)).toBe("");
      if (await stage.evaluate(node => node.scrollWidth - node.clientWidth > 50)) break;
    }
  } finally {
    await page.keyboard.up("Control");
  }
  await expect.poll(async () => stage.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeGreaterThan(50);

  const before = await stage.evaluate((node) => node.scrollLeft);
  await page.mouse.wheel(220, 0);
  await expect.poll(async () => stage.evaluate((node) => node.scrollLeft)).toBeGreaterThan(before + 50);

  const afterRight = await stage.evaluate((node) => node.scrollLeft);
  await page.keyboard.down("Shift");
  await page.mouse.wheel(0, -220);
  await page.keyboard.up("Shift");
  await expect.poll(async () => stage.evaluate((node) => node.scrollLeft)).toBeLessThan(afterRight - 50);
});

test("desktop mode allows a broader zoom range and the zoom lock freezes magnification", async ({ page }) => {
  test.slow();
  await mockAuthenticatedWorkspace(page);
  await openWorkspace(page);
  const stage = page.locator(".workspace-v2-document-stage");
  const zoomOut = page.getByRole("button", { name: "Zoom out", exact: true });
  await expect(zoomOut).toBeDisabled();
  const pageWidth = () => page.locator(".workspace-v2-a4-page").first().evaluate((node) => node.getBoundingClientRect().width);
  const fittedWidth = await pageWidth();

  await page.getByRole("button", { name: "More workspace actions" }).click();
  await page.getByRole("button", { name: "Workspace settings" }).click();
  await page.getByRole("tab", { name: "View", exact: true }).click();
  await page.getByRole("switch", { name: "Desktop mode" }).click();
  await page.getByRole("button", { name: "Close workspace settings" }).click();

  for (let step = 0; step < 8 && await zoomOut.isEnabled(); step += 1) await zoomOut.click();
  await expect(zoomOut).toBeDisabled();
  await expect.poll(pageWidth).toBeCloseTo(fittedWidth * .25 / 1.2, 0);
  await page.getByRole("button", { name: "Fit width", exact: true }).click();
  await expect.poll(pageWidth).toBeCloseTo(fittedWidth, 0);
  await page.locator(".workspace-v2-page-number").click();
  await expect(page.locator("#workspace-page-navigator")).toBeVisible();
  await page.getByRole("button", { name: "Zoom to 2 times fit width", exact: true }).click();
  await expect.poll(() => stage.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeGreaterThan(50);

  const lock = page.getByRole("button", { name: "Lock zoom", exact: true });
  await lock.click();
  const unlock = page.getByRole("button", { name: "Unlock zoom", exact: true });
  await expect(unlock).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("button", { name: "Zoom in", exact: true })).toBeDisabled();
  await expect(zoomOut).toBeDisabled();
  await expect(page.getByRole("button", { name: "Fit width", exact: true })).toBeDisabled();
  const lockedWidth = await pageWidth();
  const box = await stage.boundingBox();
  await stage.dispatchEvent("wheel", { bubbles: true, cancelable: true, ctrlKey: true, deltaY: -120, clientX: box.x + box.width / 2, clientY: box.y + box.height / 2 });
  // Observe through the wheel commit boundary: no delayed zoom may escape the lock.
  await page.waitForTimeout(200);
  expect(await pageWidth()).toBeCloseTo(lockedWidth, 0);
  await unlock.click();
  await expect(page.getByRole("button", { name: "Lock zoom", exact: true })).toHaveAttribute("aria-pressed", "false");
  await expect(zoomOut).toBeEnabled();
  await zoomOut.click();
  await expect.poll(pageWidth).toBeLessThan(lockedWidth - 20);
  const prefs = await page.evaluate(() => JSON.parse(localStorage.getItem("lock-in.catalog-workspace.reader-view.v1")));
  expect(prefs).toEqual({ horizontalPanLocked: false, desktopMode: true });
});

test("the live highlighter stays below existing ink until its SVG takes over", async ({ page }) => {
  await mockAuthenticatedWorkspace(page);
  await openWorkspace(page);
  const stage = page.locator(".workspace-v2-document-stage");
  const bounds = await page.locator(".workspace-v2-a4-page").first().boundingBox();
  const x = bounds.x + bounds.width / 2;
  const y = bounds.y + 240;
  await page.getByRole("button", { name: "Pen", exact: true }).click();
  await drawStroke(stage, 41, [{ x: x - 60, y }, { x, y }, { x: x + 60, y }]);
  await expect(visibleInk(page)).toHaveCount(1);

  await page.getByRole("button", { name: "Highlight", exact: true }).click();
  await dispatchPointer(stage, "pointerdown", 42, x, y - 30);
  await dispatchPointer(stage, "pointermove", 42, x, y + 30);
  const live = stage.locator(".workspace-v2-live-annotation-canvas");
  await expect(live).toHaveAttribute("data-under-ink", "");
  const penLevel = await visibleInk(page).evaluate((node) => Number(getComputedStyle(node.closest("svg.workspace-v2-annotation-layer")).zIndex));
  expect(await live.evaluate((node) => Number(getComputedStyle(node).zIndex))).toBeLessThan(penLevel);
  await dispatchPointer(stage, "pointerup", 42, x, y + 30);
  await expect(stage.locator(".workspace-v2-highlighter-group")).toHaveCount(1);
  await expect(live).not.toHaveAttribute("data-under-ink", "");
});

test("controls drawn over the document keep their touch activation", async ({ page }) => {
  test.setTimeout(60_000);
  await mockAuthenticatedWorkspace(page);
  await openWorkspace(page, { width: 834, height: 1194 });
  const stage = page.locator(".workspace-v2-document-stage");
  const pageBounds = await page.locator(".workspace-v2-a4-page").first().boundingBox();

  await page.getByRole("button", { name: "Pen", exact: true }).click();
  await drawStroke(stage, 21, [
    { x: pageBounds.x + pageBounds.width * .3, y: pageBounds.y + pageBounds.height * .3 },
    { x: pageBounds.x + pageBounds.width * .5, y: pageBounds.y + pageBounds.height * .32 },
    { x: pageBounds.x + pageBounds.width * .66, y: pageBounds.y + pageBounds.height * .3 }
  ]);
  await expect(page.locator(".workspace-v2-annotation-layer [data-annotation-id]")).toHaveCount(1);

  await page.getByRole("button", { name: "Lasso", exact: true }).click();
  await drawStroke(stage, 22, [
    { x: pageBounds.x + pageBounds.width * .22, y: pageBounds.y + pageBounds.height * .24 },
    { x: pageBounds.x + pageBounds.width * .76, y: pageBounds.y + pageBounds.height * .24 },
    { x: pageBounds.x + pageBounds.width * .76, y: pageBounds.y + pageBounds.height * .4 },
    { x: pageBounds.x + pageBounds.width * .22, y: pageBounds.y + pageBounds.height * .4 },
    { x: pageBounds.x + pageBounds.width * .22, y: pageBounds.y + pageBounds.height * .25 }
  ]);
  const menu = page.locator("[data-selection-toolbar]");
  await expect(menu).toBeVisible();

  // A tap on the document itself must still be swallowed by the custom gesture
  // pipeline, while a tap on a control keeps its compatibility click.
  const prevention = await page.evaluate(() => {
    const dispatch = (element) => {
      const event = new TouchEvent("touchstart", { bubbles: true, cancelable: true });
      element.dispatchEvent(event);
      return event.defaultPrevented;
    };
    return {
      onDocument: dispatch(document.querySelector(".workspace-v2-a4-page")),
      onControl: dispatch(document.querySelector("[data-selection-toolbar] button"))
    };
  });
  expect(prevention).toEqual({ onDocument: true, onControl: false });

  await menu.getByRole("button", { name: "Duplicate" }).click();
  await expect(visibleInk(page)).toHaveCount(2);
});

test("the lasso recolours a selection and the settings panel clears one page", async ({ page }) => {
  test.setTimeout(60_000);
  await mockAuthenticatedWorkspace(page);
  await openWorkspace(page, { width: 1280, height: 900 });
  const stage = page.locator(".workspace-v2-document-stage");
  const pageBounds = await page.locator(".workspace-v2-a4-page").first().boundingBox();
  const marks = visibleInk(page);

  await page.getByRole("button", { name: "Pen", exact: true }).click();
  await drawStroke(stage, 31, [
    { x: pageBounds.x + pageBounds.width * .3, y: pageBounds.y + pageBounds.height * .3 },
    { x: pageBounds.x + pageBounds.width * .55, y: pageBounds.y + pageBounds.height * .32 },
    { x: pageBounds.x + pageBounds.width * .68, y: pageBounds.y + pageBounds.height * .3 }
  ]);
  await expect(marks).toHaveCount(1);

  await page.getByRole("button", { name: "Lasso", exact: true }).click();
  await drawStroke(stage, 32, [
    { x: pageBounds.x + pageBounds.width * .22, y: pageBounds.y + pageBounds.height * .24 },
    { x: pageBounds.x + pageBounds.width * .78, y: pageBounds.y + pageBounds.height * .24 },
    { x: pageBounds.x + pageBounds.width * .78, y: pageBounds.y + pageBounds.height * .4 },
    { x: pageBounds.x + pageBounds.width * .22, y: pageBounds.y + pageBounds.height * .4 },
    { x: pageBounds.x + pageBounds.width * .22, y: pageBounds.y + pageBounds.height * .25 }
  ]);
  await expect(page.locator("[data-selection-toolbar]")).toBeVisible();

  await page.locator('[data-workspace-tool="select"]').click();
  await page.getByRole("dialog", { name: "Lasso options" }).getByRole("button", { name: "Use #16a34a" }).click();
  await expect(marks.first()).toHaveAttribute("fill", "#16a34a");

  await page.getByRole("button", { name: "Undo (Ctrl+Z)" }).click();
  await expect(marks.first()).not.toHaveAttribute("fill", "#16a34a");

  await page.getByRole("button", { name: "More workspace actions" }).click();
  await page.getByRole("button", { name: "Workspace settings" }).click();
  await page.getByRole("tab", { name: "Canvas" }).click();
  await page.getByRole("button", { name: /Clear ink on PDF page/ }).click();
  await expect(marks).toHaveCount(0);
  await page.getByRole("button", { name: "Undo (Ctrl+Z)" }).click();
  await expect(marks).toHaveCount(1);
});

test("pinching past a zoom limit rubber-bands and settles back to a legal scale", async ({ page }) => {
  test.setTimeout(60_000);
  await mockAuthenticatedWorkspace(page);
  await openWorkspace(page, { width: 834, height: 1194 });
  const document = page.locator(".workspace-v2-a4-document");
  const layer = page.locator(".workspace-v2-a4-live-layer");
  const stage = page.locator(".workspace-v2-document-stage");
  const box = await stage.boundingBox();
  const center = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const readerScale = () => document.evaluate((node) => Number(getComputedStyle(node).getPropertyValue("--workspace-a4-zoom")));
  const fitScale = await readerScale();

  const touch = (type, pointerId, x, y) => stage.dispatchEvent(type, {
    pointerId, pointerType: "touch", isPrimary: pointerId === 11, clientX: x, clientY: y,
    button: 0, buttons: type === "pointerup" ? 0 : 1, pressure: type === "pointerup" ? 0 : .5,
    width: 9, height: 9, bubbles: true, cancelable: true
  });

  // Pinch far past the minimum: the compositor must follow the fingers.
  await touch("pointerdown", 11, center.x - 260, center.y);
  await touch("pointerdown", 12, center.x + 260, center.y);
  await touch("pointermove", 11, center.x - 30, center.y);
  await touch("pointermove", 12, center.x + 30, center.y);
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));

  const liveScale = await layer.evaluate((node) => {
    const matrix = new DOMMatrixReadOnly(getComputedStyle(node).transform);
    return matrix.a;
  });
  expect(liveScale).toBeLessThan(.5);
  expect(liveScale).toBeGreaterThan(.5 / 1.25);

  await touch("pointerup", 11, center.x - 30, center.y);
  await touch("pointerup", 12, center.x + 30, center.y);
  await expect(layer).not.toHaveClass(/is-live-pinching|is-zoom-settling|is-springing-back/);
  // Only the legal scale is ever committed.
  expect(await readerScale()).toBeCloseTo(fitScale * .5, 3);
  expect(await layer.evaluate((node) => getComputedStyle(node).transform)).toMatch(/^(none|matrix\(1, 0, 0, 1, 0, 0\))$/);
});

test("the live ink layer paints while the stroke is still down and carries its opacity", async ({ page }) => {
  test.setTimeout(60_000);
  await mockAuthenticatedWorkspace(page);
  await openWorkspace(page, { width: 1280, height: 900 });
  const stage = page.locator(".workspace-v2-document-stage");
  const pageBounds = await page.locator(".workspace-v2-a4-page").first().boundingBox();
  const inkPixels = () => page.locator(".workspace-v2-live-annotation-canvas").evaluate((canvas) => {
    // The backing store is allocated on the first paint, one frame after the
    // pointer event, so until then nothing has been painted (and reading a
    // 0 x 0 canvas would throw instead of saying so).
    if (!canvas.width || !canvas.height) return { painted: 0, opacity: canvas.style.opacity, blend: canvas.style.mixBlendMode };
    const context = canvas.getContext("2d");
    const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
    let painted = 0;
    for (let index = 3; index < data.length; index += 4) if (data[index] > 8) painted += 1;
    return { painted, opacity: canvas.style.opacity, blend: canvas.style.mixBlendMode };
  });

  // Draw-and-hold would straighten these strokes into vector shapes and clear
  // the live layer, which is a different feature from the one under test.
  await page.getByRole("button", { name: "More workspace actions" }).click();
  await page.getByRole("button", { name: "Workspace settings" }).click();
  await page.getByRole("switch", { name: /Straight lines & shapes/ }).click();
  await page.getByRole("button", { name: "Close workspace settings" }).click();

  await page.getByRole("button", { name: "Pen", exact: true }).click();
  const y = pageBounds.y + pageBounds.height * .35;
  await dispatchPointer(stage, "pointerdown", 51, pageBounds.x + pageBounds.width * .2, y);
  for (let step = 1; step <= 10; step += 1) {
    await dispatchPointer(stage, "pointermove", 51, pageBounds.x + pageBounds.width * (.2 + step * .02), y + step * 3);
  }
  await expect.poll(async () => (await inkPixels()).painted, { message: "the in-progress stroke is visible before release" }).toBeGreaterThan(0);
  const early = await inkPixels();

  for (let step = 11; step <= 30; step += 1) {
    await dispatchPointer(stage, "pointermove", 51, pageBounds.x + pageBounds.width * (.2 + step * .02), y + step * 3);
  }
  // Appending geometry must extend the same painted stroke, never restart it.
  await expect.poll(async () => (await inkPixels()).painted).toBeGreaterThan(early.painted);
  const later = await inkPixels();
  expect(later.opacity).toBe("1");
  expect(later.blend).toBe("normal");
  await dispatchPointer(stage, "pointerup", 51, pageBounds.x + pageBounds.width * .8, y + 90);
  await expect(visibleInk(page)).toHaveCount(1);

  // The highlighter paints opaquely and carries its own opacity on the element,
  // so overlapping appended geometry cannot stack into a darker band.
  await page.getByRole("button", { name: "Highlight", exact: true }).click();
  // Inside the viewport: the live layer only rasterizes the visible page.
  const highlightY = y + 150;
  await dispatchPointer(stage, "pointerdown", 52, pageBounds.x + pageBounds.width * .2, highlightY);
  for (let step = 1; step <= 14; step += 1) {
    await dispatchPointer(stage, "pointermove", 52, pageBounds.x + pageBounds.width * (.2 + step * .03), highlightY);
  }
  await expect.poll(async () => (await inkPixels()).painted).toBeGreaterThan(0);
  const highlight = await inkPixels();
  expect(highlight.blend).toBe("multiply");
  expect(Number(highlight.opacity)).toBeGreaterThan(0);
  expect(Number(highlight.opacity)).toBeLessThan(1);
  await dispatchPointer(stage, "pointerup", 52, pageBounds.x + pageBounds.width * .62, highlightY);
  await expect(page.locator(".workspace-v2-annotation-layer [data-annotation-type='highlighter']")).toHaveCount(1);
});

test("phone adds and restores the study companion from the plus menu", async ({ page }) => {
  await mockAuthenticatedWorkspace(page);
  // Most Focus UI tests use a local PDF fixture with no catalog document.
  // This one needs the real companion gate's document id as well.
  await page.route("**/api/v1/catalog/documents/biochemistry-1/vitamin-1", (route) => route.fulfill({ json: {
    document: {
      id: "11111111-1111-4111-8111-111111111111",
      document_version_id: "22222222-2222-4222-8222-222222222222",
      file_id: "33333333-3333-4333-8333-333333333333",
      view_url: "/api/v1/files/33333333-3333-4333-8333-333333333333/view"
    }
  } }));
  await openWorkspace(page, { width: 390, height: 844 });
  const companion = page.locator(".study-companion-pet");
  await expect(companion).toHaveCount(0);
  const add = async () => {
    await page.locator(".workspace-v2-toolbar [data-workspace-surface='add']").click();
    const action = page.getByRole("button", { name: /Add study companion|Show companion/ });
    try { await expect(action).toBeVisible(); }
    catch (failure) {
      const state = await page.evaluate(() => {
        const panel=document.querySelector('#workspace-add-popover');
        return {panel:!!panel,visible:panel?getComputedStyle(panel).display:null,
          buttons:[...(panel?.querySelectorAll('button')||[])].map(el=>({text:el.textContent,hidden:el.hidden,display:getComputedStyle(el).display})),
          locale:localStorage.getItem('lock-in.locale'),companion:localStorage.getItem('lock-in.study-companion.v1:controls-student')};
      });
      console.info("COMPANION_ADD_DIAGNOSTIC",JSON.stringify(state));
      throw failure;
    }
    await action.click();
    await expect(companion).toBeVisible();
  };
  await add();
  await expect.poll(() => page.evaluate(() => {
    const value = JSON.parse(localStorage.getItem("lock-in.study-companion.v1:controls-student") || "null");
    return value?.phoneAdded === true && value?.hidden === false;
  })).toBe(true);

  await page.locator(".study-companion-preferences").click();
  await page.getByRole("button", { name: "Hide companion", exact: true }).click();
  await expect(companion).toHaveCount(0);
  await expect(page.locator(".study-companion-restore")).toHaveCount(0);
  await add();

  const start = await companion.boundingBox();
  await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
  await page.mouse.down();
  await page.mouse.move(start.x + start.width / 2 - 95, start.y + start.height / 2 - 75, { steps: 8 });
  await page.mouse.up();
  const moved = await companion.boundingBox();
  expect(Math.hypot(moved.x - start.x, moved.y - start.y)).toBeGreaterThan(30);
  await expect.poll(() => page.evaluate(() => {
    const value = JSON.parse(localStorage.getItem("lock-in.study-companion.v1:controls-student") || "null");
    return value?.position?.x >= 0 && value?.position?.x <= 1 && value?.position?.y >= 0 && value?.position?.y <= 1;
  })).toBe(true);
  await expect(page.locator(".study-companion-panel")).toHaveCount(0);
});
