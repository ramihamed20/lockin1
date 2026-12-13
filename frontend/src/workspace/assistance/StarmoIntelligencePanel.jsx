import { useCallback, useEffect, useRef, useState } from "react";
import { intelligenceApi } from "../../api/intelligence.js";
import { useI18n } from "../../components/I18nProvider.jsx";

const MODE_LABELS = {
  quiet: ["Quiet", "هادئ"],
  balanced: ["Balanced", "متوازن"],
  proactive: ["Proactive", "استباقي"],
};

/**
 * Unified Starmo & Starsea deterministic intelligence panel ($0 AI in P2).
 * Mounted inside both Focus Workspace StudyCompanion and Study Plan AssistantDrawer
 * so there is strictly ONE unified companion experience with zero competing assistants.
 */
export function StarmoIntelligencePanel({
  activeActivity = "idle",
  documentId = "",
  compact = false,
  inlineChat = false,
  onPlanMutated = null,
  onOpenBundle = null,
}) {
  const { locale } = useI18n();
  const isAr = locale === "ar";
  const tr = useCallback((en, ar) => (isAr ? ar : en), [isAr]);

  const [ctx, setCtx] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [error, setError] = useState("");
  const [pendingPatch, setPendingPatch] = useState(null);
  const [appliedPatchId, setAppliedPatchId] = useState("");
  const [requestedGuidance, setRequestedGuidance] = useState(false);
  const [automaticId, setAutomaticId] = useState("");
  const autoAttempted = useRef(false);

  const loadContext = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const res = await intelligenceApi.starmoContext({
        active_activity: activeActivity,
        document_id: documentId || undefined,
      });
      setCtx(res);
    } catch {
      setCtx(null);
    } finally {
      setLoading(false);
    }
  }, [activeActivity, documentId]);

  useEffect(() => {
    void loadContext();
  }, [loadContext]);

  useEffect(() => {
    function handleExternalSync() {
      void loadContext();
    }
    window.addEventListener("lockin:starmo-state-changed", handleExternalSync);
    return () => window.removeEventListener("lockin:starmo-state-changed", handleExternalSync);
  }, [loadContext]);

  // One automatic suggestion per opening, only after the server records delivery.
  // On-demand suggestions are always allowed by the existing context policy.
  useEffect(() => {
    if (!inlineChat || !ctx?.can_surface_proactively || requestedGuidance || autoAttempted.current) return;
    const candidate = (ctx.recommendations || []).find((item) => item.proactive_eligible);
    if (!candidate) return;
    autoAttempted.current = true;
    intelligenceApi.starmoNudgeSurface({
      intervention_id: candidate.id,
      surface: "study_plan_chat",
      active_activity: activeActivity,
    }).then((res) => {
      if (res?.allowed) setAutomaticId(candidate.id);
    }).catch(() => {});
  }, [inlineChat, ctx, requestedGuidance, activeActivity]);

  function notifyStarmoSync(detail = {}) {
    window.dispatchEvent(new window.CustomEvent("lockin:starmo-state-changed", { detail }));
  }

  async function handleModeChange(nextMode) {
    setBusy(true);
    setError("");
    setFeedback("");
    try {
      await intelligenceApi.updateProfile({ starmo_mode: nextMode });
      setFeedback(
        tr(
          `Companion mode set to ${MODE_LABELS[nextMode][0]}.`,
          `تم ضبط وضع الرفيق على ${MODE_LABELS[nextMode][1]}.`
        )
      );
      await loadContext();
      notifyStarmoSync({ mode: nextMode, source: "starmo_panel" });
    } catch (err) {
      setError(err?.message || tr("Could not update mode.", "تعذر تحديث الوضع."));
    } finally {
      setBusy(false);
    }
  }

  async function runAction(action, args = {}) {
    setBusy(true);
    setError("");
    setFeedback("");
    try {
      const res = await intelligenceApi.starmoAction(action, args);
      const reply = isAr ? res.reply_ar || res.reply_en : res.reply_en || res.reply_ar;
      if (reply) setFeedback(reply);
      if (res.proposal) {
        setPendingPatch(res.proposal);
      }
      if (res.bundle?.id && onOpenBundle) {
        onOpenBundle(res.bundle.id);
      }
      if (action === "pull_next_task" || action === "defer_today_task") {
        onPlanMutated?.();
      }
      await loadContext();
      if (action === "respond_recommendation" || action === "start_recovery_bundle") {
        notifyStarmoSync({ action, source: "starmo_panel" });
      }
    } catch (err) {
      setError(err?.message || tr("Action could not be completed.", "تعذر تنفيذ الإجراء."));
    } finally {
      setBusy(false);
    }
  }

  async function confirmPatch() {
    if (!pendingPatch?.id || !pendingPatch?.confirm_token) return;
    setBusy(true);
    setError("");
    try {
      const res = await intelligenceApi.applyPlanPatch(
        pendingPatch.id,
        pendingPatch.confirm_token,
        pendingPatch.expected_revision
      );
      setAppliedPatchId(res.id);
      setPendingPatch(null);
      setFeedback(
        tr(
          "Study plan updated safely within your daily budget. You can undo this change anytime.",
          "تم تحديث خطة الدراسة بأمان ضمن ميزانيتك اليومية. يمكنك التراجع في أي وقت."
        )
      );
      onPlanMutated?.();
      await loadContext();
      notifyStarmoSync({ action: "plan_patch_applied", source: "starmo_panel" });
    } catch (err) {
      setError(
        err?.status === 409
          ? tr("Your plan changed while reviewing. Please re-propose.", "تغيرت خطتك أثناء المراجعة. أعد الاقتراح.")
          : err?.message || tr("Could not apply patch.", "تعذر تطبيق التعديل.")
      );
    } finally {
      setBusy(false);
    }
  }

  async function undoAppliedPatch() {
    if (!appliedPatchId) return;
    setBusy(true);
    setError("");
    try {
      await intelligenceApi.rollbackPlanPatch(appliedPatchId);
      setAppliedPatchId("");
      setFeedback(
        tr(
          "Plan patch rolled back cleanly while preserving all completed work.",
          "تم التراجع عن التعديل مع الحفاظ الكامل على كل أعمالك المنجزة."
        )
      );
      onPlanMutated?.();
      await loadContext();
      notifyStarmoSync({ action: "plan_patch_rolled_back", source: "starmo_panel" });
    } catch (err) {
      setError(err?.message || tr("Rollback failed.", "تعذر التراجع."));
    } finally {
      setBusy(false);
    }
  }

  if (inlineChat && !ctx) return null;

  if (loading && !ctx) {
    return (
      <div className="starmo-intel-box" data-testid="starmo-intel-loading">
        <small>{tr("Loading Starmo & Starsea context...", "جاري تحميل سياق ستارمو وستارسي...")}</small>
      </div>
    );
  }

  if (!ctx) return null;

  const recs = ctx.recommendations || [];
  const topRec = inlineChat
    ? (requestedGuidance ? recs[0] : (ctx.mode !== "quiet" && !ctx.quiet_hours_active && !ctx.distraction_free ? recs.find((rec) => rec.id === automaticId) : null)) || null
    : recs[0] || null;
  const hasInlineContent = Boolean(topRec || feedback || error || pendingPatch || appliedPatchId || requestedGuidance);

  return (
    <section
      className={inlineChat ? `sp3-starmo-inline${hasInlineContent ? " study-companion-chat-msg is-assistant" : ""}` : `starmo-intel-box${compact ? " is-compact" : ""}`}
      data-testid="starmo-intelligence-panel"
      aria-label={tr("Starmo & Starsea Smart Guidance", "توجيه ستارمو وستارسي الذكي")}
    >
      {!inlineChat && <div className="starmo-intel-head">
        <strong>{tr("Starmo & Starsea · Deterministic Guide", "ستارمو وستارسي · المرشد الحتمي")}</strong>
        <span className="starmo-intel-badge" data-testid="starmo-tokens-badge">
          {ctx.estimated_tokens ?? 0} tok · $0 AI
        </span>
      </div>}

      {inlineChat && !hasInlineContent && <button type="button" className="btn btn-soft compact sp3-starmo-request" disabled={busy || loading} onClick={() => setRequestedGuidance(true)}>{tr("Suggest what to study", "اقترح لي ما أدرس")}</button>}
      {inlineChat && hasInlineContent && <span className="study-companion-chat-msg-meta">Starmo</span>}
      {(!inlineChat || requestedGuidance) && <div className="starmo-mode-row" role="group" aria-label={tr("Companion autonomy mode", "وضع تفاعل الرفيق")}>
        {["quiet", "balanced", "proactive"].map((modeKey) => (
          <button
            key={modeKey}
            type="button"
            className={`starmo-mode-btn${ctx.mode === modeKey ? " is-active" : ""}`}
            aria-pressed={ctx.mode === modeKey}
            disabled={busy}
            data-testid={`starmo-mode-${modeKey}`}
            onClick={() => void handleModeChange(modeKey)}
          >
            {isAr ? MODE_LABELS[modeKey][1] : MODE_LABELS[modeKey][0]}
          </button>
        ))}
      </div>}

      {(!inlineChat || requestedGuidance) && ctx.mode === "quiet" && (
        <p className="starmo-intel-note" data-testid="starmo-quiet-mode-note">
          {tr(
            "Quiet mode: proactive nudges are off; on-demand actions remain available.",
            "الوضع الهادئ: التذكيرات الاستباقية متوقفة؛ الإجراءات عند الطلب متاحة دائماً."
          )}
        </p>
      )}

      {(!inlineChat || requestedGuidance) && ctx.quiet_hours_active && (
        <p className="starmo-intel-note" data-testid="starmo-quiet-hours">
          {tr("Quiet hours active — proactive nudges paused.", "ساعات الهدوء مفعّلة — التذكيرات الاستباقية متوقفة مؤقتاً.")}
        </p>
      )}

      {feedback && (
        <p className="starmo-intel-feedback" role="status" data-testid="starmo-feedback">
          {feedback}
        </p>
      )}
      {error && (
        <p className="starmo-intel-error" role="alert">
          {error}
        </p>
      )}

      {topRec ? (
        <div className="starmo-rec-card" data-testid="starmo-top-rec">
          {inlineChat && <p className="study-companion-chat-msg-body">{tr("I have a study suggestion based on your progress:", "عندي اقتراح دراسي بناءً على تقدمك:")}</p>}
          <div className="starmo-rec-head">
            <strong dir="auto">{isAr ? topRec.title_ar : topRec.title_en}</strong>
            {!inlineChat && <span>{Math.round(Number(topRec.priority || 0) * 100)}%</span>}
          </div>
          <div className="starmo-rec-actions">
            <button
              type="button"
              className="btn btn-soft compact"
              disabled={busy}
              data-testid="starmo-action-explain"
              onClick={() => void runAction("explain_recommendation", { intervention_id: topRec.id })}
            >
              {tr("Why?", "لماذا؟")}
            </button>
            {ctx.flags?.personal_bundle_deterministic && (
              <button
                type="button"
                className="btn btn-primary compact"
                disabled={busy}
                data-testid="starmo-action-bundle"
                onClick={() =>
                  void runAction("start_recovery_bundle", {
                    intervention_id: topRec.id,
                    concept_id: topRec.concept_id,
                  })
                }
              >
                {tr("Recovery Bundle", "حزمة تعويض")}
              </button>
            )}
            {ctx?.plan_patch_mutations_enabled === true && (
              <button
                type="button"
                className="btn btn-soft compact"
                disabled={busy}
                data-testid="starmo-action-propose-patch"
                onClick={() =>
                  void runAction("propose_study_plan_patch", {
                    intervention_id: topRec.id,
                    title: isAr ? topRec.title_ar : topRec.title_en,
                    estimated_minutes: topRec.est_min || 15,
                  })
                }
              >
                {tr("Add to Plan", "أضف للخطة")}
              </button>
            )}
            <button
              type="button"
              className="btn btn-soft compact"
              disabled={busy}
              data-testid="starmo-action-dismiss"
              onClick={() =>
                void runAction("respond_recommendation", {
                  intervention_id: topRec.id,
                  decision: "dismiss",
                })
              }
            >
              {inlineChat ? tr("Not now", "ليس الآن") : tr("Dismiss (48h)", "تجاهل (48س)") }
            </button>
          </div>
        </div>
      ) : inlineChat ? (requestedGuidance && !feedback && !pendingPatch && !appliedPatchId && <p className="study-companion-chat-msg-body">{tr("No study suggestions right now. Keep going with your plan!", "ما عندي اقتراحات جديدة الآن. واصل دراستك حسب خطتك!")}</p>) : (
        <div className="starmo-quick-actions">
          <button
            type="button"
            className="btn btn-soft compact"
            disabled={busy}
            data-testid="starmo-action-cards"
            onClick={() => void runAction("review_companion_cards")}
          >
            {tr(`Companion Cards (${ctx.saved_companion_cards ?? 0})`, `بطاقات الرفيق (${ctx.saved_companion_cards ?? 0})`)}
          </button>
          <button
            type="button"
            className="btn btn-soft compact"
            disabled={busy}
            data-testid="starmo-action-explain-plan"
            onClick={() => void runAction("explain_today_plan")}
          >
            {tr("Today's Plan", "خطة اليوم")}
          </button>
        </div>
      )}

      {pendingPatch && (
        <div className="starmo-patch-confirm" data-testid="starmo-patch-confirm">
          <p dir="auto">{isAr ? pendingPatch.summary_ar : pendingPatch.summary_en}</p>
          <div className="starmo-rec-actions">
            <button
              type="button"
              className="btn btn-primary compact"
              disabled={busy}
              data-testid="starmo-patch-confirm-btn"
              onClick={() => void confirmPatch()}
            >
              {tr("Confirm Patch", "تأكيد التعديل")}
            </button>
            <button
              type="button"
              className="btn btn-soft compact"
              disabled={busy}
              onClick={() => setPendingPatch(null)}
            >
              {tr("Cancel", "إلغاء")}
            </button>
          </div>
        </div>
      )}

      {appliedPatchId && (
        <div className="starmo-patch-undo" data-testid="starmo-patch-undo">
          <button
            type="button"
            className="btn btn-soft compact"
            disabled={busy}
            data-testid="starmo-patch-undo-btn"
            onClick={() => void undoAppliedPatch()}
          >
            {tr("Undo Plan Patch", "التراجع عن التعديل")}
          </button>
        </div>
      )}
    </section>
  );
}
