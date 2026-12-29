import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { intelligenceApi } from "../api/intelligence.js";
import { useI18n } from "../components/I18nProvider.jsx";
import { ConfirmDialog } from "../components/shared/ConfirmDialog.jsx";
import { ErrorPanel, LoadingPanel, Page } from "../components/ui/index.jsx";
import { useDebouncedValue } from "../hooks/useAsyncData.js";
import "./learning-memory.css";

const STATUS_LABELS = {
  unassessed: ["Unassessed", "غير مُقيَّم"],
  insufficient_data: ["Insufficient Data", "بيانات غير كافية"],
  needs_practice: ["Needs Practice", "يحتاج تدريباً"],
  improving: ["Improving", "في تحسّن"],
  good_evidence: ["Good Evidence", "أدلة جيدة"],
  needs_verification: ["Needs Verification", "يحتاج تحققاً"],
};

const DIM_LABELS = {
  understanding: ["Understanding", "الفهم"],
  retention: ["Retention", "الاستبقاء"],
  application: ["Application", "التطبيق"],
  recall: ["Recall", "الاستدعاء"],
};

export default function LearningMemory() {
  const { locale } = useI18n();
  const isAr = locale === "ar";
  const tr = useCallback((en, ar) => (isAr ? ar : en), [isAr]);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [data, setData] = useState(null);
  const [recommendations, setRecommendations] = useState([]);
  const [bundles, setBundles] = useState([]);
  const [strategy, setStrategy] = useState(null);
  const [query, setQuery] = useState("");
  const debouncedQuery = useDebouncedValue(query, 300);
  const [domainFilter, setDomainFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [page, setPage] = useState(1);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [resetOpen, setResetOpen] = useState(false);
  const [selectedDetail, setSelectedDetail] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const memoryRequestSeq = useRef(0);

  const loadAuxiliary = useCallback(async (signal) => {
    const [recRes, bunRes, stratRes] = await Promise.all([
      intelligenceApi.recommendations({ signal }).catch(() => null),
      intelligenceApi.listPersonalBundles({ signal }).catch(() => null),
      intelligenceApi.strategy({ signal }).catch(() => null),
    ]);
    if (signal?.aborted) return;
    if (recRes) setRecommendations(recRes.items || []);
    if (bunRes) setBundles(bunRes.items || []);
    if (stratRes !== undefined) setStrategy(stratRes || null);
  }, []);

  const loadMemory = useCallback(async (signal) => {
    const seq = ++memoryRequestSeq.current;
    setLoading(true);
    setError("");
    try {
      const res = await intelligenceApi.memory({
        domain: domainFilter || undefined,
        status: statusFilter || undefined,
        q: debouncedQuery.trim() || undefined,
        page,
        page_size: 25,
        signal,
      });
      if (signal?.aborted || seq !== memoryRequestSeq.current) return;
      setData(res);
    } catch (err) {
      if (signal?.aborted || err?.name === "AbortError" || seq !== memoryRequestSeq.current) return;
      setError(err?.message || tr("Could not load learning memory.", "تعذر تحميل ذاكرة التعلّم."));
    } finally {
      if (!signal?.aborted && seq === memoryRequestSeq.current) setLoading(false);
    }
  }, [domainFilter, statusFilter, debouncedQuery, page, tr]);

  useEffect(() => {
    const controller = new AbortController();
    void loadAuxiliary(controller.signal);
    return () => controller.abort();
  }, [loadAuxiliary]);

  useEffect(() => {
    const controller = new AbortController();
    void loadMemory(controller.signal);
    return () => controller.abort();
  }, [loadMemory]);

  async function handleExport() {
    setBusy(true);
    setNotice("");
    try {
      const payload = await intelligenceApi.exportMemory();
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `lockin-learning-memory-epoch-${payload?.profile?.memory_epoch ?? 1}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setNotice(tr("Your learning memory export has been downloaded.", "تم تنزيل نسخة من ذاكرة التعلّم الخاصة بك."));
    } catch (err) {
      setError(err?.message || tr("Export failed.", "تعذر التصدير."));
    } finally {
      setBusy(false);
    }
  }

  async function handleConfirmReset() {
    setBusy(true);
    setNotice("");
    try {
      const res = await intelligenceApi.resetMemory("student_requested_reset");
      setResetOpen(false);
      setSelectedDetail(null);
      setNotice(
        tr(
          `Learning memory reset complete (epoch ${res.memory_epoch}). Pending jobs cancelled.`,
          `تمت إعادة ضبط ذاكرة التعلّم بنجاح (الحقبة ${res.memory_epoch}) وإلغاء المهام المعلّقة.`
        )
      );
      await loadMemory();
    } catch (err) {
      setError(err?.message || tr("Reset failed.", "تعذرت إعادة الضبط."));
    } finally {
      setBusy(false);
    }
  }

  async function handleToggle(patch) {
    setBusy(true);
    setNotice("");
    try {
      const res = await intelligenceApi.updateProfile(patch);
      setData((prev) => (prev ? { ...prev, profile: res.profile } : prev));
      setNotice(tr("Memory preferences updated.", "تم حفظ تفضيلات ذاكرة التعلّم."));
      window.dispatchEvent(
        new window.CustomEvent("lockin:starmo-state-changed", {
          detail: { patch, source: "memory_page" },
        })
      );
      if (patch.personalization_enabled === false) {
        setRecommendations([]);
      }
    } catch (err) {
      setError(err?.message || tr("Could not update preferences.", "تعذر تحديث التفضيلات."));
    } finally {
      setBusy(false);
    }
  }

  async function openConcept(conceptId) {
    setDetailLoading(true);
    try {
      const detail = await intelligenceApi.conceptDetail(conceptId);
      setSelectedDetail(detail);
    } catch (err) {
      setError(err?.message || tr("Could not load concept details.", "تعذر تحميل تفاصيل المفهوم."));
    } finally {
      setDetailLoading(false);
    }
  }

  const profile = data?.profile;
  const summary = data?.summary;
  const states = data?.concept_states || [];
  const calibrationText = isAr ? data?.calibration_notice?.ar : data?.calibration_notice?.en;

  return (
    <Page title={tr("Learning Memory", "ذاكرة التعلّم")}>
      <div className="lm-page" data-testid="learning-memory-page">
        <section className="lm-hero">
          <div>
            <h2>{tr("Long-Term Learning Memory", "ذاكرة التعلّم طويلة المدى")}</h2>
            <p>
              {tr(
                "Track your deterministic 4-dimensional mastery across published scientific concepts. You always retain access to view, export, or reset your personal memory.",
                "تابع إتقانك الرباعي الحتمي عبر المفاهيم العلمية المعتمدة. تحتفظ دائماً بحق الاطلاع على ذاكرة تعلّمك أو تصديرها أو إعادة ضبطها."
              )}
            </p>
          </div>
          <div className="lm-actions">
            <button
              type="button"
              className="lm-btn lm-btn--primary"
              onClick={handleExport}
              disabled={busy}
              data-testid="lm-export-btn"
            >
              {tr("Export JSON", "تصدير JSON")}
            </button>
            <button
              type="button"
              className="lm-btn lm-btn--danger"
              onClick={() => setResetOpen(true)}
              disabled={busy}
              data-testid="lm-reset-btn"
            >
              {tr("Reset Memory", "إعادة ضبط الذاكرة")}
            </button>
          </div>
        </section>

        {data?.post_expiry_readonly_notice && (
          <div className="lm-banner lm-banner--warning" role="status" data-testid="lm-post-expiry-banner">
            {tr(
              "Your subscription is not currently active. Your personal learning memory remains preserved and you can still view, export, or reset it anytime; premium study links require an active subscription.",
              "اشتراكك غير نشط حالياً. تبقى ذاكرة تعلّمك الشخصية محفوظة ويمكنك الاطلاع عليها أو تصديرها أو إعادة ضبطها في أي وقت؛ بينما يتطلب فتح المواد المدفوعة اشتراكاً نشطاً."
            )}
          </div>
        )}

        {calibrationText && (
          <div className="lm-banner" role="note" data-testid="lm-calibration-notice">
            {calibrationText}
          </div>
        )}

        {notice && (
          <div className="lm-banner lm-banner--success" role="status" data-testid="lm-action-notice">
            {notice}
          </div>
        )}

        {error && <ErrorPanel message={error} onRetry={loadMemory} />}
        {loading && !data && <LoadingPanel />}

        {data && (
          <>
            <section className="lm-summary-grid" aria-label={tr("Memory summary", "ملخص الذاكرة")}>
              <div className="lm-stat-card">
                <small>{tr("Concepts Tracked", "المفاهيم المتابعة")}</small>
                <strong>{summary?.total_concepts_tracked ?? 0}</strong>
              </div>
              <div className="lm-stat-card">
                <small>{tr("Good Evidence / Improving", "أدلة جيدة / في تحسّن")}</small>
                <strong>
                  {(summary?.by_status?.good_evidence ?? 0) + (summary?.by_status?.improving ?? 0)}
                </strong>
              </div>
              <div className="lm-stat-card">
                <small>{tr("Needs Verification", "يحتاج تحققاً")}</small>
                <strong>{summary?.by_status?.needs_verification ?? 0}</strong>
              </div>
              <div className="lm-stat-card">
                <small>{tr("Needs Practice", "يحتاج تدريباً")}</small>
                <strong>{summary?.by_status?.needs_practice ?? 0}</strong>
              </div>
              <div className="lm-stat-card">
                <small>{tr("Valid Evidence", "أدلة معتمدة")}</small>
                <strong>{summary?.valid_evidence_count ?? 0}</strong>
              </div>
              <div className="lm-stat-card">
                <small>{tr("Memory Epoch", "حقبة الذاكرة")}</small>
                <strong>#{profile?.memory_epoch ?? 1}</strong>
              </div>
            </section>

            <section className="lm-filters" aria-label={tr("Filter concepts", "تصفية المفاهيم")}>
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={tr("Search concept title or key…", "ابحث باسم المفهوم…")}
                aria-label={tr("Search concepts", "ابحث في المفاهيم")}
              />
              <select
                value={domainFilter}
                onChange={(e) => setDomainFilter(e.target.value)}
                aria-label={tr("Filter by domain", "تصفية حسب المجال")}
              >
                <option value="">{tr("All domains", "كل المجالات")}</option>
                {(summary?.domains || []).map((dom) => (
                  <option key={dom} value={dom}>
                    {dom}
                  </option>
                ))}
              </select>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                aria-label={tr("Filter by status", "تصفية حسب الحالة")}
              >
                <option value="">{tr("All statuses", "كل الحالات")}</option>
                {Object.entries(STATUS_LABELS).map(([k, [en, ar]]) => (
                  <option key={k} value={k}>
                    {isAr ? ar : en}
                  </option>
                ))}
              </select>
            </section>

            {detailLoading && <LoadingPanel />}
            {selectedDetail && (
              <section className="lm-detail-panel" data-testid="lm-concept-detail">
                <div className="lm-concept-head">
                  <div>
                    <h3>
                      {isAr
                        ? selectedDetail.concept.title_ar || selectedDetail.concept.title_en
                        : selectedDetail.concept.title_en}
                    </h3>
                    <div className="lm-concept-meta">
                      {selectedDetail.concept.domain} · {selectedDetail.concept.canonical_key}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="lm-btn"
                    onClick={() => setSelectedDetail(null)}
                  >
                    {tr("Close", "إغلاق")}
                  </button>
                </div>
                {selectedDetail.prerequisites?.length > 0 && (
                  <div>
                    <strong>{tr("Prerequisites (up to 2 hops):", "المتطلبات السابقة:")}</strong>
                    <div className="lm-chip-list">
                      {selectedDetail.prerequisites.map((p) => (
                        <span className="lm-chip" key={p.concept_id}>
                          {isAr ? p.title_ar || p.title_en : p.title_en} (Y{p.academic_year || "?"})
                        </span>
                      ))}
                    </div>
                  </div>
                )}
                <div>
                  <strong>{tr("Authorized Study Anchors:", "مصادر الدراسة المتاحة لك:")}</strong>
                  {selectedDetail.authorized_anchors?.length > 0 ? (
                    <div className="lm-chip-list">
                      {selectedDetail.authorized_anchors.map((a) => (
                        <span className="lm-chip" key={a.id}>
                          {a.target_type}: {a.target_id}
                          {a.page_start ? ` (p.${a.page_start}-${a.page_end || a.page_start})` : ""}
                        </span>
                      ))}
                    </div>
                  ) : (
                    <p className="lm-concept-meta">
                      {tr(
                        "No study anchors available under your current cohort and subscription entitlements.",
                        "لا توجد مصادر مرتبطة متاحة ضمن دفعتك واشتراكك الحالي."
                      )}
                    </p>
                  )}
                </div>
              </section>
            )}

            {states.length === 0 ? (
              <div className="lm-stat-card" data-testid="lm-empty-state">
                <strong>{tr("No concept states recorded yet", "لا توجد مفاهيم مسجلة بعد")}</strong>
                <p className="lm-concept-meta">
                  {tr(
                    "As you practice anchored questions, quizzes, and reviews, your deterministic mastery profile will appear here.",
                    "مع حلّ الأسئلة والاختبارات والمراجعات المرتبطة بالمفاهيم، سيظهر ملف إتقانك الحتمي هنا."
                  )}
                </p>
              </div>
            ) : (
              <section className="lm-grid" aria-label={tr("Concept mastery list", "قائمة إتقان المفاهيم")}>
                {states.map((st) => {
                  const statusPair = STATUS_LABELS[st.status] || [st.status, st.status];
                  return (
                    <article
                      className="lm-concept-card"
                      key={st.concept_id}
                      data-testid={`lm-concept-${st.canonical_key}`}
                    >
                      <div className="lm-concept-head">
                        <div>
                          <h3>{isAr ? st.title_ar || st.title_en : st.title_en}</h3>
                          <div className="lm-concept-meta">
                            {st.domain}
                            {st.academic_year ? ` · ${tr("Year", "السنة")} ${st.academic_year}` : ""}
                          </div>
                        </div>
                        <span className={`lm-badge lm-badge--${st.status}`}>
                          {isAr ? statusPair[1] : statusPair[0]}
                        </span>
                      </div>
                      <div className="lm-dims">
                        {Object.entries(DIM_LABELS).map(([dimKey, [en, ar]]) => {
                          const raw = st.scores?.[dimKey];
                          const isNull = raw === null || raw === undefined;
                          const pct = isNull ? 0 : Math.round(Number(raw) * 100);
                          return (
                            <div className="lm-dim-row" key={dimKey}>
                              <span>{isAr ? ar : en}</span>
                              <div className="lm-bar" aria-hidden="true">
                                <span style={{ width: `${pct}%` }} />
                              </div>
                              <span className="lm-dim-val">
                                {isNull ? tr("Unassessed", "غير مُقيَّم") : `${pct}%`}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                      <div className="lm-concept-foot">
                        <span>
                          {tr("Confidence", "الثقة")}: {Math.round((st.confidence ?? 0) * 100)}% ·{" "}
                          {st.evidence_count} {tr("ev.", "دليل")}
                        </span>
                        <button
                          type="button"
                          className="lm-btn"
                          onClick={() => openConcept(st.concept_id)}
                        >
                          {tr("Details", "التفاصيل")}
                        </button>
                      </div>
                    </article>
                  );
                })}
              </section>
            )}

            {data?.pagination && data.pagination.total_pages > 1 && (
              <nav
                className="lm-actions"
                aria-label={tr("Memory pagination", "تصفح صفحات الذاكرة")}
                data-testid="lm-pagination"
              >
                <button
                  type="button"
                  className="lm-btn"
                  disabled={!data.pagination.has_previous || loading}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                >
                  {tr("Previous", "السابق")}
                </button>
                <span className="lm-concept-meta" style={{ alignSelf: "center" }}>
                  {tr(
                    `Page ${data.pagination.page} of ${data.pagination.total_pages} (${data.pagination.total})`,
                    `الصفحة ${data.pagination.page} من ${data.pagination.total_pages} (${data.pagination.total})`
                  )}
                </span>
                <button
                  type="button"
                  className="lm-btn"
                  disabled={!data.pagination.has_next || loading}
                  onClick={() => setPage((p) => p + 1)}
                >
                  {tr("Next", "التالي")}
                </button>
              </nav>
            )}

            {(recommendations.length > 0 || bundles.length > 0) && (
              <section
                className="lm-privacy-card"
                data-testid="lm-p2-recommendations"
                aria-label={tr("Smart Recovery & Personal Bundles", "التعويض الذكي والحزم الشخصية")}
              >
                <h3>{tr("Smart Recovery Recommendations & Personal Bundles", "توصيات التعويض الذكي والحزم الشخصية")}</h3>
                {recommendations.length > 0 && (
                  <div style={{ display: "grid", gap: 10, marginBottom: 14 }}>
                    {recommendations.map((rec) => (
                      <article
                        key={rec.id}
                        data-testid={`rec-card-${rec.id}`}
                        style={{
                          padding: 12,
                          borderRadius: 12,
                          border: "1px solid var(--border)",
                          display: "grid",
                          gap: 8,
                        }}
                      >
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                          <strong dir="auto">{isAr ? rec.title_ar : rec.title_en}</strong>
                          <span className="lm-pill">
                            {rec.status} · {Math.round(Number(rec.priority_score || 0) * 100)}%
                          </span>
                        </div>
                        <p style={{ margin: 0, fontSize: "0.88rem", opacity: 0.85 }} dir="auto">
                          {isAr ? rec.body_ar : rec.body_en}
                        </p>
                        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                          <button
                            type="button"
                            className="lm-btn lm-btn--primary"
                            disabled={busy}
                            onClick={async () => {
                              setBusy(true);
                              try {
                                await intelligenceApi.respondRecommendation(rec.id, "accept");
                                setNotice(tr("Recommendation accepted.", "تم قبول التوصية."));
                                await loadMemory();
                              } finally {
                                setBusy(false);
                              }
                            }}
                          >
                            {tr("Accept", "قبول")}
                          </button>
                          <button
                            type="button"
                            className="lm-btn"
                            disabled={busy}
                            onClick={async () => {
                              setBusy(true);
                              try {
                                await intelligenceApi.respondRecommendation(rec.id, "dismiss");
                                setNotice(tr("Dismissed with 48h cooldown.", "تم التجاهل مع فترة تهدئة 48 ساعة."));
                                await loadMemory();
                              } finally {
                                setBusy(false);
                              }
                            }}
                          >
                            {tr("Dismiss (48h)", "تجاهل (48س)")}
                          </button>
                          <button
                            type="button"
                            className="lm-btn"
                            disabled={busy}
                            onClick={async () => {
                              setBusy(true);
                              try {
                                const b = await intelligenceApi.createPersonalBundle({
                                  concept_id: rec.concept_id,
                                  intervention_id: rec.id,
                                  trigger: "auto_recovery",
                                });
                                setNotice(tr(`Personal bundle created: ${b.title_en}`, `تم إنشاء حزمة التعويض: ${b.title_ar}`));
                                await loadMemory();
                              } catch (err) {
                                setError(err?.message || tr("Could not assemble bundle.", "تعذر تجميع الحزمة."));
                              } finally {
                                setBusy(false);
                              }
                            }}
                          >
                            {tr("Build Bundle", "تجميع حزمة")}
                          </button>
                        </div>
                      </article>
                    ))}
                  </div>
                )}

                {bundles.length > 0 && (
                  <div style={{ display: "grid", gap: 8 }} data-testid="lm-bundles-list">
                    <strong>{tr("Your Personal Bundles", "حزم التعويض الخاصة بك")}</strong>
                    {bundles.map((b) => (
                      <div
                        key={b.id}
                        style={{
                          padding: 10,
                          borderRadius: 10,
                          border: "1px solid var(--border)",
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                          gap: 8,
                          flexWrap: "wrap",
                        }}
                      >
                        <div>
                          <strong dir="auto">{isAr ? b.title_ar : b.title_en}</strong>
                          <div style={{ fontSize: "0.8rem", opacity: 0.78 }}>
                            {b.tier} · {b.status} · {b.estimated_minutes} {tr("min", "د")}
                          </div>
                        </div>
                        <Link to={`/bundles/${b.id}`} className="lm-btn lm-btn--primary" data-testid={`open-bundle-${b.id}`}>
                          {tr("Open Bundle", "فتح الحزمة")}
                        </Link>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            )}

            {strategy && (
              <section
                className="lm-privacy-card"
                data-testid="lm-adaptive-strategy"
                aria-label={tr("Observational Learning Strategy", "مؤشرات استراتيجية التعلّم")}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
                  <h3>{tr("Observational Strategy Insights (Non-Causal · Non-VARK)", "مؤشرات الاستراتيجية الرصدية (غير سببية)")}</h3>
                  <button
                    type="button"
                    className="lm-btn"
                    disabled={busy}
                    data-testid="lm-reset-strategy-btn"
                    onClick={async () => {
                      setBusy(true);
                      try {
                        const res = await intelligenceApi.resetStrategy();
                        setStrategy(res.profile);
                        setNotice(tr("Strategy weights reset to neutral defaults.", "تمت إعادة ضبط أوزان الاستراتيجية للوضع المحايد."));
                      } finally {
                        setBusy(false);
                      }
                    }}
                  >
                    {tr("Reset Strategy Weights", "إعادة ضبط الاستراتيجية")}
                  </button>
                </div>
                <p style={{ fontSize: "0.85rem", opacity: 0.82 }} dir="auto">
                  {isAr ? strategy.disclaimer_ar : strategy.disclaimer_en}
                </p>
                {(strategy.activities || []).length > 0 ? (
                  <div style={{ display: "grid", gap: 8 }}>
                    {strategy.activities.map((act) => (
                      <div
                        key={act.activity_type}
                        style={{
                          padding: 10,
                          borderRadius: 10,
                          border: "1px solid var(--border)",
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                          flexWrap: "wrap",
                          gap: 8,
                        }}
                      >
                        <div>
                          <strong>{act.activity_type}</strong>
                          <div style={{ fontSize: "0.8rem", opacity: 0.8 }}>
                            {tr("Samples", "العينات")}: {act.sample_count} / {act.min_samples_required} ·{" "}
                            {act.adjustment_active
                              ? tr("Weight active", "الوزن مفعّل")
                              : tr("Observing (below minimum samples)", "قيد الملاحظة (أقل من الحد الأدنى)")}
                          </div>
                        </div>
                        <span className="lm-pill">×{act.recommended_weight}</span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p style={{ margin: 0, fontSize: "0.84rem", opacity: 0.75 }}>
                    {tr(
                      `No delayed-recall activity comparisons yet (minimum ${strategy.min_samples_required ?? 4} samples per activity required).`,
                      `لا توجد مقارنات استدعاء مؤجل كافية بعد (يتطلب ${strategy.min_samples_required ?? 4} عينات لكل نشاط).`
                    )}
                  </p>
                )}
              </section>
            )}

            <section className="lm-privacy-card" aria-label={tr("Privacy & Preferences", "الخصوصية والتفضيلات")}>
              <h3>{tr("Privacy & Personalization Controls", "إعدادات الخصوصية والتخصيص")}</h3>
              <div className="lm-privacy-grid">
                <label className="lm-toggle">
                  <span>{tr("Adaptive personalization", "التخصيص التكيّفي")}</span>
                  <input
                    type="checkbox"
                    checked={Boolean(profile?.personalization_enabled)}
                    disabled={busy}
                    onChange={(e) => handleToggle({ personalization_enabled: e.target.checked })}
                  />
                </label>
                <label className="lm-toggle">
                  <span>{tr("Active reading tracking", "تتبع القراءة النشطة")}</span>
                  <input
                    type="checkbox"
                    checked={Boolean(profile?.active_reading_enabled)}
                    disabled={busy}
                    onChange={(e) => handleToggle({ active_reading_enabled: e.target.checked })}
                  />
                </label>
                <label className="lm-toggle">
                  <span>{tr("Starmo guidance mode", "نمط ستارمو")}</span>
                  <select
                    value={profile?.starmo_mode || "balanced"}
                    disabled={busy}
                    onChange={(e) => handleToggle({ starmo_mode: e.target.value })}
                  >
                    <option value="quiet">{tr("Quiet", "هادئ")}</option>
                    <option value="balanced">{tr("Balanced", "متوازن")}</option>
                    <option value="proactive">{tr("Proactive", "مبادر")}</option>
                  </select>
                </label>
              </div>
            </section>
          </>
        )}

        <ConfirmDialog
          open={resetOpen}
          title={tr("Reset Learning Memory?", "إعادة ضبط ذاكرة التعلّم؟")}
          message={tr(
            "This permanently clears your derived concept mastery scores and cancels pending memory jobs. Historical quiz receipts remain untouched, and future backfill will not resurrect pre-reset scores.",
            "سيؤدي هذا إلى مسح درجات إتقان المفاهيم المشتقة وإلغاء مهام التحديث المعلّقة. لن تُعاد استعادة السجلات السابقة عبر المزامنة أو التعبئة التاريخية."
          )}
          confirmLabel={tr("Reset Memory", "إعادة الضبط")}
          onCancel={() => setResetOpen(false)}
          onConfirm={handleConfirmReset}
        />
      </div>
    </Page>
  );
}
