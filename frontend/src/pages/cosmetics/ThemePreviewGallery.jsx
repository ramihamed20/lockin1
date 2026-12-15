import { useState } from "react";
import { useI18n } from "../../components/I18nProvider.jsx";
import { cssVars } from "../../lib/utils.js";
import { ProgressLine } from "../../components/ui/index.jsx";
import { resolveScopedTheme } from "../../lib/cosmetics/scopedTheme.js";
import ThemeStudio from "./ThemeStudio.jsx";
import { DRAFT_THEME_PREVIEWS, previewPaletteVariables } from "../../lib/cosmetics/themePreview.js";
import "./theme-preview-gallery.css";

const SCREENS = [
  ["dashboard", "nav.dashboard"],
  ["materials", "nav.materials"],
  ["profile", "common.profile"]
];

function ThemeSample({ theme, screen }) {
  const { t } = useI18n();
  const variables = previewPaletteVariables(theme.palette);
  const semantic = resolveScopedTheme(theme.palette);
  if (!variables || !semantic) return null;
  return (
    <div className="cosmetic-sample" data-testid="cosmetic-sample" data-preview-theme={theme.id} style={cssVars({ ...variables, ...semantic })}>
      <div className="cosmetic-sample-bar">
        <strong>Lock-in</strong>
        <span className="cosmetic-sample-accent">{t(SCREENS.find(([id]) => id === screen)?.[1] || "nav.dashboard")}</span>
      </div>
      {screen === "dashboard" && <>
        <div className="cosmetic-sample-panel">
          <strong>{t("dashboard.continueStudying")}</strong>
          <span className="cosmetic-sample-muted" dir="auto">Oral Histology</span>
          <ProgressLine value={64} />
          <span className="cosmetic-sample-action">{t("dashboard.resumeSheet")}</span>
        </div>
        <div className="cosmetic-sample-stats">
          <div className="cosmetic-sample-panel"><span className="cosmetic-sample-muted">{t("dashboard.level")}</span><strong>12</strong></div>
          <div className="cosmetic-sample-panel"><span className="cosmetic-sample-muted">XP</span><strong>4,250</strong></div>
        </div>
      </>}
      {screen === "materials" && ["Oral Histology", "Anatomy", "Physiology"].map((subject) => (
        <div className="cosmetic-sample-panel cosmetic-sample-subject" key={subject}>
          <strong dir="auto">{subject}</strong>
          <span className="cosmetic-sample-accent" aria-hidden="true">•</span>
        </div>
      ))}
      {screen === "profile" && <div className="cosmetic-sample-panel cosmetic-sample-profile">
        <span className="cosmetic-sample-avatar" aria-hidden="true">L</span>
        <strong>{t("common.profile")}</strong>
        <span className="cosmetic-sample-accent">{t("dashboard.level")} 12</span>
        <span className="cosmetic-sample-muted">4,250 XP</span>
      </div>}
    </div>
  );
}

export default function ThemePreviewGallery({ themes = DRAFT_THEME_PREVIEWS, allowStudio = false }) {
  const { t, locale } = useI18n();
  const [studioOpen, setStudioOpen] = useState(false);
  const [themeId, setThemeId] = useState(themes[0]?.id ?? "");
  const [screen, setScreen] = useState("dashboard");
  const selectedTheme = themes.find((theme) => theme.id === themeId) || themes[0];
  if (!selectedTheme) return null;

  return (
    <section className="cosmetic-gallery" aria-labelledby="cosmetic-gallery-title" data-testid="cosmetic-gallery">
      <header className="cosmetic-gallery-heading">
        <h2 id="cosmetic-gallery-title">{t("settings.themes")}</h2>
        <p>{locale === "ar" ? "معاينة تصميمية فقط؛ لا توجد عمليات شراء أو تفعيل للحساب." : "Design preview only; account activation and purchases are unavailable."}</p>
      </header>
      <div className="cosmetic-gallery-layout">
        <fieldset className="cosmetic-gallery-choices">
          <legend>{t("settings.chooseTheme")}</legend>
          <div className="cosmetic-gallery-grid">
            {themes.map((theme) => {
              const variables = previewPaletteVariables(theme.palette);
              if (!variables) return null;
              return (
                <label key={theme.id} className="cosmetic-gallery-choice">
                  <input type="radio" name="cosmetic-preview-theme" value={theme.id} checked={selectedTheme.id === theme.id} onChange={() => setThemeId(theme.id)} />
                  <span className="cosmetic-gallery-swatch" style={cssVars(variables)} aria-hidden="true">
                    <span /><span /><span />
                  </span>
                  <span className="cosmetic-gallery-name" dir="auto">{theme.name}</span>
                </label>
              );
            })}
          </div>
        </fieldset>
        <section className="cosmetic-gallery-preview" aria-labelledby="cosmetic-preview-title">
          <h3 id="cosmetic-preview-title" dir="auto">{t("settings.themePreviewNamed", { name: selectedTheme.name })}</h3>
          <div className="cosmetic-gallery-screens" role="group" aria-label={t("settings.themePreviewNamed", { name: selectedTheme.name })}>
            {SCREENS.map(([id, key]) => <button type="button" key={id} aria-pressed={screen === id} onClick={() => setScreen(id)}>{t(key)}</button>)}
          </div>
          {allowStudio && <button type="button" className="btn btn-soft" aria-expanded={studioOpen} onClick={() => setStudioOpen((open) => !open)}>{studioOpen ? (locale === "ar" ? "إغلاق الاستوديو" : "Close Theme Studio") : (locale === "ar" ? "تجربة استوديو المظاهر" : "Try Theme Studio")}</button>}
          {allowStudio && studioOpen ? <ThemeStudio key={selectedTheme.id} theme={selectedTheme} renderPreview={(theme) => <ThemeSample theme={theme} screen={screen} />} /> : <ThemeSample theme={selectedTheme} screen={screen} />}
        </section>
      </div>
    </section>
  );
}
