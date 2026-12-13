import { useEffect, useMemo, useRef, useState } from "react";
import { studyPlanV3Api } from "../../api/studyPlanV3.js";
import { useI18n } from "../../components/I18nProvider.jsx";
import { sp3Text } from "./studyPlanV3Copy.js";
import { availabilityDraft, availabilityInput, OutsideStudyFields, StudyAvailabilityFields } from "./StudyPlanSettings.jsx";

function dateAfter(days) {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, "0"), String(date.getDate()).padStart(2, "0")].join("-");
}

export default function PlanWizardModal({ materials = [], examPeriods = [], availability, canSelectSubjects = false, onClose, onCreated }) {
  const { locale } = useI18n();
  const ar = locale === "ar";
  const copy = (en, arabic) => ar ? arabic : en;
  const tr = (key) => sp3Text(locale, key);
  const [step, setStep] = useState(1);
  const [title, setTitle] = useState("");
  const [goal, setGoal] = useState(examPeriods.length ? "exam_period" : "custom_date");
  const [examId, setExamId] = useState(examPeriods[0]?.id || "");
  const [target, setTarget] = useState(() => dateAfter(21));
  const [draft, setDraft] = useState(() => availabilityDraft(availability));
  const [removed, setRemoved] = useState([]);
  const [adminSelected, setAdminSelected] = useState([]);
  const [query, setQuery] = useState("");
  const [exclusions, setExclusions] = useState([]);
  const [includeSummary, setIncludeSummary] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const attempt = useRef(null);
  const stageRef = useRef(null);
  const selected = useMemo(() => materials.filter(m => m.id && (canSelectSubjects ? adminSelected.includes(m.id) : !removed.includes(m.id))), [materials, canSelectSubjects, adminSelected, removed]);
  const selectedIds = selected.map(m => m.id);
  const visible = materials.filter(m => m.id && String(m.title || "").toLowerCase().includes(query.trim().toLowerCase()));
  const exam = examPeriods.find(e => e.id === examId);
  const examDates = exam
    ? [exam.ends_on || exam.starts_on, ...(exam.schedules || []).map(s => s.scheduled_on)].filter(Boolean).sort()
    : [];
  const effectiveTarget = goal === "exam_period" ? (examDates[examDates.length - 1] || "") : target;
  const unavailable = Object.entries(draft.date_minutes).filter(([, value]) => value === 0).map(([day]) => day).sort();
  const steps = [copy("Goal", "الهدف"), copy("Subjects", "المواد"), copy("Availability", "أيام الدراسة"), copy("Review", "مراجعة الخطة")];

  useEffect(() => {
    const escape = (event) => { if (event.key === "Escape" && !busy) onClose(); };
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [busy, onClose]);

  function go(next) {
    setError("");
    setStep(next);
    if (stageRef.current) stageRef.current.scrollTop = 0;
  }
  function toggle(id) {
    const setter = canSelectSubjects ? setAdminSelected : setRemoved;
    setter(previous => previous.includes(id) ? previous.filter(value => value !== id) : [...previous, id]);
  }
  async function create(event) {
    event.preventDefault();
    if (step < 4) { go(step + 1); return; }
    if (attempt.current?.pending || !selectedIds.length) return;
    const validSheets = new Set(selected.flatMap(m => (m.sheets || []).map(s => s.learningObjectId || s.id)));
    const body = {
      ...(title.trim() ? { title: title.trim() } : {}),
      goal_type: goal,
      ...(goal === "exam_period" ? { exam_period_id: examId } : { target_date: target }),
      edition: "university",
      include_lockin_summary: includeSummary,
      availability: availabilityInput(draft),
      scopes: selectedIds.map(id => ({ catalog_subject_id: id, include_future_sheets: true })),
      exclusions: exclusions.filter(id => validSheets.has(id)).map(sheet_id => ({ sheet_id, reason: "studied_externally" }))
    };
    const key = JSON.stringify(body);
    if (attempt.current?.key !== key) attempt.current = { key, id: globalThis.crypto.randomUUID(), pending: false };
    attempt.current.pending = true;
    setBusy(true);
    setError("");
    try {
      onCreated(await studyPlanV3Api.createPlan({ ...body, client_request_id: attempt.current.id }));
    } catch (err) {
      if (err?.status === 409) {
        const latest = await studyPlanV3Api.getAvailability().catch(() => null);
        if (latest) setDraft(current => ({ ...current, revision: latest.revision }));
      }
      setError(err?.message || tr("conflictBanner"));
    } finally {
      attempt.current.pending = false;
      setBusy(false);
    }
  }

  return <div className="sp3-overlay sp3-wizard-overlay" data-motion6-overlay="dialog">
    <form className="sp3-modal sp3-wizard" role="dialog" aria-modal="true" aria-labelledby="sp3-wizard-heading" onSubmit={create}>
      <header className="sp3-task-head sp3-wizard-head">
        <div><h2 id="sp3-wizard-heading">{tr("wizardTitle")}</h2>
          <p className="sp3-wizard-counter">{step} / 4 · {steps[step - 1]}</p>
          <div className="sp3-wizard-progress" aria-hidden="true">{steps.map((label, index) => <span key={label} data-complete={index < step} />)}</div>
        </div>
        <button type="button" className="btn btn-soft compact" onClick={onClose} disabled={busy} aria-label={tr("closeLabel")}>✕</button>
      </header>
      <div className="sp3-wizard-stage-host" ref={stageRef}>
        {error && <p className="sp3-banner error" role="alert">{error}</p>}
        {step === 1 && <div className="sp3-wizard-stage">
          <h3>{copy("What is your goal?", "ما هدفك الدراسي؟")}</h3>
          <div className="sp3-field"><label htmlFor="sp3-name">{tr("wizardPlanTitle")}</label><input id="sp3-name" maxLength={180} value={title} onChange={e => setTitle(e.target.value)} placeholder={tr("wizardPlanTitlePlaceholder")} /></div>
          <fieldset className="sp3-choice-group"><legend>{tr("wizardGoalType")}</legend><div className="sp3-choice-grid">
            {examPeriods.length > 0 && <label className="sp3-choice" data-selected={goal === "exam_period"}><input type="radio" name="goal" checked={goal === "exam_period"} onChange={() => setGoal("exam_period")} />{copy("Until exams", "حتى نهاية الامتحانات")}</label>}
            <label className="sp3-choice" data-selected={goal === "custom_date"}><input type="radio" name="goal" checked={goal === "custom_date"} onChange={() => setGoal("custom_date")} />{copy("Finish by a date", "الانتهاء في تاريخ أحدده")}</label>
          </div></fieldset>
          {goal === "exam_period" ? <div className="sp3-field"><label htmlFor="sp3-exam">{tr("wizardExamSelect")}</label><select id="sp3-exam" required value={examId} onChange={e => setExamId(e.target.value)}>{examPeriods.map(e => <option key={e.id} value={e.id}>{e.title}</option>)}</select></div> : <div className="sp3-field"><label htmlFor="sp3-target">{tr("wizardTargetDate")}</label><input id="sp3-target" type="date" min={dateAfter(0)} required value={target} onChange={e => setTarget(e.target.value)} /></div>}
        </div>}
        {step === 2 && <div className="sp3-wizard-stage">
          <h3>{tr("wizardSelectSubjects")} ({selected.length})</h3>
          <div className="sp3-field"><label htmlFor="sp3-subject-search">{tr("workspaceFindSubject")}</label><input id="sp3-subject-search" type="search" value={query} onChange={e => setQuery(e.target.value)} /></div>
          <div className="sp3-form-grid">{visible.map(m => <label key={m.id} className="sp3-checkbox-row sp3-choice" data-selected={selectedIds.includes(m.id)}><input type="checkbox" checked={selectedIds.includes(m.id)} onChange={() => toggle(m.id)} /><span>{m.title}</span></label>)}</div>
          <OutsideStudyFields materials={selected} selected={exclusions} onChange={setExclusions} tr={tr} />
        </div>}
        {step === 3 && <div className="sp3-wizard-stage">
          <StudyAvailabilityFields locale={locale} tr={tr} draft={draft} setDraft={setDraft} busy={busy} />
          <div className="sp3-card"><strong>{copy("University sheets", "شيتات الجامعة")}</strong><small>{copy("Included as the main study material.", "هي المحتوى الأساسي للخطة.")}</small>
          <label className="sp3-checkbox-row"><input type="checkbox" checked={includeSummary} onChange={e => setIncludeSummary(e.target.checked)} /><span>{copy("Add optional Lock-in summaries", "إضافة ملخصات Lock-in اختياريًا")}</span></label></div>
        </div>}
        {step === 4 && <div className="sp3-wizard-stage"><div className="sp3-review-summary"><h3>{tr("workspaceReviewPlan")}</h3><dl>
          <div><dt>{tr("wizardPlanTitle")}</dt><dd>{title.trim() || exam?.title || copy("Study plan", "خطة الدراسة")}</dd></div>
          <div><dt>{tr("wizardTargetDate")}</dt><dd>{effectiveTarget}</dd></div>
          <div><dt>{tr("wizardSelectSubjects")}</dt><dd>{selected.length}</dd></div>
          <div><dt>{copy("Weekly rest days", "أيام الراحة الأسبوعية")}</dt><dd>{7 - draft.weekdays.length}</dd></div>
          <div><dt>{copy("Days off", "تواريخ عدم الدراسة")}</dt><dd>{unavailable.length}</dd></div>
          <div><dt>{copy("Lock-in summaries", "ملخصات Lock-in")}</dt><dd>{includeSummary ? copy("Optional", "اختيارية") : copy("Not included", "غير مضافة")}</dd></div>
        </dl></div><p className="sp3-reason">{copy("Lock-in automatically schedules your study tasks around your availability.", "يتولى Lock-in توزيع المهام تلقائيًا وفق ظروفك الدراسية.")}</p></div>}
      </div>
      <div className="sp3-wizard-footer">
        <button type="button" className="btn btn-soft" onClick={() => step === 1 ? onClose() : go(step - 1)} disabled={busy}>{tr(step === 1 ? "cancelBtn" : "wizardBack")}</button>
        <button type="submit" className="btn btn-primary" disabled={busy || (step === 1 && (goal === "exam_period" ? !examId : !target || target < dateAfter(0))) || (step === 2 && !selected.length)}>{busy ? tr("wizardCreating") : tr(step < 4 ? "wizardNext" : "wizardCreateBtn")}</button>
      </div>
    </form>
  </div>;
}
