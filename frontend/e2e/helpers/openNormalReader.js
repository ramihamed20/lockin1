/**
 * Feature-specific reader tests begin at the same navigation state used by the
 * production sheet edition link (Materials.jsx: state.studyMode = "normal").
 * Do not re-exercise the optional study-mode chooser in every PDF/tool test.
 * Keep actual chooser interactions in the dedicated study-mode and integration
 * specs; this helper must not be used to test choosing or changing study modes.
 *
 * The HashRouter reads the standard React Router history state on startup.
 * This seeds that existing public navigation contract, not application internals
 * or DOM events, and does not change access checks, PDF loading or reader behavior.
 * @param {import("@playwright/test").Page} page
 * @param {string} route
 */
export async function openNormalReader(page, route) {
  const hash = route.slice(route.indexOf("#"));
  if (!hash.startsWith("#/materials/") || !hash.endsWith("/workspace")) {
    throw new Error("Expected a catalog workspace route");
  }
  await page.addInitScript((targetHash) => {
    if (location.hash !== targetHash) return;
    const state = history.state || {};
    // Preserve other navigation fields, just as the production edition link does.
    if (!state.usr?.studyMode) {
      history.replaceState({ ...state, usr: { ...state.usr, studyMode: "normal" } }, "");
    }
  }, hash);
  // Init scripts run on a new document, not on a same-document hash change.
  if (page.url() !== "about:blank") await page.goto("about:blank");
  await page.goto(route);
}
