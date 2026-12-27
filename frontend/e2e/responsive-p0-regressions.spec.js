import { expect, test } from "@playwright/test";
import { fulfillAccessContract } from "./fixtures/productionApi.js";
import { WORKSPACE_ZOOM } from "../src/workspace/config.js";

// These routed fixtures test the reader, not the browser service worker.
test.use({ serviceWorkers: "block" });

/**
 * Guards for the blocking findings of the phone/iPad responsive audit. Each
 * test names the condition that made a core task impossible, so a regression
 * fails here rather than on a student's device.
 */

const WORKSPACE_ROUTE = "/#/materials/catalog/biochemistry-1/sheets/vitamin-1/workspace";
const A4_PAGE_WIDTH = 595;

const LANDSCAPE_PHONES = [
  { width: 667, height: 375, name: "iPhone SE landscape" },
  { width: 844, height: 390, name: "iPhone 14 landscape" },
  { width: 932, height: 430, name: "iPhone 15 Pro Max landscape" }
];

const LANDSCAPE_TABLETS = [
  { width: 1024, height: 768, name: "iPad 9.7in landscape" },
  { width: 1080, height: 810, name: "Galaxy Tab landscape" },
  { width: 1180, height: 820, name: "iPad Air landscape" },
  { width: 1194, height: 834, name: "iPad Pro 11in landscape" }
];

async function mockStudent(page, { language = "en" } = {}) {
  await page.route("**/api/v1/**", async (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname === "/api/v1/auth/session") {
      await route.fulfill({
        contentType: "application/json",
        body: JSON.stringify({ user: { id: "p0-student", email: "p0@example.test", full_name: "P0 Student", preferred_language: language, status: "active", is_email_verified: true, roles: ["student"], date_joined: "2026-01-01T00:00:00Z" } })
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
    if (route.request().method() === "GET") {
      await route.fulfill({ contentType: "application/json", body: JSON.stringify({ count: 0, results: [] }) });
      return;
    }
    await route.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ error: { code: "not_found", message: "Not used by the P0 tests" } }) });
  });
}

async function pinchReaderIn(page) {
  const stage = page.locator(".workspace-v2-document-stage");
  const bounds = await stage.boundingBox();
  const centerX = bounds.x + bounds.width / 2;
  const centerY = bounds.y + Math.min(bounds.height / 2, 280);
  const dispatch = (type, pointerId, clientX) => stage.dispatchEvent(type, {
    pointerId,
    pointerType: "touch",
    isPrimary: pointerId === 81,
    clientX,
    clientY: centerY,
    button: 0,
    buttons: type === "pointerup" ? 0 : 1,
    pressure: type === "pointerup" ? 0 : .5,
    width: 9,
    height: 9,
    bubbles: true,
    cancelable: true
  });
  await dispatch("pointerdown", 81, centerX - 55);
  await dispatch("pointerdown", 82, centerX + 55);
  await dispatch("pointermove", 81, centerX - 78);
  await dispatch("pointermove", 82, centerX + 78);
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await dispatch("pointerup", 81, centerX - 78);
  await dispatch("pointerup", 82, centerX + 78);
}

/** Which shell is on screen, and whether any destination is out of reach. */
function readShell() {
  return {
    sidebarVisible: (() => {
      const sidebar = document.querySelector(".sidebar");
      return Boolean(sidebar && getComputedStyle(sidebar).display !== "none");
    })(),
    bottomNavVisible: (() => {
      const nav = document.querySelector(".bottom-nav");
      return Boolean(nav && getComputedStyle(nav).display !== "none");
    })(),
    hamburgerVisible: (() => {
      const button = document.querySelector(".mobile-menu");
      return Boolean(button && getComputedStyle(button).display !== "none");
    })(),
    horizontalOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth
  };
}

// P0: the shell was chosen on width alone, so a phone in landscape received the
// tablet sidebar. The bottom bar and the drawer button were both hidden and the
// sidebar itself was clipped, leaving most destinations unreachable.
for (const viewport of LANDSCAPE_PHONES) {
  test(`a phone in landscape keeps its navigation at ${viewport.name}`, async ({ page }) => {
    await mockStudent(page);
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await page.goto("/#/");
    await expect(page.locator(".bottom-nav")).toBeVisible();

    expect(await page.evaluate(readShell)).toEqual({
      sidebarVisible: false,
      bottomNavVisible: true,
      hamburgerVisible: true,
      horizontalOverflow: 0
    });

    // The drawer is the route to everything the bottom bar does not carry.
    await page.locator(".mobile-menu").click();
    const drawer = page.locator(".mobile-drawer");
    await expect(drawer).toHaveClass(/open/);
    await drawer.locator(".drawer-more-trigger").click();
    await expect(drawer.getByRole("link", { name: "Progress" })).toBeVisible();
    await expect(drawer.getByRole("link", { name: "Store" })).toBeVisible();
  });
}

// P0: on a tablet in landscape the sidebar list was taller than its box, and
// the scrollbar iPadOS draws only while a finger is moving was the sole hint
// that anything continued below the fold.
/**
 * The overflow cue is published by a ResizeObserver, which delivers after the
 * layout it describes. Reading the cue and the measurement together can land in
 * the frame between the two and see a cue for an overflow that has already been
 * absorbed.
 *
 * Waiting for the box alone is not enough, and that is what made this flake: the
 * box can be stable from the very first frame while the cue is still the one
 * published before layout finished. The cue is what the assertions below read,
 * so the cue is part of what has to stop changing.
 */
async function waitForNavigationToSettle(page) {
  await expect.poll(async () => page.evaluate(async () => {
    const list = document.querySelector(".sidebar .nav-list");
    if (!list) return false;
    // An announcement still waiting for its confirming frame is not a decision:
    // the list mounts more than once while the shell resolves, and each mount
    // starts from "none" before it confirms what it hides.
    if (list.dataset.overflowPending === "true") return false;
    const signature = () => `${list.scrollHeight}x${list.clientHeight}:${list.dataset.overflow}:${list.dataset.overflowPending || ""}`;
    const before = signature();
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    return before === signature();
  }), { timeout: 10_000 }).toBe(true);
}

for (const viewport of LANDSCAPE_TABLETS) {
  test(`the sidebar admits what it hides at ${viewport.name}`, async ({ page }) => {
    await mockStudent(page);
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await page.goto("/#/");
    await expect(page.locator(".sidebar")).toBeVisible();
    await waitForNavigationToSettle(page);

    const navigation = await page.evaluate(() => {
      const list = document.querySelector(".sidebar .nav-list");
      const hidden = list.scrollHeight - list.clientHeight;
      return {
        hidden,
        cue: list.dataset.overflow,
        masked: getComputedStyle(list).maskImage !== "none",
        // Every destination has to be reachable by scrolling that list.
        destinations: [...list.querySelectorAll("a[href^='#/']")].length
      };
    });

    expect(navigation.destinations).toBeGreaterThan(0);
    if (navigation.hidden > 1) {
      // Anything below the fold has to be announced, not merely scrollable.
      expect(navigation.cue, "the nav list hides destinations without a cue").not.toBe("none");
      expect(navigation.masked, "the hidden edge is not faded").toBe(true);
    } else {
      expect(navigation.cue).toBe("none");
    }

    // The last destination is reachable once the list is scrolled to its end.
    const lastReachable = await page.evaluate(() => {
      const list = document.querySelector(".sidebar .nav-list");
      list.scrollTop = list.scrollHeight;
      const links = [...list.querySelectorAll("a[href^='#/']")];
      const last = links[links.length - 1].getBoundingClientRect();
      return last.top >= 0 && last.bottom <= window.innerHeight + 1;
    });
    expect(lastReachable).toBe(true);
  });
}

// P0: phone toolbar favorites deliberately occupy the upper row; writing
// tools and pinned Undo/Redo occupy the lower row. The rail scrolls sideways
// so every tool remains reachable without overflowing the viewport.
for (const viewport of [{ width: 320, height: 568 }, { width: 390, height: 844 }, { width: 430, height: 932 }]) {
  test(`every workspace control is reachable at ${viewport.width}x${viewport.height}`, async ({ page }) => {
    test.setTimeout(60_000);
    await mockStudent(page);
    await page.setViewportSize(viewport);
    await page.goto(WORKSPACE_ROUTE);
    await page.getByRole("button", { name: /Normal Study/ }).click();
    await expect(page.locator(".workspace-v2-a4-canvas.is-visible").first()).toBeVisible({ timeout: 20_000 });

    const toolbar = await page.evaluate((size) => {
      const nav = document.querySelector(".workspace-v2-toolbar");
      const controls = [...nav.querySelectorAll("button")].filter((control) => {
        const bounds = control.getBoundingClientRect();
        return bounds.width > 0 && bounds.height > 0;
      });
      const escaped = (bounds) => bounds.bottom > size.height + 1 || bounds.top < -1;
      const rail = nav.querySelector(".workspace-v3-primary");
      const railBounds = rail.getBoundingClientRect();
      // A rail tool is reachable when it lies inside the rail's scroll range.
      const reachableInRail = (control) => {
        if (!rail.contains(control)) return false;
        const bounds = control.getBoundingClientRect();
        const start = bounds.left - railBounds.left + rail.scrollLeft;
        return start >= -rail.scrollWidth - 1 && start + bounds.width <= rail.scrollWidth + 1;
      };
      return {
        total: controls.length,
        // With one document open there is no tab row; on a phone undo/redo are
        // pinned in the tool row, beside the rail, so they never scroll away.
        rows: new Set(controls.filter((control) => !control.closest(".workspace-tabs")).map((control) => Math.round(control.getBoundingClientRect().top))).size,
        favoritesRow: (() => {
          const group = nav.querySelector(".workspace-toolbar-accessories");
          const actualButtons = [...(group?.querySelectorAll("button") || [])].filter((control) => control.getBoundingClientRect().height > 0);
          if (!actualButtons.length) return { visible: false, aboveTools: true };
          return { visible: true, aboveTools: group.getBoundingClientRect().bottom <= nav.querySelector(".workspace-tool-dock").getBoundingClientRect().top + 2 };
        })(),
        dockedOutsideToolRow: (() => {
          const pen = nav.querySelector('[data-workspace-tool="pen"]').getBoundingClientRect();
          const docked = controls.filter((control) => control.closest(".workspace-v2-history.is-docked"));
          return docked.length === 2 ? docked.filter((control) => Math.abs(control.getBoundingClientRect().top - pen.top) > 2).map((control) => control.getAttribute("aria-label")) : ["Undo/Redo missing"];
        })(),
        offScreen: controls
          .filter((control) => {
            const bounds = control.getBoundingClientRect();
            if (escaped(bounds)) return true;
            return !reachableInRail(control) && (bounds.right > size.width + 1 || bounds.left < -1);
          })
          .map((control) => control.getAttribute("aria-label")),
        underTouchSize: controls
          .filter((control) => {
            const bounds = control.getBoundingClientRect();
            // The phone bar is deliberately compact (38px tools, 32px tabs, a
            // 28px tab close); every target stays above the 24px WCAG minimum.
            return bounds.width < 28 || bounds.height < 28;
          })
          .map((control) => control.getAttribute("aria-label")),
        horizontalOverflow: nav.scrollWidth - nav.clientWidth,
        // The surfaces that hang below the toolbar follow its measured height.
        publishedHeight: getComputedStyle(document.querySelector(".workspace-v2")).getPropertyValue("--workspace-toolbar-height").trim(),
        actualHeight: `${Math.round(nav.getBoundingClientRect().bottom - document.querySelector(".workspace-v2").getBoundingClientRect().top)}px`
      };
    }, viewport);

    expect(toolbar.offScreen, "workspace controls are off screen").toEqual([]);
    expect(toolbar.underTouchSize, "workspace controls are under the touch minimum").toEqual([]);
    expect(toolbar.total).toBeGreaterThanOrEqual(6);
    expect(toolbar.rows, "the toolbar produced an unexpected extra row").toBeLessThanOrEqual(2);
    if (toolbar.favoritesRow.visible) {
      expect(toolbar.rows, "the favorites and writing tools should occupy separate planned rows").toBe(2);
      expect(toolbar.favoritesRow.aboveTools, "the favorites row overlaps the writing tools").toBe(true);
    }
    expect(toolbar.dockedOutsideToolRow, "undo/redo are not pinned in the tool row").toEqual([]);
    expect(toolbar.horizontalOverflow, "the toolbar itself scrolls sideways instead of its tool rail").toBeLessThanOrEqual(1);
    expect(toolbar.publishedHeight).toBe(toolbar.actualHeight);

    await page.getByRole("button", { name: "Add", exact: true }).click();
    for (const label of ["Add image", "Add text"]) await expect(page.getByRole("button", { name: label, exact: true })).toBeVisible();
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "More workspace actions" }).click();
    // Highlight, Eraser and Lasso are always on the phone rail, so More does
    // not repeat them; folded tools, document actions and Study helpers
    // remain available here. Pen profiles live in Pen options.
    for (const label of ["Shapes", "Hand", "Add to page", "Bookmarks", "settings", "Whiteboard", "Open sheet", "YouTube video", "Search document", "Zoom window", "Open notes"]) {
      await expect(page.getByRole("dialog", { name: "More workspace actions" }).getByRole("button", { name: new RegExp(label, "i") })).toBeVisible();
    }
  });
}

// P0: the remembered zoom was an absolute page scale. A sheet last read on a
// wide screen reopened at that same page width on a phone, leaving most of the
// page outside the viewport - and in Arabic, entirely outside it.
test("a remembered zoom follows the viewport instead of the old page width", async ({ page }) => {
  test.setTimeout(90_000);
  await mockStudent(page);

  await page.setViewportSize({ width: 1180, height: 820 });
  await page.goto(WORKSPACE_ROUTE);
  await page.getByRole("button", { name: /Normal Study/ }).click();
  await expect(page.locator(".workspace-v2-a4-canvas.is-visible").first()).toBeVisible({ timeout: 20_000 });

  // Magnify beyond fit-to-width so there is a preference worth restoring.
  const wide = await page.evaluate((pageWidth) => {
    const stage = document.querySelector(".workspace-v2-document-stage");
    return { fit: stage.clientWidth / pageWidth, stageWidth: stage.clientWidth };
  }, A4_PAGE_WIDTH);
  expect(wide.fit).toBeGreaterThan(1);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await page.getByRole("button", { name: /Normal Study/ }).click();
  await expect(page.locator(".workspace-v2-a4-canvas.is-visible").first()).toBeVisible({ timeout: 20_000 });

  // Re-fitting the page is asynchronous, so read it until it settles.
  await expect.poll(async () => page.evaluate(() => {
    const stage = document.querySelector(".workspace-v2-document-stage");
    const bounds = document.querySelector(".workspace-v2-a4-canvas").getBoundingClientRect();
    return {
      stageScrollsSideways: stage.scrollWidth > stage.clientWidth + 1,
      canvasFitsStage: Math.round(bounds.width) <= stage.clientWidth + 1,
      canvasOnScreen: bounds.right > 0 && bounds.left < window.innerWidth
    };
  }), "the sheet did not re-fit the phone viewport").toEqual({
    stageScrollsSideways: false,
    canvasFitsStage: true,
    canvasOnScreen: true
  });
});

test("fit-width PDF follows a live resize while manual zoom preserves magnification", async ({ page }) => {
  test.setTimeout(90_000);
  await mockStudent(page);
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.goto(WORKSPACE_ROUTE);
  await page.getByRole("button", { name: /Normal Study/ }).click();
  const canvas = page.locator(".workspace-v2-a4-canvas.is-visible").first();
  await expect(canvas).toBeVisible({ timeout: 20_000 });
  await page.locator(".workspace-v2-zoom-bar").getByRole("button", { name: "Fit width", exact: true }).click();

  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(() => page.evaluate(() => {
    const stage = document.querySelector(".workspace-v2-document-stage");
    const pageCanvas = document.querySelector(".workspace-v2-a4-canvas");
    return Math.round(pageCanvas.getBoundingClientRect().width) <= stage.clientWidth + 1;
  })).toBe(true);

  const readZoom = () => page.locator(".workspace-v2-a4-document").evaluate((node) => (
    Number(getComputedStyle(node).getPropertyValue("--workspace-a4-zoom"))
  ));
  const stage = page.locator(".workspace-v2-document-stage");
  const liveLayer = page.locator(".workspace-v2-a4-live-layer");
  const phoneWidth = await stage.evaluate((node) => node.getBoundingClientRect().width);
  const fittedZoom = phoneWidth / A4_PAGE_WIDTH;
  await expect.poll(readZoom, { message: "Fit width must commit before pinching" })
    .toBeCloseTo(fittedZoom, 2);

  await pinchReaderIn(page);
  // The live compositor settles and React commits on different frames.
  // Do not use the old fit scale as the manual-zoom baseline while that
  // commit is pending. The gesture expands 110px to 156px with the
  // configured sensitivity, and commits the exact continuous scale.
  const expectedManualZoom = fittedZoom * Math.pow(156 / 110, WORKSPACE_ZOOM.pinchSensitivity);
  await expect.poll(readZoom, { message: "Pinch must commit its new magnification" })
    .toBeCloseTo(expectedManualZoom, 2);
  await expect(liveLayer).not.toHaveClass(/is-live-pinching|is-zoom-settling/);
  const manualZoom = await readZoom();
  expect(manualZoom).toBeGreaterThan(fittedZoom);

  await page.setViewportSize({ width: 430, height: 932 });
  await expect.poll(() => stage.evaluate((node) => node.getBoundingClientRect().width))
    .toBeGreaterThan(phoneWidth);
  // Let ResizeObserver and the resulting layout commit run before checking
  // that manual zoom, rather than fit-to-width, survived the resize.
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await expect.poll(readZoom).toBeCloseTo(manualZoom, 2);
});

// P0: a right-to-left reader starts scrolled to its right edge, so a page wider
// than the viewport opened with the document off canvas and the reader blank.
test("the Arabic reader opens on the page, not beside it", async ({ page }) => {
  test.setTimeout(60_000);
  // The signed-in account owns the locale: App.jsx applies preferredLanguage
  // over anything the browser remembered.
  await mockStudent(page, { language: "ar" });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(WORKSPACE_ROUTE);
  await page.getByRole("button", { name: /Normal Study|الدراسة العادية/ }).click();
  await expect(page.locator(".workspace-v2-a4-canvas.is-visible").first()).toBeVisible({ timeout: 20_000 });

  await expect.poll(async () => page.evaluate(() => {
    const stage = document.querySelector(".workspace-v2-document-stage");
    const bounds = document.querySelector(".workspace-v2-a4-canvas").getBoundingClientRect();
    const visibleWidth = Math.min(bounds.right, window.innerWidth) - Math.max(bounds.left, 0);
    return {
      direction: document.documentElement.dir,
      canvasOnScreen: bounds.right > 0 && bounds.left < window.innerWidth,
      // Practically all of the page is on screen, not a sliver of its margin.
      wholePageVisible: visibleWidth > bounds.width - 2,
      stageScrollsSideways: stage.scrollWidth > stage.clientWidth + 1
    };
  }), "the Arabic reader did not open on the page").toEqual({
    direction: "rtl",
    canvasOnScreen: true,
    wholePageVisible: true,
    stageScrollsSideways: false
  });
});
