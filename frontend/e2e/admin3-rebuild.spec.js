import { expect, test } from "@playwright/test";
import { mockAdmin } from "./helpers/mock-admin-workspace.js";

test.use({ serviceWorkers: "block" });

const ADMIN3_ROUTES = [
  ["overview", "مركز القيادة"],
  ["automation", "مركز الأتمتة والذكاء"],
  ["content", "استوديو المحتوى"],
  ["questions", "استوديو التقييم والأسئلة"],
  ["intelligence", "الجودة والذكاء التعليمي"],
  ["users", "إدارة الطلبة"],
  ["finance", "المالية"],
  ["communication", "التواصل والدعم"],
  ["analytics", "التحليلات"],
  ["system", "النظام والأمان"]
];

const VIEWPORTS = [
  ["desktop", 1440, 900, false],
  ["ipad-landscape", 1180, 820, true],
  ["ipad-portrait", 820, 1180, true],
  ["iphone", 390, 844, true],
  ["small-phone", 320, 640, false]
];

test("Admin 3.0 renders all 10 sections cleanly in Arabic RTL and supports Cmd+K, theme toggle, language switch, and sidebar collapse", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.setViewportSize({ width: 1440, height: 900 });
  await mockAdmin(page, { locale: "ar" });

  for (const [route, expectedHeading] of ADMIN3_ROUTES) {
    await page.goto(`/#/operations/admin/${route}`);
    await expect(page.locator(".admin3-root")).toBeVisible();
    // Decoupled from student shell
    await expect(page.locator(".app-shell")).toHaveCount(0);
    await expect(page.locator(".studio-header h1")).toHaveText(expectedHeading);
    await expect(page.locator(".creator-studio-content .loading-panel")).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  }

  // Test Quality & Learning Intelligence page-by-page drawer
  await page.goto("/#/operations/admin/intelligence");
  await page.getByRole("button", { name: "فحص الجاهزية صفحة بصفحة" }).click();
  const drawer = page.getByRole("dialog");
  await expect(drawer).toBeVisible();
  await drawer.getByRole("button", { name: "Close", exact: true }).click();
  await expect(drawer).toHaveCount(0);

  // Test Command Palette (Ctrl+K)
  await page.keyboard.press("Control+k");
  const palette = page.getByRole("dialog");
  await expect(palette).toBeVisible();
  await palette.getByRole("searchbox").fill("المالية");
  await page.keyboard.press("Enter");
  await expect(page.locator(".studio-header h1")).toHaveText("المالية");

  // Test Sidebar collapse
  const collapseBtn = page.getByRole("button", { name: "طي القائمة الجانبية" });
  await collapseBtn.click();
  await expect(page.locator(".admin3-root.is-collapsed")).toBeVisible();

  // Test Light / Dark mode toggle (works regardless of initial auto-theme)
  const initialTheme = await page.locator(".admin3-root").getAttribute("data-a3-theme");
  const toggledTheme = initialTheme === "dark" ? "light" : "dark";
  await page.getByRole("button", { name: "تبديل الوضع الفاتح والداكن" }).click();
  await expect(page.locator(".admin3-root")).toHaveAttribute("data-a3-theme", toggledTheme);
  await page.getByRole("button", { name: "تبديل الوضع الفاتح والداكن" }).click();
  await expect(page.locator(".admin3-root")).toHaveAttribute("data-a3-theme", initialTheme);

  // Test AR -> EN language switch
  await page.getByRole("button", { name: "تغيير اللغة" }).click();
  await expect(page.locator(".admin3-root")).toHaveAttribute("dir", "ltr");
  await expect(page.locator(".studio-header h1")).toHaveText("Finance");

  expect(errors).toEqual([]);
});

for (const [device, width, height, touch] of VIEWPORTS) {
  test.describe(`Admin 3.0 responsive visual check (${device})`, () => {
    test.use({ viewport: { width, height }, hasTouch: touch });
    test("Command Center and Intelligence fit without overflow in RTL", async ({ page }, testInfo) => {
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await mockAdmin(page, { locale: "ar" });

      for (const route of ["overview", "intelligence", "finance"]) {
        await page.goto(`/#/operations/admin/${route}`);
        await expect(page.locator(".admin3-root")).toBeVisible();
        await expect(page.locator(".creator-studio-content .loading-panel")).toHaveCount(0);
        expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
        await page.screenshot({ path: testInfo.outputPath(`admin3-${route}-${device}.png`), fullPage: false });
      }
      expect(errors).toEqual([]);
    });
  });
}
