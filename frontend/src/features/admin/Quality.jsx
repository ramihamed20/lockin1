import { useState } from "react";
import { adminControlApi } from "../../api/adminControl.js";
import { useAsyncData } from "../../hooks/useAsyncData.js";
import { useI18n } from "../../components/I18nProvider.jsx";
import { ErrorPanel, LoadingPanel } from "../../components/ui/index.jsx";
import { PageCoveragePanel } from "../../pages/admin/PageCoveragePanel.jsx";

function SheetCoverage({ subjectId }) {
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
    {(result.data.previous || result.data.next) && <div className="operations-pager">{[[-1, ar ? "السابق" : "Previous"], [1, ar ? "التالي" : "Next"]].map(([step, label]) =>
      <button key={step} className="btn btn-soft" disabled={step < 0 ? !result.data.previous : !result.data.next} onClick={() => { setSelected(""); setPage(page + step); }}>{label}</button>)}</div>}
    {sheet && <PageCoveragePanel key={sheet.id} sheet={sheet}/>}</>;
}

export default function Quality() {
  const { locale } = useI18n();
  const ar = locale === "ar";
  const [subject, setSubject] = useState("");
  const data = useAsyncData(() => adminControlApi.contentSubjects(), []);
  if (data.loading) return <LoadingPanel />;
  if (data.error) return <ErrorPanel message={data.error} onRetry={data.reload}/>;
  return <section className="creator-panel operations-form">
    <label className="field"><span>{ar ? "المادة والمسار الدراسي" : "Subject and study path"}</span>
      <select value={subject} onChange={e => setSubject(e.target.value)}><option value="">{ar ? "اختر المادة" : "Select subject"}</option>
        {data.data.results.map(s => <option key={s.id} value={s.id}>{[s.college_title, s.specialty_title, s.academic_year_title, s.title].filter(Boolean).join(" / ")}</option>)}</select></label>
    {subject && <SheetCoverage key={subject} subjectId={subject}/>}
  </section>;
}
