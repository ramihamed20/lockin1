import { useLocation } from "react-router-dom";
import { AlertTriangle, Sparkles } from "lucide-react";
import { useI18n } from "../I18nProvider.jsx";
import { usePwaUpdates } from "../../pwa/usePwaUpdates.js";
import { UPDATE_STATUS } from "../../pwa/updateManager.js";
import { isFeatureComingSoon } from "../../lib/featureAvailability.js";
import { usePendingRelease } from "../../pwa/usePendingRelease.js";
import { isNativeApp } from "../../platform/mobile/bridge.js";

function localizedReleaseText(value, locale) {
  return value?.[locale === "ar" ? "ar" : "en"] || value?.en || "";
}

/**
 * A quiet card, never a modal: finding an update must not interrupt a reader
 * mid-checkpoint, mid-exam, or mid-stroke. It applies only when they choose.
 */
export function PwaUpdatePrompt({ deferred = false }) {
  const location = useLocation();
  const { t, locale } = useI18n();
  const { status, dismissed, error, applyUpdate, dismiss } = usePwaUpdates();
  const inImmersiveWorkspace = (!isFeatureComingSoon("lock-in") && (location.pathname === "/lock-in"
    || location.pathname.startsWith("/lock-in/")))
    || location.pathname.endsWith("/workspace")
    || location.pathname.endsWith("/summary")
    || location.pathname.startsWith("/paper-workspace")
    || location.pathname.startsWith("/questions/attempts/");

  const updating = status === UPDATE_STATUS.UPDATING;
  const reloadRequired = status === UPDATE_STATUS.RELOAD_REQUIRED;
  const activationFailed = status === UPDATE_STATUS.AVAILABLE && error === "activation-failed";
  const visible = status === UPDATE_STATUS.AVAILABLE || updating || reloadRequired;
  const checkingPendingRelease = status === UPDATE_STATUS.AVAILABLE && !activationFailed;
  const pending = usePendingRelease(checkingPendingRelease);
  if (isNativeApp() || deferred || inImmersiveWorkspace || dismissed || !visible) return null;
  // Wait for the policy before rendering so a silent build never flashes a card.
  if (checkingPendingRelease && (pending === undefined || pending?.silentUpdate)) return null;

  const title = reloadRequired ? t("pwa.update.reloadTitle") : activationFailed ? t("pwa.update.paused") : pending ? t("pwa.update.titleVersion", { version: pending.version }) : t("pwa.update.title");
  const body = reloadRequired ? t("pwa.update.reloadBody") : activationFailed ? t("pwa.update.error") : updating ? t("pwa.update.applying") : pending ? localizedReleaseText(pending.summary, locale) : t("pwa.update.body");

  return (
    <aside className="pwa-update-prompt" role="status" aria-live="polite" data-update-status={status}>
      <div className="pwa-update-prompt__content">
        <span className="stat-icon pwa-update-prompt__icon">
          {activationFailed
            ? <AlertTriangle size={20} strokeWidth={1.8} aria-hidden="true" />
            : <Sparkles size={20} strokeWidth={1.8} aria-hidden="true" />}
        </span>
        <div>
          <h2>{title}</h2>
          <p>{body}</p>
        </div>
      </div>
      <div className="pwa-update-prompt__actions">
        <button className="btn btn-outline compact" type="button" onClick={dismiss} disabled={updating}>{t("pwa.update.later")}</button>
        <button className="btn btn-primary compact" type="button" aria-busy={updating || undefined} disabled={updating} onClick={() => { void applyUpdate(); }}>
          {updating ? t("pwa.update.updating") : reloadRequired ? t("pwa.update.reload") : t("pwa.update.now")}
        </button>
      </div>
    </aside>
  );
}
