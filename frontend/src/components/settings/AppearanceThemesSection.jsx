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
      });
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
      title_ar: theme.title_ar,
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
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.75rem", flexWrap: "wrap" }}>
        <h3 className="ui-group-title" style={{ margin: 0 }}>
          {isAr ? "الثيمات المملوكة" : "Owned Store Themes"}
        </h3>
        <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
          <button
            type="button"
            className="btn btn-soft"
            onClick={() => onResetDefault?.()}
            disabled={Boolean(busyCode)}
          >
            {isAr ? "استعادة الافتراضي" : "Reset to default"}
          </button>
          <Link className="btn btn-primary" to="/store">
            {isAr ? "استكشف الثيمات" : "Explore Themes"}
          </Link>
        </div>
      </div>

      {ownedThemes.length > 0 ? (
        <div className="store-v1-grid" style={{ marginTop: "0.75rem" }} data-testid="appearance-owned-themes">
          {ownedThemes.map((theme) => {
            const isActive = activeStoreTheme?.source === "store" && activeStoreTheme?.code === theme.code;
            return (
              <button
                key={theme.code}
                type="button"
                className={`store-theme-card ${isActive ? "is-active" : ""}`}
                style={{ textAlign: "start", cursor: "pointer", padding: "0.85rem" }}
                disabled={Boolean(busyCode)}
                onClick={() => void handleApplyOwned(theme)}
              >
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.5rem" }}>
                  <strong>{isAr ? theme.title_ar : theme.title_en}</strong>
                  <span className={`store-state-badge ${isActive ? "store-state-badge--active" : "store-state-badge--owned"}`}>
                    {isActive ? (isAr ? "مستخدم حاليًا" : "Active") : (isAr ? "مملوك" : "Owned")}
                  </span>
                </div>
                <div style={{ display: "flex", gap: "0.35rem", marginTop: "0.65rem" }} aria-hidden="true">
                  {[theme.palette?.background, theme.palette?.surface, theme.palette?.accent, theme.palette?.text].filter(Boolean).map((color, idx) => (
                    <span
                      key={idx}
                      style={{
                        width: 22,
                        height: 22,
                        borderRadius: 6,
                        background: color,
                        border: "1px solid var(--border-strong)"
                      }}
                    />
                  ))}
                </div>
              </button>
            );
          })}
        </div>
      ) : (
        <p className="ui-group-footer" style={{ marginTop: "0.6rem" }}>
          {isAr
            ? "لم تقتنِ ثيمات إضافية بعد. استكشف 15 ثيمًا جديدًا في المتجر باستخدام Lock Coin."
            : "You do not own any Store themes yet. Explore 15 new themes in the Store with Lock Coin."}
        </p>
      )}
      {error && <ErrorPanel message={error} />}
    </div>
  );
}
