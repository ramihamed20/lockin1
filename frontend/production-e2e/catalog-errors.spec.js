import { expect, test } from '@playwright/test';

test('ordinary build shows a failed directory and a successful retry, without an empty-catalog claim', async ({ page }) => {
  await page.addInitScript(() => { localStorage.setItem('lock-in.pwa-launch.dismissed-at', String(Date.now())); });
  let fail = true;
  await page.route(/\/api\/v1\/catalog\/materials(?:\?summary=1)?$/, async (route) => {
    if (fail) return route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'service_unavailable', message: 'Synthetic catalog unavailable' } }) });
    return route.continue();
  });
  await page.goto('/#/materials');
  // Production error presentation intentionally replaces untrusted server
  // messages with safe copy while retaining the failed-list recovery action.
  const errorPanel = page.locator('.error-panel[role="alert"]');
  await expect(errorPanel).toBeVisible();
  await expect(errorPanel.getByRole('button', { name: 'Try again', exact: true })).toBeVisible();
  await expect(page.locator('.catalog-directory')).toHaveCount(0);
  fail = false;
  await page.getByRole('button', { name: 'Try again', exact: true }).click();
  await expect(page.getByRole('link', { name: /Synthetic Subject 1\b/ }).first()).toBeVisible();
  await expect(errorPanel).toHaveCount(0);
});


test('warm materials entrance does not wait for full sheet metadata', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('lock-in.pwa-launch.dismissed-at', String(Date.now()));
  });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.setViewportSize({ width: 1440, height: 900 });
  let release;
  let fullResolved = false;
  const held = new Promise(resolve => { release = resolve; });
  await page.route(/\/api\/v1\/catalog\/materials$/, async route => {
    await held;
    fullResolved = true;
    if (!page.isClosed()) await route.continue().catch(() => undefined);
  });
  const summaryReady = page.waitForResponse(response =>
    response.ok() && new URL(response.url()).pathname === '/api/v1/catalog/materials' &&
    new URL(response.url()).searchParams.get('summary') === '1');
  try {
    await page.goto('/#/');
    await summaryReady;
    await expect(page.locator('#startup-intro')).toHaveCount(0, { timeout: 15000 });
    await page.locator(".sidebar a[href='#/materials']").click();
    await expect(page.locator('[data-materials-render-grid] .sheet-library-card').first()).toBeVisible();
    // The full request is still held at this point, so no sheet readiness or
    // detailed response can be required for the first rendered subject card.
    expect(fullResolved).toBe(false);
  } finally {
    release();
  }
});
