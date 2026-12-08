import { useCallback, useEffect, useRef, useState } from "react";
import { studyPlanV3Api } from "../../api/studyPlanV3.js";
import { useI18n } from "../../components/I18nProvider.jsx";
import { mergeRefs, usePresence } from "../../lib/motion.js";
import { EXPRESSIVE_MOTION } from "../../lib/motionVariant.js";
import { useSheetDrag } from "../../lib/motionGestures.js";
import { StarmoIntelligencePanel } from "../../workspace/assistance/StarmoIntelligencePanel.jsx";
import { sp3Text } from "./studyPlanV3Copy.js";

/**
 * Lazy-loaded Study Plan 3.0 Assistant Drawer.
 * Enforces server daily quota (default 5/day), renders typed action results,
 * and requires explicit confirm_token confirmation for large/destructive actions.
 */
export default function AssistantDrawer({ assistantEnabled = true, onClose, onPlanMutated }) {
  const { locale } = useI18n();
  const tr = (key, params) => sp3Text(locale, key, params);
  const backdropRef = useRef(null);
  const drawerRef = useRef(null);
  const [closing, setClosing] = useState(false);
  const presence = usePresence(EXPRESSIVE_MOTION && !closing);
  const requestClose = useCallback(() => {
    if (EXPRESSIVE_MOTION) setClosing(true);
    else onClose?.();
  }, [onClose]);
  useSheetDrag(drawerRef, { open: !closing, backdropRef, onClose: requestClose });
  useEffect(() => {
    if (closing && !presence.mounted) onClose?.();
  }, [closing, onClose, presence.mounted]);

  const [quota, setQuota] = useState({ used: 0, limit: 5, remaining: 5 });
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [confirmingToken, setConfirmingToken] = useState("");
  const [ackOver8h, setAckOver8h] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const onKeyDown = (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        requestClose();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [requestClose]);

  useEffect(() => {
    const controller = new AbortController();
    studyPlanV3Api.getAssistantStatus({ signal: controller.signal })
      .then((res) => {
        if (!controller.signal.aborted && res) {
          setQuota({ used: res.used ?? 0, limit: res.limit ?? 5, remaining: res.remaining ?? 0 });
        }
      })
      .catch(() => {});
    return () => controller.abort();
  }, []);

  async function submitMessage(text) {
    const clean = text.trim();
    if (!clean || sending) return;
    setError("");
    setSending(true);
    setMessages((prev) => [...prev, { id: `u-${Date.now()}`, role: "user", text: clean }]);
    setInput("");
    try {
      const res = await studyPlanV3Api.sendAssistantMessage({ message: clean });
      if (res.quota) setQuota(res.quota);
      setMessages((prev) => [
        ...prev,
        {
          id: res.log_id || `a-${Date.now()}`,
          role: "assistant",
          status: res.status,
          action: res.action,
          args: res.args || {},
          reply: res.result?.reply || res.action,
          requiresConfirmation: Boolean(res.requires_confirmation && res.confirm_token),
          confirmToken: res.confirm_token || "",
          result: res.result || {}
        }
      ]);
      if (res.status === "executed" && res.action !== "explain_plan") {
        onPlanMutated?.();
      }
    } catch (err) {
      if (err?.status === 429) {
        setError(tr("assistantQuotaHit"));
        setQuota((q) => ({ ...q, remaining: 0 }));
      } else {
        setError(err?.message || "Assistant request failed.");
      }
    } finally {
      setSending(false);
    }
  }

  async function handleConfirm(msg) {
    if (!msg.confirmToken || confirmingToken) return;
    setError("");
    setConfirmingToken(msg.confirmToken);
    try {
      const needsOver8h = msg.action === "set_daily_minutes" && Number(msg.args?.daily_minutes || 0) > 480;
      const res = await studyPlanV3Api.confirmAssistantAction({
        confirmToken: msg.confirmToken,
        ...(needsOver8h ? { acknowledgeOver8h: ackOver8h } : {})
      });
      if (res.quota) setQuota(res.quota);
      setMessages((prev) => prev.map((item) =>
        item.confirmToken === msg.confirmToken
          ? { ...item, status: res.status, requiresConfirmation: false, confirmToken: "", result: res.result || item.result }
          : item
      ));
      setAckOver8h(false);
      onPlanMutated?.();
    } catch (err) {
      setError(err?.status === 409 ? tr("conflictBanner") : (err?.message || "Confirmation failed."));
    } finally {
      setConfirmingToken("");
    }
  }

  const chips = [
    tr("assistantChipExplain"),
    tr("assistantChipPull"),
    tr("assistantChipDefer"),
    tr("assistantChipReplan")
  ];

  const quotaExhausted = quota.remaining <= 0;

  if (EXPRESSIVE_MOTION && !presence.mounted) return null;

  return (
    <div
      ref={mergeRefs(backdropRef, presence.ref)}
      {...presence.attrs}
      className="sp3-drawer-backdrop"
      role="presentation"
      onClick={(event) => { if (event.target === event.currentTarget) requestClose(); }}
    >
      <div ref={drawerRef} className="sp3-drawer" role="dialog" aria-modal="true" aria-labelledby="sp3-assistant-title">
        <header className="sp3-drawer-head">
          <div>
            <h2 id="sp3-assistant-title" style={{ margin: 0, fontSize: "1.05rem" }}>{tr("assistantTitle")}</h2>
            <small style={{ color: "var(--muted)" }}>
              {tr("assistantQuota", { remaining: quota.remaining, limit: quota.limit })}
            </small>
          </div>
          <button type="button" className="btn btn-soft compact" onClick={requestClose} aria-label={tr("closeLabel")}>
            ✕
          </button>
        </header>

        <div className="sp3-drawer-body" data-sheet-scroll>
          <StarmoIntelligencePanel
            activeActivity="study_plan"
            compact
            onPlanMutated={onPlanMutated}
            onOpenBundle={(bundleId) => {
              window.location.hash = `#/bundles/${bundleId}`;
              onClose?.();
            }}
          />
          {!assistantEnabled && (
            <div className="sp3-banner warn">{tr("assistantDisabled")}</div>
          )}
          {error && <div className="sp3-banner error" role="alert">{error}</div>}

          {messages.length === 0 && (
            <div className="sp3-chips">
              {chips.map((chip) => (
                <button
                  key={chip}
                  type="button"
                  className="sp3-chip"
                  disabled={!assistantEnabled || quotaExhausted || sending}
                  onClick={() => submitMessage(chip)}
                >
                  {chip}
                </button>
              ))}
            </div>
          )}

          {messages.map((msg) => (
            <div key={msg.id} className={`sp3-msg ${msg.role}`}>
              <div style={{ whiteSpace: "pre-wrap" }}>{msg.role === "user" ? msg.text : msg.reply}</div>
              {msg.role === "assistant" && (
                <div className="sp3-meta-row">
                  {msg.action && <span className="sp3-pill">{msg.action}</span>}
                  {msg.status === "executed" && <span className="sp3-pill ok">{tr("assistantApplied")}</span>}
                  {msg.status === "rejected" && <span className="sp3-pill danger">{tr("assistantRejected")}</span>}
                </div>
              )}
              {msg.requiresConfirmation && msg.confirmToken && (
                <div className="sp3-card" style={{ padding: 10 }}>
                  <strong>{tr("assistantConfirmTitle")}</strong>
                  {msg.action === "set_daily_minutes" && Number(msg.args?.daily_minutes || 0) > 480 && (
                    <label className="sp3-checkbox-row" style={{ minHeight: 36 }}>
                      <input
                        type="checkbox"
                        checked={ackOver8h}
                        onChange={(e) => setAckOver8h(e.target.checked)}
                      />
                      <small>{tr("settingsOver8hAck")}</small>
                    </label>
                  )}
                  <button
                    type="button"
                    className="btn btn-primary compact"
                    disabled={
                      confirmingToken === msg.confirmToken ||
                      (msg.action === "set_daily_minutes" && Number(msg.args?.daily_minutes || 0) > 480 && !ackOver8h)
                    }
                    onClick={() => handleConfirm(msg)}
                  >
                    {confirmingToken === msg.confirmToken ? tr("assistantConfirming") : tr("assistantConfirmBtn")}
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>

        <form
          className="sp3-drawer-foot"
          onSubmit={(e) => {
            e.preventDefault();
            void submitMessage(input);
          }}
        >
          <div style={{ display: "flex", gap: 8 }}>
            <input
              type="text"
              maxLength={600}
              value={input}
              disabled={!assistantEnabled || quotaExhausted || sending}
              onChange={(e) => setInput(e.target.value)}
              placeholder={quotaExhausted ? tr("assistantQuotaHit") : tr("assistantPlaceholder")}
              aria-label={tr("assistantTitle")}
              style={{
                flex: 1,
                minHeight: 44,
                padding: "8px 12px",
                borderRadius: 10,
                border: "1px solid var(--border)",
                background: "var(--surface-2, var(--bg))",
                color: "var(--text)"
              }}
            />
            <button
              type="submit"
              className="btn btn-primary"
              disabled={!assistantEnabled || quotaExhausted || sending || !input.trim()}
            >
              {sending ? tr("assistantSending") : tr("assistantSend")}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
