import { useExpressiveReveal } from "../../lib/useExpressiveReveal.js";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { biweeklyApi } from "../../api/biweekly.js";
import { Icon } from "../../lib/icons.jsx";
import { useI18n } from "../I18nProvider.jsx";
import "./biweekly.css";

const SEEN_KEY = "lock-in.weekly-summary.seen";

function readSeen() {
  try { return window.localStorage.getItem(SEEN_KEY) || ""; } catch { return ""; }
}

function writeSeen(id) {
  try { window.localStorage.setItem(SEEN_KEY, id); } catch { /* the card simply shows again next visit */ }
}

/**
 * Tells the student their weekly summary is ready once per closed week. The
 * card is a convenience: the summary also stays in Analysis and Review history.
 */
const CHECKED_AT_KEY = "lock-in.weekly-summary.checked-at";
const CHECK_COOLDOWN_MS = 5 * 60 * 1000;

export function WeeklyReadyToast() {
  const { t } = useI18n();
  const [latestId, setLatestId] = useState("");

  useEffect(() => {
    try {
      const lastChecked = Number(window.sessionStorage.getItem(CHECKED_AT_KEY) || "0");
      if (lastChecked && Date.now() - lastChecked < CHECK_COOLDOWN_MS) return undefined;
    } catch { /* ignore storage restrictions */ }

    let cancelled = false;
    const run = () => {
      if (cancelled) return;
      try { window.sessionStorage.setItem(CHECKED_AT_KEY, String(Date.now())); } catch { /* ignore */ }
      biweeklyApi.history("analysis").then((response) => {
        const latest = response?.history?.[0];
        if (!cancelled && latest && latest.id !== readSeen()) setLatestId(latest.id);
      }).catch(() => {});
    };
    const idleId = typeof window.requestIdleCallback === "function"
      ? window.requestIdleCallback(run, { timeout: 4000 })
      : window.setTimeout(run, 2500);
    return () => {
      cancelled = true;
      if (typeof window.cancelIdleCallback === "function") window.cancelIdleCallback(idleId);
      else window.clearTimeout(idleId);
    };
  }, []);

  const motionRef = useExpressiveReveal(Boolean(latestId));
  if (!latestId) return null;
  const dismiss = () => { writeSeen(latestId); setLatestId(""); };
  return <div ref={motionRef} className="reminder-toast weekly-ready-toast" role="status" aria-live="polite">
    <span className="stat-icon"><Icon name="calendar" size={16} /></span>
    <div>
      <p className="eyebrow">{t("weekly.eyebrow")}</p>
      <strong>{t("weekly.ready")}</strong>
      <Link className="btn btn-primary compact" to="/weekly-summary" onClick={dismiss}>{t("weekly.open")}</Link>
    </div>
    <button className="icon-btn" type="button" onClick={dismiss} aria-label={t("weekly.dismiss")}><Icon name="x" size={17} /></button>
  </div>;
}
