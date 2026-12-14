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
  const title = isAr ? theme.title_ar : theme.title_en;
  const description = isAr ? theme.description_ar : theme.description_en;
  const previewVars = deriveThemeCssVars(theme.palette, theme.color_scheme);

  const stateLabel = {
    active: isAr ? "مستخدم حاليًا" : "Active",
    owned: isAr ? "مملوك" : "Owned",
    available: isAr ? "متاح للشراء" : "Available",
    insufficient_balance: isAr ? "رصيد غير كافٍ" : "Insufficient balance"
  }[theme.state] || (theme.owned ? (isAr ? "مملوك" : "Owned") : (isAr ? "متاح للشراء" : "Available"));

  return (
    <article
      className={`store-theme-card ${theme.active ? "is-active" : ""} ${isPreviewing ? "is-previewing" : ""}`}
      data-theme-code={theme.code}
      data-theme-state={theme.state}
    >
      {/* Real Lock-in mini UI preview using the theme's exact derived design tokens */}
      <div
        className="store-theme-mockup"
        style={/** @type {import("react").CSSProperties} */ (previewVars)}
        aria-hidden="true"
      >
        <div className="store-theme-mockup-bar">
          <span className="store-theme-mockup-dot" />
          <span className="store-theme-mockup-title">{isAr ? "Lock-in" : "Lock-in"}</span>
          <span className="store-theme-mockup-pill">{theme.color_scheme === "dark" ? (isAr ? "داكن" : "Dark") : (isAr ? "فاتح" : "Light")}</span>
        </div>
        <div className="store-theme-mockup-grid">
          <div className="store-theme-mockup-card">
            <span className="store-theme-mockup-heading">{isAr ? "خطة اليوم" : "Today's Plan"}</span>
            <span className="store-theme-mockup-sub">{isAr ? "قراءة + مراجعة" : "Reading + Review"}</span>
            <span className="store-theme-mockup-progress">
              <span className="store-theme-mockup-progress-fill" />
            </span>
          </div>
          <div className="store-theme-mockup-card store-theme-mockup-card--cta">
            <span className="store-theme-mockup-heading">{isAr ? "المواد" : "Materials"}</span>
            <span className="store-theme-mockup-btn">{isAr ? "ابدأ" : "Start"}</span>
          </div>
        </div>
      </div>

      <div className="store-theme-body">
        <div className="store-theme-head">
          <div>
            <h3 className="store-theme-name">{title}</h3>
            {description && <p className="store-theme-desc">{description}</p>}
          </div>
          <span className={`store-state-badge store-state-badge--${theme.state || "available"}`}>
            {stateLabel}
          </span>
        </div>

        <div className="store-theme-actions">
          <button
            type="button"
            className={`btn btn-soft store-btn-preview ${isPreviewing ? "is-selected" : ""}`}
            onClick={() => onPreview?.(theme)}
            disabled={busy}
          >
            {isPreviewing
              ? (isAr ? "إغلاق المعاينة" : "Stop preview")
              : (isAr ? "معاينة" : "Preview")}
          </button>

          {theme.active ? (
            <button type="button" className="btn btn-soft store-btn-main" disabled>
              {isAr ? "مستخدم حاليًا" : "Active"}
            </button>
          ) : theme.owned ? (
            <button
              type="button"
              className="btn btn-primary store-btn-main"
              onClick={() => onApply?.(theme)}
              disabled={busy}
            >
              {isAr ? "تطبيق" : "Apply"}
            </button>
          ) : (
            <button
              type="button"
              className="btn btn-primary store-btn-main store-btn-buy"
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
