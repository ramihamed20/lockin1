import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { intelligenceApi } from "../api/intelligence.js";
import { useI18n } from "../components/I18nProvider.jsx";
import { ProgressHeroArt } from "../components/learning/ProgressArt.jsx";
import { ConfirmDialog } from "../components/shared/ConfirmDialog.jsx";
import { ErrorPanel, LoadingPanel, Page } from "../components/ui/index.jsx";
import { useDebouncedValue } from "../hooks/useAsyncData.js";
import { Icon } from "../lib/icons.jsx";
import { formatNumber } from "../lib/i18n.js";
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
      setNotice(tr("Learning memory exported.", "تم تنزيل نسخة ذاكرة التعلّم."));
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
          `Memory reset (epoch ${res.memory_epoch}). Pending updates cleared.`,
          `تمت إعادة ضبط الذاكرة (الحقبة ${res.memory_epoch}) وإلغاء التحديثات المعلّقة.`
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
      setNotice(tr("Preferences saved.", "تم حفظ التفضيلات."));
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
  const hasCalibrationNotice = Boolean(isAr ? data?.calibration_notice?.ar : data?.calibration_notice?.en);
  const goodImprovingCount = (summary?.by_status?.good_evidence ?? 0) + (summary?.by_status?.improving ?? 0);

  return (
    <Page width="reading" title={tr("Learning Memory", "ذاكرة التعلّم")} showHeading={false}>
      <div className="lm-page lm-v2" data-testid="learning-memory-page">
        <section className="lm-hero">
          <div className="lm-hero__copy">
            <h2>{tr("Learning Memory", "ذاكرة التعلّم")}</h2>
            <p>
              {tr(
                "See what you understand, remember, and need to practise.",
                "تعرّف على ما تفهمه وتتذكره وما يحتاج إلى تدريب."
              )}
            </p>
          </div>
          <div className="lm-hero__art" aria-hidden="true">
            <ProgressHeroArt variant="memory" />
          </div>
        </section>

        {data?.post_expiry_readonly_notice && (
          <div className="lm-banner lm-banner--warning" role="status" data-testid="lm-post-expiry-banner">
            {tr(
              "Subscription inactive — your memory stays saved to view, export, or reset. Paid links need an active plan.",
              "اشتراكك غير نشط — ذاكرتك محفوظة ويمكنك عرضها أو تصديرها أو إعادة ضبطها. فتح الروابط المدفوعة يتطلب اشتراكاً نشطاً."
            )}
          </div>
        )}

        {hasCalibrationNotice && (
          <p className="lm-calibration-note" role="note" data-testid="lm-calibration-notice">
            {tr(
              "Study guides, not certified exam scores. View, export, or reset anytime.",
              "مؤشرات دراسية إرشادية وليست تقييماً امتحانياً معتمداً. يمكنك عرضها أو تصديرها أو إعادة ضبطها بأي وقت."
            )}
          </p>
        )}

        {notice && (
          <div className="lm-banner lm-banner--success" role="status" data-testid="lm-action-notice">
            {notice}
          </div>
        )}

        {error && <ErrorPanel message={error} onRetry={loadMemory} />}
        {loading && !data && <LoadingPanel routePending />}

        {data && (
          <>
            <section className="lm-summary-grid" aria-label={tr("Memory summary", "ملخص الذاكرة")}>
              <div className="lm-stat-card lm-stat-card--neutral">
                <strong>{formatNumber(summary?.total_concepts_tracked ?? 0)}</strong>
                <small>{tr("Concepts Tracked", "المفاهيم المتابعة")}</small>
              </div>
              <div className="lm-stat-card lm-stat-card--good">
                <strong>{formatNumber(goodImprovingCount)}</strong>
                <small>{tr("Good Evidence / Improving", "أدلة جيدة / في تحسّن")}</small>
              </div>
              <div className="lm-stat-card lm-stat-card--verify">
                <strong>{formatNumber(summary?.by_status?.needs_verification ?? 0)}</strong>
                <small>{tr("Needs Verification", "يحتاج تحققاً")}</small>
              </div>
              <div className="lm-stat-card lm-stat-card--practice">
                <strong>{formatNumber(summary?.by_status?.needs_practice ?? 0)}</strong>
                <small>{tr("Needs Practice", "يحتاج تدريباً")}</small>
              </div>
              <div className="lm-stat-card lm-stat-card--wide">
                <strong>{formatNumber(summary?.valid_evidence_count ?? 0)}</strong>
                <small>{tr("Valid Evidence", "أدلة معتمدة")}</small>
              </div>
            </section>

            <section className="lm-filters" aria-label={tr("Filter concepts", "تصفية المفاهيم")}>
              <div className="lm-search-field">
                <Icon name="search" size={17} className="lm-search-icon" aria-hidden="true" />
                <input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={tr("Search concept title or key…", "ابحث باسم المفهوم…")}
                  aria-label={tr("Search concepts", "ابحث في المفاهيم")}
                />
              </div>
              <div className="lm-filter-selects">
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
              </div>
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
                    className="lm-btn lm-btn--outline"
                    onClick={() => setSelectedDetail(null)}
                  >
                    {tr("Close", "إغلاق")}
                  </button>
                </div>
                {selectedDetail.prerequisites?.length > 0 && (
                  <div className="lm-detail-block">
                    <strong>{tr("Prerequisites:", "المتطلبات السابقة:")}</strong>
                    <div className="lm-chip-list">
                      {selectedDetail.prerequisites.map((p) => (
                        <span className="lm-chip" key={p.concept_id}>
                          {isAr ? p.title_ar || p.title_en : p.title_en} (Y{p.academic_year || "?"})
                        </span>
                      ))}
                    </div>
                  </div>
                )}
                <div className="lm-detail-block">
                  <strong>{tr("Study Anchors:", "مصادر الدراسة المتاحة:")}</strong>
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
                        "No study anchors available for your current cohort and plan.",
                        "لا توجد مصادر مرتبطة ضمن دفعتك واشتراكك الحالي."
                      )}
                    </p>
                  )}
                </div>
              </section>
            )}

            {states.length === 0 ? (
              <div className="lm-empty-card" data-testid="lm-empty-state">
                <strong>{tr("No concept states recorded yet", "لا توجد مفاهيم مسجلة بعد")}</strong>
                <p className="lm-concept-meta">
                  {tr(
                    "Practice questions, quizzes, and reviews to build your mastery profile.",
                    "حلّ الأسئلة والاختبارات والمراجعات ليظهر ملف إتقانك هنا."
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
                        <div className="lm-concept-title-wrap">
                          <h3 dir="auto">{isAr ? st.title_ar || st.title_en : st.title_en}</h3>
                          <div className="lm-concept-meta" dir="auto">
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
                          className="lm-btn lm-btn--outline"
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
                className="lm-pagination"
                aria-label={tr("Memory pagination", "تصفح صفحات الذاكرة")}
                data-testid="lm-pagination"
              >
                <button
                  type="button"
                  className="lm-btn lm-btn--outline"
                  disabled={!data.pagination.has_previous || loading}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                >
                  {tr("Previous", "السابق")}
                </button>
                <span className="lm-concept-meta">
                  {tr(
                    `Page ${data.pagination.page} of ${data.pagination.total_pages}`,
                    `الصفحة ${data.pagination.page} من ${data.pagination.total_pages}`
                  )}
                </span>
                <button
                  type="button"
                  className="lm-btn lm-btn--outline"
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
                <h3>{tr("Smart Recovery & Bundles", "التعويض الذكي والحزم")}</h3>
                {recommendations.length > 0 && (
                  <div className="lm-sub-stack">
                    {recommendations.map((rec) => (
                      <article key={rec.id} data-testid={`rec-card-${rec.id}`} className="lm-sub-row">
                        <div className="lm-sub-row__head">
                          <strong dir="auto">{isAr ? rec.title_ar : rec.title_en}</strong>
                          <span className="lm-pill">
                            {rec.status} · {Math.round(Number(rec.priority_score || 0) * 100)}%
                          </span>
                        </div>
                        <p className="lm-sub-row__copy" dir="auto">
                          {isAr ? rec.body_ar : rec.body_en}
                        </p>
                        <div className="lm-actions">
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
                            className="lm-btn lm-btn--outline"
                            disabled={busy}
                            onClick={async () => {
                              setBusy(true);
                              try {
                                await intelligenceApi.respondRecommendation(rec.id, "dismiss");
                                setNotice(tr("Dismissed for 48h.", "تم التجاهل لمدة 48 ساعة."));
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
                            className="lm-btn lm-btn--outline"
                            disabled={busy}
                            onClick={async () => {
                              setBusy(true);
                              try {
                                const b = await intelligenceApi.createPersonalBundle({
                                  concept_id: rec.concept_id,
                                  intervention_id: rec.id,
                                  trigger: "auto_recovery",
                                });
                                setNotice(tr(`Bundle ready: ${b.title_en}`, `تم إنشاء الحزمة: ${b.title_ar}`));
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
                  <div className="lm-sub-stack" data-testid="lm-bundles-list">
                    <strong>{tr("Your Personal Bundles", "حزم التعويض الخاصة بك")}</strong>
                    {bundles.map((b) => (
                      <div key={b.id} className="lm-bundle-row">
                        <div>
                          <strong dir="auto">{isAr ? b.title_ar : b.title_en}</strong>
                          <div className="lm-concept-meta">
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
                <div className="lm-sub-row__head">
                  <h3>{tr("Strategy Insights", "مؤشرات الاستراتيجية")}</h3>
                  <button
                    type="button"
                    className="lm-btn lm-btn--outline"
                    disabled={busy}
                    data-testid="lm-reset-strategy-btn"
                    onClick={async () => {
                      setBusy(true);
                      try {
                        const res = await intelligenceApi.resetStrategy();
                        setStrategy(res.profile);
                        setNotice(tr("Strategy weights reset.", "تمت إعادة ضبط أوزان الاستراتيجية."));
                      } finally {
                        setBusy(false);
                      }
                    }}
                  >
                    {tr("Reset Strategy Weights", "إعادة ضبط الاستراتيجية")}
                  </button>
                </div>
                <p className="lm-sub-row__copy" dir="auto">
                  {isAr ? strategy.disclaimer_ar : strategy.disclaimer_en}
                </p>
                {(strategy.activities || []).length > 0 ? (
                  <div className="lm-sub-stack">
                    {strategy.activities.map((act) => (
                      <div key={act.activity_type} className="lm-bundle-row">
                        <div>
                          <strong>{act.activity_type}</strong>
                          <div className="lm-concept-meta">
                            {tr("Samples", "العينات")}: {act.sample_count}/{act.min_samples_required} ·{" "}
                            {act.adjustment_active
                              ? tr("Active", "مفعّل")
                              : tr("Observing", "قيد الملاحظة")}
                          </div>
                        </div>
                        <span className="lm-pill">×{act.recommended_weight}</span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="lm-concept-meta">
                    {tr(
                      `Needs ${strategy.min_samples_required ?? 4} samples per activity for comparisons.`,
                      `يتطلب ${strategy.min_samples_required ?? 4} عينات لكل نشاط لعرض المقارنات.`
                    )}
                  </p>
                )}
              </section>
            )}

            <section className="lm-privacy-card" aria-label={tr("Privacy & Preferences", "الخصوصية والتفضيلات")}>
              <h3>{tr("Privacy & Personalization Controls", "إعدادات الخصوصية والتخصيص")}</h3>
              <div className="lm-privacy-grid">
                <label className="lm-toggle-row">
                  <span className="lm-toggle-row__label">{tr("Adaptive personalization", "التخصيص التكيّفي")}</span>
                  <span className="lm-switch">
                    <input
                      type="checkbox"
                      role="switch"
                      className="lm-switch__input"
                      checked={Boolean(profile?.personalization_enabled)}
                      disabled={busy}
                      onChange={(e) => handleToggle({ personalization_enabled: e.target.checked })}
                    />
                    <span className="lm-switch__track" aria-hidden="true" />
                  </span>
                </label>

                <label className="lm-toggle-row">
                  <span className="lm-toggle-row__label">{tr("Active reading tracking", "تتبع القراءة النشطة")}</span>
                  <span className="lm-switch">
                    <input
                      type="checkbox"
                      role="switch"
                      className="lm-switch__input"
                      checked={Boolean(profile?.active_reading_enabled)}
                      disabled={busy}
                      onChange={(e) => handleToggle({ active_reading_enabled: e.target.checked })}
                    />
                    <span className="lm-switch__track" aria-hidden="true" />
                  </span>
                </label>

                <label className="lm-toggle-row lm-toggle-row--select">
                  <span className="lm-toggle-row__label">{tr("Starmo guidance mode", "نمط ستارمو")}</span>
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

              <div className="lm-privacy-actions">
                <button
                  type="button"
                  className="lm-action-btn lm-action-btn--export"
                  onClick={handleExport}
                  disabled={busy}
                  data-testid="lm-export-btn"
                >
                  <Icon name="download" size={16} aria-hidden="true" />
                  <span>{tr("Export JSON", "تصدير JSON")}</span>
                </button>
                <button
                  type="button"
                  className="lm-action-btn lm-action-btn--reset"
                  onClick={() => setResetOpen(true)}
                  disabled={busy}
                  data-testid="lm-reset-btn"
                >
                  <Icon name="reset" size={16} aria-hidden="true" />
                  <span>{tr("Reset Memory", "إعادة ضبط الذاكرة")}</span>
                </button>
              </div>
            </section>
          </>
        )}

        <ConfirmDialog
          open={resetOpen}
          title={tr("Reset Learning Memory?", "إعادة ضبط ذاكرة التعلّم؟")}
          message={tr(
            "This clears derived mastery scores and pending memory jobs. Past quiz receipts stay intact.",
            "سيؤدي هذا إلى مسح درجات الإتقان المشتقة وإلغاء المهام المعلّقة، مع بقاء سجل الاختبارات السابقة كما هو."
          )}
          confirmLabel={tr("Reset Memory", "إعادة الضبط")}
          onCancel={() => setResetOpen(false)}
          onConfirm={handleConfirmReset}
        />
      </div>
    </Page>
  );
}
