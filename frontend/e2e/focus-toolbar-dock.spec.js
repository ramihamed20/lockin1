import { fileURLToPath } from "node:url";
import { openNormalReader } from "./helpers/openNormalReader.js";
import { expect, test } from "@playwright/test";
import { fulfillAccessContract } from "./fixtures/productionApi.js";
import { withoutServiceWorker } from "./helpers/serviceWorker.js";

// The reader's toolbar layout contract: one row on a phone with one document
// open, the writing tools first and on screen, Undo/Redo pinned beside them,
// and every action dropped for room still reachable from More.

const ROUTE = "/#/materials/catalog/biochemistry-1/sheets/vitamin-1/workspace";

async function mockWorkspace(page, { language = "en" } = {}) {
  await withoutServiceWorker(page);
  await page.route('**/e2e-fixtures/pdf/**', route => route.fulfill({ path: fileURLToPath(new URL('./fixtures/pdf/sheet-41.pdf', import.meta.url)), contentType: 'application/pdf' }));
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
  await openNormalReader(page, ROUTE);
  await expect(page.locator(".workspace-pane.is-active .workspace-v2-a4-canvas.is-visible").first()).toBeVisible({ timeout: 20_000 });
}


const rail = page => page.locator('.workspace-pane.is-active .workspace-tool-dock');
const grip = page => page.locator('.workspace-pane.is-active .workspace-dock-grip');
async function choose(page, label) {
  await grip(page).click();
  await page.locator('.workspace-dock-menu').getByRole('button', {name:label, exact:true}).click();
}
async function fits(page) {
  return rail(page).evaluate(node => { const r=node.getBoundingClientRect(); return r.left>=0 && r.top>=0 && r.right<=innerWidth+1 && r.bottom<=innerHeight+1; });
}
for (const language of ['en', 'ar']) {
  test(`dock, float, resize, reset and original pen options (${language})`, async ({page}) => {
    await openWorkspace(page, {width:820,height:1180}, {language});
    await choose(page, language==='ar'?'يسار':'Left');
    await expect(rail(page)).toHaveAttribute('data-dock-edge','left');
    await expect.poll(()=>fits(page)).toBe(true);
    await rail(page).locator('[data-workspace-tool="pen"]').click();
    await expect(page.locator('.workspace-v2-tool-options')).toBeVisible();
    await expect(page.locator('.workspace-v4-pen-profiles')).toBeVisible();
    await expect(page.locator('.workspace-v2-tool-options')).toHaveAttribute('data-notch-side','left');
    if (language === 'en') await expect.poll(() => page.locator('.workspace-v2-tool-options').evaluate(panel => { const p=panel.getBoundingClientRect(); const d=document.querySelector('.workspace-pane.is-active .workspace-tool-dock').getBoundingClientRect(); return p.left >= d.right + 19 || p.right <= d.left - 19; })).toBe(true);
    await page.keyboard.press('Escape');
    await expect(page.locator('.workspace-v2-tool-options')).toBeHidden();
    if (process.env.LOCKIN_DOCK_SCREENSHOTS) await page.screenshot({path:`/tmp/lockin-dock-${language}.png`});
    await choose(page, language==='ar'?'عائم':'Floating');
    await expect(rail(page)).toHaveAttribute('data-dock-edge','float');
    await expect.poll(()=>fits(page)).toBe(true);
    await page.setViewportSize({width:390,height:844});
    await expect.poll(()=>fits(page)).toBe(true);
    await choose(page, language==='ar'?'أسفل':'Bottom');
    await expect.poll(()=>fits(page)).toBe(true);
    await page.setViewportSize({width:844,height:390});
    await expect.poll(()=>fits(page)).toBe(true);
    await grip(page).focus(); await page.keyboard.press('Home');
    await expect(rail(page)).toHaveAttribute('data-dock-edge','top');
  });
}
test('drag detaches, stays floating, snaps to right and preserves saved location',async({page})=>{
  await openWorkspace(page,{width:1180,height:820});
  await grip(page).hover();
  await page.mouse.down();
  await page.mouse.move(160,300,{steps:15}); await page.mouse.up();
  await expect(rail(page)).toHaveAttribute('data-dock-edge','float');
  await expect.poll(()=>fits(page)).toBe(true);
  const reader = await page.locator('.workspace-pane.is-active .workspace-v2-reader').boundingBox();
  // Keep the pointer hundreds of pixels from the edge. The far end hits first.
  const targetX = Math.min(reader.x + reader.width, 1180) - 420;
  await grip(page).hover();
  await page.mouse.down();
  await page.mouse.move(targetX,320,{steps:15}); await page.mouse.up();
  await expect(rail(page)).toHaveAttribute('data-dock-edge','right');
  await expect.poll(()=>fits(page)).toBe(true);
  await rail(page).locator('.workspace-dock-toggle').click();
  await page.reload();
  await expect(rail(page)).toHaveAttribute('data-collapsed','true');
  await expect(rail(page)).toHaveAttribute('data-dock-edge','right');
  await expect.poll(()=>fits(page)).toBe(true);
});

test('the attached drag handle does not cover toolbar controls on phone', async ({ page }) => {
  await openWorkspace(page, { width: 390, height: 844 });
  const handle = grip(page);
  const handleBounds = await handle.boundingBox();
  expect(handleBounds.width).toBeGreaterThanOrEqual(44);
  expect(handleBounds.height).toBeGreaterThanOrEqual(44);
  const add = rail(page).locator('[data-workspace-surface="add"]');
  await add.scrollIntoViewIfNeeded();
  await add.click();
  await expect(page.locator('#workspace-add-popover')).toBeVisible();
  await page.keyboard.press('Escape');
  await choose(page, 'Left');
  await expect(rail(page)).toHaveAttribute('data-dock-edge', 'left');
});

test.describe('touch toolbar', () => {
  test.use({ hasTouch: true, isMobile: true });
  test('bubble follows the tool and side inspectors clear the header after rotation', async ({page}) => {
    await openWorkspace(page, {width: 820, height: 1180});
    const toggle = rail(page).locator('.workspace-dock-toggle');
    await choose(page, 'Right');
    await rail(page).locator('[data-workspace-tool="pen"]').tap();
    const panel = page.locator('.workspace-v2-tool-options');
    await expect(panel).toBeVisible();
    for (const [width, height] of [[820,1180],[1180,820],[390,844],[844,390]]) {
      await page.setViewportSize({width, height});
      await expect.poll(() => panel.evaluate(node => {
        const p = node.getBoundingClientRect();
        const dock = document.querySelector('.workspace-pane.is-active .workspace-tool-dock');
        const header = dock.closest('.workspace-v2-toolbar').getBoundingClientRect();
        return p.top >= header.bottom && p.bottom <= innerHeight && p.left >= 0 && p.right <= dock.getBoundingClientRect().left;
      })).toBe(true);
    }
    await page.keyboard.press('Escape');
    await toggle.tap();
    await expect(toggle).toHaveAccessibleName(/Expand toolbar, .*pen/i);
    await expect(grip(page)).toBeHidden();
    await expect.poll(() => fits(page)).toBe(true);
    await toggle.tap();
    await expect(grip(page)).toBeVisible();
    await choose(page,'Floating');
    await toggle.tap();
    await expect(rail(page)).toHaveAttribute('data-collapsed','true');
    await page.setViewportSize({width:390,height:844});
    await toggle.tap();
    await expect(rail(page)).toHaveClass(/is-vertical/);
    await expect.poll(() => fits(page)).toBe(true);
  });
});

test('a pen can drag a collapsed top toolbar without expanding it @chromium-only', async ({page}) => {
  await openWorkspace(page, {width: 1366, height: 900});
  const toggle = rail(page).locator('.workspace-dock-toggle');
  await toggle.click();
  await expect(grip(page)).toBeHidden();
  await toggle.hover();
  const bubble = await toggle.boundingBox();
  expect(bubble.width).toBeGreaterThanOrEqual(44);
  const session = await page.context().newCDPSession(page);
  const pen = (type, x, y) => session.send('Input.dispatchMouseEvent', {
    type, x, y, pointerType: 'pen', button: 'left', buttons: type === 'mouseReleased' ? 0 : 1,
  });
  await pen('mousePressed', bubble.x + 22, bubble.y + 22);
  await pen('mouseMoved', 450, 450);
  await pen('mouseReleased', 450, 450);
  await expect(rail(page)).toHaveAttribute('data-dock-edge','float');
  await expect(rail(page)).toHaveAttribute('data-collapsed','true');
  await toggle.click();
  await expect(grip(page)).toBeVisible();
  await expect.poll(() => fits(page)).toBe(true);
});

test('anchored zones preserve the bubble through rotation and repeated toggles', async ({page}) => {
  test.setTimeout(120000);
  await openWorkspace(page,{width:820,height:1180});
  const toggle = rail(page).locator('.workspace-dock-toggle');
  await toggle.click();
  const shot = async name => {
    if (process.env.LOCKIN_ZONE_SHOTS) await page.screenshot({path: '../' + name + '.png'});
  };
  for (const [width,height] of [[820,1180],[1180,820],[390,844],[844,390]]) {
    await page.setViewportSize({width,height});
    await page.waitForTimeout(300);
    for (const [x,y] of [[width-36,height-110],[width*.36,height*.42]]) {
      await toggle.hover();
      await page.mouse.down();
      await page.mouse.move(x,y,{steps:5});
      await page.mouse.up();
      await expect(rail(page)).toHaveAttribute('data-collapsed','true');
      await page.waitForTimeout(350);
      const before = await toggle.boundingBox();
      if (width === 820 && x > width/2) await shot('bubble');
      await toggle.click();
      await expect(rail(page)).toHaveAttribute('data-expansion', /up|down|left|right/);
      await page.waitForTimeout(300);
      const after = await toggle.boundingBox();
      const size = await rail(page).boundingBox();
      expect.soft(Math.min(size.width, size.height)).toBeCloseTo(50, 0);
      if (x > width/2) await expect(rail(page)).toHaveAttribute('data-expansion','up');
      await shot('rail-' + width + (x > width/2 ? '-corner' : '-middle'));
      expect.soft(Math.abs(after.x-before.x)).toBeLessThan(4);
      expect.soft(Math.abs(after.y-before.y)).toBeLessThan(4);
      expect.soft(await fits(page)).toBe(true);
      await toggle.click();
      await expect(rail(page)).toHaveAttribute('data-collapsed','true');
      await page.waitForTimeout(300);
      const restored = await toggle.boundingBox();
      expect.soft(Math.abs(restored.y-before.y)).toBeLessThan(2);
    }
  }
});
