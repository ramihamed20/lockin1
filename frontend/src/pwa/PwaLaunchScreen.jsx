import { useEffect, useRef } from "react";
import { Check, Plus } from "lucide-react";
import { assetPath } from "../lib/utils.js";
import { useI18n } from "../components/I18nProvider.jsx";

export function PwaLaunchScreen({ status, platform, busy, error, onInstall, onContinue }) {
  const { t } = useI18n();
  const headingRef = useRef(null);

  useEffect(() => {
    headingRef.current?.focus({ preventScroll: true });
  }, []);

  const content = {
    checking: ["pwa.checking.title", "pwa.checking.body"],
    installable: ["pwa.installable.title", "pwa.installable.body"],
    "ios-instructions": ["pwa.ios.title", platform.safari ? "pwa.ios.safariBody" : "pwa.ios.browserBody"],
    "manual-install": ["pwa.manual.title", "pwa.manual.body"],
    unsupported: ["pwa.unsupported.title", "pwa.unsupported.body"],
    error: ["pwa.error.title", "pwa.error.body"]
  }[status] || ["pwa.checking.title", "pwa.checking.body"];

  const continueLabel = platform.ios && platform.safari ? t("pwa.continueSafari") : t("pwa.continueBrowser");
  const showIosSteps = status === "ios-instructions";
  const showManualSteps = status === "manual-install";

  return (
    <section className="pwa-launch-screen" role="dialog" aria-modal="true" aria-labelledby="pwa-launch-title">
      <div className="pwa-launch-shell">
        <header className="pwa-launch-brand" aria-label={t("app.name")}>
          <img src={assetPath("/icons/lockin-logo.svg")} alt="" draggable="false" />
          <strong>lock-in</strong>
        </header>

        <div className="pwa-launch-copy" aria-live="polite">
          <h1 id="pwa-launch-title" ref={headingRef} tabIndex={-1}>{t(content[0])}</h1>
          <p>{error || t(content[1])}</p>
        </div>

        {status === "checking" && (
          <div className="pwa-launch-check" role="status">
            <span className="pwa-launch-progress" aria-hidden="true"><span /></span>
            <span>{t("pwa.checking.status")}</span>
          </div>
        )}

        {status === "installable" && (
          <ul className="pwa-launch-benefits" aria-label={t("pwa.benefitsLabel")}>
            {["pwa.benefit.launch", "pwa.benefit.fullscreen", "pwa.benefit.offline"].map((key) => (
              <li key={key}><Check size={18} strokeWidth={1.8} aria-hidden="true" />{t(key)}</li>
            ))}
          </ul>
        )}

        {(showIosSteps || showManualSteps) && (
          <ol className="pwa-launch-steps">
            {(showIosSteps
              ? ["pwa.ios.step1", "pwa.ios.step2", "pwa.ios.step3"]
              : ["pwa.manual.step1", "pwa.manual.step2"]
            ).map((key) => <li key={key}>{t(key)}</li>)}
          </ol>
        )}

        <div className="pwa-launch-actions">
          {status === "installable" && (
            <button className="btn btn-primary" type="button" onClick={onInstall} disabled={busy}>
              <Plus size={18} strokeWidth={1.8} aria-hidden="true" />
              {busy ? t("pwa.installing") : t("pwa.install")}
            </button>
          )}
          <button className={status === "installable" ? "btn btn-soft" : "btn btn-primary"} type="button" onClick={onContinue}>
            {continueLabel}
          </button>
        </div>

        <p className="pwa-launch-footnote">{t("pwa.optional")}</p>
      </div>
    </section>
  );
}
