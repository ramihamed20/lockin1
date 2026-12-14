import { storeApi } from "../../api/store.js";
import { writeAccountThemeCache } from "./storeThemeState.js";

/** Called only after the shell verifies the active account. */
export async function syncAccountStore(userId, cached, signal, setActiveTheme, setBalance) {
  if (signal.aborted) return;
  if (cached?.pendingThemeCode) {
    const applied = await storeApi.applyTheme(cached.pendingThemeCode, false, signal);
    if (signal.aborted) return;
    setActiveTheme(applied.active_theme);
    writeAccountThemeCache(userId, { activeTheme: applied.active_theme, pendingThemeCode: null });
  }
  const summary = await storeApi.summary(signal);
  if (signal.aborted) return;
  setBalance(summary.balance ?? 0);
  setActiveTheme(summary.active_theme ?? null);
  writeAccountThemeCache(userId, {
    activeTheme: summary.active_theme ?? null,
    ownedThemeCodes: summary.owned_theme_codes ?? []
  });
}
