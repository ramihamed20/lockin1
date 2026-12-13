import { useEffect } from "react";
import { useAsyncData } from "../../hooks/useAsyncData.js";
import { studyPlanV3Api } from "../../api/studyPlanV3.js";
import { ErrorPanel, LoadingPanel } from "../../components/ui/index.jsx";
import { useI18n } from "../../components/I18nProvider.jsx";
import { Icon } from "../../lib/icons.jsx";
import { formatDateTime } from "../../lib/i18n.js";

const percent = (value) => typeof value === "number" && Number.isFinite(value)
  ? Math.round(Math.max(0, Math.min(100, value))) : null;
const number = (value) => Number.isFinite(value) ? Math.max(0, value) : 0;
const percentLabel = (value) => value == null ? "—" : value + "%";

function ProgressLine({ label, value }) {
  const progress = percent(value);
  return <div className="sp3-analytics-progress">
    <div><span>{label}</span><strong>{percentLabel(progress)}</strong></div>
    <div className="sp3-analytics-track" role="progressbar" aria-label={label} aria-valuenow={progress ?? undefined} aria-valuemin={0} aria-valuemax={100}>
      <span style={{ width: (progress ?? 0) + "%" }} />
    </div>
  </div>;
}

function SubjectProgress({ subject, ar }) {
  const b = subject.breakdown || {};
  const total = number(b.total_sheets);
  const done = number(b.verified_sheets);
  const reviews = number(b.due_reviews);
  const external = number(b.declared_external_sheets);
  const mastery = subject.confidence === "insufficient_data" ? null : percent(subject.mastery_score);
  return <details className="sp3-analytics-subject">
    <summary>
      <span className="sp3-analytics-subject-icon"><Icon name="book-open" size={21} /></span>
      <div className="sp3-analytics-subject-main">
        <h3 dir="auto">{subject.subject_title}</h3>
        <p>{ar ? "الشيتات المكتملة" : "Completed sheets"} <bdi>{done} / {total}</bdi>{reviews > 0 && <span className="sp3-analytics-review-label"> · {reviews} {ar ? "للمراجعة" : "to review"}</span>}</p>
        <ProgressLine label={ar ? "تقدم القراءة" : "Reading progress"} value={subject.verified_coverage_pct} />
      </div>
      <Icon name="chevron-down" size={18} />
    </summary>
    <div className="sp3-analytics-subject-body">
      <ProgressLine label={ar ? "إنجاز المهام" : "Tasks completed"} value={subject.task_completion_pct} />
      <ProgressLine label={ar ? "مستوى الفهم (تقديري)" : "Estimated understanding"} value={mastery} />
      {mastery === null && <p className="sp3-analytics-muted">{ar ? "حل المزيد من الأسئلة حتى نتمكن من تحديد مستواك." : "Answer more questions so we can estimate your understanding."}</p>}
      <div className="sp3-analytics-detail-row"><span>{ar ? "شيتات اجتزت دراستها النشطة" : "Sheets with passed Active Study"}</span><strong>{number(b.active_study_passed_sheets)} / {total}</strong></div>
      <div className="sp3-analytics-detail-row"><span>{ar ? "مراجعات مستحقة" : "Reviews due"}</span><strong>{reviews}</strong></div>
      {external > 0 && <div className="sp3-analytics-detail-row"><span>{ar ? "شيتات درستها خارج Lock-in" : "Sheets studied outside Lock-in"}</span><strong>{external}</strong></div>}
    </div>
  </details>;
}

export default function AnalyticsPanel() {
  const { locale } = useI18n();
  const ar = locale === "ar";
  const { data, loading, error, reload } = useAsyncData(
    (signal) => studyPlanV3Api.getAnalytics({ signal }),
    [],
    { cacheKey: "study-plan:analytics", freshMs: 15000, maxAge: 60000, keepPreviousData: true, retainOnError: true }
  );
  useEffect(() => {
    const refresh = () => { if (document.visibilityState !== "hidden") reload(); };
    const timer = window.setInterval(refresh, 60_000);
    window.addEventListener("focus", refresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", refresh);
    };
  }, [reload]);
  if (loading && !data) return <LoadingPanel />;
  if (error && !data) return <ErrorPanel message={error} onRetry={reload} />;

  const subjects = Array.isArray(data?.subjects) ? data.subjects : [];
  const total = subjects.reduce((sum, s) => sum + number(s.breakdown?.total_sheets), 0);
  const completed = subjects.reduce((sum, s) => sum + number(s.breakdown?.verified_sheets), 0);
  const reviews = subjects.reduce((sum, s) => sum + number(s.breakdown?.due_reviews), 0);
  const coverage = total ? percent(subjects.reduce((sum, s) => sum + number(s.verified_coverage_pct) * number(s.breakdown?.total_sheets), 0) / total) : null;
  const report = data?.latest_report;
  const output = report?.output;
  const recommendations = output?.recommended_actions ?? output?.recommendations;
  const actions = Array.isArray(recommendations) ? recommendations.filter(x => typeof x === "string" && x.trim()) : [];
  return <section className="sp3-analytics" aria-label={ar ? "تقدمي الدراسي" : "My study progress"}>
    {error && <div className="sp3-banner error" role="alert">{error}</div>}
    <article className="sp3-analytics-overview">
      <div className="sp3-analytics-overview-heading">
        <div><h2>{ar ? "تقدمك الدراسي" : "Your study progress"}</h2><p>{ar ? "تابع ما أنجزته في موادك" : "See how far you have come in your subjects"}</p></div>
        <Icon name="analytics" size={22} />
      </div>
      <div className="sp3-analytics-hero">
        <div className="sp3-analytics-ring">
          <svg viewBox="0 0 100 100" aria-hidden="true"><circle cx="50" cy="50" r="43" /><circle cx="50" cy="50" r="43" pathLength="100" strokeDasharray={(coverage ?? 0) + " 100"} transform="rotate(-90 50 50)" /></svg>
          <strong>{percentLabel(coverage)}</strong>
        </div>
        <div><h3>{ar ? "تقدم القراءة" : "Reading progress"}</h3><p>{ar ? "من إجمالي محتوى موادك المسجّل داخل Lock-in" : "Across your recorded subject content in Lock-in"}</p></div>
      </div>
      <div className="sp3-analytics-stats">
        <div><Icon name="book-open" size={18} /><strong>{completed}<small> / {total}</small></strong><span>{ar ? "شيتات مكتملة" : "Sheets completed"}</span></div>
        <div><Icon name="clock" size={18} /><strong>{reviews}</strong><span>{ar ? "مراجعات مستحقة" : "Reviews due"}</span></div>
        <div><Icon name="layers" size={18} /><strong>{subjects.length}</strong><span>{ar ? "مواد دراسية" : "Subjects"}</span></div>
      </div>
    </article>
    <div className="sp3-analytics-section-heading"><h2>{ar ? "موادي" : "My subjects"}</h2><small>{ar ? "اختر مادة لمعرفة تفاصيل تقدمك" : "Open a subject to see your progress"}</small></div>
    {subjects.length ? <div className="sp3-analytics-subjects">{subjects.map(subject => <SubjectProgress key={subject.catalog_subject_id} subject={subject} ar={ar} />)}</div> : <p className="sp3-analytics-muted">{ar ? "لا توجد بيانات مواد حتى الآن." : "No subject data yet."}</p>}
    <article className="sp3-analytics-report">
      <div className="sp3-analytics-overview-heading"><div><h2>{ar ? "نصائح لدراستك" : "Study recommendations"}</h2><p>{ar ? "تُحدّث تلقائيًا" : "Updated automatically"}{report?.created_at ? " · " + formatDateTime(report.created_at) : ""}</p></div><Icon name="brain" size={22} /></div>
      {output?.summary && !output.deterministic && <p dir="auto">{output.summary}</p>}
      {actions.length ? <ul>{actions.map((action, index) => <li key={index} dir="auto">{action}</li>)}</ul> : <p className="sp3-analytics-muted">{ar ? "ستظهر توصياتك عندما يصبح تقريرك الدراسي جاهزًا." : "Your recommendations will appear when your study report is ready."}</p>}
    </article>
  </section>;
}
