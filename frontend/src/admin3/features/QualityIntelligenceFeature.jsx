import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { adminControlApi } from "../../api/adminControl.js";
import { useAsyncData } from "../../hooks/useAsyncData.js";
import { useI18n } from "../../components/I18nProvider.jsx";
import { AdminDrawer } from "../../components/shared/AdminDrawer.jsx";
import { EmptyState, ErrorPanel, LoadingPanel } from "../../components/ui/index.jsx";
import { formatNumber } from "../../lib/i18n.js";
import { PageCoveragePanel } from "../../pages/admin/PageCoveragePanel.jsx";
import { AdminBadge, AdminCard, AdminKpi, AdminMeter } from "../components/AdminUi.jsx";
import { createAdmin3Translator } from "../lib/admin3I18n.js";

export default function QualityIntelligenceFeature() {
  const { locale } = useI18n();
  const ar = locale === "ar";
  const tr = useMemo(() => createAdmin3Translator(locale), [locale]);
  const [subjectId, setSubjectId] = useState("");
  const [onlyGaps, setOnlyGaps] = useState(false);
  const [inspectedSheet, setInspectedSheet] = useState(null);

  const subjects = useAsyncData(() => adminControlApi.contentSubjects({}).catch(() => ({ results: [] })), []);
  const intel = useAsyncData(() => adminControlApi.learningIntelligence({ subjectId }), [subjectId], { keepPreviousData: true });

  if (intel.loading) return <LoadingPanel variant="admin-overview" />;
  if (intel.error) return <ErrorPanel message={intel.errorDetails || intel.error} onRetry={intel.reload} />;

  const { summary, question_quality: qq, struggle_signals: struggle, ecosystem, recommendations, sheets } = intel.data;
  const visibleSheets = onlyGaps ? sheets.filter((row) => row.gaps?.length > 0) : sheets;
  const totalQ = Math.max(1, qq.total_published || 0);

  return (
    <div className={`a3-stack${intel.refreshing ? " is-refreshing" : ""}`}>
      {/* Scope Filter Bar */}
      <div className="a3-card" style={{ display: "flex", alignItems: "flex-end", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
        <label className="field" style={{ minWidth: 240, flex: "1 1 260px", margin: 0 }}>
          <span>{ar ? "تصفية حسب المادة" : "Filter by subject"}</span>
          <select value={subjectId} onChange={(event) => setSubjectId(event.target.value)}>
            <option value="">{ar ? "كل المواد والجامعات" : "All universities & subjects"}</option>
            {(subjects.data?.results || []).map((s) => (
              <option key={s.id} value={s.id}>
                {[s.college_title, s.academic_year_title, s.title].filter(Boolean).join(" · ")}
              </option>
            ))}
          </select>
        </label>
        <label className="check-row" style={{ margin: 0 }}>
          <input type="checkbox" checked={onlyGaps} onChange={(event) => setOnlyGaps(event.target.checked)} />
          {ar ? "الشيتات الناقصة فقط" : "Show sheets with gaps only"}
        </label>
        <button type="button" className="btn btn-soft compact" onClick={intel.reload}>
          {tr("refresh")}
        </button>
      </div>

      {/* Top Readiness KPIs */}
      <section className="a3-grid a3-grid-4" aria-label={tr("intReadinessTitle")}>
        <AdminKpi
          label={tr("intSheetsPublished")}
          value={formatNumber(summary.published_sheets)}
          hint={`${formatNumber(summary.total_published_pages)} ${ar ? "صفحة" : "pages"} · ${formatNumber(summary.draft_sheets)} ${ar ? "مسودة" : "drafts"}`}
          icon="file"
          tone="accent"
        />
        <AdminKpi
          label={tr("intTranslationCov")}
          value={`${summary.translation_coverage_pct}%`}
          hint={ar ? "من صفحات الشيتات المنشورة" : "of published PDF pages"}
          icon="globe"
          tone={summary.translation_coverage_pct >= 80 ? "success" : "warning"}
        />
        <AdminKpi
          label={tr("intCompanionCov")}
          value={`${summary.companion_coverage_pct}%`}
          hint={ar ? "صفحات مغطاة ببطاقات الرفيق" : "pages with Study Companion cards"}
          icon="sparkles"
          tone={summary.companion_coverage_pct >= 70 ? "success" : "info"}
        />
        <AdminKpi
          label={tr("intActiveStudyCov")}
          value={`${summary.active_study_coverage_pct}%`}
          hint={`${formatNumber(summary.active_study_full_sheets)} / ${formatNumber(summary.published_sheets)} ${ar ? "شيت مكتمل المستويات" : "all-3-level sheets"}`}
          icon="brain"
          tone={summary.active_study_coverage_pct >= 70 ? "success" : "warning"}
        />
      </section>

      {/* Learning Ecosystem Linkage Funnel */}
      <AdminCard title={tr("intEcosystemTitle")} subtitle={ar ? "ترابط القراءة والتركيز والاختبارات وبنك المراجعة والاسترجاع الأسبوعي" : "Connected telemetry across reading, quizzes, active study, review bank, and weekly recall"}>
        <div className="a3-funnel">
          <div className="a3-funnel-step">
            <span>{ar ? "1. القراءة والتركيز" : "1. Focus Reading"}</span>
            <strong>{formatNumber(ecosystem.focus_sessions)}</strong>
            <small>{formatNumber(ecosystem.learning_progress_records)} {ar ? "سجل تقدم" : "progress records"}</small>
          </div>
          <div className="a3-funnel-step">
            <span>{ar ? "2. محاولات الاختبار" : "2. Quiz Attempts"}</span>
            <strong>{formatNumber(ecosystem.quiz_attempts)}</strong>
            <small>{ar ? "تقييمات محفوظة" : "stored attempts"}</small>
          </div>
          <div className="a3-funnel-step">
            <span>{ar ? "3. Active Study" : "3. Active Study"}</span>
            <strong>{formatNumber(ecosystem.active_study_runs)}</strong>
            <small>{ar ? "جلسة تفاعلية" : "guided runs"}</small>
          </div>
          <div className="a3-funnel-step">
            <span>{ar ? "4. بنك المراجعة" : "4. Review Bank"}</span>
            <strong>{formatNumber(ecosystem.review_items_active)}</strong>
            <small>{formatNumber(ecosystem.review_items_mastered)} {ar ? "متقَن" : "mastered"}</small>
          </div>
          <div className="a3-funnel-step">
            <span>{ar ? "5. الاسترجاع الأسبوعي" : "5. Weekly Recall"}</span>
            <strong>{formatNumber(ecosystem.weekly_recall_completed)}</strong>
            <small>{ar ? "جلسة مكتملة" : "completed"}</small>
          </div>
        </div>
      </AdminCard>

      {/* Question Quality + Difficulty Balance + Student Struggle Signals */}
      <div className="a3-grid a3-grid-2">
        <AdminCard title={tr("intQualityFlagsTitle")} subtitle={`${formatNumber(qq.total_published)} ${ar ? "سؤال منشور" : "published questions"}`}>
          <div className="a3-stack" style={{ gap: 10 }}>
            {[["easy", ar ? "سهل" : "Easy", "success"], ["medium", ar ? "متوسط" : "Medium", "warning"], ["hard", ar ? "صعب" : "Hard", "danger"]].map(([key, label, tone]) => {
              const count = qq.difficulty?.[key] || 0;
              const pct = Math.round((count * 100) / totalQ);
              return (
                <div key={key} style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12.5 }}>
                    <strong>{label}</strong>
                    <span>{formatNumber(count)} ({pct}%)</span>
                  </div>
                  <AdminMeter value={pct} tone={tone} />
                </div>
              );
            })}
            <div className="a3-grid a3-grid-2" style={{ marginTop: 6 }}>
              <div className="a3-funnel-step">
                <span>{tr("intMissingExplanation")}</span>
                <strong>{formatNumber(qq.missing_explanation)}</strong>
              </div>
              <div className="a3-funnel-step">
                <span>{tr("intUnlinkedSourcePage")}</span>
                <strong>{formatNumber(qq.unlinked_source_page)}</strong>
              </div>
              <div className="a3-funnel-step">
                <span>{tr("intDuplicatePrompts")}</span>
                <strong>{formatNumber(qq.duplicate_prompts)}</strong>
              </div>
              <div className="a3-funnel-step">
                <span>{tr("intVerifiedReviewLinks")}</span>
                <strong>{formatNumber(qq.verified_review_links)} / {formatNumber(qq.total_review_items)}</strong>
              </div>
            </div>
          </div>
        </AdminCard>

        <AdminCard title={tr("intStruggleTitle")}>
          {struggle.subjects?.length || struggle.sources?.length ? (
            <div className="a3-stack" style={{ gap: 10 }}>
              {struggle.subjects?.length > 0 && (
                <div className="a3-table-wrap">
                  <table className="a3-table">
                    <thead>
                      <tr>
                        <th>{ar ? "المادة" : "Subject"}</th>
                        <th>{ar ? "الأخطاء" : "Mistakes"}</th>
                        <th>{ar ? "نشط للمراجعة" : "Active review"}</th>
                        <th>{ar ? "الطلبة" : "Learners"}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {struggle.subjects.map((row) => (
                        <tr key={row.subject_label_snapshot}>
                          <td><strong>{row.subject_label_snapshot}</strong></td>
                          <td>{formatNumber(row.total_mistakes || 0)}</td>
                          <td>{formatNumber(row.active_items || 0)}</td>
                          <td>{formatNumber(row.learners || 0)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {struggle.sources?.length > 0 && (
                <div className="a3-table-wrap">
                  <table className="a3-table">
                    <thead>
                      <tr>
                        <th>{ar ? "المصدر / الشيت الأكثر تعثراً" : "Hardest source / sheet"}</th>
                        <th>{ar ? "الأخطاء" : "Mistakes"}</th>
                        <th>{ar ? "الطلبة" : "Learners"}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {struggle.sources.slice(0, 5).map((row, idx) => (
                        <tr key={`${row.source_label_snapshot}-${idx}`}>
                          <td>
                            <strong>{row.source_label_snapshot}</strong>
                            {row.subject_label_snapshot && <div style={{ fontSize: 11.5, color: "var(--a3-text-muted)" }}>{row.subject_label_snapshot}</div>}
                          </td>
                          <td>{formatNumber(row.mistakes || 0)}</td>
                          <td>{formatNumber(row.learners || 0)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          ) : (
            <EmptyState title={tr("intNoStruggles")} text={ar ? "تظهر تلقائياً عند تسجيل أخطاء الطلبة في الاختبارات وبنك المراجعة." : "Appears automatically as students record mistakes across quizzes and Review Bank."} />
          )}
        </AdminCard>
      </div>

      {/* Data-driven recommendations */}
      <AdminCard title={tr("intRecommendationsTitle")} badge={<AdminBadge tone={recommendations.length ? "warning" : "success"}>{formatNumber(recommendations.length)}</AdminBadge>}>
        {recommendations.length ? (
          <div className="a3-rec-list">
            {recommendations.map((rec) => (
              <div className="a3-rec-item" key={rec.code}>
                <div className="a3-rec-copy">
                  <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 2 }}>
                    <AdminBadge tone={rec.severity}>{formatNumber(rec.count)}</AdminBadge>
                    <strong>{ar ? rec.title_ar : rec.title_en}</strong>
                  </div>
                  <p>{ar ? rec.detail_ar : rec.detail_en}</p>
                </div>
                <Link className="btn btn-soft compact" to={rec.action_url}>{tr("open")}</Link>
              </div>
            ))}
          </div>
        ) : (
          <EmptyState title={tr("intNoRecommendations")} text={ar ? "كل المؤشرات الأساسية سليمة." : "All core quality checks are clean."} />
        )}
      </AdminCard>

      {/* Sheet Readiness Breakdown Table */}
      <AdminCard
        title={tr("intSubjectTableTitle")}
        subtitle={`${formatNumber(visibleSheets.length)} / ${formatNumber(intel.data.sheets_total)} ${ar ? "شيت" : "sheets"}`}
      >
        {visibleSheets.length ? (
          <div className="a3-table-wrap">
            <table className="a3-table">
              <thead>
                <tr>
                  <th>{ar ? "الشيت والمادة" : "Sheet & Subject"}</th>
                  <th>{ar ? "الحالة" : "Status"}</th>
                  <th>{ar ? "الصفحات" : "Pages"}</th>
                  <th>{ar ? "الترجمة" : "Translation"}</th>
                  <th>{ar ? "الرفيق" : "Companion"}</th>
                  <th>Active Study</th>
                  <th>{ar ? "الأسئلة" : "Questions"}</th>
                  <th>{ar ? "الجاهزية" : "Score"}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {visibleSheets.map((row) => (
                  <tr key={row.sheet_id}>
                    <td>
                      <strong>{row.title}</strong>
                      <div style={{ fontSize: 11.5, color: "var(--a3-text-muted)" }}>
                        {row.subject_title}{row.cohort_label ? ` · ${row.cohort_label}` : ""}
                      </div>
                    </td>
                    <td>
                      <AdminBadge tone={row.workflow_status === "published" ? "success" : "neutral"}>
                        {row.workflow_status}
                      </AdminBadge>
                    </td>
                    <td>{formatNumber(row.page_count)}</td>
                    <td>{row.translation_pct}%</td>
                    <td>{formatNumber(row.companion_cards)} ({row.companion_pct}%)</td>
                    <td>{row.active_study_enabled ? `${row.active_study_levels_ready}/3` : "Off"}</td>
                    <td>{formatNumber(row.published_questions)}</td>
                    <td>
                      <AdminBadge tone={row.readiness_score >= 80 ? "success" : row.readiness_score >= 45 ? "warning" : "danger"}>
                        {row.readiness_score}%
                      </AdminBadge>
                    </td>
                    <td>
                      <button
                        type="button"
                        className="btn btn-soft compact"
                        onClick={() => setInspectedSheet({ id: row.sheet_id, title: row.title, revision: 1 })}
                      >
                        {tr("intInspectPages")}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <EmptyState title={ar ? "لا توجد شيتات مطابقة" : "No matching sheets"} text={ar ? "جرّب تغيير الفلتر أعلاه." : "Adjust the filters above."} />
        )}
      </AdminCard>

      {inspectedSheet && (
        <AdminDrawer onClose={() => setInspectedSheet(null)} labelledBy="a3-page-coverage-title">
          <header>
            <div>
              <h2 id="a3-page-coverage-title">{inspectedSheet.title}</h2>
              <p>{tr("intInspectPages")}</p>
            </div>
            <button type="button" className="btn btn-soft compact" onClick={() => setInspectedSheet(null)}>Close</button>
          </header>
          <PageCoveragePanel sheet={inspectedSheet} />
        </AdminDrawer>
      )}
    </div>
  );
}
