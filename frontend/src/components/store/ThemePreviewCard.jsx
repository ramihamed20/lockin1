import { deriveThemeCssVars } from "../../lib/themes/storeThemeEngine.js";
import LockCoinIcon from "./LockCoinIcon.jsx";

export default function ThemePreviewCard({
  theme,
  locale = "ar",
  isPreviewing = false,
  canPurchase = true,
  busy = false,
  onPreview,
  onBuy,
  onApply
}) {
  const isAr = locale === "ar";
  const title = theme.title_en;
  const previewVars = deriveThemeCssVars(theme.palette, theme.color_scheme);
  const swatches = [
    theme.palette?.bg,
    theme.palette?.surface,
    theme.palette?.accent,
    theme.palette?.text
  ].filter(Boolean);

  return (
    <article
      className={`store-theme-card ${theme.active ? "is-active" : ""} ${isPreviewing ? "is-previewing" : ""}`}
      data-theme-code={theme.code}
      data-theme-state={theme.state}
    >
      {/* Clean mini Lock-in UI & color preview */}
      <div
        className="store-theme-mockup"
        style={/** @type {import("react").CSSProperties} */ (previewVars)}
        aria-hidden="true"
      >
        <div className="store-theme-mockup-bar">
          <span className="store-theme-mockup-dot" />
          <span className="store-theme-mockup-title">Lock-in</span>
          <span className="store-theme-mockup-pill">
            {theme.color_scheme === "dark" ? (isAr ? "داكن" : "Dark") : (isAr ? "فاتح" : "Light")}
          </span>
        </div>
        <div className="store-theme-mockup-grid">
          <div className="store-theme-mockup-card">
            <span className="store-theme-mockup-heading">{isAr ? "خطة اليوم" : "Today's Plan"}</span>
            <span className="store-theme-mockup-progress">
              <span className="store-theme-mockup-progress-fill" />
            </span>
          </div>
          <div className="store-theme-mockup-card store-theme-mockup-card--cta">
            <span className="store-theme-mockup-heading">{isAr ? "المواد" : "Materials"}</span>
            <span className="store-theme-mockup-btn">{isAr ? "ابدأ" : "Start"}</span>
          </div>
        </div>
        {swatches.length > 0 && (
          <div className="store-theme-swatches">
            {swatches.map((hex, index) => (
              <span
                key={`${theme.code}-sw-${index}`}
                className="store-theme-swatch"
                style={{ backgroundColor: hex }}
              />
            ))}
          </div>
        )}
      </div>

      <div className="store-theme-body">
        <div className="store-theme-head">
          <h3 className="store-theme-name" lang="en" dir="ltr">{title}</h3>
          {theme.active ? (
            <span className="store-state-badge store-state-badge--active">
              {isAr ? "مستخدم حاليًا" : "Active"}
            </span>
          ) : theme.owned ? (
            <span className="store-state-badge store-state-badge--owned">
              {isAr ? "مملوك" : "Owned"}
            </span>
          ) : (
            <span className="store-card-price" dir="ltr">
              <LockCoinIcon size={15} />
              <span>{theme.price_coins}</span>
            </span>
          )}
        </div>

        <div className="store-theme-actions">
          <button
            type="button"
            className={`store-btn store-btn-secondary store-btn-preview ${isPreviewing ? "is-selected" : ""}`}
            onClick={() => onPreview?.(theme)}
            disabled={busy}
          >
            {isPreviewing
              ? (isAr ? "إغلاق المعاينة" : "Stop preview")
              : (isAr ? "معاينة" : "Preview")}
          </button>

          {theme.active ? (
            <button type="button" className="store-btn store-btn-owned store-btn-main" disabled>
              {isAr ? "مملوك" : "Owned"}
            </button>
          ) : theme.owned ? (
            <button
              type="button"
              className="store-btn store-btn-primary store-btn-main"
              onClick={() => onApply?.(theme)}
              disabled={busy}
            >
              {isAr ? "تطبيق" : "Apply"}
            </button>
          ) : (
            <button
              type="button"
              className="store-btn store-btn-primary store-btn-main store-btn-buy"
              onClick={() => onBuy?.(theme)}
              disabled={busy || !canPurchase || !theme.can_afford}
            >
              <span>{isAr ? "شراء" : "Buy"}</span>
              <span className="store-price-chip" dir="ltr">
                <LockCoinIcon size={15} />
                <span>{theme.price_coins}</span>
              </span>
            </button>
          )}
        </div>
      </div>
    </article>
  );
}
