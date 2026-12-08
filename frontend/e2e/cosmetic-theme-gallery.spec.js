import { expect, test } from "@playwright/test";
import { mockStudentApi } from "./helpers/mock-student-api.js";

test.use({ serviceWorkers: "block" });

for (const locale of ["en", "ar"]) {
  test(`isolated theme gallery selects all draft themes and switches sample screens (${locale})`, async ({ page }) => {
    await mockStudentApi(page);
    await page.addInitScript((language) => localStorage.setItem("lock-in.locale", language), locale);
    await page.setViewportSize({ width: locale === "ar" ? 390 : 1440, height: 844 });
    await page.goto("/#/store?preview=themes");
    const gallery = page.getByTestId("cosmetic-gallery");
    const sample = gallery.getByTestId("cosmetic-sample");
    await expect(gallery).toBeVisible();
    const before = await page.evaluate(() => ({
      theme: document.documentElement.dataset.theme,
      settings: localStorage.getItem("lock-in.theme.settings")
    }));
    const options = gallery.getByRole("radio");
    await expect(options).toHaveCount(12);
    for (let index = 0; index < 12; index++) {
      const option = options.nth(index);
      const id = await option.getAttribute("value");
      await option.check();
      await expect(sample).toHaveAttribute("data-preview-theme", id);
    }
    const screens = gallery.getByRole("button");
    await expect(screens).toHaveCount(3);
    await screens.nth(1).click();
    await expect(sample.getByText("Anatomy", { exact: true })).toBeVisible();
    await screens.nth(2).click();
    await expect(sample.locator(".cosmetic-sample-profile")).toBeVisible();
    expect(await page.evaluate(() => ({
      theme: document.documentElement.dataset.theme,
      settings: localStorage.getItem("lock-in.theme.settings")
    }))).toEqual(before);
    expect(await gallery.evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
    await page.goto("/#/store");
    await expect(gallery).toHaveCount(0);
  });
}
