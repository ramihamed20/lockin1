import { useState } from "react";
import { useI18n } from "../../components/I18nProvider.jsx";
import { PALETTE_ROLES, paletteContrastReport } from "../../lib/cosmetics/scopedTheme.js";
import { validatePreviewPalette } from "../../lib/cosmetics/themePreview.js";

const labels = {
  background: ["Background", "الخلفية"],
  surface: ["Cards", "البطاقات"],
  text: ["Text", "النص"],
  muted: ["Secondary text", "النص الثانوي"],
  accent: ["Accent", "اللون المميز"],
  onAccent: ["Button text", "نص الزر"]
};

export default function ThemeStudio({ theme, renderPreview }) {
  const { locale } = useI18n();
  const ar = locale === "ar";
  const [draft, setDraft] = useState(() => ({ ...theme.palette }));
  const valid = validatePreviewPalette(draft);
  const report = paletteContrastReport(draft);
  const failed = report.filter((row) => !row.passes);
  const reset = () => setDraft({ ...theme.palette });

  return (
    <section className="cosmetic-studio" data-testid="cosmetic-studio" aria-labelledby="cosmetic-studio-title">
      <header>
        <h3 id="cosmetic-studio-title">{ar ? "استوديو المظاهر" : "Theme Studio"}</h3>
        <p>{ar ? "مسودة محلية للمعاينة فقط. لا تحفظ ولا تنشر أي تعديل." : "Local preview draft only. Changes are not saved or published."}</p>
      </header>
      <div className="cosmetic-studio-fields">
        {PALETTE_ROLES.map((role) => (
          <label className="cosmetic-studio-color" key={role}>
            <span>{labels[role][ar ? 1 : 0]}</span>
            <input type="color" value={draft[role]} onChange={(event) => {
              const value = event.currentTarget.value;
              setDraft((current) => ({ ...current, [role]: value }));
            }} />
            <code dir="ltr">{draft[role]}</code>
          </label>
        ))}
      </div>
      <div className="cosmetic-studio-validation" role="status" data-testid="cosmetic-studio-validation">
        <strong>{valid ? (ar ? "التباين صالح" : "Contrast passed") : (ar ? "تباين غير كافٍ" : "Insufficient contrast")}</strong>
        <span>{ar ? "فحوص ناجحة" : "Checks passed"}: {report.length - failed.length}/{report.length}</span>
        {failed.length > 0 && <ul>{failed.map(({ first, second, ratio }) => (
          <li key={first + second}>{labels[first][ar ? 1 : 0]} / {labels[second][ar ? 1 : 0]} — <bdi>{ratio?.toFixed(2) ?? "—"}:1</bdi></li>
        ))}</ul>}
        {!valid && <p>{ar ? "تظل المعاينة على الألوان الأصلية حتى تصحيح المسودة." : "The preview shows the original palette until the draft is corrected."}</p>}
      </div>
      <button type="button" className="btn btn-soft" onClick={reset}>{ar ? "استعادة الألوان الأصلية" : "Reset original colors"}</button>
      {renderPreview({ ...theme, palette: valid || theme.palette })}
    </section>
  );
}
