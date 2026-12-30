import { useEffect, useState } from "react";
import { qrLoginApi } from "../../api/qrLogin.js";
import { Icon } from "../../lib/icons.jsx";
import { useI18n } from "../I18nProvider.jsx";

function formatCountdown(seconds) {
  const safe = Math.max(0, Math.ceil(Number(seconds) || 0));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

/**
 * Shared confirmation UI shown on an already-authenticated device after scanning
 * a Lock-in QR code (used by both `/qr-login` and Settings -> Link a device).
 * Never approves automatically — always requires explicit user confirmation.
 */
export function QrApprovalPanel({ token, onDone = undefined, onCancel = undefined }) {
  const { t } = useI18n();
  const [stage, setStage] = useState("loading"); // loading | review | approving | denying | approved | denied | error
  const [details, setDetails] = useState(null);
  const [remainingSeconds, setRemainingSeconds] = useState(0);
  const [errorMessage, setErrorMessage] = useState("");

  useEffect(() => {
    if (!token) {
      setStage("error");
      setErrorMessage(t("auth.qr.invalidToken"));
      return undefined;
    }
    const controller = new AbortController();
    setStage("loading");
    setErrorMessage("");
    (async () => {
      try {
        const result = await qrLoginApi.inspect(token, { signal: controller.signal });
        setDetails(result);
        const deadline = Date.parse(result?.expires_at || "") || (Date.now() + Number(result?.expires_in || 0) * 1000);
        setRemainingSeconds(Math.max(0, Math.ceil((deadline - Date.now()) / 1000)));
        setStage("review");
      } catch (error) {
        if (error?.name === "AbortError") return;
        setStage("error");
        setErrorMessage(error?.message || t("auth.qr.invalidToken"));
      }
    })();
    return () => controller.abort();
  }, [t, token]);

  useEffect(() => {
    if (stage !== "review" || !details?.expires_at) return undefined;
    const deadline = Date.parse(details.expires_at);
    if (!Number.isFinite(deadline)) return undefined;
    const tick = () => {
      const left = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
      setRemainingSeconds(left);
      if (left <= 0) {
        setStage("error");
        setErrorMessage(t("auth.qr.expired"));
      }
    };
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [details?.expires_at, stage, t]);

  async function handleApprove() {
    if (stage !== "review") return;
    setStage("approving");
    setErrorMessage("");
    try {
      await qrLoginApi.approve(token);
      setStage("approved");
      onDone?.("approved");
    } catch (error) {
      setStage("error");
      setErrorMessage(error?.message || t("auth.qr.invalidToken"));
    }
  }

  async function handleDeny() {
    if (stage !== "review") return;
    setStage("denying");
    setErrorMessage("");
    try {
      await qrLoginApi.deny(token);
      setStage("denied");
      onDone?.("denied");
    } catch (error) {
      setStage("error");
      setErrorMessage(error?.message || t("auth.qr.invalidToken"));
    }
  }

  if (stage === "loading") {
    return (
      <div className="auth-v2-verified-stage auth-qr-panel" role="status" aria-live="polite">
        <span className="auth-v2-spinner" aria-hidden="true" />
        <p className="auth-v2-verified-label">{t("auth.working")}</p>
      </div>
    );
  }

  if (stage === "approved") {
    return (
      <div className="auth-v2-code auth-qr-panel auth-qr-result" role="status">
        <span className="auth-qr-symbol" data-tone="success" aria-hidden="true"><Icon name="check" size={44} /></span>
        <h1>{t("auth.qr.approvedDoneTitle")}</h1>
        <p>{t("auth.qr.approvedDoneBody")}</p>
        {onCancel && (
          <div className="auth-qr-actions">
            <button type="button" className="auth-v2-primary" onClick={onCancel}>
              {t("auth.qr.backToApp")}
            </button>
          </div>
        )}
      </div>
    );
  }

  if (stage === "denied") {
    return (
      <div className="auth-v2-code auth-qr-panel auth-qr-result" role="status">
        <span className="auth-qr-symbol" data-tone="error" aria-hidden="true"><Icon name="x" size={44} /></span>
        <h1>{t("auth.qr.deniedDoneTitle")}</h1>
        <p>{t("auth.qr.deniedDoneBody")}</p>
        {onCancel && (
          <div className="auth-qr-actions">
            <button type="button" className="auth-v2-secondary" onClick={onCancel}>
              {t("auth.qr.backToApp")}
            </button>
          </div>
        )}
      </div>
    );
  }

  if (stage === "error") {
    return (
      <div className="auth-v2-form auth-qr-panel auth-qr-result">
        <span className="auth-qr-symbol" data-tone="error" aria-hidden="true"><Icon name="alert-triangle" size={38} /></span>
        <div className="auth-v2-heading">
          <h1>{t("auth.qr.approveTitle")}</h1>
        </div>
        <p className="form-alert error" role="alert">{errorMessage}</p>
        {onCancel && (
          <button type="button" className="auth-v2-secondary" onClick={onCancel}>
            {t("auth.qr.backToApp")}
          </button>
        )}
      </div>
    );
  }

  const device = details?.device || {};
  const busy = stage === "approving" || stage === "denying";

  return (
    <div className="auth-v2-form auth-qr-panel auth-qr-review">
      <span className="auth-qr-symbol" data-tone="waiting" aria-hidden="true"><Icon name="devices" size={36} /></span>
      <div className="auth-v2-heading">
        <h1>{t("auth.qr.approveTitle")}</h1>
        <p>{t("auth.qr.approveSubtitle")}</p>
      </div>

      <p className="auth-qr-warning" role="note">
        <Icon name="lock" size={18} aria-hidden="true" />
        <span>{t("auth.qr.approveWarning")}</span>
      </p>

      <dl className="auth-qr-details">
        <div className="auth-qr-details-row">
          <dt>{t("auth.qr.deviceType")}</dt>
          <dd>{device.device_type || "Device"}</dd>
        </div>
        <div className="auth-qr-details-row">
          <dt>{t("auth.qr.os")}</dt>
          <dd>{device.os || "Unknown OS"}</dd>
        </div>
        <div className="auth-qr-details-row">
          <dt>{t("auth.qr.browser")}</dt>
          <dd>{device.browser || "Browser"}</dd>
        </div>
        {device.location && (
          <div className="auth-qr-details-row">
            <dt>{t("auth.qr.location")}</dt>
            <dd>{device.location}</dd>
          </div>
        )}
        <div className="auth-qr-details-row">
          <dt>{t("auth.qr.expires")}</dt>
          <dd dir="ltr">{formatCountdown(remainingSeconds)}</dd>
        </div>
      </dl>

      <p className="auth-qr-note">{t("auth.qr.metadataNote")}</p>

      <div className="auth-qr-actions">
        <button
          type="button"
          className="auth-v2-primary"
          disabled={busy}
          aria-busy={stage === "approving" || undefined}
          onClick={() => void handleApprove()}
        >
          {stage === "approving" && <span className="auth-v2-spinner auth-v2-spinner-light" aria-hidden="true" />}
          <span>{stage === "approving" ? t("auth.qr.approving") : t("auth.qr.approveAction")}</span>
        </button>
        <button
          type="button"
          className="auth-v2-secondary"
          disabled={busy}
          onClick={() => void handleDeny()}
        >
          {stage === "denying" ? t("auth.qr.denying") : t("auth.qr.denyAction")}
        </button>
      </div>
    </div>
  );
}
