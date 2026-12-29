import { useSettingsLoading } from "./SettingsPanel.jsx";
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { storeApi } from "../../api/store.js";
import { useI18n } from "../I18nProvider.jsx";
import { ErrorPanel } from "../ui/index.jsx";
import {
  STORE_THEMES_BY_CODE,
  applyStoreThemeToDocument,
  readAccountThemeCache,
  writeAccountThemeCache
} from "../../lib/themes/storeThemeEngine.js";

/**
 * Functional Owned Store Themes & Reset-to-Default section inside Settings -> Appearance.
 * Supports online server persistence and offline switching for previously confirmed owned themes.
 */
export default function AppearanceThemesSection({
  userId,
  activeStoreTheme,
  onActiveThemeChange,
  onResetDefault
}) {
  const { locale } = useI18n();
  const isAr = locale === "ar";
  const [ownedThemes, setOwnedThemes] = useState(() => {
    const cached = readAccountThemeCache(userId);
    const codes = cached?.ownedThemeCodes || [];
    return codes.map((code) => STORE_THEMES_BY_CODE[code]).filter(Boolean);
  });
  const [busyCode, setBusyCode] = useState("");
  const [initializing, setInitializing] = useState(() => Boolean(userId && !readAccountThemeCache(userId)?.ownedThemeCodes));
  useSettingsLoading(initializing);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!userId) return;
    const controller = new AbortController();
    storeApi.themes(controller.signal)
      .then((res) => {
        const owned = (res.themes || []).filter((item) => item.owned);
        setOwnedThemes(owned);
        writeAccountThemeCache(userId, {
          activeTheme: res.active_theme,
          ownedThemeCodes: owned.map((item) => item.code)
        });
      })
      .catch(() => {
        // Offline or store disabled: fall back cleanly to account-isolated cached owned themes.
      })
      .finally(() => { if (!controller.signal.aborted) setInitializing(false); });
    return () => controller.abort();
  }, [userId]);

  const handleApplyOwned = useCallback(async (theme) => {
    if (busyCode) return;
    setBusyCode(theme.code);
    setError("");
    const nextActive = {
      source: "store",
      code: theme.code,
      title_en: theme.title_en,
      title_ar: theme.title_ar || theme.title_en,
      color_scheme: theme.color_scheme,
      palette: theme.palette,
      auto_theme: false
    };
    // Apply immediately for responsive feedback & offline support
    applyStoreThemeToDocument(nextActive);
    onActiveThemeChange?.(nextActive);
    writeAccountThemeCache(userId, {
      activeTheme: nextActive,
      pendingThemeCode: typeof navigator !== "undefined" && !navigator.onLine ? theme.code : null
    });

    if (typeof navigator !== "undefined" && !navigator.onLine) {
      setBusyCode("");
      return;
    }

    try {
      const res = await storeApi.applyTheme(theme.code, false);
      applyStoreThemeToDocument(res.active_theme);
      onActiveThemeChange?.(res.active_theme);
      writeAccountThemeCache(userId, { activeTheme: res.active_theme, pendingThemeCode: null });
    } catch (err) {
      setError(err?.message || (isAr ? "تعذّر حفظ الثيم على السيرفر." : "Could not save theme on server."));
    } finally {
      setBusyCode("");
    }
  }, [busyCode, isAr, onActiveThemeChange, userId]);

  return (
    <div className="ui-group-block settings-v2-block" id="settings-owned-themes">
      <div className="settings-v2-group-head">
        <h3 className="ui-group-title" id="settings-owned-themes-heading" tabIndex={-1}>
          {isAr ? "الثيمات المملوكة" : "Owned themes"}
        </h3>
      </div>
      {ownedThemes.length > 0 ? (
        <div className="settings-owned-grid" data-testid="appearance-owned-themes">
          {ownedThemes.map(theme => {
            const isActive = activeStoreTheme?.source === "store" && activeStoreTheme?.code === theme.code;
            const colors = theme.palette || {};
            return <button key={theme.code} type="button" className="settings-owned-tile" aria-pressed={isActive} disabled={Boolean(busyCode)} onClick={() => void handleApplyOwned(theme)}>
              <span className="settings-owned-art" aria-hidden="true" style={/** @type {import("react").CSSProperties} */ ({"--theme-background": colors.background, "--theme-surface": colors.surface, "--theme-accent": colors.accent})}>
                {isActive && <span className="settings-owned-active">✓</span>}
              </span>
              <strong dir="auto">{isAr ? theme.title_ar || theme.title_en : theme.title_en}</strong>
            </button>;
          })}
        </div>
      ) : <p className="settings-owned-empty">{isAr ? "ستظهر هنا الثيمات التي تضيفها من المتجر." : "Themes you get from the store will appear here."}</p>}
      <div className="settings-tile-actions">
        <button type="button" className="btn btn-outline compact" onClick={() => onResetDefault?.()} disabled={Boolean(busyCode)}>{isAr ? "استعادة الافتراضي" : "Reset default"}</button>
        <Link className="btn btn-primary compact" to="/store">{isAr ? "المتجر" : "Theme store"}</Link>
      </div>
      {error && <ErrorPanel message={error} />}
    </div>
  );
}
