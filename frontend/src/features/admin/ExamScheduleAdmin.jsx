import { useState } from "react";
import { adminControlApi } from "../../api/adminControl.js";
import { EmptyState, ErrorPanel, LoadingPanel } from "../../components/ui/index.jsx";
import { useAsyncData } from "../../hooks/useAsyncData.js";
import { FormButton, Notice } from "./shared.jsx";

const STATES = [["draft", "Draft", "مسودة"], ["tentative", "Tentative", "مبدئي"], ["confirmed", "Confirmed", "مؤكد"]];
const KINDS = [["midterm", "Midterm", "نصفي"], ["final", "Final", "نهائي"], ["other", "Other", "أخرى"]];
const TYPES = [["theory", "Theory", "نظري"], ["practical", "Practical", "عملي"], ["oral", "Oral", "شفوي"]];

function SelectOptions({ items, isAr }) {
  return items.map(([value, en, ar]) => <option key={value} value={value}>{isAr ? ar : en}</option>);
}

function placementKey(row) {
  return row.institution_id + ":" + row.cohort_id;
}

function placementLabel(row, isAr) {
  return [row.institution_title, isAr ? row.program_name_ar : row.program_name_en, isAr ? row.cohort_name_ar : row.cohort_name_en].join(" · ");
}

function PeriodEditor({ period, placements, canManage, isAr, onSaved }) {
  const tr = (en, ar) => isAr ? ar : en;
  const [placement, setPlacement] = useState(period ? placementKey(period) : "");
  const [form, setForm] = useState({
    title: period?.title || "", kind: period?.kind || "midterm",
    starts_on: period?.starts_on || "", ends_on: period?.ends_on || "",
    status: period?.status || "draft"
  });
  const [reason, setReason] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(null);
  const update = (key, value) => setForm(previous => ({ ...previous, [key]: value }));
  async function save(event) {
    event.preventDefault();
    if (!canManage || pending) return;
    const selected = placements.find(row => placementKey(row) === placement);
    if (!period && !selected) return;
    setPending(true);
    setError(null);
    try {
      const saved = await adminControlApi.saveExamPeriod(period?.id, {
        ...form, ends_on: form.ends_on || null,
        ...(!period ? { institution_id: selected.institution_id, cohort_id: selected.cohort_id } : {})
      }, reason);
      setReason("");
      onSaved(saved);
    } catch (err) {
      setError(err);
    } finally {
      setPending(false);
    }
  }
  return <section className="creator-panel">
    <h2>{period ? tr("Exam period details", "تفاصيل فترة الامتحانات") : tr("New exam period", "فترة امتحانات جديدة")}</h2>
    <Notice error={error} />
    <form onSubmit={save}>
      <fieldset disabled={!canManage || pending} className="creator-form-grid">
        {period ? <p>{placementLabel(period, isAr)}</p> : <label className="field"><span>{tr("University, program and cohort", "الجامعة والتخصص والدفعة")}</span>
          <select value={placement} onChange={event => setPlacement(event.target.value)} required>
            <option value="">{tr("Select placement", "اختر الدفعة")}</option>
            {placements.map(row => <option key={placementKey(row)} value={placementKey(row)}>{placementLabel(row, isAr)}</option>)}
          </select>
        </label>}
        <label className="field"><span>{tr("Title", "اسم الفترة")}</span><input required maxLength={180} value={form.title} onChange={event => update("title", event.target.value)} /></label>
        <label className="field"><span>{tr("Exam period type", "نوع الفترة")}</span><select value={form.kind} onChange={event => update("kind", event.target.value)}><SelectOptions items={KINDS} isAr={isAr} /></select></label>
        <label className="field"><span>{tr("First day", "بداية الفترة")}</span><input type="date" required value={form.starts_on} onChange={event => update("starts_on", event.target.value)} /></label>
        <label className="field"><span>{tr("Last day (optional)", "نهاية الفترة (اختياري)")}</span><input type="date" min={form.starts_on || undefined} value={form.ends_on} onChange={event => update("ends_on", event.target.value)} /></label>
        <label className="field"><span>{tr("Visibility", "حالة الإتاحة")}</span><select value={form.status} onChange={event => update("status", event.target.value)}><SelectOptions items={STATES} isAr={isAr} /></select></label>
        <p>{tr("Drafts are hidden from students. Tentative and confirmed future dates are visible to the matching cohort under existing access rules.", "المسودة مخفية عن الطلبة. تظهر المواعيد المستقبلية المبدئية والمؤكدة للدفعة المعنية وفق صلاحياتها الحالية.")}</p>
        {canManage && <><label className="field"><span>{tr("Reason for change", "سبب التعديل")}</span><input required minLength={8} maxLength={500} value={reason} onChange={event => setReason(event.target.value)} /></label><FormButton pending={pending}>{tr("Save period", "حفظ الفترة")}</FormButton></>}
      </fieldset>
    </form>
  </section>;
}

function SubjectEditor({ period, subjectId, details, isAr, canManage, onSaved }) {
  const tr = (en, ar) => isAr ? ar : en;
  const [examType, setExamType] = useState(details.schedules[0]?.exam_type || "theory");
  const schedule = details.schedules.find(row => row.exam_type === examType);
  return <section className="creator-panel">
    <label className="field"><span>{tr("Exam type", "نوع الامتحان")}</span>
      <select value={examType} onChange={event => setExamType(event.target.value)}><SelectOptions items={TYPES} isAr={isAr} /></select>
    </label>
    <SubjectForm key={examType} period={period} subjectId={subjectId} examType={examType} schedule={schedule} details={details} isAr={isAr} canManage={canManage} onSaved={onSaved} />
  </section>;
}

function SubjectForm({ period, subjectId, examType, schedule, details, canManage, isAr, onSaved }) {
  const tr = (en, ar) => isAr ? ar : en;
  const [form, setForm] = useState({
    scheduled_on: schedule?.scheduled_on || "",
    starts_at: schedule?.starts_at?.slice(0, 5) || "",
    ends_at: schedule?.ends_at?.slice(0, 5) || "",
    timezone: schedule?.timezone || "Africa/Tripoli",
    status: schedule?.status || "draft",
    include_future_sheets: details.include_future_sheets,
    sheet_ids: /** @type {string[]} */ (details.sheet_ids)
  });
  const [reason, setReason] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(null);
  const update = (key, value) => setForm(previous => ({ ...previous, [key]: value }));
  const unavailable = form.sheet_ids.filter(id => !details.sheets.some(row => row.id === id));
  async function save(event) {
    event.preventDefault();
    if (!canManage || pending) return;
    setPending(true);
    setError(null);
    try {
      await adminControlApi.saveExamSubject(period.id, subjectId, {
        ...form, exam_type: examType, starts_at: form.starts_at || null, ends_at: form.ends_at || null
      }, reason);
      setReason("");
      onSaved();
    } catch (err) {
      setError(err);
    } finally {
      setPending(false);
    }
  }
  return <form onSubmit={save}>
    <Notice error={error} />
    <fieldset className="creator-form-grid" disabled={!canManage || pending}>
      <label className="field"><span>{tr("Exam date", "تاريخ الامتحان")}</span><input type="date" required min={period.starts_on} max={period.ends_on || undefined} value={form.scheduled_on} onChange={event => update("scheduled_on", event.target.value)} /></label>
      <label className="field"><span>{tr("Start time (optional)", "ساعة البداية (اختياري)")}</span><input type="time" required={Boolean(form.ends_at)} value={form.starts_at} onChange={event => update("starts_at", event.target.value)} /></label>
      <label className="field"><span>{tr("End time (optional)", "ساعة النهاية (اختياري)")}</span><input type="time" required={Boolean(form.starts_at)} value={form.ends_at} onChange={event => update("ends_at", event.target.value)} /></label>
      <label className="field"><span>{tr("Time zone (IANA)", "المنطقة الزمنية (IANA)")}</span><input required maxLength={80} value={form.timezone} onChange={event => update("timezone", event.target.value)} /></label>
      <label className="field"><span>{tr("Exam status", "حالة الموعد")}</span><select value={form.status} onChange={event => update("status", event.target.value)}><SelectOptions items={STATES} isAr={isAr} /></select></label>
      <label className="field"><span>{tr("Include all eligible current and future sheets", "إضافة كل الشيتات الحالية والجديدة المؤهلة تلقائيًا")}</span><input type="checkbox" checked={form.include_future_sheets} onChange={event => update("include_future_sheets", event.target.checked)} /></label>
      {!form.include_future_sheets && <div>
        <p>{tr("Syllabus for this subject (shared across exam types)", "منهج المادة (مشترك بين أنواع الامتحان)")}</p>
        {details.sheets.map(sheet => <label key={sheet.id} className="field"><span>{sheet.title}</span><input type="checkbox" checked={form.sheet_ids.includes(sheet.id)} onChange={event => update("sheet_ids", event.target.checked ? [...form.sheet_ids, sheet.id] : form.sheet_ids.filter(id => id !== sheet.id))} /></label>)}
        {unavailable.map(id => <label key={id} className="field"><span>{tr("Previously selected, currently unavailable sheet", "شيت محدد سابقًا غير متاح حاليًا")}</span><input type="checkbox" checked onChange={() => update("sheet_ids", form.sheet_ids.filter(value => value !== id))} /></label>)}
        {!details.sheets.length && !unavailable.length && <p>{tr("No published sheets in this subject.", "لا توجد شيتات منشورة في هذه المادة.")}</p>}
      </div>}
      {canManage && <><label className="field"><span>{tr("Reason for change", "سبب التعديل")}</span><input required minLength={8} maxLength={500} value={reason} onChange={event => setReason(event.target.value)} /></label><FormButton pending={pending}>{tr("Save exam and syllabus", "حفظ الموعد والمنهج")}</FormButton></>}
    </fieldset>
  </form>;
}

function SubjectPanel({ period, subjectId, canManage, isAr, onSaved }) {
  const [revision, setRevision] = useState(0);
  const result = useAsyncData(signal => adminControlApi.examSubject(period.id, subjectId, signal), [period.id, subjectId, revision]);
  if (result.loading || (!result.data && !result.error)) return <LoadingPanel variant="admin-list" />;
  if (result.error) return <ErrorPanel message={result.errorDetails || result.error} onRetry={result.reload} />;
  return <SubjectEditor period={period} subjectId={subjectId} details={result.data} canManage={canManage} isAr={isAr} onSaved={() => { setRevision(value => value + 1); onSaved(); }} />;
}

function PeriodPanel({ periodId, canManage, isAr, onSaved, onSubjectSaved }) {
  const tr = (en, ar) => isAr ? ar : en;
  const [subjectId, setSubjectId] = useState("");
  const [revision, setRevision] = useState(0);
  const result = useAsyncData(signal => adminControlApi.examPeriod(periodId, signal), [periodId, revision]);
  if (result.loading || (!result.data && !result.error)) return <LoadingPanel variant="admin-list" />;
  if (result.error) return <ErrorPanel message={result.errorDetails || result.error} onRetry={result.reload} />;
  const period = result.data;
  return <>
    <PeriodEditor period={period} placements={[]} canManage={canManage} isAr={isAr} onSaved={saved => { setRevision(value => value + 1); onSaved(saved); }} />
    <section className="creator-panel">
      <h2>{tr("Subject exams", "امتحانات المواد")}</h2>
      <label className="field"><span>{tr("Subject", "المادة")}</span><select value={subjectId} onChange={event => setSubjectId(event.target.value)}>
        <option value="">{tr("Select a subject", "اختر مادة")}</option>
        {period.subjects.map(subject => <option key={subject.id} value={subject.id}>{subject.title}</option>)}
      </select></label>
      {subjectId && <SubjectPanel key={subjectId} period={period} subjectId={subjectId} canManage={canManage} isAr={isAr} onSaved={onSubjectSaved} />}
    </section>
  </>;
}

export default function ExamScheduleAdmin({ canManage, isAr }) {
  const tr = (en, ar) => isAr ? ar : en;
  const result = useAsyncData(signal => adminControlApi.examPeriods(signal), []);
  const [selected, setSelected] = useState("");
  const [filter, setFilter] = useState("");
  const [message, setMessage] = useState("");
  if (result.loading || (!result.data && !result.error)) return <LoadingPanel variant="admin-list" />;
  if (result.error) return <ErrorPanel message={result.errorDetails || result.error} onRetry={result.reload} />;
  const { results, placements } = result.data;
  const visible = results.filter(row => !filter || placementKey(row) === filter);
  const saved = row => { setSelected(row.id); setFilter(placementKey(row)); setMessage(tr("Exam period saved.", "تم حفظ فترة الامتحانات.")); result.reload(); };
  return <div>
    <Notice message={message} />
    <section className="creator-panel">
      <h2>{tr("Exam Schedule", "جدول الامتحانات")}</h2>
      <p>{tr("The student planner reads published dates from this same calendar during its existing planning and replanning cycle. Drafts are not visible to students.", "تقرأ الخطة الدراسية المواعيد المتاحة من هذا الجدول خلال دورة التخطيط وإعادة التخطيط الحالية. لا تظهر المسودات للطلبة.")}</p>
      <label className="field"><span>{tr("Filter by cohort", "تصفية حسب الدفعة")}</span><select value={filter} onChange={event => { setFilter(event.target.value); setSelected(""); setMessage(""); }}>
        <option value="">{tr("All cohorts", "كل الدفعات")}</option>
        {placements.map(row => <option key={placementKey(row)} value={placementKey(row)}>{placementLabel(row, isAr)}</option>)}
      </select></label>
      {canManage && <button type="button" className="btn btn-primary" onClick={() => { setSelected("new"); setMessage(""); }}>{tr("Add exam period", "إضافة فترة امتحانات")}</button>}
      {visible.map(row => <article key={row.id} className="list-row">
        <div><h3>{row.title}</h3><p>{placementLabel(row, isAr)}</p><p dir="ltr">{row.starts_on}{row.ends_on ? " — " + row.ends_on : ""}</p></div>
        <span className="pill">{(STATES.find(item => item[0] === row.status) || [row.status, row.status, row.status])[isAr ? 2 : 1]}</span>
        <button type="button" className="btn btn-soft" onClick={() => { setSelected(row.id); setMessage(""); }}>{tr("Open", "فتح")}</button>
      </article>)}
      {!visible.length && <EmptyState title={tr("No exam periods", "لا توجد فترات امتحانات")} text={tr("Create a period to start scheduling exams.", "أضف فترة للبدء بتحديد المواعيد.")} />}
    </section>
    {selected === "new" && canManage && <PeriodEditor key="new" period={null} placements={placements} canManage={canManage} isAr={isAr} onSaved={saved} />}
    {selected && selected !== "new" && <PeriodPanel key={selected} periodId={selected} canManage={canManage} isAr={isAr} onSaved={saved} onSubjectSaved={() => { setMessage(tr("Exam and syllabus saved.", "تم حفظ الموعد والمنهج.")); result.reload(); }} />}
  </div>;
}
