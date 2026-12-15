import { expect } from "@playwright/test";

/** Wait for the real startup handoff before feature-specific input.
 * Visible controls can still be inert while the signature is playing.
 * Do not use this helper in tests of the signature or pending startup itself.
 * No CSS, animation, media preference, or app state is overridden.
 */
export async function waitForStartupReady(page) {
  await expect(page.locator("#root")).toHaveJSProperty("inert", false, { timeout: 15000 });
  await expect(page.locator("#startup-intro")).toHaveCount(0, { timeout: 15000 });
}
