import { useEffect, useState } from "react";
import { Clock3 } from "lucide-react";
import { formatDuration } from "../../lib/utils.js";
import { useI18n } from "../I18nProvider.jsx";

function secondsRemaining(deadlineAt, serverTime) {
  const deadline = Date.parse(deadlineAt || "");
  const serverNow = Date.parse(serverTime || "");
  if (!Number.isFinite(deadline) || !Number.isFinite(serverNow)) return null;
  return Math.max(0, Math.ceil((deadline - serverNow) / 1000));
}

/** Calculates a countdown from the last server timestamp, never a client-owned duration. */
export function AttemptTimer({ deadlineAt, serverTime, onDeadline }) {
  const { t } = useI18n();
  const initial = secondsRemaining(deadlineAt, serverTime);
  const [remaining, setRemaining] = useState(initial);

  useEffect(() => {
    const fromServer = secondsRemaining(deadlineAt, serverTime);
    setRemaining(fromServer);
    if (fromServer == null || fromServer <= 0) return undefined;
    const localStartedAt = Date.now();
    const tick = () => setRemaining(Math.max(0, fromServer - Math.floor((Date.now() - localStartedAt) / 1000)));
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [deadlineAt, serverTime]);

  useEffect(() => {
    if (remaining === 0) onDeadline?.();
  }, [remaining, onDeadline]);

  if (remaining == null) {
    return (
      <span className="attempt-timer-pill">
        <Clock3 size={14} aria-hidden="true" />
        <span>{t("questions.untimed")}</span>
      </span>
    );
  }
  return (
    <span className="attempt-timer-pill is-timed session-timer" role="timer" aria-live="off">
      <Clock3 size={14} aria-hidden="true" />
      <strong dir="ltr">{formatDuration(remaining)}</strong>
    </span>
  );
}
