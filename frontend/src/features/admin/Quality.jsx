import { useState } from "react";
import { adminControlApi } from "../../api/adminControl.js";
import { useAsyncData } from "../../hooks/useAsyncData.js";
import { useI18n } from "../../components/I18nProvider.jsx";
import { ErrorPanel, LoadingPanel } from "../../components/ui/index.jsx";
import { PageCoveragePanel } from "../../pages/admin/PageCoveragePanel.jsx";

function LearningSignals({ sheetId }) {
  const ar = useI18n().locale === "ar";
  const result = useAsyncData(signal => adminControlApi.sheetLearningSignals(sheetId, signal), [sheetId]);
  if (result.loading) return <LoadingPanel />;
  if (result.error) return <ErrorPanel message={result.error} onRetry={result.reload}/>;
  const { concepts, pages } = result.data;
  return <section><h2>{ar ? "التعلّم خلال آخر 30 يومًا" : "Learning in the past 30 days"}</h2>
    <h3>{ar ? "مفاهيم قيّمها الطلبة بأنها تحتاج مراجعة" : "Concepts learners rated partial or needing review"}</h3>
    {concepts.length ? <ul>{concepts.map(c => <li key={c.concept_id}>{c.title} · {c.needs_review} / {c.rated}</li>)}</ul> : <p>{ar ? "لا توجد تقييمات تشير إلى صعوبة هنا." : "No recorded ratings indicate difficulty here."}</p>}
    <h3>{ar ? "صفحات الجامعة الأكثر ارتباطًا بأخطاء مسجلة" : "University pages with the most recorded mistakes"}</h3>
    {pages.length ? <ol>{pages.map(p => <li key={p.page}>{ar ? "صفحة" : "Page"} {p.page} · {p.mistakes} {ar ? "أخطاء" : "mistake events"}</li>)}</ol> : <p>{ar ? "لا توجد أخطاء مرتبطة بصفحات هذا الإصدار." : "No verified mistake events for this edition."}</p>}
  </section>;
}

function SheetCoverage({ subjectId, canViewAnalytics }) {
  const { locale } = useI18n();
  const ar = locale === "ar";
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState("");
  const result = useAsyncData(() => adminControlApi.subjectSheets(subjectId, { page }), [subjectId, page]);
  if (result.loading) return <LoadingPanel />;
  if (result.error) return <ErrorPanel message={result.error} onRetry={result.reload}/>;
  const rows = result.data.results;
  const sheet = rows.find(row => row.id === selected);
  return <><label className="field"><span>{ar ? "الشيت" : "Sheet"}</span><select value={selected} onChange={e => setSelected(e.target.value)}>
    <option value="">{ar ? "اختر شيت" : "Select sheet"}</option>{rows.map(row => <option key={row.id} value={row.id}>{row.title}</option>)}</select></label>
    {rows.length === 0 && <p>{ar ? "لا توجد شيتات في هذه المادة" : "This subject has no sheets."}</p>}
    {(result.data.previous || result.data.next) && <div className="operations-pager">{[-1, 1].map(step =>
      <button key={step} className="btn btn-soft" disabled={step < 0 ? !result.data.previous : !result.data.next} onClick={() => { setSelected(""); setPage(page + step); }}>{step < 0 ? (ar ? "السابق" : "Previous") : (ar ? "التالي" : "Next")}</button>)}</div>}
    {sheet && <PageCoveragePanel key={sheet.id} sheet={sheet}/>}
    {sheet && canViewAnalytics && <LearningSignals key={"signals-" + sheet.id} sheetId={sheet.id}/>}</>;
}

export default function Quality({ canViewAnalytics }) {
  const { locale } = useI18n();
  const ar = locale === "ar";
  const [cohort, setCohort] = useState("");
  const [subject, setSubject] = useState("");
  const data = useAsyncData(() => adminControlApi.contentSubjects(), []);
  if (data.loading) return <LoadingPanel />;
  if (data.error) return <ErrorPanel message={data.error} onRetry={data.reload}/>;
  const subjects = data.data.results;
  const cohortLabel = s => [s.college_title, s.specialty_title, s.academic_year_title].filter(Boolean).join(" / ");
  const cohorts = new Map(subjects.map(s => [s.cohort_id, cohortLabel(s)]));
  const filtered = subjects.filter(s => !cohort || s.cohort_id === cohort);
  const scope = subject ? filtered.filter(s => s.id === subject) : filtered;
  return <section className="creator-panel operations-form">
    <label className="field"><span>{ar ? "المسار الدراسي" : "Curriculum"}</span>
      <select value={cohort} onChange={e => { setCohort(e.target.value); setSubject(""); }}>
        <option value="">{ar ? "كل المسارات" : "All curricula"}</option>
        {[...cohorts].map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
    <label className="field"><span>{ar ? "المادة والمسار الدراسي" : "Subject and study path"}</span>
      <select value={subject} onChange={e => setSubject(e.target.value)}><option value="">{ar ? "اختر المادة" : "Select subject"}</option>
        {filtered.map(s => <option key={s.id} value={s.id}>{[s.college_title, s.specialty_title, s.academic_year_title, s.title].filter(Boolean).join(" / ")}</option>)}</select></label>
    <dl className="a3-quality-summary">{[
      [ar ? "المواد" : "Subjects", scope.length],
      [ar ? "شيتات منشورة" : "Published sheets", scope.reduce((n, s) => n + s.published_count, 0)],
      [ar ? "شيتات مسودة" : "Draft sheets", scope.reduce((n, s) => n + s.draft_count, 0)],
      [ar ? "مواد بلا شيتات" : "Subjects without sheets", scope.filter(s => s.sheet_count === 0).length]
    ].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
    {subject && <SheetCoverage canViewAnalytics={canViewAnalytics} key={subject} subjectId={subject}/>}
  </section>;
}
