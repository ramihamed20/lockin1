import { useMemo, useRef, useState } from "react";
import { studyPlanV3Api } from "../../api/studyPlanV3.js";
import { useI18n } from "../../components/I18nProvider.jsx";
import { sp3Text } from "./studyPlanV3Copy.js";

function defaultTargetDate(daysAhead = 14) {
  const d = new Date();
  d.setDate(d.getDate() + daysAhead);
  return d.toISOString().slice(0, 10);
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
  const [title, setTitle] = useState("");
  const [goalType, setGoalType] = useState(examPeriods.length ? "exam_period" : "custom_date");
  const [examPeriodId, setExamPeriodId] = useState(examPeriods[0]?.id || "");
  const [targetDate, setTargetDate] = useState(() => examPeriods[0]?.starts_on || defaultTargetDate(21));
  const [mode, setMode] = useState("normal");
  const [intensity, setIntensity] = useState("balanced");
  const [edition, setEdition] = useState("university");
  const [includeCompanion, setIncludeCompanion] = useState(false);

  const availableSubjects = useMemo(
    () => (Array.isArray(materials) ? materials.filter((m) => m && m.id) : []),
    [materials]
  );

  const [selectedSubjectIds, setSelectedSubjectIds] = useState(() =>
    availableSubjects.slice(0, 4).map((m) => m.id)
  );
  const [includeFuture, setIncludeFuture] = useState(true);
  const [excludedSheetIds, setExcludedSheetIds] = useState([]);

  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const attempt = useRef(null);

  function toggleSubject(subjectId) {
    setSelectedSubjectIds((prev) =>
      prev.includes(subjectId) ? prev.filter((id) => id !== subjectId) : [...prev, subjectId]
    );
  }

  function toggleExcludedSheet(sheetId) {
    setExcludedSheetIds((prev) =>
      prev.includes(sheetId) ? prev.filter((id) => id !== sheetId) : [...prev, sheetId]
    );
  }

  function buildScopes() {
    return selectedSubjectIds.map((catalogSubjectId, index) => ({
      catalog_subject_id: catalogSubjectId,
      include_future_sheets: includeFuture,
      priority_order: index
    }));
  }

  function buildExclusions() {
    return excludedSheetIds.map((sheetId) => ({
      sheet_id: sheetId,
      reason: "studied_externally"
    }));
  }

  function effectiveTargetDate() {
    if (goalType === "exam_period") {
      const selected = examPeriods.find((e) => e.id === examPeriodId);
      if (selected?.starts_on) return selected.starts_on;
    }
    return targetDate;
  }

  async function runPreview() {
    setError("");
    setBusy(true);
    try {
      const result = await studyPlanV3Api.previewFeasibility({
        target_date: effectiveTargetDate(),
        daily_minutes: dailyMinutes,
        edition,
        scopes: buildScopes(),
        exclusions: buildExclusions(),
        include_companion: includeCompanion
      });
      setPreview(result);
      setStep(3);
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
    if (goalType === "custom_date" && selectedSubjectIds.length === 0) {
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
        body.target_date = effectiveTargetDate();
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
        if (s?.id) out.push({ id: s.id, title: s.title || s.slug || s.id, subjectTitle: mat.title });
      }
    }
    return out.slice(0, 60);
  }, [availableSubjects, selectedSubjectIds]);

  return (
    <div className="sp3-overlay" role="dialog" aria-modal="true" aria-labelledby="sp3-wizard-heading">
      <div className="sp3-modal">
        <div className="sp3-task-head">
          <div>
            <h2 id="sp3-wizard-heading" style={{ margin: 0 }}>{tr("wizardTitle")}</h2>
            <div className="sp3-step-pills" style={{ marginTop: 8 }}>
              <span className={`sp3-pill ${step === 1 ? "accent" : ""}`}>1. {tr("wizardStep1")}</span>
              <span className={`sp3-pill ${step === 2 ? "accent" : ""}`}>2. {tr("wizardStep2")}</span>
              <span className={`sp3-pill ${step === 3 ? "accent" : ""}`}>3. {tr("wizardStep3")}</span>
            </div>
          </div>
          <button type="button" className="btn btn-soft compact" onClick={onClose} aria-label={tr("closeLabel")}>
            ✕
          </button>
        </div>

        {error && <div className="sp3-banner error" role="alert">{error}</div>}

        {step === 1 && (
          <div style={{ display: "grid", gap: 12 }}>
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

            <div className="sp3-form-grid">
              <div className="sp3-field">
                <label htmlFor="sp3-wiz-goal">{tr("wizardGoalType")}</label>
                <select id="sp3-wiz-goal" value={goalType} onChange={(e) => setGoalType(e.target.value)}>
                  {examPeriods.length > 0 && <option value="exam_period">{tr("goalExam")}</option>}
                  <option value="custom_date">{tr("goalCustom")}</option>
                </select>
              </div>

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
                        {exam.title} ({exam.starts_on})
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

            <div className="sp3-form-grid">
              <div className="sp3-field">
                <label htmlFor="sp3-wiz-mode">{tr("wizardMode")}</label>
                <select id="sp3-wiz-mode" value={mode} onChange={(e) => setMode(e.target.value)}>
                  <option value="beginning">{tr("mode_beginning")}</option>
                  <option value="normal">{tr("mode_normal")}</option>
                  <option value="custom">{tr("mode_custom")}</option>
                </select>
                <small style={{ color: "var(--muted)" }}>{tr(`modeDesc_${mode}`)}</small>
              </div>

              <div className="sp3-field">
                <label htmlFor="sp3-wiz-intensity">{tr("wizardIntensity")}</label>
                <select id="sp3-wiz-intensity" value={intensity} onChange={(e) => setIntensity(e.target.value)}>
                  <option value="comfortable">{tr("intensity_comfortable")}</option>
                  <option value="balanced">{tr("intensity_balanced")}</option>
                  <option value="intensive">{tr("intensity_intensive")}</option>
                </select>
              </div>

              <div className="sp3-field">
                <label htmlFor="sp3-wiz-edition">{tr("wizardEdition")}</label>
                <select id="sp3-wiz-edition" value={edition} onChange={(e) => setEdition(e.target.value)}>
                  <option value="university">{tr("wizardEditionUni")}</option>
                  <option value="lockin">{tr("wizardEditionLockin")}</option>
                </select>
              </div>
            </div>

            <label className="sp3-checkbox-row">
              <input
                type="checkbox"
                checked={includeCompanion}
                onChange={(e) => setIncludeCompanion(e.target.checked)}
              />
              <span>{tr("wizardIncludeCompanion")}</span>
            </label>

            <div className="sp3-task-actions" style={{ justifyContent: "flex-end" }}>
              <button type="button" className="btn btn-soft" onClick={onClose}>{tr("cancelBtn")}</button>
              <button type="button" className="btn btn-primary" onClick={() => setStep(2)}>
                {tr("wizardNext")}
              </button>
            </div>
          </div>
        )}

        {step === 2 && (
          <div style={{ display: "grid", gap: 12 }}>
            <strong>{tr("wizardSelectSubjects")}</strong>
            <div className="sp3-form-grid">
              {availableSubjects.map((mat) => (
                <label key={mat.id} className="sp3-checkbox-row sp3-card" style={{ padding: "8px 12px" }}>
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
                checked={includeFuture}
                onChange={(e) => setIncludeFuture(e.target.checked)}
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

            <div className="sp3-task-actions" style={{ justifyContent: "space-between" }}>
              <button type="button" className="btn btn-soft" onClick={() => setStep(1)}>{tr("wizardBack")}</button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy || (goalType === "custom_date" && selectedSubjectIds.length === 0)}
                onClick={runPreview}
              >
                {busy ? "…" : tr("wizardPreviewBtn")}
              </button>
            </div>
          </div>
        )}

        {step === 3 && (
          <div style={{ display: "grid", gap: 12 }}>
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
                <div className={`sp3-banner ${preview.rescue_recommended ? "rescue" : "success"}`}>
                  <span>{preview.rescue_recommended ? tr("feasRescueWarn") : tr("feasHealthy")}</span>
                </div>
              </>
            )}

            <div className="sp3-task-actions" style={{ justifyContent: "space-between" }}>
              <button type="button" className="btn btn-soft" onClick={() => setStep(2)} disabled={busy}>
                {tr("wizardBack")}
              </button>
              <button type="button" className="btn btn-primary" onClick={handleCreate} disabled={busy}>
                {busy ? tr("wizardCreating") : tr("wizardCreateBtn")}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
