import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createMotionController, usePresence } from "../../lib/motion.js";
import { DASHBOARD_ROUTE_MOTION, navigationEntranceKeyframes } from "../../lib/expressiveMotion.js";
import { EXPRESSIVE_MOTION } from "../../lib/motionVariant.js";
import { motionTokens, MOTION_CHANGE } from "../../lib/motionPolicy.js";
import { studyPlanV3Api } from "../../api/studyPlanV3.js";
import { useI18n } from "../../components/I18nProvider.jsx";
import { sp3Text } from "./studyPlanV3Copy.js";

function defaultTargetDate(daysAhead = 14) {
  const d = new Date();
  d.setDate(d.getDate() + daysAhead);
  return d.toISOString().slice(0, 10);
}

function examEndDate(exam) {
  return [exam.ends_on || exam.starts_on, ...(exam.schedules || []).map((schedule) => schedule.scheduled_on)]
    .filter(Boolean).sort().at(-1) || "";
}

function ChoiceCards({ legend, name, value, onChange, choices }) {
  return (
    <fieldset className="sp3-choice-group">
      <legend>{legend}</legend>
      <div className="sp3-choice-grid">
        {choices.map((choice) => (
          <label key={choice.value} className="sp3-choice" data-selected={value === choice.value}>
            <input type="radio" name={name} value={choice.value} checked={value === choice.value} onChange={() => onChange(choice.value)} />
            <span className="sp3-choice-copy"><strong>{choice.label}</strong>{choice.description && <small>{choice.description}</small>}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/**
 * Multi-step Study Plan 3.0 creation wizard (lazy-loaded chunk).
 * Supports both Exam Period and Custom Target Date without an ExamPeriod,
 * Beginning / Normal / Custom Hybrid modes, external-study exclusions, and
 * non-mutating feasibility preview before committing.
 */
export default function PlanWizardModal({
  materials = [],
  examPeriods = [],
  dailyMinutes = 120,
  onClose,
  onCreated
}) {
  const { locale } = useI18n();
  const tr = (key, params) => sp3Text(locale, key, params);

  const [step, setStep] = useState(1);
  const [open, setOpen] = useState(true);
  const presence = usePresence(open);
  const modalRef = useRef(null);
  const stageRef = useRef(null);
  const previousStep = useRef(1);
  const controller = useRef(null);
  useLayoutEffect(() => {
    const player = createMotionController();
    controller.current = player;
    const cancel = () => player.cancelAll();
    window.addEventListener(MOTION_CHANGE, cancel);
    document.addEventListener("visibilitychange", cancel);
    return () => {
      window.removeEventListener(MOTION_CHANGE, cancel);
      document.removeEventListener("visibilitychange", cancel);
      player.dispose();
      controller.current = null;
    };
  }, []);
  useLayoutEffect(() => {
    if (previousStep.current === step) return;
    const direction = Math.sign(step - previousStep.current) * (locale === "ar" ? -1 : 1);
    previousStep.current = step;
    if (stageRef.current) stageRef.current.scrollTop = 0;
    const stage = stageRef.current;
    if (!stage) return;
    const frames = EXPRESSIVE_MOTION
      ? navigationEntranceKeyframes().map(({ offset, opacity }) => ({
        offset, opacity: .72 + .28 * opacity,
        transform: "translate3d(" + (direction * 14 * (1 - opacity)) + "px,0,0)"
      }))
      : [{ opacity: .72, transform: "translate3d(" + direction * 14 + "px,0,0)" }, { opacity: 1, transform: "translate3d(0,0,0)" }];
    controller.current?.play(stage, frames, { duration: EXPRESSIVE_MOTION ? DASHBOARD_ROUTE_MOTION.enterDuration : motionTokens.tab, easing: EXPRESSIVE_MOTION ? "linear" : motionTokens.easeOut });
    stage.focus({ preventScroll: true });
  }, [step, locale]);
  useEffect(() => {
    if (!presence.mounted) onClose?.();
  }, [presence.mounted, onClose]);
  const [title, setTitle] = useState("");
  const [goalType, setGoalType] = useState(examPeriods.length ? "exam_period" : "custom_date");
  const [examPeriodId, setExamPeriodId] = useState(examPeriods[0]?.id || "");
  const [targetDate, setTargetDate] = useState(() => defaultTargetDate(21));
  const [mode, setMode] = useState("normal");
  const [intensity, setIntensity] = useState("balanced");
  const [edition, setEdition] = useState("university");
  const [includeCompanion, setIncludeCompanion] = useState(false);

  const availableSubjects = useMemo(
    () => (Array.isArray(materials) ? materials.filter((m) => m && m.id) : []),
    [materials]
  );

  // The authorized curriculum is included by default, even if it loads after
  // the wizard opens. Explicit removals survive catalog refreshes.
  const [removedSubjectIds, setRemovedSubjectIds] = useState([]);
  const selectedSubjectIds = useMemo(
    () => availableSubjects.filter((mat) => !removedSubjectIds.includes(mat.id)).map((mat) => mat.id),
    [availableSubjects, removedSubjectIds]
  );
  const [subjectQuery, setSubjectQuery] = useState("");
  const [excludedSheetIds, setExcludedSheetIds] = useState([]);

  const visibleSubjects = availableSubjects.filter((mat) => String(mat.title || "").toLocaleLowerCase().includes(subjectQuery.trim().toLocaleLowerCase()));
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const attempt = useRef(null);
  useEffect(() => {
    const onKey = (event) => {
      if (event.key === "Escape" && !busy) { event.preventDefault(); setOpen(false); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy]);

  function toggleSubject(subjectId) {
    setRemovedSubjectIds((prev) =>
      prev.includes(subjectId) ? prev.filter((id) => id !== subjectId) : [...prev, subjectId]
    );
  }

  function toggleExcludedSheet(sheetId) {
    setExcludedSheetIds((prev) =>
      prev.includes(sheetId) ? prev.filter((id) => id !== sheetId) : [...prev, sheetId]
    );
  }

  function buildScopes() {
    return selectedSubjectIds.filter((id) => availableSubjects.some((mat) => mat.id === id)).map((catalogSubjectId, index) => ({
      catalog_subject_id: catalogSubjectId,
      include_future_sheets: true,
      priority_order: index
    }));
  }

  function buildExclusions() {
    const eligible = new Set(candidateSheets.map((sheet) => sheet.id));
    return excludedSheetIds.filter((id) => eligible.has(id)).map((sheetId) => ({
      sheet_id: sheetId,
      reason: "studied_externally"
    }));
  }

  async function runPreview() {
    setError("");
    setPreview(null);
    setBusy(true);
    try {
      const result = await studyPlanV3Api.previewFeasibility({
        ...(goalType === "exam_period" && examPeriodId
          ? { exam_period_id: examPeriodId }
          : { target_date: targetDate }),
        daily_minutes: dailyMinutes,
        mode,
        edition,
        scopes: buildScopes(),
        exclusions: buildExclusions(),
        include_companion: includeCompanion
      });
      setPreview(result);
      setStep(4);
    } catch (err) {
      setError(err?.message || "Feasibility preview failed.");
    } finally {
      setBusy(false);
    }
  }

  async function handleCreate() {
    setError("");
    const cleanTitle = title.trim() || (goalType === "exam_period"
      ? (examPeriods.find((e) => e.id === examPeriodId)?.title || tr("goalExam"))
      : tr("goalCustom"));
    if (selectedSubjectIds.length === 0) {
      setError(tr("wizardSelectSubjects"));
      return;
    }
    setBusy(true);
    try {
      const body = {
        title: cleanTitle,
        mode,
        goal_type: goalType,
        edition,
        intensity,
        include_companion: includeCompanion,
        scopes: buildScopes(),
        exclusions: buildExclusions()
      };
      if (goalType === "exam_period" && examPeriodId) {
        body.exam_period_id = examPeriodId;
      } else {
        body.target_date = targetDate;
      }
      const requestKey = JSON.stringify(body);
      if (attempt.current?.key !== requestKey) {
        attempt.current = { key: requestKey, id: globalThis.crypto.randomUUID() };
      }
      const created = await studyPlanV3Api.createPlan({
        ...body,
        client_request_id: attempt.current.id
      });
      onCreated?.(created);
    } catch (err) {
      setError(err?.message || "Could not create study plan.");
    } finally {
      setBusy(false);
    }
  }

  const candidateSheets = useMemo(() => {
    const out = [];
    for (const mat of availableSubjects) {
      if (!selectedSubjectIds.includes(mat.id)) continue;
      const sheets = Array.isArray(mat.sheets) ? mat.sheets : [];
      for (const s of sheets) {
        const sheetId = s?.learningObjectId || s?.id;
        if (sheetId) out.push({ id: sheetId, title: s.title || s.slug || sheetId, subjectTitle: mat.title });
      }
    }
    return out;
  }, [availableSubjects, selectedSubjectIds]);

  if (!presence.mounted) return null;
  return (
    <div ref={presence.ref} {...presence.attrs} className="sp3-overlay sp3-wizard-overlay" data-motion6-overlay="dialog">
      <div ref={modalRef} className="sp3-modal sp3-wizard" role="dialog" aria-modal="true" aria-labelledby="sp3-wizard-heading">
        <div className="sp3-task-head sp3-wizard-head">
          <div>
            <h2 id="sp3-wizard-heading" style={{ margin: 0 }}>{tr("wizardTitle")}</h2>
            <p className="sp3-wizard-counter">{tr("workspaceStep")} {step} / 4 · {tr(["workspaceGoal", "wizardStep2", "wizardMode", "wizardStep3"][step - 1])}</p>
            <div className="sp3-wizard-progress" aria-hidden="true">
              {[1, 2, 3, 4].map((n) => <span key={n} data-complete={n <= step} />)}
            </div>
          </div>
          <button type="button" className="btn btn-soft compact" onClick={() => setOpen(false)} disabled={busy} aria-label={tr("closeLabel")}>
            ✕
          </button>
        </div>

        <div ref={stageRef} className="sp3-wizard-stage-host" tabIndex={-1}>
        {error && <div className="sp3-banner error" role="alert">{error}</div>}
        {step === 1 && (
          <div className="sp3-wizard-stage">
            <h3>{tr("workspaceGoal")}</h3>
            <div className="sp3-field">
              <label htmlFor="sp3-wiz-title">{tr("wizardPlanTitle")}</label>
              <input
                id="sp3-wiz-title"
                type="text"
                maxLength={180}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder={tr("wizardPlanTitlePlaceholder")}
              />
            </div>

            <ChoiceCards legend={tr("wizardGoalType")} name="sp3-wiz-goal" value={goalType} onChange={setGoalType}
              choices={[
                ...(examPeriods.length ? [{ value: "exam_period", label: locale === "ar" ? "حتى نهاية فترة الامتحانات" : "Until the end of exams" }] : []),
                { value: "custom_date", label: locale === "ar" ? "الانتهاء في تاريخ أحدده" : "Finish by a chosen date" }
              ]}
            />
            <div className="sp3-form-grid">
              {goalType === "exam_period" && examPeriods.length > 0 ? (
                <div className="sp3-field">
                  <label htmlFor="sp3-wiz-exam">{tr("wizardExamSelect")}</label>
                  <select
                    id="sp3-wiz-exam"
                    value={examPeriodId}
                    onChange={(e) => setExamPeriodId(e.target.value)}
                  >
                    {examPeriods.map((exam) => (
                      <option key={exam.id} value={exam.id}>
                        {exam.title} ({examEndDate(exam)})
                      </option>
                    ))}
                  </select>
                </div>
              ) : (
                <div className="sp3-field">
                  <label htmlFor="sp3-wiz-date">{tr("wizardTargetDate")}</label>
                  <input
                    id="sp3-wiz-date"
                    type="date"
                    value={targetDate}
                    min={new Date().toISOString().slice(0, 10)}
                    onChange={(e) => setTargetDate(e.target.value)}
                  />
                </div>
              )}
            </div>


          </div>
        )}

        {step === 2 && (
          <div className="sp3-wizard-stage">
            <div className="sp3-today-heading">
              <strong>{tr("wizardSelectSubjects")} ({selectedSubjectIds.length})</strong>
              <small>{locale === "ar" ? "مواد تخصصك محددة تلقائيًا" : "Your curriculum is selected automatically"}</small>
            </div>
            <div className="sp3-field">
              <label htmlFor="sp3-subject-search">{tr("workspaceFindSubject")}</label>
              <input id="sp3-subject-search" type="search" value={subjectQuery} onChange={(e) => setSubjectQuery(e.target.value)} placeholder={tr("workspaceFindSubject")} />
            </div>
            {!visibleSubjects.length && <p className="sp3-reason">{tr("workspaceNoSubjects")}</p>}
            <div className="sp3-form-grid">
              {visibleSubjects.map((mat) => (
                <label key={mat.id} className="sp3-checkbox-row sp3-choice" data-selected={selectedSubjectIds.includes(mat.id)}>
                  <input
                    type="checkbox"
                    checked={selectedSubjectIds.includes(mat.id)}
                    onChange={() => toggleSubject(mat.id)}
                  />
                  <span>{mat.title}</span>
                </label>
              ))}
            </div>

            <label className="sp3-checkbox-row">
              <input
                type="checkbox"
                checked
                disabled
                readOnly
              />
              <span>{tr("wizardIncludeFuture")}</span>
            </label>

            {candidateSheets.length > 0 && (
              <details className="sp3-card">
                <summary style={{ cursor: "pointer", fontWeight: 600 }}>
                  {tr("wizardExternalExclude")} ({excludedSheetIds.length})
                </summary>
                <div style={{ display: "grid", gap: 4, maxHeight: 180, overflow: "auto", marginTop: 8 }}>
                  {candidateSheets.map((s) => (
                    <label key={s.id} className="sp3-checkbox-row" style={{ minHeight: 36 }}>
                      <input
                        type="checkbox"
                        checked={excludedSheetIds.includes(s.id)}
                        onChange={() => toggleExcludedSheet(s.id)}
                      />
                      <span>{s.subjectTitle} · {s.title}</span>
                    </label>
                  ))}
                </div>
              </details>
            )}


          </div>
        )}

        {step === 3 && (
          <div className="sp3-wizard-stage">
            <h3>{tr("workspaceStudyStyle")}</h3>
            <div className="sp3-capacity-summary">
              <strong>{dailyMinutes} {tr("minutesUnit")}</strong>
              <span>{tr("workspaceCapacity")}</span>
            </div>
            <ChoiceCards legend={tr("wizardMode")} name="sp3-wiz-mode" value={mode} onChange={setMode}
              choices={["beginning", "normal", "custom"].map((value) => ({ value, label: tr("mode_" + value), description: tr("modeDesc_" + value) }))}
            />
            <ChoiceCards legend={tr("wizardIntensity")} name="sp3-wiz-intensity" value={intensity} onChange={setIntensity}
              choices={["relaxed", "balanced", "intensive"].map((value) => ({ value, label: tr("intensity_" + value) }))}
            />
            <ChoiceCards legend={tr("wizardEdition")} name="sp3-wiz-edition" value={edition} onChange={setEdition}
              choices={[{ value: "university", label: tr("wizardEditionUni") }, { value: "lockin", label: tr("wizardEditionLockin") }]}
            />
            <label className="sp3-checkbox-row">
              <input type="checkbox" checked={includeCompanion} onChange={(e) => setIncludeCompanion(e.target.checked)} />
              <span>{tr("wizardIncludeCompanion")}</span>
            </label>

          </div>
        )}

        {step === 4 && (
          <div className="sp3-wizard-stage">
            <div className="sp3-review-summary">
              <h3>{tr("workspaceReviewPlan")}</h3>
              <dl>
                <div><dt>{tr("wizardPlanTitle")}</dt><dd>{title.trim() || (goalType === "exam_period" ? examPeriods.find((exam) => exam.id === examPeriodId)?.title || tr("goalExam") : tr("goalCustom"))}</dd></div>
                <div><dt>{tr("wizardGoalType")}</dt><dd>{goalType === "exam_period" ? `${examPeriods.find((exam) => exam.id === examPeriodId)?.title || tr("goalExam")} (${examEndDate(examPeriods.find((exam) => exam.id === examPeriodId) || {})})` : targetDate}</dd></div>
                <div><dt>{tr("wizardSelectSubjects")}</dt><dd>{selectedSubjectIds.length}</dd></div>
                <div><dt>{tr("wizardMode")}</dt><dd>{tr("mode_" + mode)}</dd></div>
                <div><dt>{tr("wizardIntensity")}</dt><dd>{tr("intensity_" + intensity)}</dd></div>
                <div><dt>{tr("wizardEdition")}</dt><dd>{tr(edition === "lockin" ? "wizardEditionLockin" : "wizardEditionUni")}</dd></div>
              </dl>
            </div>
            {preview && (
              <>
                <div className="sp3-kpis">
                  <div className="sp3-kpi">
                    <small>{tr("feasDays")}</small>
                    <strong>{preview.days_available ?? "—"}</strong>
                  </div>
                  <div className="sp3-kpi">
                    <small>{tr("feasAvailable")}</small>
                    <strong>{preview.available_minutes ?? 0} {tr("minutesUnit")}</strong>
                  </div>
                  <div className="sp3-kpi">
                    <small>{tr("feasRequired")}</small>
                    <strong>{preview.estimated_required_minutes ?? 0} {tr("minutesUnit")}</strong>
                  </div>
                  <div className="sp3-kpi">
                    <small>{tr("feasRatio")}</small>
                    <strong>
                      {preview.feasibility_ratio != null ? `${Math.round(Number(preview.feasibility_ratio) * 100)}%` : "—"}
                    </strong>
                  </div>
                </div>
                {Number(preview.unavailable_sheets_count) > 0 && <div className="sp3-banner warning" role="status">{locale === "ar" ? `هناك ${preview.unavailable_sheets_count} شيتات بلا نسخة قابلة للجدولة؛ تقدير الجدوى لا يشملها.` : `${preview.unavailable_sheets_count} sheets cannot be scheduled in this edition; the estimate excludes them.`}</div>}
                <div className={`sp3-banner ${preview.rescue_recommended ? "rescue" : "success"}`}>
                  <span>{preview.rescue_recommended ? tr("feasRescueWarn") : tr("feasHealthy")}</span>
                </div>
              </>
            )}


          </div>
        )}
        </div>
        <div className="sp3-wizard-footer">
          <button type="button" className="btn btn-soft" disabled={busy} onClick={() => step === 1 ? setOpen(false) : setStep(step - 1)}>{tr(step === 1 ? "cancelBtn" : "wizardBack")}</button>
          <button type="button" className="btn btn-primary" disabled={busy || (step === 1 && (goalType === "custom_date" ? !targetDate : !examPeriodId)) || (step === 2 && !selectedSubjectIds.length) || (step === 4 && !preview)}
            onClick={() => step < 3 ? setStep(step + 1) : step === 3 ? runPreview() : handleCreate()}>
            {busy ? (step === 4 ? tr("wizardCreating") : "…") : tr(step < 3 ? "wizardNext" : step === 3 ? "wizardPreviewBtn" : "wizardCreateBtn")}
          </button>
        </div>
      </div>
    </div>
  );
}
