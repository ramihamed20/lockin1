import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Maximize2, Minimize2, X } from "lucide-react";
import { useMediaQuery } from "../../hooks/useMediaQuery.js";
import { studyPlanV3Api } from "../../api/studyPlanV3.js";
import { useI18n } from "../../components/I18nProvider.jsx";
import { mergeRefs, usePresence } from "../../lib/motion.js";
import { useSheetDrag } from "../../lib/motionGestures.js";
import { CompanionAiChat } from "../../workspace/assistance/CompanionAiChat.jsx";
import starmoAvatar from "../../assets/study-companion/boy.png";
import "../../workspace/assistance/study-companion.css";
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
  const closeRef = useRef(null);
  const [closing, setClosing] = useState(false);
  const [expanded, setExpanded] = useState(true);
  const mobile = useMediaQuery("(max-width: 600px)");
  const sizeLabel = locale === "ar" ? (expanded ? "تصغير النافذة" : "توسيع النافذة") : (expanded ? "Minimize window" : "Expand window");
  const presence = usePresence(!closing, 390);
  const requestClose = useCallback(() => setClosing(true), []);
  useEffect(() => {
    const trigger = document.activeElement;
    closeRef.current?.focus({ preventScroll: true });
    return () => { if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus({ preventScroll: true }); };
  }, []);
  useSheetDrag(drawerRef, { open: !closing, backdropRef, onClose: requestClose, disabled: !mobile });
  useEffect(() => {
    if (closing && !presence.mounted) onClose?.();
  }, [closing, onClose, presence.mounted]);

  const [quota, setQuota] = useState({ used: 0, limit: 5, remaining: 5 });
  const [messages, setMessages] = useState([]);
  const [confirmingToken, setConfirmingToken] = useState("");
  const [ackOver8h, setAckOver8h] = useState({});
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

  async function sendPlanMessage(message) {
    try {
      const res = await studyPlanV3Api.sendAssistantMessage({ message });
      if (res.quota) setQuota(res.quota);
      if (res.status === "executed" && res.action !== "explain_plan") onPlanMutated?.();
      let reply = res.result?.reply || tr("assistantResult");
      if (res.action === "explain_plan" && res.result?.summary) {
        const summary = res.result.summary;
        reply = [
          tr("summaryPlanned") + ": " + (summary.planned_minutes ?? 0) + " " + tr("minutesUnit"),
          tr("summaryCompleted") + ": " + (summary.completed_tasks ?? 0) + " / " + (summary.total_tasks ?? 0),
          tr("summaryReviews") + ": " + (res.result.due_reviews_count ?? 0),
          tr("summaryActivePlans") + ": " + (res.result.active_plans ?? 0),
        ].join("\n");
      }
      return { reply, planAction: res };
    } catch (err) {
      if (err?.status === 429) setQuota((q) => ({ ...q, remaining: 0 }));
      throw err;
    }
  }

  async function handleConfirm(msg) {
    const action = msg.planAction;
    const token = action?.confirm_token;
    if (!assistantEnabled || !token || confirmingToken) return;
    setError("");
    setConfirmingToken(token);
    try {
      const needsOver8h = action.action === "set_daily_minutes" && Number(action.args?.daily_minutes || 0) > 480;
      const res = await studyPlanV3Api.confirmAssistantAction({
        confirmToken: token,
        ...(needsOver8h ? { acknowledgeOver8h: Boolean(ackOver8h[token]) } : {})
      });
      if (res.quota) setQuota(res.quota);
      setMessages((prev) => prev.map((item) =>
        item.id === msg.id
          ? { ...item, planAction: res }
          : item
      ));
      setAckOver8h({});
      onPlanMutated?.();
    } catch (err) {
      setError(err?.status === 409 ? tr("conflictBanner") : (err?.message || "Confirmation failed."));
    } finally {
      setConfirmingToken("");
    }
  }

  function renderMessageActions(msg) {
    const action = msg.planAction;
    if (!action) return null;
    const token = action.confirm_token;
    const needsOver8h = action.action === "set_daily_minutes" && Number(action.args?.daily_minutes || 0) > 480;
    return (
      <>
        {action.status === "executed" && <span className="sp3-pill ok">{tr("assistantApplied")}</span>}
        {action.status === "rejected" && <span className="sp3-pill danger">{tr("assistantRejected")}</span>}
        {action.requires_confirmation && token && (
          <div className="sp3-card">
            <strong>{tr("assistantConfirmTitle")}</strong>
            {action.action === "set_daily_minutes" && <p>{Number(action.args?.daily_minutes || 0)} {tr("minutesUnit")}</p>}
            {needsOver8h && <label className="sp3-checkbox-row">
              <input type="checkbox" checked={Boolean(ackOver8h[token])} onChange={(e) => setAckOver8h(prev => ({ ...prev, [token]: e.target.checked }))} />
              <small>{tr("settingsOver8hAck")}</small>
            </label>}
            <button type="button" className="btn btn-primary compact"
              disabled={!assistantEnabled || Boolean(confirmingToken) || (needsOver8h && !ackOver8h[token])}
              onClick={() => void handleConfirm(msg)}>
              {confirmingToken === token ? tr("assistantConfirming") : tr("assistantConfirmBtn")}
            </button>
          </div>
        )}
      </>
    );
  }

  const disabledReason = !assistantEnabled ? tr("assistantDisabled") : quota.remaining <= 0 ? tr("assistantQuotaHit") : "";
  if (!presence.mounted) return null;
  return createPortal(
    <div ref={mergeRefs(backdropRef, presence.ref)} {...presence.attrs} className="sp3-drawer-backdrop sp3-assistant-overlay" data-motion6-overlay={mobile ? "sheet" : "dialog"} role="presentation"
      onClick={(event) => { if (event.target === event.currentTarget) requestClose(); }}>
      <div ref={drawerRef} className="sp3-drawer sp3-starmo-drawer" data-size={mobile && !expanded ? "compact" : "expanded"} role="dialog" aria-modal="true" aria-labelledby="sp3-assistant-title">
        {mobile && <div className="sp3-assistant-grabber" aria-hidden="true"><span /></div>}
        <header className="sp3-drawer-head">
          <img src={starmoAvatar} alt="" className="sp3-starmo-avatar" />
          <div className="sp3-starmo-heading">
            <h2 id="sp3-assistant-title">{tr("assistantTitle")}</h2>
            <small>{tr("starmoPlanContext")}</small>
            {assistantEnabled && <small>{tr("assistantQuota", { remaining: quota.remaining, limit: quota.limit })}</small>}
          </div>
          <div className="sp3-assistant-header-controls" data-no-sheet-drag>
            {mobile && <button type="button" className="sp3-assistant-icon-button" data-testid="sp3-assistant-resize" aria-label={sizeLabel} title={sizeLabel} aria-pressed={expanded} onClick={() => setExpanded(value => !value)}>
              {expanded ? <Minimize2 size={18} aria-hidden="true" /> : <Maximize2 size={18} aria-hidden="true" />}
            </button>}
            <button type="button" ref={closeRef} className="sp3-assistant-icon-button" onClick={requestClose} aria-label={tr("closeLabel")} title={tr("closeLabel")}><X size={19} aria-hidden="true" /></button>
          </div>
        </header>
        <div className="sp3-starmo-content" data-no-sheet-drag>
          {error && <div className="sp3-banner error" role="alert">{error}</div>}
          <div className="sp3-starmo-chat-slot">
            <CompanionAiChat character="boy" avatar={starmoAvatar} page={null} messages={messages}
              onMessagesChange={setMessages} onClose={requestClose} planContext embedded
              sendPlanMessage={sendPlanMessage} renderMessageActions={renderMessageActions} disabledReason={disabledReason}
              guidance={<StarmoIntelligencePanel activeActivity="study_plan" compact inlineChat
                onPlanMutated={onPlanMutated}
                onOpenBundle={(bundleId) => { window.location.hash = `#/bundles/${bundleId}`; requestClose(); }} />} />
          </div>
        </div>
      </div>
    </div>, document.body
  );
}
