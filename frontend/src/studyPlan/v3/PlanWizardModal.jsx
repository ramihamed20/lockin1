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
  const [preview, setPreview] = useState(null);
  const [acceptShortfall, setAcceptShortfall] = useState(false);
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
  const steps = [copy("Goal", "الهدف"), copy("Subjects", "المواد"), copy("Schedule", "الوقت والراحة"), copy("Review", "التأكيد")];
  const availabilityValid = Number(draft.daily_minutes) >= 10 && Number(draft.daily_minutes) <= 960
    && (Number(draft.daily_minutes) <= 480 || draft.acknowledge_over_8h);
  const canContinue = step === 1 ? (goal === "exam_period" ? Boolean(examId && effectiveTarget) : Boolean(target && target >= dateAfter(0)))
    : step === 2 ? selected.length > 0 : step === 3 ? availabilityValid : availabilityValid && selected.length > 0;

  useEffect(() => {
    stageRef.current?.focus({ preventScroll: true });
  }, [step]);

  useEffect(() => {
    const escape = (event) => { if (event.key === "Escape" && !busy) onClose(); };
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [busy, onClose]);

  function go(next) {
    setError("");
    if (next < 4) {
      setPreview(null);
      setAcceptShortfall(false);
    }
    setStep(next);
    if (stageRef.current) stageRef.current.scrollTop = 0;
  }
  function toggle(id) {
    const setter = canSelectSubjects ? setAdminSelected : setRemoved;
    setter(previous => previous.includes(id) ? previous.filter(value => value !== id) : [...previous, id]);
  }
  function planInput() {
    const validSheets = new Set(selected.flatMap(m => (m.sheets || []).map(s => s.learningObjectId || s.id)));
    return {
      ...(title.trim() ? { title: title.trim() } : {}),
      goal_type: goal,
      ...(goal === "exam_period" ? { exam_period_id: examId } : { target_date: target }),
      edition: "university",
      include_lockin_summary: includeSummary,
      availability: availabilityInput(draft),
      scopes: selectedIds.map(id => ({ catalog_subject_id: id, include_future_sheets: true })),
      exclusions: exclusions.filter(id => validSheets.has(id)).map(sheet_id => ({ sheet_id, reason: "studied_externally" }))
    };
  }

  async function create(event) {
    event.preventDefault();
    if (!canContinue || busy || attempt.current?.pending) return;
    if (step < 3) { go(step + 1); return; }
    const body = planInput();
    if (step === 3) {
      setBusy(true);
      setError("");
      setPreview(null);
      setAcceptShortfall(false);
      try {
        const result = await studyPlanV3Api.previewFeasibility({
          ...(goal === "exam_period" ? { exam_period_id: body.exam_period_id } : { target_date: body.target_date }),
          edition: body.edition,
          availability: body.availability,
          scopes: body.scopes,
          exclusions: body.exclusions
        });
        if (!Number.isFinite(result.estimated_required_minutes) || !Number.isFinite(result.available_minutes)) {
          throw new Error(copy("The estimate is incomplete. Please try again.", "التقدير غير مكتمل. حاول مجددًا."));
        }
        setPreview(result);
        go(4);
      } catch (err) {
        setError(err?.message || copy("Could not estimate your plan. Please retry.", "تعذّر تقدير خطتك. حاول مجددًا."));
      } finally {
        setBusy(false);
      }
      return;
    }
    if (!preview || (preview.rescue_recommended && !acceptShortfall) || !selectedIds.length) return;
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
        go(3);
      }
      setError(err?.message || tr("conflictBanner"));
    } finally {
      attempt.current.pending = false;
      setBusy(false);
    }
  }

  return <div className="sp3-overlay sp3-wizard-overlay" data-motion6-overlay="dialog">
    <form className="sp3-modal sp3-wizard" role="dialog" aria-modal="true" aria-labelledby="sp3-wizard-heading" onSubmit={create}>
      <header className="sp3-wizard-header">
        <div className="sp3-wizard-title-row">
          <div><p className="sp3-wizard-kicker">LOCK-IN INTELLIGENCE</p><h2 id="sp3-wizard-heading">{tr("wizardTitle")}</h2></div>
          <button type="button" className="btn btn-soft sp3-wizard-close" onClick={onClose} disabled={busy} aria-label={tr("closeLabel")}>×</button>
        </div>
        <ol className="sp3-wizard-steps" aria-label={copy("Plan creation steps", "مراحل إنشاء الخطة")}>
          {steps.map((label, index) => <li key={label} data-state={index + 1 === step ? "current" : index + 1 < step ? "done" : "upcoming"} aria-current={index + 1 === step ? "step" : undefined}>
            <span className="sp3-step-number" aria-hidden="true">{index + 1 < step ? "✓" : index + 1}</span>
            <span className="sp3-step-label">{label}</span>
          </li>)}
        </ol>
      </header>
      <div className="sp3-wizard-stage-host" ref={stageRef} tabIndex={-1} aria-label={steps[step - 1]}>
        {error && <p className="sp3-banner error" role="alert">{error}</p>}
        {step === 1 && <div className="sp3-wizard-stage">
          <div className="sp3-stage-intro"><h3>{copy("Set your goal", "حدد هدفك")}</h3><p>{copy("Choose when your plan should end.", "اختر متى تريد إنهاء خطتك.")}</p></div>
          <div className="sp3-field"><label htmlFor="sp3-name">{tr("wizardPlanTitle")}</label><input id="sp3-name" maxLength={180} value={title} onChange={e => setTitle(e.target.value)} placeholder={tr("wizardPlanTitlePlaceholder")} /></div>
          <fieldset className="sp3-choice-group"><legend>{tr("wizardGoalType")}</legend><div className="sp3-choice-grid">
            {examPeriods.length > 0 && <label className="sp3-choice" htmlFor="sp3-goal-exam" aria-label={copy("Until exams", "حتى نهاية الامتحانات")} data-selected={goal === "exam_period"}><input id="sp3-goal-exam" type="radio" name="goal" checked={goal === "exam_period"} onChange={() => setGoal("exam_period")} /><span className="sp3-choice-copy"><strong>{copy("Until exams", "حتى نهاية الامتحانات")}</strong><small>{copy("Use your published exam schedule", "حسب جدول امتحاناتك المعتمد")}</small></span></label>}
            <label className="sp3-choice" htmlFor="sp3-goal-custom" aria-label={copy("Set an end date", "تاريخ انتهاء محدد")} data-selected={goal === "custom_date"}><input id="sp3-goal-custom" type="radio" name="goal" checked={goal === "custom_date"} onChange={() => setGoal("custom_date")} /><span className="sp3-choice-copy"><strong>{copy("Set an end date", "تاريخ انتهاء محدد")}</strong><small>{copy("Choose your own deadline", "حدد الموعد المناسب لك")}</small></span></label>
          </div></fieldset>
          {goal === "exam_period" ? <div className="sp3-field"><label htmlFor="sp3-exam">{tr("wizardExamSelect")}</label><select id="sp3-exam" required value={examId} onChange={e => setExamId(e.target.value)}>{examPeriods.map(e => <option key={e.id} value={e.id}>{e.title}</option>)}</select></div> : <div className="sp3-field"><label htmlFor="sp3-target">{tr("wizardTargetDate")}</label><input id="sp3-target" type="date" min={dateAfter(0)} required value={target} onChange={e => setTarget(e.target.value)} /></div>}
        </div>}
        {step === 2 && <div className="sp3-wizard-stage">
          <div className="sp3-stage-intro"><h3>{copy("Your subjects", "موادك الدراسية")} <span className="sp3-inline-count">{selected.length}</span></h3><p>{canSelectSubjects ? copy("Select the subjects for this plan.", "اختر مواد هذه الخطة.") : copy("Your subjects are included automatically. Remove any you do not need.", "موادك مضافة تلقائيًا. أزل فقط ما لا تحتاج إليه.")}</p></div>
          <div className="sp3-field"><label htmlFor="sp3-subject-search">{tr("workspaceFindSubject")}</label><input id="sp3-subject-search" type="search" value={query} onChange={e => setQuery(e.target.value)} /></div>
          <div className="sp3-subject-options">{visible.map(m => <label key={m.id} className="sp3-checkbox-row sp3-choice" data-selected={selectedIds.includes(m.id)}><input type="checkbox" checked={selectedIds.includes(m.id)} onChange={() => toggle(m.id)} /><span>{m.title}</span></label>)}</div>
          {!visible.length && <p className="sp3-reason">{tr("workspaceNoSubjects")}</p>}
          <OutsideStudyFields materials={selected} selected={exclusions} onChange={setExclusions} tr={tr} />
        </div>}
        {step === 3 && <div className="sp3-wizard-stage">
          <div className="sp3-stage-intro"><h3>{copy("Make time for study", "نظّم وقت دراستك")}</h3><p>{copy("Choose your study time and days off. Lock-in handles the rest.", "حدد وقتك وأيام راحتك، ويتولى Lock-in توزيع المهام.")}</p></div>
          <StudyAvailabilityFields locale={locale} tr={tr} draft={draft} setDraft={setDraft} busy={busy} />
          <div className="sp3-availability-block"><strong>{copy("Study material", "المحتوى الدراسي")}</strong><small>{copy("University sheets are included automatically.", "شيتات الجامعة مضافة تلقائيًا.")}</small>
          <label className="sp3-checkbox-row"><input type="checkbox" checked={includeSummary} onChange={e => setIncludeSummary(e.target.checked)} /><span>{copy("Add optional Lock-in summaries", "إضافة ملخصات Lock-in اختياريًا")}</span></label></div>
        </div>}
        {step === 4 && <div className="sp3-wizard-stage"><div className="sp3-stage-intro"><h3>{copy("Ready to create your plan?", "جاهز لإنشاء خطتك؟")}</h3><p>{copy("Check the details before Lock-in creates your schedule.", "راجع التفاصيل قبل أن ينشئ Lock-in جدولك.")}</p></div><div className="sp3-review-summary"><dl>
          <div><dt>{tr("wizardPlanTitle")}</dt><dd>{title.trim() || exam?.title || copy("Study plan", "خطة الدراسة")}</dd></div>
          <div><dt>{tr("wizardTargetDate")}</dt><dd>{effectiveTarget}</dd></div>
          <div><dt>{tr("wizardSelectSubjects")}</dt><dd>{selected.length}</dd></div>
          <div><dt>{copy("Daily study time", "وقت الدراسة اليومي")}</dt><dd>{new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(Number(draft.daily_minutes) / 60)} {copy("hours", "ساعة")}</dd></div>
          <div><dt>{copy("Weekly rest days", "أيام الراحة الأسبوعية")}</dt><dd>{7 - draft.weekdays.length}</dd></div>
          <div><dt>{copy("Days off", "تواريخ عدم الدراسة")}</dt><dd>{unavailable.length}</dd></div>
          <div><dt>{copy("Lock-in summaries", "ملخصات Lock-in")}</dt><dd>{includeSummary ? copy("Optional", "اختيارية") : copy("Not included", "غير مضافة")}</dd></div>
        </dl></div>
        {preview && <section className="sp3-review-summary" aria-label={copy("Estimated feasibility", "تقدير قابلية التنفيذ")}>
          <h3>{copy("Time estimate", "تقدير الوقت")}</h3>
          <dl>
            <div><dt>{copy("Required (estimated)", "الوقت المطلوب تقديريًا")}</dt><dd>{new Intl.NumberFormat(locale).format(preview.estimated_required_minutes)} {copy("min", "دقيقة")}</dd></div>
            <div><dt>{copy("Available", "الوقت المتاح")}</dt><dd>{new Intl.NumberFormat(locale).format(preview.available_minutes)} {copy("min", "دقيقة")}</dd></div>
            <div><dt>{copy("Study days", "أيام الدراسة")}</dt><dd>{new Intl.NumberFormat(locale).format(preview.days_available ?? 0)}</dd></div>
          </dl>
          <p className="sp3-reason">{copy("Preliminary estimate for required work; actual scheduling may change with progress, task dependencies and optional material.", "تقدير أولي للمهام الأساسية؛ قد يختلف الجدول الفعلي حسب تقدمك وترابط المهام والمحتوى الاختياري.")}</p>
          {preview.rescue_recommended ? <div className="sp3-banner rescue" role="status">
            <div><strong>{copy("Your available time may not be enough.", "قد لا يكفي وقتك المتاح.")}</strong>
            <p>{copy("Estimated shortfall before a deadline:", "العجز التقديري قبل أحد المواعيد:")} {new Intl.NumberFormat(locale).format(preview.estimated_shortfall_minutes ?? 0)} {copy("min", "دقيقة")}</p>
            <p>{copy("Go back to adjust study time, subjects or target date.", "ارجع لتعديل وقت الدراسة أو المواد أو موعد الانتهاء.")}</p>
            <label className="sp3-checkbox-row"><input type="checkbox" checked={acceptShortfall} onChange={event => setAcceptShortfall(event.target.checked)} disabled={busy} />{copy("Create anyway with Rescue Mode if needed", "إنشاء الخطة مع وضع الإنقاذ عند الحاجة")}</label></div>
          </div> : <p role="status">{preview.estimated_required_minutes === 0
            ? copy("No published required work was found yet. Newly published sheets can be included later.", "لا توجد مهام أساسية منشورة ضمن اختيارك حاليًا. يمكن إضافة الشيتات المنشورة لاحقًا.")
            : copy("Your estimated workload fits the available time.", "الوقت المتاح يكفي حسب التقدير الأولي.")}</p>}
        </section>}
        </div>}
      </div>
      <div className="sp3-wizard-footer">
        <button type="button" className="btn btn-soft" onClick={() => step === 1 ? onClose() : go(step - 1)} disabled={busy}>{tr(step === 1 ? "cancelBtn" : "wizardBack")}</button>
        <button type="submit" className="btn btn-primary" disabled={busy || !canContinue || (step === 4 && (!preview || (preview.rescue_recommended && !acceptShortfall)))}>{busy ? (step === 3 ? copy("Estimating…", "جارٍ التقدير…") : tr("wizardCreating")) : tr(step < 4 ? "wizardNext" : "wizardCreateBtn")}</button>
      </div>
    </form>
  </div>;
}
