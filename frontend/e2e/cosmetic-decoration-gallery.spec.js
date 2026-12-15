import { expect, test } from "@playwright/test";
import { mockStudentApi } from "./helpers/mock-student-api.js";

test.use({ serviceWorkers: "block" });

for (const locale of ["ar", "en"]) {
  test(`decoration preview combines independent slots and resets (${locale})`, async ({ page }) => {
    await mockStudentApi(page);
    await page.addInitScript((value) => localStorage.setItem("lock-in.locale", value), locale);
    await page.setViewportSize({ width: locale === "ar" ? 390 : 1180, height: 820 });
    await page.goto("/#/store?preview=decorations");
    const gallery = page.getByTestId("decoration-gallery");
    const sample = gallery.getByTestId("decoration-composition");
    await expect(gallery).toBeVisible();
    const originalTheme = await page.evaluate(() => document.documentElement.dataset.theme);
    const categories = gallery.locator(".decoration-category button");
    for (const [index, attr, id] of [[0, "data-frame", "ocean-ring"], [1, "data-banner", "ocean-wave"], [2, "data-timer", "ocean-timer"]]) {
      await categories.nth(index).click();
      const options = gallery.getByRole("radio");
      await expect(options).toHaveCount(6);
      await options.nth(1).check();
      await expect(sample).toHaveAttribute(attr, id);
    }
    await expect(sample).toHaveAttribute("data-frame", "ocean-ring");
    await expect(sample).toHaveAttribute("data-banner", "ocean-wave");
    await sample.getByRole("button").click();
    await expect(sample).toHaveAttribute("data-frame", "gold-ring");
    await expect(sample).toHaveAttribute("data-banner", "night-sky");
    await expect(sample).toHaveAttribute("data-timer", "classic-timer");
    expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe(originalTheme);
    expect(await gallery.evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
  });
}
