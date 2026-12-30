import { withoutServiceWorker } from "./helpers/serviceWorker.js";
import { openNormalReader } from "./helpers/openNormalReader.js";
import { expect, test } from "@playwright/test";
import { fulfillAccessContract } from "./fixtures/productionApi.js";

const ROUTE = "/#/materials/catalog/biochemistry-1/sheets/vitamin-1/workspace";

const PHONES = [
  { width: 320, height: 568, name: "phone-320" },
  { width: 360, height: 800, name: "phone-360" },
  { width: 390, height: 844, name: "phone-390" },
  { width: 412, height: 915, name: "phone-412" }
];

const TABLETS = [
  { width: 768, height: 1024, name: "tablet-768" },
  { width: 820, height: 1180, name: "tablet-820" },
  { width: 834, height: 1194, name: "tablet-834" },
  { width: 1024, height: 1366, name: "tablet-1024" }
];

async function mockAuthenticatedWorkspace(page) {
  await page.route("**/api/v1/**", async (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname === "/api/v1/auth/session") {
      await route.fulfill({
        contentType: "application/json",
        body: JSON.stringify({ user: { id: "responsive-student", email: "responsive@example.test", full_name: "Responsive Student", preferred_language: "en", status: "active", is_email_verified: true, roles: ["student"], date_joined: "2026-01-01T00:00:00Z" } })
      });
      return;
    }
    if (pathname === "/api/v1/operations/session") {
      await route.fulfill({ status: 403, contentType: "application/json", body: JSON.stringify({ error: { code: "permission_denied", message: "Student account" } }) });
      return;
    }
    // The workspace is behind the subscription gate, so the access contract has
    // to answer before the reader will render anything to measure.
    if (await fulfillAccessContract(route, pathname)) return;
    if (pathname === "/api/v1/focus/lock-in" && route.request().method() === "GET") {
      await route.fulfill({ contentType: "application/json", body: JSON.stringify({ active_session: null }) });
      return;
    }
    await route.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ error: { code: "not_found", message: "Not used by responsive tests" } }) });
  });
}

/** Every visible control must stay inside the viewport and remain tappable. */
async function auditViewport(page, viewport) {
  const report = await page.evaluate((size) => {
    const root = document.querySelector(".workspace-v2");
    const rootBounds = root.getBoundingClientRect();
    const overflowing = [];
    const undersized = [];
    const coarse = window.matchMedia("(pointer: coarse)").matches;
    for (const control of root.querySelectorAll("button:not([disabled]), input, [role='switch']")) {
      const bounds = control.getBoundingClientRect();
      if (bounds.width === 0 || bounds.height === 0) continue;
      // Closed drawers park their controls off-screen and mark them inert.
      if (control.closest("[inert], [aria-hidden='true']")) continue;
      const scroller = control.closest(".workspace-v2-toolbar-scroll, .workspace-v3-primary, .workspace-v2-tool-options, .workspace-v2-settings-content, .workspace-v2-side-content");
      if (!scroller && (bounds.right > size.width + 1 || bounds.left < -1 || bounds.bottom > size.height + 1 || bounds.top < -1)) {
        overflowing.push(`${control.className || control.tagName}@${Math.round(bounds.left)},${Math.round(bounds.top)} ${Math.round(bounds.width)}x${Math.round(bounds.height)}`);
      }
      const target = Math.min(bounds.width, bounds.height);
      if (coarse && target < 24) undersized.push(`${control.getAttribute("aria-label") || control.className} ${Math.round(bounds.width)}x${Math.round(bounds.height)}`);
    }
    return {
      overflowing,
      undersized,
      documentScrollsSideways: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
      workspaceWidth: Math.round(rootBounds.width),
      workspaceHeight: Math.round(rootBounds.height),
      stageScrollsSideways: (() => {
        const stage = document.querySelector(".workspace-v2-document-stage");
        return stage ? stage.scrollWidth > stage.clientWidth + 1 : false;
      })()
    };
  }, viewport);
  expect(report.overflowing, `controls escaped the ${viewport.name} viewport`).toEqual([]);
  expect(report.documentScrollsSideways, `${viewport.name} scrolled the page sideways`).toBe(false);
  expect(report.workspaceWidth).toBe(viewport.width);
  return report;
}

for (const orientation of ["portrait", "landscape"]) {
  for (const device of [...PHONES, ...TABLETS]) {
    const viewport = orientation === "portrait"
      ? { ...device, name: `${device.name}-portrait` }
      : { width: device.height, height: device.width, name: `${device.name}-landscape` };

    test(`the workspace fits ${viewport.name} with the page dock and tool options open`, async ({ page }) => {
      test.setTimeout(60_000);
      await mockAuthenticatedWorkspace(page);
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await openNormalReader(page, ROUTE);
      await expect(page.locator(".workspace-v2-a4-canvas.is-visible").first()).toBeVisible({ timeout: 20_000 });
      // The toolbar is the reader's top edge at every size: flush with the top
      // and both sides. Its padding, not a gap, clears the status-bar band.
      const compactPhone = viewport.width <= 560 || (viewport.height <= 500 && viewport.width <= 900);
      const toolbarBox = await page.locator(".workspace-v2-toolbar").boundingBox();
      expect(toolbarBox.y, `the ${viewport.name} toolbar leaves a gap above it`).toBe(0);
      expect(toolbarBox.x, `the ${viewport.name} toolbar leaves a gap beside it`).toBe(0);
      expect(toolbarBox.width).toBe(viewport.width);
      if (compactPhone || viewport.width < 1180) {
        // A single open document needs no tab row: the bar is one row of tools,
        // and the document's name and New tab move into the More menu.
        await expect(page.locator(".workspace-v2-toolbar > .workspace-tabs")).toBeHidden();
        expect(toolbarBox.height, `the ${viewport.name} toolbar is taller than one compact row`).toBeLessThanOrEqual(56);
      }

      // The reader always fills the viewport, and the page dock is reachable.
      await auditViewport(page, viewport);
      await expect(page.locator(".workspace-v2-page-number")).toBeVisible();
      await page.locator(".workspace-v2-page-number").click();
      await expect(page.locator(".workspace-v2-page-navigator")).toBeVisible();
      const directPinchLayout = await page.evaluate(() => window.innerWidth < 1024 || matchMedia("(any-pointer: coarse)").matches);
      if (directPinchLayout) {
        await expect(page.locator(".workspace-v2-page-navigator .workspace-v2-zoom-control")).toBeHidden();
        await expect(page.locator(".workspace-v2-page-navigator .workspace-v4-zoom-presets")).toBeHidden();
        await expect(page.locator(".workspace-v2-zoom-bar")).toBeHidden();
      }
      await auditViewport(page, viewport);
      await page.locator(".workspace-v2-page-number").click();

      // The pen palette is the widest surface the toolbar can open.
      const pen = page.locator('.workspace-v2-toolbar button[data-workspace-tool="pen"]');
      await pen.scrollIntoViewIfNeeded();
      await pen.click();
      await expect(page.locator("#workspace-pen-options")).toBeVisible();
      const optionsFit = await page.locator("#workspace-pen-options").evaluate((node, size) => {
        const bounds = node.getBoundingClientRect();
        return { left: bounds.left, right: bounds.right, bottom: bounds.bottom, viewportWidth: size.width, viewportHeight: size.height };
      }, viewport);
      expect(optionsFit.left).toBeGreaterThanOrEqual(-1);
      expect(optionsFit.right).toBeLessThanOrEqual(viewport.width + 1);
      expect(optionsFit.bottom).toBeLessThanOrEqual(viewport.height + 1);
      await auditViewport(page, viewport);

      // The primary tools stay on one line in compact layouts.
      const rail = await page.locator(".workspace-v2-tool-list").evaluate((list) => {
        const scroller = list.closest(".workspace-v3-primary");
        const buttons = [...list.querySelectorAll("button")];
        const visibleButtons = buttons.filter((button) => button.getBoundingClientRect().width > 0);
        const tops = visibleButtons.map((button) => button.getBoundingClientRect().top);
        return {
          tools: buttons.length,
          rowSpread: Math.max(...tops) - Math.min(...tops),
          scrollsHorizontally: getComputedStyle(scroller).overflowX === "auto"
        };
      });
      expect(rail.tools).toBe(8);
      await expect(page.locator('.workspace-v2-tool-list [data-workspace-tool="pdfText"]')).toHaveCount(1);
      if (compactPhone) {
        // A phone carries the iPad tool set in its scrolling rail, writing tools
        // first. Undo and Redo are pinned beside the rail, where scrolling it
        // never hides them, and quick colours stay in the pen's panel.
        const railTools = await page.locator(".workspace-v3-primary").evaluate((scroller) => [...scroller.querySelectorAll("button")]
          .filter((button) => button.getBoundingClientRect().width > 0)
          .map((button) => button.getAttribute("aria-label")));
        for (const label of ["Pen", "Hand", "Highlight", "Eraser", "Lasso", "Add"]) expect(railTools, `${label} is missing on ${viewport.name}`).toContain(label);
        // Shapes shares Hand's slot and shows only while it is the tool (it is
        // in More), so choosing it never scrolls Pen out of the rail.
        expect(railTools, `Shapes took a rail slot on ${viewport.name}`).not.toContain("Shapes");
        const docked = await page.locator(".workspace-v2-history.is-docked button").evaluateAll((buttons) => buttons.map((button) => {
          const box = button.getBoundingClientRect();
          return { label: button.getAttribute("aria-label"), onScreen: box.width > 0 && box.left >= 0 && box.right <= window.innerWidth };
        }));
        expect(docked, `Undo and Redo are not on screen on ${viewport.name}`).toEqual([{ label: "Undo (Ctrl+Z)", onScreen: true }, { label: "Redo (Ctrl+Shift+Z)", onScreen: true }]);
      }
      expect(rail.rowSpread, `the tool rail wrapped on ${viewport.name}`).toBeLessThan(2);
      expect(rail.scrollsHorizontally, `the primary toolbar cannot scroll on ${viewport.name}`).toBe(true);
    });
  }
}

for (const viewport of [
  { width: 1440, height: 900, name: "desktop-1440" },
  { width: 2560, height: 1440, name: "desktop-2560" }
]) {
  test(`the workspace keeps a stable fixed toolbar at ${viewport.name}`, async ({ page }) => {
    await mockAuthenticatedWorkspace(page);
    await page.setViewportSize(viewport);
    await openNormalReader(page, ROUTE);
    await expect(page.locator(".workspace-v2-a4-canvas.is-visible").first()).toBeVisible({ timeout: 20_000 });
    await auditViewport(page, viewport);
    await expect(page.locator(".workspace-v2-toolbar")).toHaveCSS("overflow-x", "hidden");
  });
}

test("writing controls open immediately and preserve tool state while every secondary tool remains reachable", async ({ page }) => {
  await mockAuthenticatedWorkspace(page);
  await page.setViewportSize({ width: 320, height: 568 });
  await openNormalReader(page, ROUTE);
  const pen = page.locator('.workspace-v2-toolbar [data-workspace-tool="pen"]');
  await pen.click();
  await page.getByRole("slider", { name: "Thickness" }).fill("9");
  await pen.click();
  await expect(pen).toHaveAttribute("aria-pressed", "true");
  await pen.click();
  await expect(page.getByRole("slider", { name: "Thickness" })).toHaveValue("9");

  await page.getByRole("button", { name: "Add", exact: true }).click();
  for (const label of ["Add image", "Add text"]) await expect(page.getByRole("button", { name: label, exact: true })).toBeVisible();
  for (const label of ["Pencil", "Shapes"]) await expect(page.getByRole("dialog", { name: "Add to page" }).getByRole("button", { name: label, exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Add text", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Add text annotation" })).toBeVisible();
  await page.getByRole("button", { name: "Close text editor" }).click();

  await page.getByRole("button", { name: "More workspace actions" }).click();
  const moreMenu = page.getByRole("dialog", { name: "More workspace actions" });
  // V2 menu rows are single lines, so the name is the label alone.
  await expect(moreMenu.getByRole("button", { name: "Pencil", exact: true })).toHaveCount(0);
  await expect(moreMenu.getByRole("button", { name: /Full.screen/i })).toHaveCount(0);
  for (const label of ["Bookmarks", "settings"]) await expect(moreMenu.getByRole("button", { name: new RegExp(label, "i") })).toBeVisible();
  // The phone rail carries these tools itself, so the menu does not repeat them.
  const rail = page.locator(".workspace-v3-primary");
  for (const label of ["Highlight", "Eraser", "Lasso"]) {
    await expect(rail.getByRole("button", { name: label, exact: true })).toBeVisible();
    await expect(moreMenu.getByRole("button", { name: new RegExp(`^${label} `) })).toBeHidden();
  }
  // Shapes is chosen from More; it then takes Hand's slot in the rail.
  await expect(rail.getByRole("button", { name: "Shapes", exact: true })).toBeHidden();
  await moreMenu.getByRole("button", { name: "Shapes", exact: true }).click();
  await expect(rail.getByRole("button", { name: "Shapes", exact: true })).toBeVisible();
  await expect(rail.getByRole("button", { name: "Hand", exact: true })).toBeHidden();
  // A 320px rail holds three tools, but on a 390px phone the fifth overflows by
  // ten pixels at most, so Pen's icon stays whole while Shapes is the tool.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(async () => rail.evaluate((node) => {
    const pen = node.querySelector('[data-workspace-tool="pen"]').getBoundingClientRect();
    return pen.left >= node.getBoundingClientRect().left - 11;
  })).toBe(true);
  await page.setViewportSize({ width: 320, height: 568 });
  const toolbar = page.locator(".workspace-v2-toolbar");
  await expect.poll(async () => toolbar.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
});

test("the iPad toolbar keeps direct tools, quick colors, and Active Study usable in both themes", async ({ page }, testInfo) => {
  test.setTimeout(60_000);
  await mockAuthenticatedWorkspace(page);
  await page.setViewportSize({ width: 834, height: 1194 });
  await openNormalReader(page, ROUTE);
  await expect(page.locator(".workspace-v2-a4-canvas.is-visible").first()).toBeVisible({ timeout: 20_000 });
  const toolbar = page.locator(".workspace-v2-toolbar");
  await expect(toolbar).toHaveCSS("border-radius", "0px");
  expect(await toolbar.boundingBox()).toMatchObject({ x: 0, y: 0, width: 834 });
  // Every default ink stays in the swipeable strip; Add stays visible beside it.
  await expect(toolbar.locator(".workspace-v3-quick-color")).toHaveCount(8);
  await expect(toolbar.locator(".workspace-v3-color-add")).toBeVisible();
  const sizing = await toolbar.evaluate((node) => {
    // Rendered buttons only: a hidden group (the docked Undo/Redo, a single-tab strip) hides its children too.
    const boxes = [...node.querySelectorAll("button")].filter((button) => button.getClientRects().length > 0).map((button) => ({ label: button.getAttribute("aria-label"), box: button.getBoundingClientRect() }));
    const rail = node.querySelector(".workspace-v3-primary").getBoundingClientRect();
    return {
      // The tablet bar is compact by design: 40px tools and 34px tabs.
      tooSmall: boxes.filter(({ box }) => box.width < 34 || box.height < 34).map(({ label }) => label),
      // A scrollable colour strip intentionally clips its off-screen swatches;
      // only controls outside their *own* scroll viewport are layout errors.
      clipped: boxes.filter(({ box, label }) => {
        if (!label) return false;
        const colorStrip = [...node.querySelectorAll(".workspace-v3-color-scroll .workspace-v3-quick-color")]
          .some((color) => color.getAttribute("aria-label") === label);
        if (colorStrip) return false;
        return box.left >= rail.left && box.left < rail.right && box.right > rail.right + 3;
      }).map(({ label }) => label),
      toolbarOverflow: node.scrollWidth - node.clientWidth
    };
  });
  expect(sizing.tooSmall).toEqual([]);
  expect(sizing.clipped).toEqual([]);
  expect(sizing.toolbarOverflow).toBeLessThanOrEqual(1);
  await page.screenshot({ path: testInfo.outputPath("ipad-portrait-night.png") });

  const pen = toolbar.getByRole("button", { name: "Pen", exact: true });
  if (await pen.getAttribute("aria-pressed") !== "true") await pen.click();
  await expect(pen).toHaveAttribute("aria-pressed", "true");
  await pen.click();
  await expect(page.getByRole("dialog", { name: "Pen options" })).toBeVisible();
  await expect.poll(() => page.locator("#workspace-pen-options").evaluate((node) => node.scrollTop)).toBe(0);
  await expect.poll(() => page.locator("#workspace-pen-options").evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
  await page.screenshot({ path: testInfo.outputPath("ipad-pen-options-night.png") });
  // Ball, Fountain, Brush, and the temporary glowing Pointer pen.
  await expect(page.getByRole("group", { name: "Pen type" }).getByRole("button")).toHaveCount(5);
  await page.getByRole("slider", { name: "Thickness" }).fill("8");
  await expect(page.getByRole("slider", { name: "Thickness" })).toHaveValue("8");
  // Percentages move in whole percents.
  await expect(page.getByRole("slider", { name: "Opacity" })).toHaveAttribute("step", "0.01");
  await expect(page.getByRole("switch", { name: /Straight lines/ })).toBeVisible();
  await expect(page.getByRole("switch", { name: /Circle erase/ })).toBeVisible();
  await expect(page.getByRole("slider", { name: "Pressure sensitivity" })).toBeVisible();
  await expect(page.getByRole("slider", { name: "Stroke smoothing" })).toBeVisible();
  await page.keyboard.press("Escape");

  const color = toolbar.locator(".workspace-v3-quick-color").nth(1);
  await color.click();
  await expect(color).toHaveAttribute("aria-pressed", "true");
  const highlighter = toolbar.getByRole("button", { name: "Highlight", exact: true });
  await highlighter.click();
  await highlighter.click();
  await expect(page.getByRole("dialog", { name: "Highlight options" })).toBeVisible();
  await expect(page.getByRole("slider", { name: "Opacity" })).toBeVisible();
  await expect.poll(() => page.getByRole("dialog", { name: "Highlight options" }).evaluate((node) => getComputedStyle(node).opacity)).toBe("1");
  await page.screenshot({ path: testInfo.outputPath("ipad-highlighter-options-night.png") });
  await page.keyboard.press("Escape");
  const eraser = toolbar.getByRole("button", { name: "Eraser", exact: true });
  await eraser.click();
  await eraser.click();
  await expect(eraser).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("dialog", { name: "Eraser options" })).toBeVisible();
  await expect(toolbar.locator(".workspace-v3-quick-color").first()).toBeDisabled();
  await page.screenshot({ path: testInfo.outputPath("ipad-precision-eraser-night.png") });
  const lasso = toolbar.getByRole("button", { name: "Lasso", exact: true });
  await lasso.click();
  await expect(page.getByRole("dialog", { name: "Lasso options" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  const shapes = toolbar.getByRole("button", { name: "Shapes", exact: true });
  await shapes.click();
  await shapes.click();
  await expect(page.getByRole("dialog", { name: "Shape options" })).toBeVisible();
  await expect.poll(() => page.locator("#workspace-shapes-options").evaluate((node) => node.scrollTop)).toBe(0);
  const shapeChoices = page.getByRole("group", { name: "Shape type" });
  await expect(shapeChoices.getByRole("button")).toHaveCount(12);
  for (const label of ["Zigzag", "Filled ellipse", "Crossed star"]) {
    await expect(shapeChoices.getByRole("button", { name: label, exact: true })).toBeVisible();
  }
  await expect.poll(() => page.getByRole("dialog", { name: "Shape options" }).evaluate((node) => getComputedStyle(node).opacity)).toBe("1");
  await page.screenshot({ path: testInfo.outputPath("ipad-shapes-options-night.png") });
  await page.keyboard.press("Escape");
  await toolbar.getByRole("button", { name: "Add", exact: true }).click();
  const addMenu = page.getByRole("dialog", { name: "Add to page" });
  for (const label of ["Add text", "Add image", "Add Page"]) await expect(addMenu.getByRole("button", { name: label, exact: true })).toBeVisible();
  await expect(addMenu.getByRole("button", { name: "Pencil", exact: true })).toHaveCount(0);
  await expect(addMenu.getByRole("button", { name: "Shapes", exact: true })).toHaveCount(0);
  // Notes open from the toolbar; the Add menu only adds things.
  for (const label of [/Open notes/, /Add sticky note/, /Add study clip/]) await expect(addMenu.getByRole("button", { name: label })).toHaveCount(0);
  await expect(addMenu.getByRole("button", { name: "Add note card" })).toBeVisible();
  // Bookmarks live in More only; the Add menu adds things to the page.
  await expect(addMenu.getByRole("button", { name: /Bookmark/ })).toHaveCount(0);
  await expect.poll(() => addMenu.evaluate((node) => getComputedStyle(node).opacity)).toBe("1");
  await page.screenshot({ path: testInfo.outputPath("ipad-add-menu-night.png") });
  await page.keyboard.press("Escape");
  await expect(toolbar.getByRole("button", { name: "Redo (Ctrl+Shift+Z)" })).toBeDisabled();
  await toolbar.getByRole("button", { name: "Open notes" }).click();
  await expect(page.locator("#workspace-notes-panel")).toBeVisible();
  await toolbar.getByRole("button", { name: "Close notes" }).click();
  await toolbar.getByRole("button", { name: "More workspace actions" }).click();
  await expect(page.getByRole("dialog", { name: "More workspace actions" })).toBeVisible();
  await expect.poll(() => page.getByRole("dialog", { name: "More workspace actions" }).evaluate((node) => getComputedStyle(node).opacity)).toBe("1");
  await page.screenshot({ path: testInfo.outputPath("ipad-more-menu-night.png") });
  await page.getByRole("button", { name: "Workspace settings" }).click();
  await expect(page.getByRole("dialog", { name: "Workspace settings" })).toBeVisible();
  await expect.poll(() => page.getByRole("dialog", { name: "Workspace settings" }).evaluate((node) => getComputedStyle(node).opacity)).toBe("1");
  await page.screenshot({ path: testInfo.outputPath("ipad-settings-night.png") });
  await page.keyboard.press("Escape");
  await toolbar.getByRole("button", { name: "Study", exact: true }).click();
  await page.getByRole("dialog", { name: "Study", exact: true }).getByRole("button", { name: /Normal Study/ }).click();
  await expect(page.getByRole("dialog", { name: /Choose study mode/i })).toBeVisible();
  await page.getByRole("button", { name: /Normal Study/ }).click();

  await page.setViewportSize({ width: 1024, height: 768 });
  await page.evaluate(() => { document.documentElement.dataset.theme = "day"; });
  await expect(toolbar.locator(".workspace-v2-tool-caption")).toHaveCount(0);
  await expect.poll(() => toolbar.locator(".workspace-v2-tool-indicator").evaluate((node) => getComputedStyle(node).backgroundColor)).toBe("rgba(0, 0, 0, 0)");
  await expect.poll(() => toolbar.locator(".workspace-v2-tool-indicator").evaluate((node) => getComputedStyle(node).boxShadow)).toBe("none");
  await expect.poll(async () => toolbar.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
  await page.screenshot({ path: testInfo.outputPath("ipad-landscape-day.png") });
});

test("the contextual inspector overlays the reader and preserves page and zoom", async ({ page }) => {
  await mockAuthenticatedWorkspace(page);
  await page.setViewportSize({ width: 834, height: 1194 });
  await openNormalReader(page, ROUTE);
  await expect(page.locator(".workspace-v2-page-number")).toHaveAttribute("aria-label", "PDF page 1 of 41");
  const before = await page.locator(".workspace-v2-document-stage").evaluate((node) => ({ height: node.clientHeight, zoom: getComputedStyle(document.querySelector(".workspace-v2-a4-document")).getPropertyValue("--workspace-a4-zoom") }));
  const pen = page.locator('.workspace-v2-toolbar button[data-workspace-tool="pen"]');
  await pen.click();
  await expect(page.getByRole("dialog", { name: "Pen options" })).toBeVisible();
  const opened = await page.locator(".workspace-v2-document-stage").evaluate((node) => ({ height: node.clientHeight, zoom: getComputedStyle(document.querySelector(".workspace-v2-a4-document")).getPropertyValue("--workspace-a4-zoom") }));
  expect(opened).toEqual(before);
  await expect(page.locator(".workspace-v2-page-number")).toHaveAttribute("aria-label", "PDF page 1 of 41");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Pen options" })).toHaveCount(0);
  const closed = await page.locator(".workspace-v2-document-stage").evaluate((node) => ({ height: node.clientHeight, zoom: getComputedStyle(document.querySelector(".workspace-v2-a4-document")).getPropertyValue("--workspace-a4-zoom") }));
  expect(closed).toEqual(before);
  await expect(page.locator(".workspace-v2-page-number")).toHaveAttribute("aria-label", "PDF page 1 of 41");
  await expect(pen).toBeFocused();
});

test("touch iPad uses pinch zoom without visible zoom controls", async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 834, height: 1194 }, hasTouch: true });
  const page = await context.newPage();
  await mockAuthenticatedWorkspace(page);
  await page.goto(ROUTE);
  // A cold touch context reaches the reader directly; installation is an
  // explicit Settings action and must not cover the study-mode choice.
  await expect(page.getByRole("button", { name: /Normal Study/ })).toBeVisible();
  await expect(page.locator(".pwa-launch-screen")).toHaveCount(0);
  await page.getByRole("button", { name: /Normal Study/ }).click();
  await expect(page.locator(".workspace-v2-a4-canvas.is-visible").first()).toBeVisible({ timeout: 20_000 });
  await expect.poll(() => page.evaluate(() => matchMedia("(any-pointer: coarse)").matches)).toBe(true);
  await expect(page.locator(".workspace-v2-zoom-bar")).toBeHidden();
  await page.locator(".workspace-v2-page-number").click();
  await expect(page.locator(".workspace-v2-page-navigator .workspace-v2-zoom-control")).toBeHidden();
  await expect(page.locator(".workspace-v2-page-navigator .workspace-v4-zoom-presets")).toBeHidden();
  await context.close();
});

for (const [device, width, height] of [["phone", 390, 844], ["ipad", 820, 1180], ["desktop", 1366, 900]]) {
  test.describe(`Reader panels on ${device}`, () => {
    test.use({ deviceScaleFactor: 1, hasTouch: device !== "desktop", viewport: { width, height } });
    for (const theme of ["day", "dark"]) {
      test(`keep panels reachable and drafts intact in ${theme}`, async ({ page }) => {
        test.setTimeout(120000);
        await withoutServiceWorker(page);
        // Model a returning student. The reader checks its offline owner before
        // requesting the catalog document that enables Marks and My Summary.
        await page.addInitScript(() => localStorage.setItem("lock-in.offline-current-user-id", "responsive-student"));
        await mockAuthenticatedWorkspace(page);
        await page.route(/\/catalog\/documents\/[^/]+\/(summaries|annotation-shares|annotation-copies)(\?.*)?$/, route =>
          route.fulfill({ json: { results: [] } }));
        // Sharing and summaries require a catalog document, even with a fixture PDF.
        await page.route("**/api/v1/catalog/documents/biochemistry-1/vitamin-1*", route => route.fulfill({
          json: { document: {
            id: "66000000-0000-4000-8000-000000000001",
            document_version_id: "66000000-0000-4000-8000-000000000002",
            file_id: "66000000-0000-4000-8000-000000000003",
            view_url: "/api/v1/files/66000000-0000-4000-8000-000000000003/view"
          } }
        }));
        await openNormalReader(page, ROUTE);
        await expect(page.locator(".workspace-v2-a4-canvas.is-visible").first()).toBeVisible({ timeout: 20000 });
        await page.evaluate(value => { document.documentElement.dataset.theme = value; }, theme);
        const more = page.locator('[data-workspace-surface="more"]:visible').first();
        const activate = async button => device === "desktop" ? button.click() : button.tap();
        const open = async (tool, selector) => {
          const direct = page.locator(selector).first();
          if (await direct.isVisible()) return activate(direct);
          await activate(more);
          await activate(page.locator(`#workspace-more-popover [data-workspace-action="${tool}"]`));
        };
        const check = async selector => {
          const panel = page.locator(selector);
          await expect(panel).toBeVisible({ timeout: 20000 });
          await expect.poll(() => panel.evaluate(node => {
            const rect = node.getBoundingClientRect();
            return rect.x >= -1 && rect.y >= -1 && rect.right <= innerWidth + 1 && rect.bottom <= innerHeight + 1
              && node.scrollWidth <= node.clientWidth + 1;
          })).toBe(true);
          await panel.screenshot({ path: test.info().outputPath(selector.slice(1) + ".png"), scale: "css" });
        };
        await activate(more);
        await check("#workspace-more-popover");
        await expect(page.locator('#workspace-more-popover [data-workspace-action="translate"]')).toBeVisible();
        await activate(page.locator('#workspace-more-popover [aria-controls="workspace-settings-popover"]'));
        await check("#workspace-settings-popover");
        for (const tab of ["canvas", "view", "other", "drawing"]) {
          await activate(page.locator("#workspace-settings-tab-" + tab));
          await expect(page.locator("#workspace-settings-tab-" + tab)).toHaveAttribute("aria-selected", "true");
          await expect.poll(() => page.locator("#workspace-settings-panel").evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
        }
        await activate(page.locator("#workspace-settings-popover header button"));
        await open("notes", '.workspace-v2-toolbar [data-workspace-tool="note"]:visible');
        await check("#workspace-notes-panel");
        const draft = page.locator("#workspace-notes-panel textarea");
        await draft.fill("Rotation draft");
        await activate(page.locator("#workspace-highlights-tab"));
        if (device !== "desktop") await page.setViewportSize({ width: height, height: width });
        await check("#workspace-notes-panel.is-open");
        await expect(page.locator("#workspace-highlights-tabpanel")).toBeVisible();
        await activate(page.locator("#workspace-notes-tab"));
        await expect(draft).toHaveValue("Rotation draft");
        await activate(page.locator(".workspace-v2-side-close"));
        if (device !== "desktop") await page.setViewportSize({ width, height });
        await open("study", '[data-workspace-surface="study"]:visible');
        await check("#workspace-study-popover");
        await activate(page.locator('[data-study-action="my-summary"]'));
        await check(".summary-dialog");
        await activate(page.locator(".summary-dialog__close"));
        await expect(page.locator(".summary-dialog")).toHaveCount(0);
        await open("study", '[data-workspace-surface="study"]:visible');
        await activate(page.locator('[data-study-action="marks"]'));
        await check(".marks-panel");
        await activate(page.locator(".marks-panel__head button"));
        await expect(page.locator(".marks-panel")).toHaveCount(0);
      });
    }
  });
}
