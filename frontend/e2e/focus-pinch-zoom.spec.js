import { openNormalReader } from "./helpers/openNormalReader.js";
import { devices, expect, test } from "@playwright/test";
import { fulfillAccessContract } from "./fixtures/productionApi.js";
import { WORKSPACE_GESTURE, WORKSPACE_ZOOM } from "../src/workspace/config.js";
import { keepRawInk } from "./helpers/workspaceSettings.js";

const ROUTE = "/#/materials/catalog/biochemistry-1/sheets/vitamin-1/workspace";

test("normal PDF zoom fills the stage width without side strips @chromium-only", async ({ page }) => {
  await mockAuthenticatedWorkspace(page);
  for (const viewport of [{ width: 390, height: 844 }, { width: 834, height: 1194 }, { width: 1194, height: 834 }]) {
    await openWorkspace(page, viewport);
    const geometry = await page.evaluate(() => {
      const bounds = (selector) => {
        const rect = document.querySelector(selector).getBoundingClientRect();
        return { left: rect.left, right: rect.right, width: rect.width };
      };
      return {
        workspace: bounds(".workspace-v2"),
        reader: bounds(".workspace-v2-reader"),
        stage: bounds(".workspace-v2-document-stage"),
        surface: bounds(".workspace-v2-a4-zoom-surface"),
        pdf: bounds(".workspace-v2-a4-live-layer"),
        zoom: Number(getComputedStyle(document.querySelector(".workspace-v2-a4-document")).getPropertyValue("--workspace-a4-zoom"))
      };
    });
    expect(Math.abs(geometry.pdf.left - geometry.stage.left)).toBeLessThan(1.5);
    expect(Math.abs(geometry.stage.right - geometry.pdf.right)).toBeLessThan(1.5);
    expect(Math.abs(geometry.pdf.width - geometry.stage.width)).toBeLessThan(1.5);
    expect(Math.abs(geometry.pdf.left - geometry.workspace.left)).toBeLessThan(1.5);
    expect(Math.abs(geometry.workspace.right - geometry.pdf.right)).toBeLessThan(1.5);
  }
});

async function mockAuthenticatedWorkspace(page) {
  await page.route("**/api/v1/**", async (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname === "/api/v1/auth/session") {
      await route.fulfill({
        contentType: "application/json",
        body: JSON.stringify({ user: { id: "pinch-student", email: "pinch@example.test", full_name: "Pinch Student", preferred_language: "en", status: "active", is_email_verified: true, roles: ["student"], date_joined: "2026-01-01T00:00:00Z" } })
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
    await route.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ error: { code: "not_found", message: "Not used by pinch tests" } }) });
  });
}

async function openWorkspace(page, viewport) {
  await page.setViewportSize(viewport);
  // A fresh navigation rather than reload(): reloading a service-worker
  // controlled page truncates mocked API responses on WebKit.
  if (page.url().includes(ROUTE.slice(1))) await page.goto("about:blank");
  await openNormalReader(page, ROUTE);
  await expect(page.locator(".workspace-v2-a4-canvas.is-visible").first()).toBeVisible({ timeout: 20_000 });
  await expect.poll(async () => page.locator(".workspace-v2-a4-canvas.is-visible").first().evaluate((canvas) => canvas.width > 0 && canvas.height > 0)).toBe(true);
}

async function dispatchPointer(stage, type, pointerId, x, y, pointerType = "touch", size = 9) {
  await stage.dispatchEvent(type, {
    pointerId,
    pointerType,
    isPrimary: pointerId === 11,
    clientX: x,
    clientY: y,
    button: 0,
    buttons: type === "pointerup" ? 0 : 1,
    pressure: type === "pointerup" ? 0 : 0.5,
    width: size,
    height: size,
    bubbles: true,
    cancelable: true
  });
}

async function dispatchTouch(stage, type, pointerId, x, y) {
  await dispatchPointer(stage, type, pointerId, x, y, "touch", 9);
}

test.describe("iPad gesture interruption", () => {
  test.use({ hasTouch: true, isMobile: true, userAgent: devices["iPad Pro 11"].userAgent });

  test("a second pinch takes over a moving zoom and the remaining finger pans without drift", async ({ page }) => {
    await mockAuthenticatedWorkspace(page);
    await openWorkspace(page, { width: 834, height: 1194 });
    await page.locator('[data-pdf-page="12"]').scrollIntoViewIfNeeded();
    await waitForStableDocumentGeometry(page);

    const result = await page.locator(".workspace-v2-document-stage").evaluate(async (stage) => {
      const pdfPage = stage.querySelector('[data-pdf-page="12"]');
      const root = stage.querySelector(".workspace-v2-a4-live-layer");
      const bounds = stage.getBoundingClientRect();
      const x = bounds.left + stage.clientWidth / 2;
      const y = bounds.top + 380;
      stage.scrollTop += pdfPage.getBoundingClientRect().top + pdfPage.offsetHeight * .38 - y;
      const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
      const pose = () => {
        const rect = pdfPage.getBoundingClientRect();
        return { top: rect.top + rect.height * .38, width: rect.width };
      };
      const touch = (type, id, dx, dy = 0) => stage.dispatchEvent(new PointerEvent(type, {
        pointerId: id, pointerType: "touch", isPrimary: id === 11, clientX: x + dx, clientY: y + dy,
        bubbles: true, cancelable: true, buttons: type === "pointerup" ? 0 : 1
      }));
      touch("pointerdown", 11, -10);
      touch("pointerdown", 12, 10);
      touch("pointermove", 11, -360);
      touch("pointermove", 12, 360);
      await frame();
      await frame();
      touch("pointerup", 11, -360);
      touch("pointerup", 12, 360);
      await frame();
      await frame();
      const settling = root.classList.contains("is-zoom-settling");
      const beforeReverse = pose();
      touch("pointerdown", 11, -110);
      touch("pointerdown", 12, 110);
      const atReverse = pose();
      touch("pointermove", 11, -55);
      touch("pointermove", 12, 55);
      await frame();
      await frame();
      const beforeHandoff = pose();
      touch("pointerup", 11, -55);
      const atHandoff = pose();
      await frame();
      await frame();
      const held = pose();
      touch("pointermove", 12, 55, -85);
      await frame();
      const dragged = pose();
      touch("pointerup", 12, 55, -85);
      return { settling, beforeReverse, atReverse, beforeHandoff, atHandoff, held, dragged };
    });
    expect(result.settling).toBe(true);
    expect(Math.abs(result.atReverse.width - result.beforeReverse.width)).toBeLessThan(2);
    expect(Math.abs(result.atReverse.top - result.beforeReverse.top)).toBeLessThan(2);
    expect(result.beforeHandoff.width).toBeLessThan(result.atReverse.width * .92);
    expect(Math.abs(result.atHandoff.top - result.beforeHandoff.top)).toBeLessThan(3);
    expect(Math.abs(result.atHandoff.width - result.beforeHandoff.width)).toBeLessThan(2);
    expect(Math.abs(result.held.top - result.atHandoff.top)).toBeLessThan(1);
    expect(Math.abs(result.held.width - result.atHandoff.width)).toBeLessThan(1);
    expect(Math.abs(result.dragged.top - result.held.top + 85)).toBeLessThan(3);
    await expect(page.locator(".workspace-v2-a4-live-layer")).not.toHaveClass(/is-live-pinching|is-zoom-settling/);
  });

  test("a fast pinch release does not coast or turn a small remaining-finger movement into scrolling", async ({ page }) => {
    await mockAuthenticatedWorkspace(page);
    await openWorkspace(page, { width: 834, height: 1194 });
    await page.locator('[data-pdf-page="12"]').scrollIntoViewIfNeeded();
    await waitForStableDocumentGeometry(page);

    const result = await page.locator(".workspace-v2-document-stage").evaluate(async (stage) => {
      const pdfPage = stage.querySelector('[data-pdf-page="12"]');
      const root = stage.querySelector(".workspace-v2-a4-live-layer");
      const bounds = stage.getBoundingClientRect();
      const x = bounds.left + stage.clientWidth / 2;
      const y = bounds.top + 380;
      stage.scrollTop += pdfPage.getBoundingClientRect().top + pdfPage.offsetHeight * .38 - y;
      const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
      const pose = () => {
        const rect = pdfPage.getBoundingClientRect();
        return { top: rect.top + rect.height * .38, width: rect.width, scrollTop: stage.scrollTop };
      };
      const touch = (type, id, dx, dy = 0) => stage.dispatchEvent(new PointerEvent(type, {
        pointerId: id, pointerType: "touch", isPrimary: id === 11, clientX: x + dx, clientY: y + dy,
        bubbles: true, cancelable: true, buttons: type === "pointerup" ? 0 : 1
      }));
      let momentum = 0;
      root.addEventListener("workspace:scrollmomentumstart", () => momentum++);
      const initial = pose();
      touch("pointerdown", 11, -80);
      touch("pointerdown", 12, 80);
      touch("pointermove", 11, -120, -20);
      touch("pointermove", 12, 120, -20);
      await frame();
      await frame();
      touch("pointermove", 11, -150, -60);
      touch("pointermove", 12, 150, -60);
      await frame();
      await frame();
      const before = pose();
      touch("pointerup", 11, -150, -60);
      const released = pose();
      touch("pointermove", 12, 151, -63);
      await frame();
      touch("pointerup", 12, 151, -63);
      let maxScrollDrift = 0;
      let maxVisualDrift = 0;
      let maxWidthDrift = 0;
      const deadline = performance.now() + 600;
      do {
        await frame();
        const current = pose();
        maxScrollDrift = Math.max(maxScrollDrift, Math.abs(current.scrollTop - released.scrollTop));
        maxVisualDrift = Math.max(maxVisualDrift, Math.abs(current.top - released.top));
        maxWidthDrift = Math.max(maxWidthDrift, Math.abs(current.width - released.width));
      } while (performance.now() < deadline);
      return { initial, before, released, momentum, maxScrollDrift, maxVisualDrift, maxWidthDrift };
    });
    expect(result.before.width).toBeGreaterThan(result.initial.width * 1.15);
    expect(Math.abs(result.released.top - result.before.top)).toBeLessThan(3);
    expect(result.momentum).toBe(0);
    expect(result.maxScrollDrift).toBeLessThan(3);
    expect(result.maxVisualDrift).toBeLessThan(3);
    expect(result.maxWidthDrift).toBeLessThan(3);
    await expect(page.locator(".workspace-v2-a4-live-layer")).not.toHaveClass(/is-live-pinching|is-zoom-settling/);
  });

  test("reversing animated zoom keeps the current visual scale and focal position", async ({ page }) => {
    await mockAuthenticatedWorkspace(page);
    await openWorkspace(page, { width: 1194, height: 834 });
    await page.locator('[data-pdf-page="12"]').scrollIntoViewIfNeeded();
    await waitForStableDocumentGeometry(page);

    const result = await page.locator(".workspace-v2-document-stage").evaluate(async (stage) => {
      const pdfPage = stage.querySelector('[data-pdf-page="12"]');
      const anchorY = stage.getBoundingClientRect().top + 180;
      stage.scrollTop += pdfPage.getBoundingClientRect().top + pdfPage.offsetHeight * .34 - anchorY;
      const pose = () => {
        const rect = pdfPage.getBoundingClientRect();
        return { width: rect.width, anchor: rect.top + rect.height * .34 };
      };
      const zoom = (key) => stage.dispatchEvent(new KeyboardEvent("keydown", { key, ctrlKey: true, bubbles: true, cancelable: true }));
      const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
      const before = pose();
      zoom("=");
      const started = pose();
      for (let count = 0; count < 8 && pose().width < before.width + 3; count += 1) await frame();
      const inFlight = pose();
      zoom("-");
      const reversed = pose();
      return { before, started, inFlight, reversed };
    });
    expect(Math.abs(result.started.width - result.before.width)).toBeLessThan(2);
    expect(result.inFlight.width).toBeGreaterThan(result.before.width + 3);
    expect(result.inFlight.width).toBeLessThan(result.before.width * 1.23);
    expect(Math.abs(result.reversed.width - result.inFlight.width)).toBeLessThan(2);
    expect(Math.abs(result.reversed.anchor - result.inFlight.anchor)).toBeLessThan(3);
    await expect(page.locator(".workspace-v2-a4-live-layer")).not.toHaveClass(/is-zoom-settling/);
    await expect(page.locator('[data-pdf-page="12"]')).toBeInViewport();
  });

  test("zoom takes over an in-flight page center from the displayed position", async ({ page }) => {
    await mockAuthenticatedWorkspace(page);
    await openWorkspace(page, { width: 1194, height: 834 });
    await page.locator('[data-pdf-page="12"]').scrollIntoViewIfNeeded();
    await expect(page.locator(".workspace-v2-page-number strong")).toHaveText("12");
    await page.locator(".workspace-v2-page-number").click();
    const result = await page.locator(".workspace-v2-document-stage").evaluate(async (stage) => {
      const next = document.querySelector('#workspace-page-navigator button[aria-label="Next page"]');
      const initial = stage.scrollTop;
      const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
      next.click();
      const afterClick = stage.scrollTop;
      for (let count = 0; count < 8 && stage.scrollTop <= initial + 5; count += 1) await frame();
      const coasting = stage.scrollTop;
      const pdfPage = stage.querySelector('[data-pdf-page="12"]');
      const before = pdfPage.getBoundingClientRect();
      stage.dispatchEvent(new KeyboardEvent("keydown", { key: "=", ctrlKey: true, bubbles: true, cancelable: true }));
      const after = pdfPage.getBoundingClientRect();
      return {
        initial, afterClick, coasting,
        shift: after.top - before.top,
        scale: after.width / before.width
      };
    });
    expect(Math.abs(result.afterClick - result.initial)).toBeLessThan(1);
    expect(result.coasting).toBeGreaterThan(result.initial + 5);
    expect(Math.abs(result.shift)).toBeLessThan(3);
    expect(result.scale).toBeCloseTo(1, 2);
    await expect(page.locator(".workspace-v2-a4-live-layer")).not.toHaveClass(/is-zoom-settling/);
  });

  test("rapid pinch in, pinch out and drag preserve the reading position", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await mockAuthenticatedWorkspace(page);
    await openWorkspace(page, { width: 834, height: 1194 });
    await page.locator('[data-pdf-page="12"]').scrollIntoViewIfNeeded();
    await waitForStableDocumentGeometry(page);

    const result = await page.locator(".workspace-v2-document-stage").evaluate(async (stage) => {
      const pdfPage = stage.querySelector('[data-pdf-page="12"]');
      const documentElement = pdfPage.closest(".workspace-v2-a4-document");
      const bounds = stage.getBoundingClientRect();
      const x = bounds.left + stage.clientWidth / 2;
      const y = bounds.top + 220;
      stage.scrollTop += pdfPage.getBoundingClientRect().top + 300 - y;
      const zoom = () => Number(documentElement.style.getPropertyValue("--workspace-a4-zoom"));
      const initialZoom = zoom();
      const initialTop = stage.scrollTop;
      const touch = (type, id, dx, dy = 0) => stage.dispatchEvent(new PointerEvent(type, {
        pointerId: id,
        pointerType: "touch",
        isPrimary: id === 11,
        clientX: x + dx,
        clientY: y + dy,
        bubbles: true,
        cancelable: true,
        buttons: type === "pointerup" ? 0 : 1
      }));

      // Keep all releases and new contacts in one task to expose stale
      // geometry even when React has a render queued for the previous pinch.
      touch("pointerdown", 11, -50);
      touch("pointerdown", 12, 50);
      touch("pointermove", 11, -85);
      touch("pointermove", 12, 85);
      touch("pointerup", 11, -85);
      const zoomIn = zoom();
      touch("pointerup", 12, 85);
      touch("pointerdown", 11, -85);
      touch("pointerdown", 12, 85);
      touch("pointermove", 11, -50);
      touch("pointermove", 12, 50);
      touch("pointerup", 12, 50);
      touch("pointermove", 11, -50, -85);
      touch("pointerup", 11, -50, -85);
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      return { initialZoom, zoomIn, finalZoom: zoom(), delta: stage.scrollTop - initialTop };
    });
    expect(result.zoomIn).toBeGreaterThan(result.initialZoom * 1.2);
    expect(result.finalZoom).toBeCloseTo(result.initialZoom, 2);
    expect(result.delta).toBeGreaterThan(78);
    expect(result.delta).toBeLessThan(92);
    await expect(page.locator('[data-pdf-page="12"]')).toBeInViewport();
  });

  test("a new drag takes over momentum despite cancellation from an old pointer", async ({ page }) => {
    await mockAuthenticatedWorkspace(page);
    await openWorkspace(page, { width: 1194, height: 834 });
    await page.locator('[data-pdf-page="12"]').scrollIntoViewIfNeeded();
    await waitForStableDocumentGeometry(page);

    const result = await page.locator(".workspace-v2-document-stage").evaluate(async (stage) => {
      const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
      const bounds = stage.getBoundingClientRect();
      const x = bounds.left + stage.clientWidth / 2;
      const y = bounds.top + 300;
      const root = stage.querySelector(".workspace-v2-a4-live-layer");
      let momentumStarts = 0;
      let momentumEnds = 0;
      root.addEventListener("workspace:scrollmomentumstart", () => momentumStarts++);
      root.addEventListener("workspace:scrollmomentumend", () => momentumEnds++);
      const touch = (type, id, dy, time) => {
        const event = new PointerEvent(type, {
          pointerId: id,
          pointerType: "touch",
          isPrimary: true,
          clientX: x,
          clientY: y + dy,
          bubbles: true,
          cancelable: true,
          buttons: type === "pointerup" || type === "pointercancel" ? 0 : 1
        });
        Object.defineProperty(event, "timeStamp", { value: time });
        stage.dispatchEvent(event);
      };
      const start = performance.now();
      touch("pointerdown", 11, 0, start);
      touch("pointermove", 11, -45, start + 16);
      touch("pointermove", 11, -115, start + 32);
      touch("pointerup", 11, -115, start + 33);
      const released = stage.scrollTop;
      await frame();
      await frame();
      const coasting = stage.scrollTop;
      touch("pointerdown", 12, 0, start + 48);
      const takeover = stage.scrollTop;
      touch("pointercancel", 11, -115, start + 49);
      await frame();
      const held = stage.scrollTop;
      touch("pointermove", 12, 120, start + 72);
      await frame();
      const dragged = stage.scrollTop;
      touch("pointerup", 12, 120, start + 180);
      return { momentumStarts, momentumEnds, coast: coasting - released, drift: held - takeover, drag: dragged - takeover };
    });

    expect(result.momentumStarts).toBe(1);
    expect(result.momentumEnds).toBe(1);
    expect(result.coast).toBeGreaterThan(0);
    expect(Math.abs(result.drift)).toBeLessThan(2);
    expect(result.drag).toBeLessThan(-110);
    expect(result.drag).toBeGreaterThan(-130);
  });
});

async function drawPointerPath(stage, pointerId, points, pointerType = "pen") {
  await dispatchPointer(stage, "pointerdown", pointerId, points[0].x, points[0].y, pointerType, pointerType === "pen" ? 2 : 9);
  for (let index = 1; index < points.length; index += 1) {
    await dispatchPointer(stage, "pointermove", pointerId, points[index].x, points[index].y, pointerType, pointerType === "pen" ? 2 : 9);
  }
  await dispatchPointer(stage, "pointerup", pointerId, points.at(-1).x, points.at(-1).y, pointerType, pointerType === "pen" ? 2 : 9);
}

async function readerScale(page) {
  return page.locator(".workspace-v2-a4-document").evaluate((documentNode) => Number(getComputedStyle(documentNode).getPropertyValue("--workspace-a4-zoom")));
}

async function documentPoint(page, xRatio, yRatio) {
  return page.locator(".workspace-v2-a4-document").evaluate((documentNode, ratios) => {
    const bounds = documentNode.getBoundingClientRect();
    return {
      x: bounds.left + bounds.width * ratios.x,
      y: bounds.top + bounds.height * ratios.y,
      width: bounds.width,
      height: bounds.height
    };
  }, { x: xRatio, y: yRatio });
}

async function anchoredClientPoint(page, anchor) {
  return page.locator(".workspace-v2-a4-document").evaluate((documentNode, fixedAnchor) => {
    const bounds = documentNode.getBoundingClientRect();
    const visualScale = bounds.width / fixedAnchor.intrinsicWidth;
    return {
      x: bounds.left + fixedAnchor.x * visualScale,
      y: bounds.top + fixedAnchor.y * visualScale
    };
  }, anchor);
}


/** After a pinch commits, page boxes reflow but the fixed gaps do not scale.
 * Check the student's real physical page position instead of scaling the
 * entire continuous document height as though all gaps were ink. */
async function physicalPageAnchor(page, point) {
  return page.evaluate(({x,y}) => {
    const pages = [...document.querySelectorAll(".workspace-v2-a4-page[data-workspace-page]")];
    const nearest = pages.reduce((best, node) => {
      const r = node.getBoundingClientRect();
      const d = y < r.top ? r.top - y : y > r.bottom ? y - r.bottom : 0;
      return !best || d < best.distance ? {node, r, distance:d} : best;
    }, null);
    if (!nearest) throw new Error("No PDF pages mounted for pinch");
    const {r,node} = nearest;
    const ny = Math.max(0, Math.min(1, (y-r.top)/r.height));
    return {key:node.dataset.workspacePage,x:(x-r.left)/r.width,y:ny,gapOffsetY:y-(r.top+r.height*ny)};
  },point);
}
async function anchoredPhysicalPagePoint(page, anchor) {
  return page.evaluate(({key,x,y,gapOffsetY}) => {
    const node=[...document.querySelectorAll(".workspace-v2-a4-page[data-workspace-page]")].find(el=>el.dataset.workspacePage===key);
    if(!node)throw new Error("Pinch anchor page disappeared");
    const r=node.getBoundingClientRect();
    return {x:r.left+r.width*x,y:r.top+r.height*y+gapOffsetY};
  },anchor);
}

async function expectHorizontalFocalOrPhysicalEdge(page, actualX, targetX, live = false) {
  if (Math.abs(actualX - targetX) < 1.25) return;
  const geometry = await page.evaluate(() => {
    const viewport = document.querySelector(".workspace-v2-document-stage").getBoundingClientRect();
    const pdf = document.querySelector(".workspace-v2-a4-live-layer").getBoundingClientRect();
    return {
      // Positive means a real uncovered strip; negative means the PDF
      // correctly overflows the corresponding physical viewport edge.
      leftGap: pdf.left - viewport.left,
      rightGap: viewport.right - pdf.right,
      centerError: Math.abs((pdf.left + pdf.right) / 2 - (viewport.left + viewport.right) / 2),
      fits: pdf.width <= viewport.width + 0.5,
      viewportWidth: viewport.width,
      pdfWidth: pdf.width,
      transform: document.querySelector(".workspace-v2-a4-live-layer").style.transform,
      classes: document.querySelector(".workspace-v2-a4-live-layer").className
    };
  });
  const tolerance = live ? 29 : 1.5;
  const diagnostic = JSON.stringify({ actualX, targetX, live, ...geometry });
  if (geometry.fits) expect(geometry.centerError, diagnostic).toBeLessThan(tolerance);
  else expect(Math.max(geometry.leftGap, geometry.rightGap), diagnostic).toBeLessThan(tolerance);
}

/**
 * The workspace guarantees focal-exact vertical tracking only while zooming in.
 * Zooming out, `renderLivePinchTransform` deliberately constrains Y against the
 * document edges -- "Y remains focal-exact while zooming in and is constrained
 * only while zooming out or two-finger panning" -- so a gesture that reaches an
 * edge legitimately lands away from its focal point, by the clamped overflow
 * less whatever the rubber band gives back.
 *
 * What must still hold there is the constraint itself: the document never pulls
 * away from an edge far enough to open empty space beyond the reveal allowance,
 * plus the elastic limit while the gesture is still live. This mirrors
 * expectHorizontalFocalOrPhysicalEdge, which already concedes exactly this for
 * X. Both allowances come from WORKSPACE_GESTURE rather than being restated
 * here, so the test cannot drift away from the contract it is checking.
 */
async function expectVerticalFocalOrConstrainedEdge(page, actualY, targetY, live = false) {
  if (Math.abs(actualY - targetY) < (live ? 1.5 : 1.25)) return;
  const geometry = await page.evaluate(() => {
    // constrainPinchTranslation measures the stage's client box against the
    // live layer, so assert against those same two boxes.
    const stage = document.querySelector(".workspace-v2-document-stage");
    const viewportTop = stage.getBoundingClientRect().top;
    const viewportHeight = stage.clientHeight;
    const pdf = document.querySelector(".workspace-v2-a4-live-layer").getBoundingClientRect();
    return {
      topGap: pdf.top - viewportTop,
      bottomGap: viewportTop + viewportHeight - pdf.bottom,
      centerError: Math.abs((pdf.top + pdf.bottom) / 2 - (viewportTop + viewportHeight / 2)),
      fits: pdf.height <= viewportHeight + 0.5,
      reservedToolbarInset: Number.parseFloat(getComputedStyle(stage).paddingTop) || 0
    };
  });
  const slack = WORKSPACE_GESTURE.verticalEdgeReveal + (live ? WORKSPACE_GESTURE.pinchElasticLimit : 0);
  // visibleContentStartBounds pins a document shorter than the stage to the
  // centre and lets a taller one rest against either edge. Either way the empty
  // margin a gesture may open is bounded. A negative gap is content correctly
  // overflowing the stage, which is not what this guards against.
  if (geometry.fits) {
    expect(geometry.centerError).toBeLessThanOrEqual(slack);
    return;
  }
  // The stage reserves its toolbar clearance in padding. This is not an
  // illegal empty PDF edge; only any gap beyond that reserved inset is.
  expect(geometry.topGap - geometry.reservedToolbarInset).toBeLessThanOrEqual(slack);
  expect(geometry.bottomGap).toBeLessThanOrEqual(slack);
}

/**
 * A focal-point assertion is only meaningful once the document has stopped
 * resizing: pages adopt their real aspect ratio as they render, which changes
 * the document height under the gesture.
 */
async function waitForStableDocumentGeometry(page) {
  await expect.poll(async () => page.evaluate(async () => {
    const measure = () => document.querySelector(".workspace-v2-a4-document").getBoundingClientRect().height;
    const first = measure();
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    return Math.abs(measure() - first) < 0.5;
  }), { timeout: 20_000 }).toBe(true);
}

async function exactPinch(page, { xRatio, yRatio, targetScale, moveX = 0, moveY = 0 }) {
  const stage = page.locator(".workspace-v2-document-stage");
  const initialScale = await readerScale(page);
  const initialPoint = await documentPoint(page, xRatio, yRatio);
  const physicalAnchor = await physicalPageAnchor(page, initialPoint);
  const documentBounds = await page.locator(".workspace-v2-a4-document").boundingBox();
  const anchor = {
    x: (initialPoint.x - documentBounds.x) / initialScale,
    y: (initialPoint.y - documentBounds.y) / initialScale,
    intrinsicWidth: documentBounds.width / initialScale
  };
  const initialHalfSpan = 34;
  const targetHalfSpan = initialHalfSpan * Math.pow(targetScale / initialScale, 1 / WORKSPACE_ZOOM.pinchSensitivity);
  const targetFocal = { x: initialPoint.x + moveX, y: initialPoint.y + moveY };

  await dispatchTouch(stage, "pointerdown", 11, initialPoint.x - initialHalfSpan, initialPoint.y);
  await dispatchTouch(stage, "pointerdown", 12, initialPoint.x + initialHalfSpan, initialPoint.y);
  await dispatchTouch(stage, "pointermove", 11, targetFocal.x - targetHalfSpan, targetFocal.y);
  await dispatchTouch(stage, "pointermove", 12, targetFocal.x + targetHalfSpan, targetFocal.y);
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));

  const livePoint = await anchoredClientPoint(page, anchor);
  const liveZoomRatio = await page.locator(".workspace-v2-a4-live-layer").evaluate((node) => {
    const transform = new DOMMatrixReadOnly(getComputedStyle(node).transform);
    return Math.hypot(transform.a, transform.b);
  });
  expect(Math.abs(liveZoomRatio * initialScale - targetScale)).toBeLessThan(.002);
  await expectHorizontalFocalOrPhysicalEdge(page, livePoint.x, targetFocal.x, true);
  // The production branch turns on this exact comparison: zooming in keeps Y
  // focal-exact, zooming out hands Y to the edge constraint.
  if (targetScale > initialScale) expect(Math.abs(livePoint.y - targetFocal.y)).toBeLessThan(1.5);
  else await expectVerticalFocalOrConstrainedEdge(page, livePoint.y, targetFocal.y, true);

  await dispatchTouch(stage, "pointerup", 11, targetFocal.x - targetHalfSpan, targetFocal.y);
  await dispatchTouch(stage, "pointerup", 12, targetFocal.x + targetHalfSpan, targetFocal.y);
  await expect(page.locator(".workspace-v2-a4-live-layer")).not.toHaveClass(/is-live-pinching|is-zoom-settling|is-springing-back/);

  const committedScale = await readerScale(page);
  expect(Math.abs(committedScale - targetScale)).toBeLessThan(.002);
  const committedPoint = await anchoredPhysicalPagePoint(page, physicalAnchor);
  await expectHorizontalFocalOrPhysicalEdge(page, committedPoint.x, targetFocal.x);
  // The spring has released by now, so a constrained gesture must have settled
  // onto the legal bound itself rather than anywhere inside the elastic band.
  if (targetScale > initialScale) {
    const drift = Math.abs(committedPoint.y - targetFocal.y);
    // At the physical start of a PDF, negative scrollTop is impossible.
    // Only a constrained top edge may stop short of the gesture's Y target.
    const atPhysicalTop = await stage.evaluate((node) => node.scrollTop <= 1);
    if (atPhysicalTop && drift >= 1.25) await expectVerticalFocalOrConstrainedEdge(page, committedPoint.y, targetFocal.y);
    else expect(drift).toBeLessThan(1.25);
  } else await expectVerticalFocalOrConstrainedEdge(page, committedPoint.y, targetFocal.y);

  await page.waitForTimeout(250);
  const settledScale = await readerScale(page);
  const settledPoint = await anchoredPhysicalPagePoint(page, physicalAnchor);
  expect(settledScale).toBe(committedScale);
  expect(Math.abs(settledPoint.x - committedPoint.x)).toBeLessThan(0.25);
  expect(Math.abs(settledPoint.y - committedPoint.y)).toBeLessThan(0.25);
}

test("continuous pinch preserves nine focal locations until a physical horizontal edge @chromium-only", async ({ page }) => {
  test.setTimeout(180_000);
  await mockAuthenticatedWorkspace(page);
  const locations = [
    [0.08, 0.03], [0.5, 0.03], [0.92, 0.03],
    [0.08, 0.075], [0.5, 0.075], [0.92, 0.075],
    [0.08, 0.12], [0.5, 0.12], [0.92, 0.12]
  ];
  for (const [pageXRatio, pageYRatio] of locations) {
    await openWorkspace(page, { width: 1194, height: 834 });
    const targetScale = Math.min(4.873, await readerScale(page) * 1.22);
    const { xRatio, yRatio } = await page.locator(".workspace-v2-a4-page").first().evaluate((pageNode, ratios) => {
      const pageBounds = pageNode.getBoundingClientRect();
      const documentBounds = pageNode.closest(".workspace-v2-a4-document").getBoundingClientRect();
      return {
        xRatio: (pageBounds.left + pageBounds.width * ratios.x - documentBounds.left) / documentBounds.width,
        yRatio: (pageBounds.top + pageBounds.height * ratios.y - documentBounds.top) / documentBounds.height
      };
    }, { x: pageXRatio, y: pageYRatio });
    await test.step(`focal location ${pageXRatio}, ${pageYRatio}; target scale ${targetScale}`, async () => {
      await exactPinch(page, { xRatio, yRatio, targetScale, moveX: 28, moveY: 19 });
    });
  }
});

test("continuous pinch preserves a focal point between pages", async ({ page }) => {
  test.setTimeout(60_000);
  await mockAuthenticatedWorkspace(page);
  await openWorkspace(page, { width: 834, height: 1194 });
  const [first, second] = await page.locator(".workspace-v2-a4-page").evaluateAll((pages) => pages.slice(0, 2).map((node) => {
    const bounds = node.getBoundingClientRect();
    return { top: bounds.top, bottom: bounds.bottom };
  }));
  const documentBounds = await page.locator(".workspace-v2-a4-document").boundingBox();
  const gapY = (first.bottom + second.top) / 2;
  await exactPinch(page, {
    xRatio: 0.5,
    yRatio: (gapY - documentBounds.y) / documentBounds.height,
    targetScale: 1.836,
    moveX: -31,
    moveY: 24
  });
});

test("last-page zoom-out reconciles from post-layout scroll without jumping", async ({ page }) => {
  test.setTimeout(60_000);
  await mockAuthenticatedWorkspace(page);
  await openWorkspace(page, { width: 834, height: 1194 });
  const stage = page.locator(".workspace-v2-document-stage");
  // Put the last page's 4% mark at 18% of the stage. Applied twice, and that is
  // the point: pages render lazily, so the first pass is what brings the last
  // page into the render window at all, and it necessarily measures a document
  // whose last page has not adopted its rendered aspect ratio yet. Re-applying
  // it once the geometry has settled is what makes the starting position a
  // property of the final layout instead of a race against it -- and whether
  // the zoom-out below reaches the bottom constraint depends on exactly that.
  const scrollLastPageIntoPosition = async () => {
    // Start from an actually visible last page before positioning its 4% line.
    // Native scrolling handles offscreen content-visibility placeholders.
    await page.locator(".workspace-v2-a4-page[data-pdf-page]").last().scrollIntoViewIfNeeded();
    await stage.evaluate((node) => {
      const lastPage = [...document.querySelectorAll(".workspace-v2-a4-page[data-pdf-page]")].at(-1);
      const viewport = node.getBoundingClientRect();
      const pageBounds = lastPage.getBoundingClientRect();
      const anchorClientY = pageBounds.top + pageBounds.height * 0.04;
      const targetClientY = viewport.top + viewport.height * 0.18;
      node.scrollTop += anchorClientY - targetClientY;
    });
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  };

  await scrollLastPageIntoPosition();
  // Test geometry, not PDF.js bitmap completion, which is lazy off-screen.
  await expect(page.locator(".workspace-v2-a4-page[data-pdf-page]").last()).toBeInViewport({ ratio: 0.01 });
  await waitForStableDocumentGeometry(page);

  await scrollLastPageIntoPosition();
  await waitForStableDocumentGeometry(page);

  const ratios = await page.locator(".workspace-v2-a4-page[data-pdf-page]").last().evaluate((lastPage) => {
    const pageBounds = lastPage.getBoundingClientRect();
    const documentBounds = lastPage.closest(".workspace-v2-a4-document").getBoundingClientRect();
    return {
      xRatio: (pageBounds.left + pageBounds.width * 0.5 - documentBounds.left) / documentBounds.width,
      yRatio: (pageBounds.top + pageBounds.height * 0.04 - documentBounds.top) / documentBounds.height
    };
  });

  await exactPinch(page, { ...ratios, targetScale: 1.836, moveX: 18, moveY: 12 });
  await exactPinch(page, { ...ratios, targetScale: 1.55, moveX: -11, moveY: -9 });
  await exactPinch(page, { ...ratios, targetScale: 2.123, moveX: 9, moveY: 7 });
  await exactPinch(page, { ...ratios, targetScale: 1.55, moveX: -7, moveY: -5 });
  await expect(page.locator(".workspace-v2-a4-page[data-pdf-page]").last()).toBeInViewport({ ratio: 0.1 });
});

test("high zoom preserves the fractional pinch target through settlement", async ({ page }) => {
  test.setTimeout(60_000);
  await mockAuthenticatedWorkspace(page);
  await openWorkspace(page, { width: 1280, height: 800 });
  const ratios = await page.locator(".workspace-v2-a4-page").first().evaluate((pageNode) => {
    const pageBounds = pageNode.getBoundingClientRect();
    const documentBounds = pageNode.closest(".workspace-v2-a4-document").getBoundingClientRect();
    return {
      xRatio: (pageBounds.left + pageBounds.width * 0.5 - documentBounds.left) / documentBounds.width,
      yRatio: (pageBounds.top + pageBounds.height * 0.5 - documentBounds.top) / documentBounds.height
    };
  });
  await exactPinch(page, { ...ratios, targetScale: 2.478, moveX: 41, moveY: -26 });
  await exactPinch(page, { ...ratios, targetScale: 4.873, moveX: -37, moveY: 29 });
});

test("reader navigation reaches horizontal edges and keeps page one below the toolbar", async ({ page }) => {
  test.setTimeout(60_000);
  await mockAuthenticatedWorkspace(page);
  await openWorkspace(page, { width: 1280, height: 800 });
  await exactPinch(page, { xRatio: 0.5, yRatio: 0.05, targetScale: 2.478 });
  const stage = page.locator(".workspace-v2-document-stage");
  await stage.evaluate((node) => { node.scrollLeft = 0; });
  await stage.dispatchEvent("wheel", { deltaX: -100_000, deltaY: -100_000, bubbles: true, cancelable: true });
  await expect.poll(() => stage.evaluate(node => node.scrollTop)).toBeLessThanOrEqual(1);
  const leading = await page.evaluate(() => {
    const stage = document.querySelector(".workspace-v2-document-stage");
    const viewport = stage.getBoundingClientRect();
    const pdf = document.querySelector(".workspace-v2-a4-live-layer").getBoundingClientRect();
    const toolbar = document.querySelector(".workspace-v2-toolbar").getBoundingClientRect();
    return { left: pdf.left - viewport.left, top: pdf.top, toolbarBottom: toolbar.bottom, scrollTop: stage.scrollTop };
  });
  expect(Math.abs(leading.left)).toBeLessThan(1.5);
  expect(leading.scrollTop).toBeLessThanOrEqual(1);
  expect(leading.top).toBeGreaterThanOrEqual(leading.toolbarBottom);

  await stage.evaluate((node) => { node.scrollLeft = node.scrollWidth; });
  await stage.dispatchEvent("wheel", { deltaX: 100_000, deltaY: 100_000, bubbles: true, cancelable: true });
  await expect.poll(() => stage.evaluate(node => {
    const viewport = node.getBoundingClientRect();
    const pdf = node.querySelector(".workspace-v2-a4-live-layer").getBoundingClientRect();
    return Math.abs(viewport.bottom - pdf.bottom - 20);
  })).toBeLessThan(1.5);
  const trailing = await page.evaluate(() => {
    const viewport = document.querySelector(".workspace-v2-document-stage").getBoundingClientRect();
    const pdf = document.querySelector(".workspace-v2-a4-live-layer").getBoundingClientRect();
    return { right: viewport.right - pdf.right, bottom: viewport.bottom - pdf.bottom };
  });
  expect(Math.abs(trailing.right)).toBeLessThan(1.5);
  expect(Math.abs(trailing.bottom - 20)).toBeLessThan(1.5);
});

test("diagonal one-finger pan preserves the complete 2D finger vector", async ({ page }) => {
  test.setTimeout(60_000);
  await mockAuthenticatedWorkspace(page);
  await openWorkspace(page, { width: 1280, height: 800 });
  await exactPinch(page, { xRatio: 0.5, yRatio: 0.08, targetScale: 2.478 });
  const stage = page.locator(".workspace-v2-document-stage");
  const wheelOrigin = await stage.evaluate(node => ({left: node.scrollLeft, top: node.scrollTop}));
  await stage.dispatchEvent("wheel", { deltaX: 360, deltaY: 520, bubbles: true, cancelable: true });
  // The wheel glide is asynchronous. Measure the next touch's 2D vector
  // after it reaches the requested position, not during a competing glide.
  await expect.poll(() => stage.evaluate(node => node.scrollTop)).toBeCloseTo(wheelOrigin.top + 520, 0);
  const viewport = await stage.boundingBox();
  const before = await stage.evaluate((node) => ({ left: node.scrollLeft, top: node.scrollTop }));
  const start = { x: viewport.x + viewport.width * 0.55, y: viewport.y + viewport.height * 0.5 };
  await dispatchTouch(stage, "pointerdown", 31, start.x, start.y);
  await dispatchTouch(stage, "pointermove", 31, start.x + 30, start.y + 53);
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(resolve)));
  const moved = await stage.evaluate((node) => ({ left: node.scrollLeft, top: node.scrollTop }));
  expect(Math.abs((before.left - moved.left) - 30)).toBeLessThan(1.5);
  expect(Math.abs((before.top - moved.top) - 53)).toBeLessThan(1.5);
  await dispatchTouch(stage, "pointerup", 31, start.x + 30, start.y + 53);
  await page.waitForTimeout(180);
  const afterMomentum = await stage.evaluate((node) => ({ left: node.scrollLeft, top: node.scrollTop }));
  expect(afterMomentum.left).toBeLessThanOrEqual(moved.left);
  expect(afterMomentum.top).toBeLessThanOrEqual(moved.top);
});

test("a horizontal one-finger drag pans a zoomed sheet without changing Y", async ({ page }) => {
  test.setTimeout(60_000);
  await mockAuthenticatedWorkspace(page);
  await openWorkspace(page, { width: 1280, height: 800 });
  await exactPinch(page, { xRatio: 0.5, yRatio: 0.08, targetScale: 2.478 });
  const stage = page.locator(".workspace-v2-document-stage");
  await stage.evaluate((node) => {
    node.scrollLeft = (node.scrollWidth - node.clientWidth) / 2;
    node.scrollTop = Math.min(520, node.scrollHeight - node.clientHeight);
  });
  const viewport = await stage.boundingBox();
  const before = await stage.evaluate((node) => ({ left: node.scrollLeft, top: node.scrollTop }));
  const start = { x: viewport.x + viewport.width * 0.55, y: viewport.y + viewport.height * 0.5 };
  await dispatchTouch(stage, "pointerdown", 32, start.x, start.y);
  await dispatchTouch(stage, "pointermove", 32, start.x + 96, start.y);
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(resolve)));
  const moved = await stage.evaluate((node) => ({ left: node.scrollLeft, top: node.scrollTop }));
  expect(Math.abs((before.left - moved.left) - 96)).toBeLessThan(1.5);
  expect(Math.abs(before.top - moved.top)).toBeLessThan(0.25);
  await dispatchTouch(stage, "pointerup", 32, start.x + 96, start.y);
  await page.waitForTimeout(180);
  const afterMomentum = await stage.evaluate((node) => ({ left: node.scrollLeft, top: node.scrollTop }));
  expect(Math.abs(before.top - afterMomentum.top)).toBeLessThan(0.25);
  expect(afterMomentum.left).not.toBe(before.left);
});

test("zoom-out rubber-bands and settles at the desktop 120% minimum", async ({ page }) => {
  test.setTimeout(60_000);
  await mockAuthenticatedWorkspace(page);
  await openWorkspace(page, { width: 1280, height: 800 });
  await exactPinch(page, { xRatio: 0.5, yRatio: 0.08, targetScale: 2.478 });
  const stage = page.locator(".workspace-v2-document-stage");
  const viewport = await stage.boundingBox();
  const center = { x: viewport.x + viewport.width / 2, y: viewport.y + viewport.height / 2 };
  const halfSpan = 80;
  const targetScale = 0.35;
  const targetHalfSpan = halfSpan * Math.pow(targetScale / 2.478, 1 / WORKSPACE_ZOOM.pinchSensitivity);
  const movedCenter = { x: center.x + 500, y: center.y + 400 };
  await dispatchTouch(stage, "pointerdown", 41, center.x - halfSpan, center.y);
  await dispatchTouch(stage, "pointerdown", 42, center.x + halfSpan, center.y);
  await dispatchTouch(stage, "pointermove", 41, movedCenter.x - targetHalfSpan, movedCenter.y);
  await dispatchTouch(stage, "pointermove", 42, movedCenter.x + targetHalfSpan, movedCenter.y);
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const live = await page.evaluate(() => {
    const viewportBounds = document.querySelector(".workspace-v2-document-stage").getBoundingClientRect();
    const pdf = document.querySelector(".workspace-v2-a4-live-layer").getBoundingClientRect();
    return {
      horizontalCenterError: Math.abs((pdf.left + pdf.right) / 2 - (viewportBounds.left + viewportBounds.right) / 2),
      leadingGap: pdf.top - viewportBounds.top
    };
  });
  expect(live.horizontalCenterError).toBeLessThan(29);
  expect(live.leadingGap).toBeLessThan(49);

  await dispatchTouch(stage, "pointerup", 41, movedCenter.x - targetHalfSpan, movedCenter.y);
  await dispatchTouch(stage, "pointerup", 42, movedCenter.x + targetHalfSpan, movedCenter.y);
  await expect(page.locator(".workspace-v2-a4-live-layer")).not.toHaveClass(/is-live-pinching|is-zoom-settling|is-springing-back/);
  const settled = await page.evaluate(() => {
    const viewportBounds = document.querySelector(".workspace-v2-document-stage").getBoundingClientRect();
    const pdf = document.querySelector(".workspace-v2-a4-live-layer").getBoundingClientRect();
    return {
      horizontalCenterError: Math.abs((pdf.left + pdf.right) / 2 - (viewportBounds.left + viewportBounds.right) / 2),
      leadingGap: pdf.top - viewportBounds.top
    };
  });
  expect(settled.horizontalCenterError).toBeLessThan(1.5);
  expect(settled.leadingGap).toBeLessThanOrEqual(20.5);
  const scale = await page.locator(".workspace-v2-a4-document").evaluate(
    (node) => Number(getComputedStyle(node).getPropertyValue("--workspace-a4-zoom"))
  );
  expect(scale).toBeCloseTo(1.2, 2);
});

test("single-finger scrolling and Apple Pencil with palm contact remain intact @chromium-only", async ({ page }) => {
  test.setTimeout(60_000);
  await mockAuthenticatedWorkspace(page);
  await openWorkspace(page, { width: 834, height: 1194 });
  const stage = page.locator(".workspace-v2-document-stage");
  const stageBounds = await stage.boundingBox();
  const startScrollTop = await stage.evaluate((node) => node.scrollTop);
  const x = stageBounds.x + stageBounds.width * 0.5;
  const y = stageBounds.y + stageBounds.height * 0.55;
  await dispatchTouch(stage, "pointerdown", 11, x, y);
  await dispatchTouch(stage, "pointermove", 11, x, y - 140);
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await dispatchTouch(stage, "pointerup", 11, x, y - 140);
  await expect.poll(async () => stage.evaluate((node) => node.scrollTop)).toBeGreaterThan(startScrollTop + 80);

  await openWorkspace(page, { width: 834, height: 1194 });
  await page.getByRole("button", { name: "Pen", exact: true }).click();
  const drawingStage = page.locator(".workspace-v2-document-stage");
  const pageBounds = await page.locator(".workspace-v2-a4-page").first().boundingBox();
  const penStart = { x: pageBounds.x + pageBounds.width * 0.35, y: pageBounds.y + pageBounds.height * 0.35 };
  const scaleBeforePen = await readerScale(page);
  await dispatchPointer(drawingStage, "pointerdown", 31, penStart.x, penStart.y, "pen", 2);
  await dispatchPointer(drawingStage, "pointerdown", 41, penStart.x + 12, penStart.y + 9, "touch", 44);
  await dispatchPointer(drawingStage, "pointermove", 31, penStart.x + 55, penStart.y + 36, "pen", 2);
  await dispatchPointer(drawingStage, "pointermove", 31, penStart.x + 105, penStart.y + 58, "pen", 2);
  await dispatchPointer(drawingStage, "pointerup", 31, penStart.x + 105, penStart.y + 58, "pen", 2);
  await dispatchPointer(drawingStage, "pointerup", 41, penStart.x + 12, penStart.y + 9, "touch", 44);
  await expect(page.locator('.workspace-v2-annotation-layer [data-annotation-id]')).toHaveCount(1);
  expect(await readerScale(page)).toBe(scaleBeforePen);
  await expect(page.locator(".workspace-v2-a4-live-layer")).not.toHaveClass(/is-live-pinching/);
});

test("Pen keeps fingers for navigation after the old drawing preference and Undo restores ink", async ({ page }) => {
  await page.addInitScript(() => {
    window.localStorage.setItem("lock-in.catalog-workspace.drawing-input", "stylus-and-finger");
  });
  await mockAuthenticatedWorkspace(page);
  await keepRawInk(page);
  await openWorkspace(page, { width: 834, height: 1194 });
  await page.getByRole("button", { name: "Pen", exact: true }).click();
  const stage = page.locator(".workspace-v2-document-stage");
  const bounds = await page.locator(".workspace-v2-a4-page").first().boundingBox();
  const start = { x: bounds.x + bounds.width * .3, y: bounds.y + bounds.height * .3 };
  const marks = page.locator('.workspace-v2-annotation-layer [data-annotation-id]');

  await drawPointerPath(stage, 61, [start, { x: start.x + 90, y: start.y + 45 }], "pen");
  await expect(marks).toHaveCount(1);
  await drawPointerPath(stage, 62, [
    { x: start.x, y: start.y + 120 },
    { x: start.x + 90, y: start.y + 165 }
  ], "touch");
  await expect(marks).toHaveCount(1);

  await page.getByRole("button", { name: /Undo/ }).click();
  await expect(marks).toHaveCount(0);
  await page.getByRole("button", { name: /Redo/ }).click();
  await expect(marks).toHaveCount(1);
});

test("opaque Ball Pen stays color-stable and Precision Eraser masks only touched geometry", async ({ page }) => {
  test.setTimeout(60_000);
  await mockAuthenticatedWorkspace(page);
  await keepRawInk(page);
  await openWorkspace(page, { width: 834, height: 1194 });
  await page.getByRole("button", { name: "Pen", exact: true }).click();
  await page.locator("#workspace-pen-options").getByRole("button", { name: "Use #db2777" }).click();
  await page.locator('.workspace-v2-toolbar [data-workspace-tool="pen"]').click();
  const stage = page.locator(".workspace-v2-document-stage");
  const pageBounds = await page.locator(".workspace-v2-a4-page").first().boundingBox();
  const start = { x: pageBounds.x + pageBounds.width * .27, y: pageBounds.y + pageBounds.height * .34 };
  const end = { x: pageBounds.x + pageBounds.width * .73, y: start.y };

  for (let repeat = 0; repeat < 10; repeat += 1) {
    const pointerId = 70 + repeat;
    await dispatchPointer(stage, "pointerdown", pointerId, start.x, start.y, "pen", 2);
    await dispatchPointer(stage, "pointermove", pointerId, end.x, end.y, "pen", 2);
    await dispatchPointer(stage, "pointerup", pointerId, end.x, end.y, "pen", 2);
  }

  const penMarks = page.locator('.workspace-v2-annotation-layer [data-annotation-type="pen"]');
  await expect(penMarks).toHaveCount(10);
  expect(await penMarks.evaluateAll((nodes) => nodes.every((node) => (
    node.getAttribute("fill") === "#db2777"
    && node.getAttribute("opacity") === "1"
    && getComputedStyle(node).mixBlendMode === "normal"
  )))).toBe(true);

  const nearbyY = start.y + 70;
  await dispatchPointer(stage, "pointerdown", 90, start.x, nearbyY, "pen", 2);
  await dispatchPointer(stage, "pointermove", 90, end.x, nearbyY, "pen", 2);
  await dispatchPointer(stage, "pointerup", 90, end.x, nearbyY, "pen", 2);
  const nearby = penMarks.last();
  const nearbyId = await nearby.getAttribute("data-annotation-id");
  const nearbyPath = await nearby.getAttribute("d");

  await page.getByRole("button", { name: "Eraser", exact: true }).click();
  const middleX = (start.x + end.x) / 2;
  await dispatchPointer(stage, "pointerdown", 91, middleX, start.y - 24, "pen", 2);
  await dispatchPointer(stage, "pointermove", 91, middleX, start.y + 24, "pen", 2);
  await dispatchPointer(stage, "pointerup", 91, middleX, start.y + 24, "pen", 2);

  await expect(penMarks).toHaveCount(11);
  await expect(page.locator(`[data-annotation-id="${nearbyId}"]`)).toHaveAttribute("d", nearbyPath);
  const eraseMasks = page.locator('.workspace-v2-annotation-layer mask[id*="-erase-"]');
  await expect(eraseMasks).toHaveCount(10);

  await page.getByRole("button", { name: /Undo/ }).click();
  await expect(penMarks).toHaveCount(11);
  await expect(eraseMasks).toHaveCount(0);
  await page.getByRole("button", { name: /Redo/ }).click();
  await expect(eraseMasks).toHaveCount(10);
});

test("precision eraser leaves nearby parallel ink unchanged", async ({ page }) => {
  await mockAuthenticatedWorkspace(page);
  await keepRawInk(page);
  await openWorkspace(page, { width: 834, height: 1194 });
  await page.getByRole("button", { name: "Pen", exact: true }).click();
  const stage = page.locator(".workspace-v2-document-stage");
  const bounds = await page.locator(".workspace-v2-a4-page").first().boundingBox();
  const x = bounds.x + bounds.width * .25;
  const y = bounds.y + bounds.height * .36;
  const length = bounds.width * .4;
  for (const [pointerId, offset] of [[201, 0], [202, 12]]) {
    await dispatchPointer(stage, "pointerdown", pointerId, x, y + offset, "pen", 2);
    await dispatchPointer(stage, "pointermove", pointerId, x + length, y + offset, "pen", 2);
    await dispatchPointer(stage, "pointerup", pointerId, x + length, y + offset, "pen", 2);
  }
  const marks = page.locator('.workspace-v2-annotation-layer [data-annotation-type="pen"]');
  await expect(marks).toHaveCount(2);
  const adjacentId = await marks.last().getAttribute("data-annotation-id");
  const adjacentPath = await marks.last().getAttribute("d");
  await page.getByRole("button", { name: "Eraser", exact: true }).click();
  await dispatchPointer(stage, "pointerdown", 203, x + length * .3, y, "pen", 2);
  await dispatchPointer(stage, "pointermove", 203, x + length * .7, y, "pen", 2);
  await dispatchPointer(stage, "pointerup", 203, x + length * .7, y, "pen", 2);
  await expect(page.locator(`[data-annotation-id="${adjacentId}"]`)).toHaveAttribute("d", adjacentPath);
  await expect(marks).toHaveCount(2);
  await expect(page.locator('.workspace-v2-annotation-layer mask[id*="-erase-"]')).toHaveCount(1);
});

test("smart ink gestures erase scribbles, straighten on release, and undo a straightened line in one step", async ({ page }) => {
  test.setTimeout(60_000);
  await mockAuthenticatedWorkspace(page);
  await openWorkspace(page, { width: 834, height: 1194 });
  await page.getByRole("button", { name: "Pen", exact: true }).click();
  const stage = page.locator(".workspace-v2-document-stage");
  const pageBounds = await page.locator(".workspace-v2-a4-page").first().boundingBox();
  const center = { x: pageBounds.x + pageBounds.width * .5, y: pageBounds.y + pageBounds.height * .3 };

  await drawPointerPath(stage, 120, [
    { x: center.x - 82, y: center.y },
    { x: center.x, y: center.y + 24 },
    { x: center.x + 82, y: center.y }
  ]);
  await expect(page.locator('[data-annotation-type="pen"]')).toHaveCount(1);

  const scribble = Array.from({ length: 72 }, (_, index) => ({
    x: center.x + Math.sin(index * 1.47) * 78,
    y: center.y + Math.sin(index * 2.31) * 46
  }));
  await page.getByRole("button", { name: "More workspace actions" }).click();
  await page.getByRole("button", { name: "Workspace settings" }).click();
  const erase = page.getByRole("switch", { name: /Scribble to erase/ });
  if (await erase.getAttribute("aria-checked") !== "true") await erase.click();
  await page.getByRole("button", { name: "Close workspace settings" }).click();
  await dispatchPointer(stage, "pointerdown", 121, scribble[0].x, scribble[0].y, "pen", 2);
  for (const point of scribble.slice(1)) await dispatchPointer(stage, "pointermove", 121, point.x, point.y, "pen", 2);
  // Destructive recognition is deliberately gated by a stationary hold.
  await page.waitForTimeout(550);
  await dispatchPointer(stage, "pointerup", 121, scribble.at(-1).x, scribble.at(-1).y, "pen", 2);
  await expect(page.locator('[data-annotation-type="pen"]')).toHaveCount(0);
  await page.getByRole("button", { name: /Undo/ }).click();
  await expect(page.locator('[data-annotation-type="pen"]')).toHaveCount(1);

  const heldLine = Array.from({ length: 14 }, (_, index) => ({
    x: center.x - 100 + index * 15,
    y: center.y + 120 + Math.sin(index * .8) * 2
  }));
  await dispatchPointer(stage, "pointerdown", 122, heldLine[0].x, heldLine[0].y, "pen", 2);
  for (let index = 1; index < heldLine.length; index += 1) await dispatchPointer(stage, "pointermove", 122, heldLine[index].x, heldLine[index].y, "pen", 2);
  const adjustedEnd = { x: heldLine.at(-1).x + 25, y: heldLine.at(-1).y + 1 };
  await dispatchPointer(stage, "pointermove", 122, adjustedEnd.x, adjustedEnd.y, "pen", 2);
  await dispatchPointer(stage, "pointerup", 122, adjustedEnd.x, adjustedEnd.y, "pen", 2);
  // The line stays pen ink, redrawn straight, and is one history step.
  const pens = page.locator('[data-annotation-type="pen"]');
  await expect(pens).toHaveCount(2);
  await expect(page.locator('[data-annotation-type="shape"]')).toHaveCount(0);
  const straightPath = await pens.nth(1).getAttribute("d");
  const ys = straightPath.split(/[MLZ]/).map((part) => part.trim().split(/\s+/).map(Number)).filter((pair) => pair.length === 2).map(([, y]) => y);
  // A simplified straight stroke can be represented by a four-corner outline.
  expect(ys.length).toBeGreaterThanOrEqual(4);
  expect(Math.max(...ys) - Math.min(...ys)).toBeLessThan(12);
  await page.getByRole("button", { name: /Undo/ }).click();
  await expect(pens).toHaveCount(1);
  await page.getByRole("button", { name: /Redo/ }).click();
  await expect(pens).toHaveCount(2);
  expect(await pens.nth(1).getAttribute("d")).toBe(straightPath);
});

test("highlighter makes a vertical line as soon as the stroke is released", async ({ page }) => {
  await mockAuthenticatedWorkspace(page);
  await openWorkspace(page, { width: 834, height: 1194 });
  await page.getByRole("button", { name: "Highlight", exact: true }).click();
  const stage = page.locator(".workspace-v2-document-stage");
  const bounds = await page.locator(".workspace-v2-a4-page").first().boundingBox();
  const start = { x: bounds.x + bounds.width * .4, y: bounds.y + bounds.height * .25 };
  const end = { x: start.x + 3, y: start.y + 180 };
  await dispatchPointer(stage, "pointerdown", 123, start.x, start.y, "pen", 2);
  await dispatchPointer(stage, "pointermove", 123, end.x, end.y, "pen", 2);
  await dispatchPointer(stage, "pointermove", 123, end.x + 1, end.y + 20, "pen", 2);
  await dispatchPointer(stage, "pointerup", 123, end.x + 1, end.y + 20, "pen", 2);
  // It stays a highlighter (same blend and opacity), redrawn as a straight line.
  const line = page.locator('.workspace-v2-highlighter-group [data-annotation-type="highlighter"]');
  await expect(line).toHaveCount(1);
  await expect(page.locator('[data-annotation-type="shape"]')).toHaveCount(0);
  // The highlight is an outlined band: one strip, and a round disc at each end.
  const subpaths = (await line.getAttribute("d")).split("M").filter(Boolean);
  const pairs = (text) => {
    const numbers = text.match(/-?\d+(?:\.\d+)?/g).map(Number);
    return Array.from({ length: Math.floor(numbers.length / 2) }, (_, index) => ({ x: numbers[index * 2], y: numbers[index * 2 + 1] }));
  };
  const strips = subpaths.filter((part) => !part.includes("A"));
  const discs = subpaths.filter((part) => part.includes("A"));
  expect(strips).toHaveLength(1);
  expect(discs).toHaveLength(2);
  // A disc starts at its rightmost point: centre = start - radiusX.
  const [first, last] = discs.map((part) => {
    const [start, radii] = pairs(part);
    return { x: start.x - radii.x, y: start.y };
  });
  expect(last.y - first.y).toBeGreaterThan(50);
  // Both edges of the band run parallel to the one straight segment.
  const distances = pairs(strips[0]).map((point) => Math.abs((last.x - first.x) * (point.y - first.y) - (last.y - first.y) * (point.x - first.x)) / Math.hypot(last.x - first.x, last.y - first.y));
  for (const distance of distances) expect(Math.abs(distance - distances[0])).toBeLessThan(.1);
});

test("circle erase removes enclosed ink once and remains undoable", async ({ page }) => {
  test.setTimeout(60_000);
  await mockAuthenticatedWorkspace(page);
  await openWorkspace(page, { width: 834, height: 1194 });
  await page.getByRole("button", { name: "Pen", exact: true }).click();
  // Pen gestures now live in the collapsible Drawing section.
  await page.locator("#workspace-pen-options .workspace-tool-extras-toggle").click();
  await page.getByRole("switch", { name: /Circle erase/ }).click();
  const stage = page.locator(".workspace-v2-document-stage");
  const pageBounds = await page.locator(".workspace-v2-a4-page").first().boundingBox();
  const center = { x: pageBounds.x + pageBounds.width * .5, y: pageBounds.y + pageBounds.height * .34 };
  await drawPointerPath(stage, 130, [
    { x: center.x - 45, y: center.y },
    { x: center.x, y: center.y + 20 },
    { x: center.x + 45, y: center.y }
  ]);
  const original = page.locator('[data-annotation-type="pen"]').first();
  await expect(original).toBeVisible();
  const circle = Array.from({ length: 33 }, (_, index) => {
    const angle = index / 32 * Math.PI * 2;
    return { x: center.x + Math.cos(angle) * 92, y: center.y + Math.sin(angle) * 62 };
  });
  await dispatchPointer(stage, "pointerdown", 131, circle[0].x, circle[0].y, "pen", 2);
  for (let index = 1; index < circle.length; index += 1) await dispatchPointer(stage, "pointermove", 131, circle[index].x, circle[index].y, "pen", 2);
  await page.waitForTimeout(650);
  await expect(page.locator('[data-annotation-type="pen"]')).toHaveCount(0);
  await dispatchPointer(stage, "pointerup", 131, circle.at(-1).x, circle.at(-1).y, "pen", 2);
  await expect(page.locator('[data-annotation-type="pen"]')).toHaveCount(0);
  await page.getByRole("button", { name: /Undo/ }).click();
  await expect(page.locator('[data-annotation-type="pen"]')).toHaveCount(1);
  await page.getByRole("button", { name: /Redo/ }).click();
  await expect(page.locator('[data-annotation-type="pen"]')).toHaveCount(0);
});

test("circle erase can finish after a pause during its incomplete loop", async ({ page }) => {
  test.setTimeout(60_000);
  await mockAuthenticatedWorkspace(page);
  await openWorkspace(page, { width: 834, height: 1194 });
  await page.getByRole("button", { name: "Pen", exact: true }).click();
  // Pen gestures now live in the collapsible Drawing section.
  await page.locator("#workspace-pen-options .workspace-tool-extras-toggle").click();
  await page.getByRole("switch", { name: /Circle erase/ }).click();
  const stage = page.locator(".workspace-v2-document-stage");
  const bounds = await page.locator(".workspace-v2-a4-page").first().boundingBox();
  const center = { x: bounds.x + bounds.width * .5, y: bounds.y + bounds.height * .34 };
  await drawPointerPath(stage, 230, [{ x: center.x - 45, y: center.y }, { x: center.x, y: center.y + 20 }, { x: center.x + 45, y: center.y }]);
  await expect(page.locator('[data-annotation-type="pen"]')).toHaveCount(1);
  const circle = Array.from({ length: 33 }, (_, index) => ({ x: center.x + Math.cos(index / 32 * Math.PI * 2) * 92, y: center.y + Math.sin(index / 32 * Math.PI * 2) * 62 }));
  const sendPoints = async (start, end) => page.evaluate(({ points, start, end }) => {
    const stage = document.querySelector(".workspace-v2-document-stage");
    for (let index = start; index <= end; index++) stage.dispatchEvent(new PointerEvent(index === 0 ? "pointerdown" : "pointermove", { pointerId: 231, pointerType: "pen", isPrimary: true, clientX: points[index].x, clientY: points[index].y, button: 0, buttons: 1, pressure: .5, width: 2, height: 2, bubbles: true, cancelable: true }));
  }, { points: circle, start, end });
  await sendPoints(0, 15);
  // Let the actual page's hold callback evaluate the still-open half-circle.
  await page.evaluate(() => new Promise((resolve) => window.setTimeout(resolve, 600)));
  await expect(page.locator('[data-annotation-type="pen"]')).toHaveCount(1);
  await sendPoints(16, 32);
  await expect(page.locator('[data-annotation-type="pen"]')).toHaveCount(0);
  await dispatchPointer(stage, "pointerup", 231, circle[32].x, circle[32].y, "pen", 2);
  await expect(page.locator('[data-annotation-type="pen"]')).toHaveCount(0);
  await page.getByRole("button", { name: /Undo/ }).click();
  await expect(page.locator('[data-annotation-type="pen"]')).toHaveCount(1);
  await page.getByRole("button", { name: /Redo/ }).click();
  await expect(page.locator('[data-annotation-type="pen"]')).toHaveCount(0);
});

test("iPad orientation changes preserve a manual zoom below fit width", async ({ page }) => {
  test.setTimeout(60_000);
  await mockAuthenticatedWorkspace(page);
  await openWorkspace(page, { width: 834, height: 1194 });
  const stage = page.locator(".workspace-v2-document-stage");
  const viewport = await stage.boundingBox();
  const center = { x: viewport.x + viewport.width * .63, y: viewport.y + viewport.height * .2 };
  await dispatchTouch(stage, "pointerdown", 51, center.x - 70, center.y);
  await dispatchTouch(stage, "pointerdown", 52, center.x + 70, center.y);
  await dispatchTouch(stage, "pointermove", 51, center.x - 12, center.y + 27);
  await dispatchTouch(stage, "pointermove", 52, center.x + 12, center.y + 27);
  await dispatchTouch(stage, "pointerup", 51, center.x - 12, center.y + 27);
  await dispatchTouch(stage, "pointerup", 52, center.x + 12, center.y + 27);
  await expect(page.locator(".workspace-v2-a4-live-layer")).not.toHaveClass(/is-live-pinching|is-zoom-settling|is-springing-back/);
  const portrait = await page.evaluate(() => ({
    stage: document.querySelector(".workspace-v2-document-stage").getBoundingClientRect().width,
    pdf: document.querySelector(".workspace-v2-a4-live-layer").getBoundingClientRect().width
  }));
  expect(portrait.pdf).toBeLessThan(portrait.stage * .75);
  await page.setViewportSize({ width: 1194, height: 834 });
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await expect.poll(async () => page.evaluate(() => {
    const stage = document.querySelector(".workspace-v2-document-stage").getBoundingClientRect().width;
    const pdf = document.querySelector(".workspace-v2-a4-live-layer").getBoundingClientRect().width;
    return pdf / stage;
  })).toBeCloseTo(portrait.pdf / portrait.stage, 2);
  const canvas = page.locator(".workspace-v2-a4-canvas.is-visible").first();
  await expect(canvas).toBeVisible();
  await expect.poll(async () => canvas.evaluate((node) => node.width > 0 && node.height > 0)).toBe(true);
});

for (const device of [
  { name: "iPhone compact", viewport: { width: 320, height: 700 }, standalone: false },
  { name: "iPhone PWA", viewport: { width: 390, height: 844 }, standalone: true },
  { name: "iPad portrait", viewport: { width: 834, height: 1194 }, standalone: false },
  { name: "iPad landscape", viewport: { width: 1194, height: 834 }, standalone: true }
]) {
  test(`${device.name} keeps continuous scale and 2D focal motion`, async ({ page }) => {
    test.setTimeout(60_000);
    if (device.standalone) await page.addInitScript(() => Object.defineProperty(navigator, "standalone", { configurable: true, value: true }));
    await mockAuthenticatedWorkspace(page);
    await openWorkspace(page, device.viewport);
    const initialScale = await readerScale(page);
    const targetScale = Math.min(4.873, initialScale * 1.4173);
    await exactPinch(page, { xRatio: 0.37, yRatio: 0.06, targetScale, moveX: 80, moveY: -33 });
  });
}

test.describe("Zoomed iPad workspace", () => {
  test.use({ hasTouch: true, isMobile: true, userAgent: devices["iPad Pro 11"].userAgent });
  for (const viewport of [{ width: 834, height: 1194 }, { width: 1194, height: 834 }]) {
    test(`writing tools stay visible through zoom at ${viewport.width}px`, async ({ page }) => {
      await mockAuthenticatedWorkspace(page);
      await openWorkspace(page, viewport);
      const stage = page.locator(".workspace-v2-document-stage");
      const toolbar = page.locator(".focus-desk");
      const paper = page.locator(".workspace-v2-a4-live-layer");
      await expect(page.locator(".desk-overview")).toBeHidden();
      const initialBar = await toolbar.boundingBox();
      expect(initialBar.height).toBeLessThanOrEqual(56);
      const exitIcon = toolbar.locator(".is-exit button > svg");
      await expect(exitIcon).toHaveCSS("width", "26px");
      await expect(exitIcon).toHaveCSS("stroke-width", "2.5px");
      await expect(toolbar.locator('[data-workspace-tool="pen"] > svg')).toHaveCSS("width", "25px");
      const x = viewport.width / 2;
      for (const [type, radius] of [["pointerdown", 68], ["pointermove", 108], ["pointerup", 108]]) {
        await dispatchTouch(stage, type, 51, x - radius, 300);
        await dispatchTouch(stage, type, 52, x + radius, 300);
      }
      await expect(paper).not.toHaveClass(/is-live-pinching|is-zoom-settling|is-springing-back/);
      await expect(toolbar).toBeVisible();
      expect(await toolbar.boundingBox()).toEqual(initialBar);
      expect((await paper.boundingBox()).width).toBeGreaterThan(viewport.width * 1.1);
      await toolbar.locator('[data-workspace-tool="highlighter"]').click();
      await expect(toolbar.locator('[data-workspace-tool="highlighter"]')).toHaveAttribute("aria-pressed", "true");
      await page.keyboard.press("Escape");
      await page.locator(".workspace-v2-page-number").click();
      const lock = page.locator("[data-zoom-lock-toggle]");
      await lock.click();
      await expect(page.locator(".desk-touch-fit")).toBeDisabled();
      await lock.click();
      await page.locator(".desk-touch-fit").click();
      await expect(toolbar).toBeVisible();
      await expect(page.locator(".desk-show-tools")).toHaveCount(0);
    });
  }
});
