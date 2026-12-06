import { useI18n } from "../I18nProvider.jsx";
import { SMART_SHEET_STATES } from "../../offline/smartSheetLoader.js";
import "../../styles/smart-sheet.css";

/**
 * Slim horizontal progress bar rendered directly beneath a clicked sheet card
 * or lightweight direct-entry preparation header.
 *
 * - 3.5px hairline track using Lock-in theme accent tokens
 * - Real byte-based percentage (or honest indeterminate pulse when length is unknown)
 * - Accessible `role="progressbar"` + polite status text + RTL/LTR logical CSS
 * - Compact inline Cancel / Retry / Open-without-saving actions
 */
export function SmartSheetProgressBar({
  snapshot,
  onCancel = null,
  onRetry = null,
  onStreamFallback = null,
  compact = false
}) {
  const { t, locale } = useI18n();
  if (!snapshot || snapshot.state === SMART_SHEET_STATES.IDLE || snapshot.state === SMART_SHEET_STATES.READY || snapshot.state === SMART_SHEET_STATES.CACHED || snapshot.state === SMART_SHEET_STATES.CANCELLED) {
    return null;
  }

  const { state, percent = 0, indeterminate = false, error = "", canStreamFallback = false } = snapshot;
  const isAr = locale === "ar";
  const isError = state === SMART_SHEET_STATES.FAILED
    || state === SMART_SHEET_STATES.INTERRUPTED
    || state === SMART_SHEET_STATES.ACCESS_DENIED
    || state === SMART_SHEET_STATES.STORAGE_UNAVAILABLE;
  const isBusy = state === SMART_SHEET_STATES.CHECKING_ACCESS
    || state === SMART_SHEET_STATES.DOWNLOADING
    || state === SMART_SHEET_STATES.VERIFYING
    || state === SMART_SHEET_STATES.SAVING;

  let label = "";
  if (state === SMART_SHEET_STATES.CHECKING_ACCESS) {
    label = t("smartSheet.checkingAccess");
  } else if (state === SMART_SHEET_STATES.DOWNLOADING) {
    label = indeterminate
      ? t("smartSheet.downloadingUnknown")
      : t("smartSheet.downloadingPercent", { percent: Math.max(0, Math.min(100, Math.round(percent))) });
  } else if (state === SMART_SHEET_STATES.VERIFYING) {
    label = t("smartSheet.verifying");
  } else if (state === SMART_SHEET_STATES.SAVING) {
    label = t("smartSheet.saving");
  } else if (state === SMART_SHEET_STATES.ACCESS_DENIED) {
    label = error || t("smartSheet.accessDenied");
  } else if (state === SMART_SHEET_STATES.STORAGE_UNAVAILABLE) {
    label = snapshot.reason === "too_large_for_device"
      ? t("smartSheet.tooLargeForDevice")
      : t("smartSheet.storageUnavailable");
  } else if (state === SMART_SHEET_STATES.INTERRUPTED) {
    label = t("smartSheet.interrupted");
  } else {
    label = error || t("smartSheet.failed");
  }

  const showIndeterminate = isBusy && (indeterminate || state === SMART_SHEET_STATES.CHECKING_ACCESS);
  const clamped = Math.max(0, Math.min(100, Math.round(percent)));
  const fillScale = showIndeterminate ? 1 : (state === SMART_SHEET_STATES.VERIFYING || state === SMART_SHEET_STATES.SAVING ? 1 : clamped / 100);

  return (
    <div
      className={`smart-sheet-progress${compact ? " is-compact" : ""}${isError ? " is-error" : ""}`}
      data-smart-sheet-state={state}
      dir={isAr ? "rtl" : "ltr"}
    >
      <div
        className={`smart-sheet-progress__track${showIndeterminate ? " is-indeterminate" : ""}`}
        role="progressbar"
        aria-label={t("smartSheet.progressAria")}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={showIndeterminate ? undefined : clamped}
        aria-valuetext={label}
      >
        <span
          className="smart-sheet-progress__fill"
          style={showIndeterminate ? undefined : { transform: `scaleX(${fillScale})` }}
        />
      </div>
      <div className="smart-sheet-progress__meta">
        <span className="smart-sheet-progress__label" role="status" aria-live="polite">{label}</span>
        <span className="smart-sheet-progress__actions">
          {isBusy && onCancel && (
            <button
              type="button"
              className="smart-sheet-progress__btn"
              onClick={(event) => { event.preventDefault(); event.stopPropagation(); onCancel(); }}
            >
              {t("common.cancel")}
            </button>
          )}
          {(state === SMART_SHEET_STATES.FAILED || state === SMART_SHEET_STATES.INTERRUPTED) && onRetry && (
            <button
              type="button"
              className="smart-sheet-progress__btn is-primary"
              onClick={(event) => { event.preventDefault(); event.stopPropagation(); onRetry(); }}
            >
              {t("common.tryAgain")}
            </button>
          )}
          {state === SMART_SHEET_STATES.STORAGE_UNAVAILABLE && canStreamFallback && onStreamFallback && (
            <button
              type="button"
              className="smart-sheet-progress__btn is-primary"
              onClick={(event) => { event.preventDefault(); event.stopPropagation(); onStreamFallback(); }}
            >
              {t("smartSheet.openWithoutSaving")}
            </button>
          )}
        </span>
      </div>
    </div>
  );
}
