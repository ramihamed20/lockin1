import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Sparkles, Clock, X, HelpCircle, ArrowRight } from "lucide-react";
import { intelligenceApi } from "../../api/intelligence.js";
import { useI18n } from "../I18nProvider.jsx";
import "./contextual-intelligence.css";

const REASON_LABELS = {
  repeated_mistake: ["Repeated mistake", "خطأ متكرر"],
  prerequisite_gap: ["Prerequisite gap", "فجوة في المتطلب السابق"],
  forgetting_risk: ["Due for recall", "حان وقت الاسترجاع"],
  low_retention: ["Needs reinforcement", "يحتاج تثبيتاً"],
  exam_proximity: ["Upcoming exam priority", "أولوية امتحان قريب"],
  unseen_verification: ["Verify with unseen question", "تحقق بسؤال جديد"],
};

/**
 * Non-intrusive, bilingual (AR RTL / EN LTR) contextual intelligence recommendation strip.
 * Renders nothing when Intelligence P2 is disabled, personalization is off, user lacks
 * full subscription entitlement, or there are no active recommendations.
 * Shares state with Starmo & Starsea via `lockin:starmo-state-changed`.
 */
export function ContextualIntelligenceStrip({
  surface = "home",
  subjectId = "",
  sheetId = "",
  limit = 1,
  compact = false,
  suppressed = false,
}) {
  const { locale } = useI18n();
  const navigate = useNavigate();
  const isAr = locale === "ar";
  const tr = useCallback((en, ar) => (isAr ? ar : en), [isAr]);

  const [items, setItems] = useState([]);
  const [enabled, setEnabled] = useState(false);
  const [busyId, setBusyId] = useState("");
  const [expandedId, setExpandedId] = useState("");
  const [notice, setNotice] = useState("");

  const loadRecommendations = useCallback(
    async (signal) => {
      if (suppressed) {
        setEnabled(false);
        setItems([]);
        return;
      }
      try {
        const res = await intelligenceApi.recommendations({
          subject_id: subjectId || undefined,
          sheet_id: sheetId || undefined,
          limit,
          signal,
        });
        if (!res?.enabled || !res?.personalization_enabled) {
          setEnabled(false);
          setItems([]);
          return;
        }
        const active = (res.items || []).filter(
          (item) => item.status === "proposed" || item.status === "accepted"
        );
        setEnabled(true);
        setItems(active.slice(0, limit));
      } catch {
        setEnabled(false);
        setItems([]);
      }
    },
    [suppressed, subjectId, sheetId, limit]
  );

  useEffect(() => {
    const controller = new AbortController();
    void loadRecommendations(controller.signal);
    return () => controller.abort();
  }, [loadRecommendations]);

  useEffect(() => {
    function handleSync() {
      void loadRecommendations();
    }
    window.addEventListener("lockin:starmo-state-changed", handleSync);
    return () => window.removeEventListener("lockin:starmo-state-changed", handleSync);
  }, [loadRecommendations]);

  function broadcastSync(detail) {
    window.dispatchEvent(new window.CustomEvent("lockin:starmo-state-changed", { detail }));
  }

  async function handleStartBundle(item) {
    setBusyId(item.id);
    setNotice("");
    try {
      const bundle = await intelligenceApi.createPersonalBundle({
        concept_id: item.concept_id,
        intervention_id: item.id,
      });
      broadcastSync({ action: "start_recovery_bundle", surface, interventionId: item.id });
      if (bundle?.id) {
        navigate(`/bundles/${bundle.id}`);
      }
    } catch {
      setNotice(tr("Could not prepare recovery bundle right now.", "تعذر تجهيز حزمة التعويض الآن."));
    } finally {
      setBusyId("");
    }
  }

  async function handleRespond(item, action) {
    setBusyId(item.id);
    setNotice("");
    try {
      await intelligenceApi.respondRecommendation(item.id, action, action === "snooze" ? 24 : undefined);
      setItems((prev) => prev.filter((row) => row.id !== item.id));
      broadcastSync({ action, surface, interventionId: item.id });
    } catch {
      setNotice(tr("Could not update recommendation.", "تعذر تحديث التوصية."));
    } finally {
      setBusyId("");
    }
  }

  if (suppressed || !enabled || items.length === 0) {
    return null;
  }

  return (
    <section
      className={`ci-strip${compact ? " ci-strip--compact" : ""}`}
      data-testid={`contextual-intelligence-${surface}`}
      aria-label={tr("Starmo & Starsea Contextual Guidance", "توجيه ستارمو وستارسي السياقي")}
    >
      {items.map((item) => {
        const title = isAr ? item.title_ar || item.title_en : item.title_en || item.title_ar;
        const conceptTitle = isAr
          ? item.concept_title_ar || item.concept_title_en
          : item.concept_title_en || item.concept_title_ar;
        const primaryReason = Array.isArray(item.reason_codes) ? item.reason_codes[0] : "";
        const reasonPair = REASON_LABELS[primaryReason];
        const reasonLabel = reasonPair ? (isAr ? reasonPair[1] : reasonPair[0]) : "";
        const isBusy = busyId === item.id;
        const isExpanded = expandedId === item.id;

        return (
          <div key={item.id} className="ci-card" data-testid={`ci-item-${item.id}`}>
            <div className="ci-card-main">
              <div className="ci-badge-row">
                <span className="ci-brand-pill">
                  <Sparkles size={13} aria-hidden="true" />
                  <span>{tr("Starmo & Starsea", "ستارمو وستارسي")}</span>
                </span>
                {reasonLabel ? <span className="ci-reason-pill">{reasonLabel}</span> : null}
              </div>
              <div className="ci-copy">
                <strong className="ci-title">{title}</strong>
                {conceptTitle ? <span className="ci-concept">{conceptTitle}</span> : null}
              </div>
              {isExpanded ? (
                <p className="ci-explain" data-testid={`ci-explain-${item.id}`}>
                  {tr(
                    `Recommended deterministically from your verified Lock-in evidence${reasonLabel ? ` (${reasonLabel})` : ""}. No automatic changes are made without your approval.`,
                    `توصية حتمية مبنية على أدلتك الموثقة داخل Lock-in${reasonLabel ? ` (${reasonLabel})` : ""}. لا يتم تعديل خطتك تلقائياً دون موافقتك.`
                  )}
                </p>
              ) : null}
            </div>
            <div className="ci-actions">
              <button
                type="button"
                className="ci-btn ci-btn--primary"
                disabled={isBusy}
                onClick={() => handleStartBundle(item)}
                data-testid={`ci-bundle-btn-${surface}`}
              >
                <span>{tr("Recovery Bundle", "حزمة التعويض")}</span>
                <ArrowRight size={14} className="ci-arrow" aria-hidden="true" />
              </button>
              <button
                type="button"
                className="ci-btn ci-btn--ghost"
                disabled={isBusy}
                onClick={() => setExpandedId(isExpanded ? "" : item.id)}
                title={tr("Why this recommendation?", "لماذا هذه التوصية؟")}
                aria-expanded={isExpanded}
              >
                <HelpCircle size={14} aria-hidden="true" />
                <span>{tr("Why?", "لماذا؟")}</span>
              </button>
              <button
                type="button"
                className="ci-btn ci-btn--icon"
                disabled={isBusy}
                onClick={() => handleRespond(item, "snooze")}
                title={tr("Snooze 24h", "تأجيل 24 ساعة")}
                aria-label={tr("Snooze 24h", "تأجيل 24 ساعة")}
              >
                <Clock size={14} aria-hidden="true" />
              </button>
              <button
                type="button"
                className="ci-btn ci-btn--icon"
                disabled={isBusy}
                onClick={() => handleRespond(item, "dismiss")}
                title={tr("Dismiss", "تجاهل")}
                aria-label={tr("Dismiss", "تجاهل")}
              >
                <X size={14} aria-hidden="true" />
              </button>
              <Link to="/memory" className="ci-memory-link">
                {tr("Memory", "الذاكرة")}
              </Link>
            </div>
          </div>
        );
      })}
      {notice ? <p className="ci-notice">{notice}</p> : null}
    </section>
  );
}

export default ContextualIntelligenceStrip;
