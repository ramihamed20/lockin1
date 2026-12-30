import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { encode } from "uqr";
import { Icon } from "../../lib/icons.jsx";
import { qrLoginApi } from "../../api/qrLogin.js";
import { useI18n } from "../I18nProvider.jsx";

function formatCountdown(seconds) {
  const safe = Math.max(0, Math.ceil(Number(seconds) || 0));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

function QrMatrixSvg({ value, label }) {
  const matrix = useMemo(() => {
    if (!value) return null;
    try {
      const encoded = encode(value, { ecc: "M", border: 0 });
      return encoded.data;
    } catch {
      return null;
    }
  }, [value]);

  if (!matrix) return null;
  const size = matrix.length;
  const cells = [];
  for (let y = 0; y < size; y += 1) {
    const row = matrix[y];
    for (let x = 0; x < size; x += 1) {
      if (row[x]) {
        cells.push(`M${x},${y}h1v1h-1z`);
      }
    }
  }

  return (
    <svg
      role="img"
      aria-label={label}
      viewBox={`0 0 ${size} ${size}`}
      shapeRendering="crispEdges"
    >
      <rect width={size} height={size} fill="#ffffff" />
      <path d={cells.join("")} fill="#09090b" />
    </svg>
  );
}

/**
 * New-device QR login dialog (desktop) / bottom sheet (mobile).
 * Lazy-loaded from AuthPage so QR encoding adds 0 bytes to the main bundle.
 */
export default function QrLoginModal({ open, remember, onClose, onAuthed }) {
  const { direction, t } = useI18n();
  const [status, setStatus] = useState("generating");
  const [challenge, setChallenge] = useState(null);
  const [remainingSeconds, setRemainingSeconds] = useState(0);
  const [networkIssue, setNetworkIssue] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");

  const challengeRef = useRef(null);
  const activeRunRef = useRef(0);
  const pollTimerRef = useRef(null);
  const inFlightRef = useRef(null);
  const startControllerRef = useRef(null);
  const backoffRef = useRef(0);
  const mountedRef = useRef(true);

  const stopPolling = useCallback(() => {
    if (pollTimerRef.current) {
      window.clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }
    if (inFlightRef.current) {
      inFlightRef.current.abort();
      inFlightRef.current = null;
    }
  }, []);

  const startChallenge = useCallback(async () => {
    stopPolling();
    if (startControllerRef.current) {
      startControllerRef.current.abort();
      startControllerRef.current = null;
    }
    const runId = ++activeRunRef.current;
    backoffRef.current = 0;
    setStatus("generating");
    setErrorMessage("");
    setNetworkIssue(false);
    setChallenge(null);
    challengeRef.current = null;

    const controller = new AbortController();
    startControllerRef.current = controller;
    try {
      const created = await qrLoginApi.start({ remember, signal: controller.signal });
      if (!mountedRef.current || activeRunRef.current !== runId) return;
      challengeRef.current = created;
      setChallenge(created);
      setStatus("pending");
      const deadline = Date.parse(created.expiresAt) || (Date.now() + created.expiresIn * 1000);
      setRemainingSeconds(Math.max(0, Math.ceil((deadline - Date.now()) / 1000)));
    } catch (error) {
      if (error?.name === "AbortError" || !mountedRef.current || activeRunRef.current !== runId) return;
      setStatus("error");
      setErrorMessage(error?.message || t("auth.qr.errorGeneric"));
    } finally {
      if (startControllerRef.current === controller) startControllerRef.current = null;
    }
  }, [remember, stopPolling, t]);

  // Start a fresh challenge when opened; cancel & clean up when closed/unmounted.
  useEffect(() => {
    mountedRef.current = true;
    if (open) {
      void startChallenge();
    } else {
      stopPolling();
      startControllerRef.current?.abort();
      startControllerRef.current = null;
    }
    return () => {
      mountedRef.current = false;
      activeRunRef.current += 1;
      stopPolling();
      startControllerRef.current?.abort();
      startControllerRef.current = null;
    };
  }, [open, startChallenge, stopPolling]);

  // Wall-clock 1s countdown synced to server expiresAt.
  useEffect(() => {
    if (!open || !challenge?.expiresAt) return undefined;
    if (!["pending", "scanned"].includes(status)) return undefined;
    const deadline = Date.parse(challenge.expiresAt);
    if (!Number.isFinite(deadline)) return undefined;

    const tick = () => {
      const left = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
      setRemainingSeconds(left);
      if (left <= 0) {
        stopPolling();
        setStatus("expired");
      }
    };
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [challenge?.expiresAt, open, status, stopPolling]);

  // Visibility-aware polling with exponential backoff and duplicate-request prevention.
  // Intentionally keyed on challengeId (not status) so pending -> scanned -> approved
  // transitions never trigger effect cleanup and abort the in-flight complete() call.
  useEffect(() => {
    if (!open || !challenge?.challengeId) return undefined;

    const runId = activeRunRef.current;
    const baseInterval = Math.max(2000, Number(challenge.pollIntervalMs || 2500));
    let terminal = false;

    const scheduleNext = (delayMs) => {
      if (terminal || !mountedRef.current || activeRunRef.current !== runId) return;
      if (pollTimerRef.current) window.clearTimeout(pollTimerRef.current);
      pollTimerRef.current = window.setTimeout(() => {
        void pollOnce();
      }, delayMs);
    };

    const pollOnce = async () => {
      if (terminal || !mountedRef.current || activeRunRef.current !== runId) return;
      if (inFlightRef.current) return;
      if (document.visibilityState === "hidden") {
        // Pause polling while backgrounded; visibilitychange will resume immediately.
        return;
      }

      const controller = new AbortController();
      inFlightRef.current = controller;
      try {
        const result = await qrLoginApi.status(challenge.challengeId, { signal: controller.signal });
        if (!mountedRef.current || activeRunRef.current !== runId) return;
        backoffRef.current = 0;
        setNetworkIssue(false);

        if (result.status === "approved") {
          terminal = true;
          if (pollTimerRef.current) {
            window.clearTimeout(pollTimerRef.current);
            pollTimerRef.current = null;
          }
          setStatus("approved");
          const completeController = new AbortController();
          inFlightRef.current = completeController;
          try {
            const completed = await qrLoginApi.complete(challenge.challengeId, {
              signal: completeController.signal
            });
            if (!mountedRef.current || activeRunRef.current !== runId) return;
            setStatus("signed_in");
            onAuthed?.(completed.user, { newSession: true });
          } catch (completeError) {
            if (completeError?.name === "AbortError" || !mountedRef.current || activeRunRef.current !== runId) return;
            setStatus("error");
            setErrorMessage(completeError?.message || t("auth.qr.errorGeneric"));
          } finally {
            if (inFlightRef.current === completeController) inFlightRef.current = null;
          }
          return;
        }

        if (["denied", "expired", "cancelled", "consumed"].includes(result.status)) {
          terminal = true;
          stopPolling();
          setStatus(result.status === "consumed" ? "expired" : result.status);
          return;
        }

        setStatus(result.status === "scanned" ? "scanned" : "pending");
        scheduleNext(baseInterval);
      } catch (error) {
        if (error?.name === "AbortError" || !mountedRef.current || activeRunRef.current !== runId) return;
        const code = error?.code || "";
        if (code === "qr_expired" || code === "qr_invalid" || code === "qr_consumed") {
          terminal = true;
          stopPolling();
          setStatus("expired");
          return;
        }
        setNetworkIssue(true);
        backoffRef.current = Math.min(backoffRef.current + 1, 4);
        const backoffDelay = Math.min(15000, baseInterval * (2 ** backoffRef.current));
        scheduleNext(backoffDelay);
      } finally {
        if (inFlightRef.current === controller) inFlightRef.current = null;
      }
    };

    const onVisibilityChange = () => {
      if (!terminal && document.visibilityState === "visible" && mountedRef.current && activeRunRef.current === runId) {
        void pollOnce();
      }
    };

    document.addEventListener("visibilitychange", onVisibilityChange);
    scheduleNext(baseInterval);

    return () => {
      terminal = true;
      document.removeEventListener("visibilitychange", onVisibilityChange);
      stopPolling();
    };
  }, [challenge?.challengeId, challenge?.pollIntervalMs, onAuthed, open, stopPolling, t]);

  const handleCancel = useCallback(async () => {
    activeRunRef.current += 1;
    stopPolling();
    const currentId = challengeRef.current?.challengeId;
    if (currentId && ["pending", "scanned"].includes(status)) {
      try {
        await qrLoginApi.cancel(currentId);
      } catch {
        // Best-effort cancellation; server also expires automatically.
      }
    }
    onClose?.();
  }, [onClose, status, stopPolling]);

  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        void handleCancel();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleCancel, open]);

  if (!open) return null;

  const showRegenerate = ["expired", "denied", "cancelled", "error"].includes(status);
  const showCode = status === "pending" && Boolean(challenge?.qrUrl);
  const phase = showRegenerate ? "error" : status;
  const progressStep = ["approved", "signed_in"].includes(status) ? 3 : status === "scanned" ? 2 : 1;

  let statusPillText = t("auth.qr.waitingScan");
  let statusPillClass = "auth-qr-pill";
  if (status === "generating") statusPillText = t("auth.qr.generating");
  else if (status === "scanned") {
    statusPillText = t("auth.qr.waitingApproval");
    statusPillClass = "auth-qr-pill is-scanned";
  } else if (status === "approved") {
    statusPillText = t("auth.qr.approved");
    statusPillClass = "auth-qr-pill is-approved";
  } else if (status === "signed_in") {
    statusPillText = t("auth.qr.signedIn");
    statusPillClass = "auth-qr-pill is-approved";
  } else if (status === "denied") {
    statusPillText = t("auth.qr.denied");
    statusPillClass = "auth-qr-pill is-error";
  } else if (status === "expired") {
    statusPillText = t("auth.qr.expired");
    statusPillClass = "auth-qr-pill is-error";
  } else if (status === "cancelled") {
    statusPillText = t("auth.qr.cancelled");
    statusPillClass = "auth-qr-pill is-error";
  } else if (status === "error") {
    statusPillText = errorMessage || t("auth.qr.errorGeneric");
    statusPillClass = "auth-qr-pill is-error";
  } else if (networkIssue) {
    statusPillText = t("auth.qr.networkError");
    statusPillClass = "auth-qr-pill is-error";
  }

  return (
    <div
      className="auth-qr-backdrop"
      dir={direction}
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget) void handleCancel();
      }}
    >
      <div
        className="auth-qr-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="auth-qr-title"
        aria-describedby="auth-qr-desc"
      >
        <div className="auth-qr-dialog-head">
          <h2 id="auth-qr-title">{t("auth.qr.title")}</h2>
          <button
            type="button"
            className="auth-qr-close"
            onClick={() => void handleCancel()}
            aria-label={t("auth.qr.close")}
          >
            <Icon name="x" size={20} aria-hidden="true" />
          </button>
        </div>

        <div className="auth-qr-progress" aria-hidden="true">
          {[1, 2, 3].map(step => <span key={step} data-current={step === progressStep} data-complete={step < progressStep} />)}
        </div>

        <div className="auth-qr-frame" data-phase={phase} data-qr-url={challenge?.qrUrl || ""}>
          <div className="auth-qr-frame-content" key={phase}>
            {showCode ? (
              <QrMatrixSvg value={challenge.qrUrl} label={t("auth.qr.title")} />
            ) : status === "generating" ? (
              <span className="auth-v2-spinner" aria-hidden="true" />
            ) : (
              <span className="auth-qr-symbol" data-tone={showRegenerate ? "error" : status === "scanned" ? "waiting" : "success"} aria-hidden="true">
                <Icon name={showRegenerate ? "refresh-cw" : status === "scanned" ? "devices" : "check"} size={46} />
              </span>
            )}
          </div>
        </div>

        <div className="auth-qr-meta" role="status" aria-live="polite">
          <span className={statusPillClass} key={status}>{statusPillText}</span>
        </div>
        <p id="auth-qr-desc" className="auth-qr-instruction">
          {["pending", "generating"].includes(status) ? t("auth.qr.instruction") : ""}
        </p>
        {["pending", "scanned"].includes(status) && remainingSeconds > 0 && (
          <div className="auth-qr-countdown"><Icon name="clock" size={15} aria-hidden="true" />{t("auth.qr.expiresIn", { time: formatCountdown(remainingSeconds) })}</div>
        )}

        <div className="auth-qr-actions">
          {showRegenerate && (
            <button
              type="button"
              className="auth-v2-primary"
              onClick={() => void startChallenge()}
            >
              {t("auth.qr.generateNew")}
            </button>
          )}
          <button
            type="button"
            className="auth-v2-secondary"
            onClick={() => void handleCancel()}
          >
            {t("auth.qr.cancel")}
          </button>
        </div>
      </div>
    </div>
  );
}
