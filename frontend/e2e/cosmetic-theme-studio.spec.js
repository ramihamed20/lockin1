import { expect, test } from "@playwright/test";
import { mockStudentApi } from "./helpers/mock-student-api.js";

test.use({ serviceWorkers: "block" });

test("theme studio validates an unsafe draft and resets without changing account theme", async ({ page }) => {
  await mockStudentApi(page);
  await page.goto("/#/store?preview=studio");
  const gallery = page.getByTestId("cosmetic-gallery");
  await expect(gallery).toBeVisible();
  const original = await page.evaluate(() => ({
    theme: document.documentElement.dataset.theme,
    settings: localStorage.getItem("lock-in.theme.settings")
  }));
  await gallery.getByRole("button", { name: /Try Theme Studio|تجربة استوديو المظاهر/ }).click();
  const studio = page.getByTestId("cosmetic-studio");
  await expect(studio).toBeVisible();
  const colors = studio.locator('input[type="color"]');
  await expect(colors).toHaveCount(6);
  await colors.nth(2).fill("#191b20");
  await expect(studio.getByTestId("cosmetic-studio-validation")).toContainText(/Insufficient contrast|تباين غير كافٍ/);
  await studio.getByRole("button", { name: /Reset original colors|استعادة الألوان الأصلية/ }).click();
  await expect(studio.getByTestId("cosmetic-studio-validation")).toContainText("7/7");
  await expect(colors.nth(2)).toHaveValue("#f4f4f5");
  expect(await page.evaluate(() => ({
    theme: document.documentElement.dataset.theme,
    settings: localStorage.getItem("lock-in.theme.settings")
  }))).toEqual(original);
});
