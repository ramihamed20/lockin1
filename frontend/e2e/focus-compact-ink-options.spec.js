import { expect, test } from "@playwright/test";
import { fileURLToPath } from "node:url";
import { readFile } from "node:fs/promises";
import { fulfillAccessContract } from "./fixtures/productionApi.js";
import { withoutServiceWorker } from "./helpers/serviceWorker.js";

test.use({ serviceWorkers: "block" });

// Ink controls retain their behavior while captions and repeated rows are compacted.

const ROUTE = "/#/materials/catalog/biochemistry-1/sheets/vitamin-1/workspace";

async function mockWorkspace(page, { language = "en", imageOnly = false } = {}) {
  await withoutServiceWorker(page);
  await page.route("**/e2e-fixtures/pdf/**", async route => {
    const path = fileURLToPath(new URL("./fixtures/pdf/sheet-41.pdf", import.meta.url));
    if (!imageOnly) return route.fulfill({ path, contentType: "application/pdf" });
    // The scanned fixture includes a text overlay. Strip the text commands
    // from this small fixture without moving any PDF cross-reference offsets.
    const source = await readFile(path, "latin1");
    const body = Buffer.from(source.replace(/BT .*? ET/g, (block) => " ".repeat(block.length)), "latin1");
    return route.fulfill({ body, contentType: "application/pdf" });
  });
  await page.addInitScript(() => localStorage.setItem("lock-in.pwa-launch.dismissed-at", String(Date.now())));
  await page.route("**/api/v1/**", async (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname === "/api/v1/auth/session") {
      await route.fulfill({
        contentType: "application/json",
        body: JSON.stringify({ user: { id: "toolbar-student", email: "toolbar@example.test", full_name: "Toolbar Student", preferred_language: language, status: "active", is_email_verified: true, roles: ["student"], date_joined: "2026-01-01T00:00:00Z" } })
      });
      return;
    }
    if (pathname === "/api/v1/operations/session") {
      await route.fulfill({ status: 403, contentType: "application/json", body: JSON.stringify({ error: { code: "permission_denied", message: "Student account" } }) });
      return;
    }
    if (await fulfillAccessContract(route, pathname)) return;
    if (pathname === "/api/v1/focus/lock-in" && route.request().method() === "GET") {
      await route.fulfill({ contentType: "application/json", body: JSON.stringify({ active_session: null }) });
      return;
    }
    await route.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ error: { code: "not_found", message: "Not used by toolbar tests" } }) });
  });
}

async function openWorkspace(page, viewport, options) {
  await mockWorkspace(page, options);
  await page.setViewportSize(viewport);
  await page.goto(ROUTE);
  await page.getByRole("button", { name: /Normal Study|الدراسة العادية/ }).click();
  await expect(page.locator(".workspace-pane.is-active .workspace-v2-a4-canvas.is-visible").first()).toBeVisible({ timeout: 20_000 });
}



for (const viewport of [{width:390,height:844},{width:1180,height:820}]) {
 test(`compact pen controls at ${viewport.width}`, async({page}, testInfo)=>{
  await openWorkspace(page,viewport,{language:'ar'});
  const rail=page.locator('.workspace-pane.is-active .workspace-tool-dock');
  await rail.locator('[data-workspace-tool="pen"]').click();
  const panel=page.locator('.workspace-v2-tool-options.is-compact-ink');
  await expect(panel).toBeVisible();
  await expect.poll(()=>panel.evaluate(node=>{const p=node.getBoundingClientRect();const bar=node.closest('.workspace-v2-reader').querySelector('.workspace-v2-toolbar').getBoundingClientRect();return p.top-bar.bottom;})).toBeGreaterThanOrEqual(19);
  await expect(panel).toHaveAttribute('data-notch-side','top');
  await expect.poll(()=>panel.evaluate(node=>{ const p=node.getBoundingClientRect(); const b=node.closest('.workspace-v2-reader').querySelector('[data-workspace-tool="pen"]').getBoundingClientRect(); const offset=parseFloat(node.style.getPropertyValue('--workspace-notch-offset')); return Math.abs(p.left+offset-(b.left+b.width/2)); })).toBeLessThanOrEqual(16);
  const profiles=panel.locator('.workspace-v4-pen-profiles');
  await expect(profiles.getByRole('button')).toHaveCount(5);
  await expect(profiles).toHaveText('');
  await panel.screenshot({ path: testInfo.outputPath("pen-ar.png") });
  await expect(panel.locator(".workspace-v7-preview-well .ink-sample")).toBeVisible();
  const rect=await panel.boundingBox();
  const maxWidth = viewport.width >= 601 ? 352 : 297;
  expect(rect.width).toBeLessThanOrEqual(maxWidth);expect(rect.height).toBeLessThanOrEqual(432);
  await expect.poll(()=>profiles.getByRole('button').evaluateAll(items=>items.every(n=>n.offsetWidth>=44 && n.offsetHeight>=44 && n.getAttribute('aria-label')))).toBe(true);
  for(let i=0;i<5;i++) {const b=profiles.getByRole('button').nth(i);await b.click();await expect(b).toHaveAttribute('aria-pressed','true');}
  await expect.poll(() => profiles.evaluate(node => {
    const marker = getComputedStyle(node, "::after");
    return Math.round(new DOMMatrix(marker.transform).m41 / parseFloat(marker.width));
  })).toBe(-4);
  await profiles.getByRole('button').first().click();
  const swatch=panel.locator('.workspace-v2-color-swatch').nth(1);
  await swatch.click();await expect(swatch).toHaveAttribute('aria-pressed','true');
  await expect(swatch.locator('svg')).toHaveCount(0);
  await expect.poll(() => swatch.evaluate((button) => {
    const style = getComputedStyle(button, "::before");
    return [style.outlineStyle, style.borderRadius, style.filter];
  })).toEqual(["none", "50%", "none"]);
  await panel.locator('.workspace-v2-custom-color').click();
  await panel.locator('.workspace-v2-custom-color-editor input[type=color]').fill('#123456');
  await panel.locator('.workspace-v2-custom-color-editor > button').click();
  const custom=panel.locator('.workspace-v2-color-swatch[title="#123456"]');
  await expect(custom).toBeVisible();await custom.click();await expect(custom).toHaveAttribute('aria-pressed','true');
  await swatch.click();
  await panel.getByRole('slider').first().press('Home');
  await expect(panel.getByRole('slider').first()).toHaveValue('0.25');
  await panel.getByRole('slider').first().fill('6');
  await expect(panel.getByRole('slider').first()).toHaveValue('6');
  await expect(panel.locator('.workspace-v4-pen-gestures')).toBeVisible();
  await expect.poll(()=>panel.evaluate(node=>node.getAnimations({subtree:true}).filter(animation=>Number.isFinite(animation.effect?.getComputedTiming().endTime)).every(animation=>animation.playState==='finished'))).toBe(true);
  await page.screenshot({path:testInfo.outputPath(`compact-pen-${viewport.width}.png`)});
 });
}
test('long press reveals accessible pen name without permanent captions',async({page})=>{
 await openWorkspace(page,{width:390,height:844});
 await page.locator('.workspace-pane.is-active [data-workspace-tool="pen"]').click();
 const first=page.locator('.workspace-v4-pen-profiles button').first();
 const box=await first.boundingBox();
 await page.mouse.move(box.x+box.width/2,box.y+box.height/2);await page.mouse.down();
 await expect(first.getByRole('tooltip')).toBeVisible();
 await page.mouse.up();
 await page.mouse.move(380,800);await expect(first.getByRole('tooltip')).toBeHidden();
});


test("normal reading opens while active study availability is still pending", async ({ page }) => {
  await mockWorkspace(page);
  let releaseAvailability;
  const availability = new Promise(resolve => { releaseAvailability = resolve; });
  let requested = false;
  await page.route("**/api/v1/focus/managed-active-study/sheets/**", async route => {
    requested = true;
    await availability;
    await route.fulfill({ status: 503, json: { error: { code: "unavailable", message: "Temporary failure" } } }).catch(() => {});
  });
  try {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(ROUTE);
    await expect.poll(() => requested).toBe(true);
    const normal = page.getByRole("button", { name: /Normal Study/ });
    await expect(normal).toBeEnabled();
    await normal.click();
    await expect(page.locator(".workspace-v2-mode-dialog")).toHaveCount(0);
    await expect(page.locator(".workspace-pane.is-active .workspace-v2-a4-canvas.is-visible").first()).toBeVisible({ timeout: 20_000 });
  } finally {
    releaseAvailability();
  }
});

test("PDF text selection copies only the selection or current page and releases the pen", async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, "clipboard", {
    configurable: true, value: { writeText: async (text) => { window.copiedText = text; } }
  }));
  await openWorkspace(page, { width: 1280, height: 850 });
  const reader = page.locator(".workspace-pane.is-active");
  const layer = reader.locator('[data-pdf-page="1"] .workspace-pdf-text');
  await expect(layer).toHaveCount(0);
  await reader.locator('[data-workspace-surface="more"]').click();
  await reader.locator('[data-workspace-action="pdfText"]').click();
  await expect(layer).toHaveAttribute("data-state", "ready");
  await reader.getByRole("button", { name: "Copy page text" }).click();
  const text = await page.evaluate(() => window.copiedText);
  expect(text).toContain("Page 1");
  expect(text).toContain("end of page 1");
  expect(text).not.toContain("Page 2");
  const title = layer.getByText("Page 1", { exact: true });
  const box = await title.boundingBox();
  await page.mouse.move(box.x + 1, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width - 1, box.y + box.height / 2, { steps: 12 });
  await page.mouse.up();
  await reader.getByRole("button", { name: "Copy", exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.copiedText)).toBe("Page 1");
  await page.keyboard.press("Escape");
  await expect(layer).toHaveCount(0);
  await reader.locator('.workspace-tool-dock [data-workspace-tool="pen"]').click();
  await expect(reader.locator('.workspace-tool-dock [data-workspace-tool="pen"]')).toHaveAttribute("aria-pressed", "true");
});


test("custom hex, size, pen feel and automatic return after an erasure", async ({ page }) => {
  await openWorkspace(page, { width: 1100, height: 820 });
  const rail = page.locator(".workspace-pane.is-active .workspace-tool-dock");
  const pen = rail.locator('[data-workspace-tool="pen"]');
  const eraser = rail.locator('[data-workspace-tool="eraser"]');
  await pen.click();
  const panel = page.locator("#workspace-pen-options");
  await panel.locator(".workspace-v2-custom-color").click();
  const hex = panel.getByRole("textbox", { name: "Hex color code" });
  const ideas = panel.locator(".workspace-color-ideas button");
  await expect(ideas).toHaveCount(24);
  await expect.poll(() => ideas.evaluateAll(items => new Set(items.map(item => {
    const style = getComputedStyle(item, "::before");
    return style.display === "none" ? "" : style.backgroundColor;
  })).size)).toBe(24);
  await ideas.nth(1).click();
  await expect(hex).toHaveValue("#078581");
  await hex.fill("invalid");
  await expect(panel.getByRole("button", { name: "Save custom color" })).toBeDisabled();
  await hex.fill("008877");
  await hex.press("Enter");
  await expect(panel.locator('[title="#008877"]')).toHaveAttribute("aria-pressed", "true");
  await panel.getByRole("button", { name: "8 pt", exact: true }).click();
  await expect(panel.getByRole("slider", { name: "Thickness" })).toHaveValue("8");
  await panel.getByRole("slider", { name: "Pressure sensitivity" }).fill("0.25");
  await panel.getByRole("slider", { name: "Stroke smoothing" }).fill("0.65");
  await page.keyboard.press("Escape");
  const line = async (x, y, endX, endY) => {
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(endX, endY, { steps: 14 });
    await page.mouse.up();
  };
  await line(300, 360, 640, 360);
  const marks = page.locator('.workspace-v2-annotation-layer [data-annotation-type="pen"]');
  await expect(marks).toHaveCount(1);
  await eraser.click();
  await eraser.click();
  const options = page.locator("#workspace-eraser-options");
  await options.getByRole("button", { name: "28px" }).click();
  await expect(options.getByRole("slider", { name: "Eraser size" })).toHaveValue("28");
  await expect(options.getByRole("button", { name: /Stroke Eraser/i })).toHaveCount(0);
  await expect(options.getByRole("switch", { name: /Return to pen/ })).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("Escape");
  await line(460, 260, 460, 460);
  await expect(page.locator('.workspace-v2-annotation-layer mask[id*="-erase-"]')).toHaveCount(1);
  await page.waitForTimeout(850);
  await expect(eraser).toHaveAttribute("aria-pressed", "true");
  await line(460, 260, 460, 460);
  await page.waitForTimeout(850);
  await expect(eraser).toHaveAttribute("aria-pressed", "true");
  await expect(pen).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Control+z");
  await expect(marks).toHaveCount(1);
  await pen.click();
  await expect(panel.getByRole("slider", { name: "Pressure sensitivity" })).toHaveValue("0.25");
  await expect(panel.getByRole("slider", { name: "Stroke smoothing" })).toHaveValue("0.65");
});


test("a page without a text layer explains the lack of text and keeps the tool dismissible in Arabic", async ({ page }) => {
  await openWorkspace(page, { width: 360, height: 740 }, { language: "ar", imageOnly: true });
  await page.locator('[data-workspace-surface="more"]').click();
  await page.locator('[data-workspace-action="pdfText"]').click();
  const bar = page.locator(".workspace-pdf-copy");
  await expect(bar).toContainText("لا يوجد نص قابل للتحديد", { timeout: 15000 });
  await expect(bar.getByRole("button")).toHaveCount(1);
  await bar.getByRole("button").click();
  await expect(bar).toHaveCount(0);
});

test("pen button distinguishes barrel clicks, restores the tool and uses saved actions", async ({ page }) => {
  await openWorkspace(page, { width: 1100, height: 820 });
  const stage = page.locator(".workspace-v2-document-stage");
  const button = async () => {
    const init = { pointerId: 76, pointerType: "pen", button: 2, clientX: 500, clientY: 450 };
    await stage.dispatchEvent("pointerdown", { ...init, buttons: 2 });
    await stage.dispatchEvent("pointerup", { ...init, buttons: 0 });
  };
  const rail = page.locator(".workspace-tool-dock");
  await button();
  await expect(rail.locator('[data-workspace-tool="eraser"]')).toHaveAttribute("aria-pressed", "true");
  await button();
  await expect(rail.locator('[data-workspace-tool="pen"]')).toHaveAttribute("aria-pressed", "true");
  await button();
  await button();
  await expect(page.locator(".workspace-v2-page-number")).toContainText(/^2/);
  await page.locator('[data-workspace-surface="more"]').click();
  await page.locator('[aria-controls="workspace-settings-popover"]').click();
  const double = page.getByRole("combobox", { name: /Double press/ });
  await double.selectOption("previous");
  await page.keyboard.press("Escape");
  await page.evaluate(() => window.dispatchEvent(new KeyboardEvent("keydown", { key: "F14" })));
  await expect(page.locator(".workspace-v2-page-number")).toContainText(/^1/);
  await expect(page.locator(".workspace-v2-annotation-layer path")).toHaveCount(0);
});

test("sixth saved pen can be promoted to the quick toolbar", async ({ page }) => {
  await openWorkspace(page, { width: 1100, height: 820 });
  await page.locator('.workspace-tool-dock [data-workspace-tool="pen"]').click();
  const panel = page.locator("#workspace-pen-options");
  for (let i = 0; i < 6; i++) {
    await panel.locator(".workspace-v2-color-swatch").nth(i).click();
    await panel.locator(".workspace-favorite-pen.is-add").click();
  }
  const toolbar = page.locator(".workspace-favorite-pens.is-toolbar .workspace-favorite-pen");
  await expect(toolbar).toHaveCount(5);
  const sixth = panel.locator(".workspace-favorite-pen-slot .workspace-favorite-pen").nth(5);
  const name = await sixth.getAttribute("aria-label");
  await sixth.click();
  await panel.getByRole("menuitem", { name: "Move to front" }).click();
  await expect(toolbar.first()).toHaveAttribute("aria-label", name);
});

test("pen memory, pattern and sticker transforms stay on the sheet", async ({ page }, testInfo) => {
  await openWorkspace(page, { width: 1180, height: 820 });
  const rail = page.locator(".workspace-pane.is-active .workspace-tool-dock");
  const pen = rail.locator('[data-workspace-tool="pen"]');
  await pen.click();
  const panel = page.locator("#workspace-pen-options");
  await panel.getByRole("button", { name: "Dashed", exact: true }).click();
  const color = panel.locator(".workspace-v2-color-swatch").nth(3);
  await color.click();
  const ink = await color.getAttribute("title");
  const colorValue = await color.evaluate(button => getComputedStyle(button, "::before").backgroundColor);
  await expect(panel.locator("output")).toHaveCount(0);
  await panel.screenshot({ path: testInfo.outputPath("inspector.png") });
  const add = panel.locator(".workspace-favorite-pen.is-add");
  await add.click();
  const saved = panel.locator(".workspace-favorite-pen-slot .workspace-favorite-pen").first();
  await saved.scrollIntoViewIfNeeded();
  await expect(saved).toHaveCSS("box-shadow", "none");
  await expect(panel.locator(".ink-guides [role=switch]").first()).toHaveCSS("box-shadow", "none");
  await panel.screenshot({ path: testInfo.outputPath("saved-pens.png") });
  await rail.locator('[data-workspace-tool="highlighter"]').click();
  await expect(pen).toHaveCSS("--workspace-tool-color", ink);
  await expect(pen.locator(":scope > svg")).toHaveCSS("color", colorValue);
  await pen.click();
  await expect(color).toHaveAttribute("aria-pressed", "true");
  await expect(panel.getByRole("button", { name: "Dashed", exact: true })).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Escape");
  await expect.poll(() => rail.locator(".workspace-v2-tool-indicator").evaluate(node => getComputedStyle(node, "::after").backgroundColor)).toBe(colorValue);
  await page.mouse.move(320, 335);
  await page.mouse.down();
  await page.mouse.move(750, 335, { steps: 18 });
  await page.mouse.up();
  const stroke = page.locator('path[data-annotation-type="pen"]').first();
  await expect.poll(async () => (await stroke.getAttribute("d"))?.split("M").length).toBeGreaterThan(9);
  await rail.locator('[data-workspace-surface="add"]').click();
  await page.locator(".study-stickers summary").click();
  await page.locator(".study-stickers button").first().click();
  const sticker = page.locator('image[data-annotation-type="image"]').first();
  await expect(sticker).toBeVisible();
  await page.locator("[data-selection-toolbar]").getByRole("button", { name: /Rotate/ }).click();
  await expect(sticker).toHaveAttribute("transform", /rotate\(90\)/);
  await page.keyboard.press("Control+z");
  await expect(sticker).toHaveAttribute("transform", /rotate\(0\)/);
  await sticker.click();
  await page.locator("[data-selection-toolbar]").getByRole("button", { name: "Edit" }).click();
  const editor = page.locator(".ink-image-editor");
  await editor.getByRole("slider", { name: "Opacity" }).fill("0.48");
  await editor.getByRole("button", { name: "Apply changes" }).click();
  await expect(editor).toHaveCount(0);
  await expect(sticker).toHaveAttribute("opacity", "0.48");
});

test("a checklist saves checked and open tasks, then undoes as one card", async ({ page }) => {
  await openWorkspace(page, { width: 1100, height: 820 });
  await page.locator('.workspace-tool-dock [data-workspace-surface="add"]').click();
  await page.getByRole("button", { name: "Add note card" }).click();
  const editor = page.locator(".workspace-v6-card-editor");
  await editor.getByRole("button", { name: "Checklist" }).click();
  await editor.locator("textarea").fill("Read chapter\nPractice questions");
  await editor.getByRole("checkbox").first().check();
  await editor.locator(".workspace-v3-menu-primary").click();
  const card = page.locator(".workspace-note-card").first();
  await expect(card).toContainText("☑ Read chapter");
  await expect(card).toContainText("☐ Practice questions");
  await page.keyboard.press("Control+z");
  await expect(card).toHaveCount(0);
});
