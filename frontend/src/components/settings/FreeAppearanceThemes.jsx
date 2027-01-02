import "../../styles/route-settings.css";
import { useI18n } from "../I18nProvider.jsx";
import { CUSTOM_APPEARANCE_CATALOG, freeAppearanceTheme } from "../../lib/themes/appearanceCatalog.js";
import { writeAccountThemeCache } from "../../lib/themes/storeThemeState.js";

export default function FreeAppearanceThemes({ userId, activeTheme, onActiveThemeChange, onResetDefault = undefined }) {
  const { locale } = useI18n();
  const ar = locale === "ar";
  function select(code) {
    const next = freeAppearanceTheme(code);
    if (!next || !userId) return;
    writeAccountThemeCache(userId, { activeTheme: next, pendingThemeCode: null });
    onActiveThemeChange?.(next);
  }
  return (
    <section className="ui-group-block settings-v2-block" id="settings-owned-themes">
      <div className="settings-v2-group-head">
        <h3 className="ui-group-title" id="settings-owned-themes-heading" tabIndex={-1}>{ar ? "ثيمات مجانية" : "Free themes"}</h3>
      </div>
      <p className="settings-owned-empty">{ar ? "اختر مظهر الدراسة. يُحفظ اختيارك على هذا الجهاز." : "Choose your study appearance. Your selection is saved on this device."}</p>
      <div className="settings-owned-grid" data-testid="free-appearance-themes">
        {CUSTOM_APPEARANCE_CATALOG.map(theme => {
          const active = activeTheme?.source === "appearance" && activeTheme.code === theme.code;
          const colors = theme.palette;
          return (
            <button key={theme.code} type="button" className="settings-owned-tile" aria-pressed={active} onClick={() => select(theme.code)}>
              <span className="settings-owned-art" aria-hidden="true" style={/** @type {import("react").CSSProperties} */ ({"--theme-background": colors.background, "--theme-surface": colors.surface, "--theme-accent": colors.accent})}>
                {active && <span className="settings-owned-active">✓</span>}
              </span>
              <strong dir="auto">{ar ? theme.title_ar : theme.title_en}</strong>
            </button>
          );
        })}
      </div>
      {onResetDefault && <div className="settings-tile-actions"><button type="button" className="btn btn-outline compact" onClick={onResetDefault}>{ar ? "استعادة الافتراضي" : "Reset default"}</button></div>}
    </section>
  );
}
