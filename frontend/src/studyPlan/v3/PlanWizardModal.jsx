import { useEffect, useRef, useState } from "react";
import { studyPlanV3Api } from "../../api/studyPlanV3.js";
import { useI18n } from "../../components/I18nProvider.jsx";
import { sp3Text } from "./studyPlanV3Copy.js";
import { availabilityDraft, availabilityInput, OutsideStudyFields, StudyAvailabilityFields } from "./StudyPlanSettings.jsx";

export default function PlanWizardModal({ materials = [], availability, canSelectSubjects = false, onClose, onCreated }) {
  const { locale } = useI18n();
  const tr = (key) => sp3Text(locale, key);
  const [draft, setDraft] = useState(() => availabilityDraft(availability));
  const [subjects, setSubjects] = useState([]);
  const [exclusions, setExclusions] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const attempt = useRef(null);
  const closeRef = useRef(null);
  const selectedMaterials = subjects.length ? materials.filter((material) => subjects.includes(material.id)) : materials;

  useEffect(() => { closeRef.current?.focus(); }, []);
  useEffect(() => {
    const escape = (event) => { if (event.key === "Escape" && !busy) onClose(); };
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [busy, onClose]);

  async function create(event) {
    event.preventDefault();
    if (attempt.current?.pending) return;
    const body = {
      availability: availabilityInput(draft),
      ...(subjects.length ? { scopes: subjects.map((id) => ({ catalog_subject_id: id })) } : {}),
      exclusions: exclusions.map((sheet_id) => ({ sheet_id, reason: "studied_externally" }))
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
        if (latest) setDraft((current) => ({ ...current, revision: latest.revision }));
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
        <h2 id="sp3-wizard-heading">{tr("wizardTitle")}</h2>
        <button ref={closeRef} type="button" className="btn btn-soft compact" onClick={onClose} disabled={busy} aria-label={tr("closeLabel")}>✕</button>
      </header>
      <div className="sp3-wizard-stage-host">
        {error && <p className="sp3-banner error" role="alert">{error}</p>}
        <StudyAvailabilityFields locale={locale} tr={tr} draft={draft} setDraft={setDraft} busy={busy} />
        <fieldset className="sp3-settings-fields" disabled={busy}>
          {canSelectSubjects && <details className="sp3-card">
            <summary>{tr("wizardSelectSubjects")}</summary>
            {materials.map((material) => <label className="sp3-checkbox-row" key={material.id}>
              <input type="checkbox" checked={subjects.includes(material.id)}
                onChange={(event) => {
                  const next = event.target.checked ? [...subjects, material.id] : subjects.filter((id) => id !== material.id);
                  setSubjects(next);
                  setExclusions([]);
                }} />
              {material.title}
            </label>)}
          </details>}
          <OutsideStudyFields materials={selectedMaterials} selected={exclusions} onChange={setExclusions} tr={tr} />
        </fieldset>
      </div>
      <div className="sp3-wizard-footer">
        <button type="button" className="btn btn-soft" onClick={onClose} disabled={busy}>{tr("cancelBtn")}</button>
        <button type="submit" className="btn btn-primary" disabled={busy}>{tr("wizardCreateBtn")}</button>
      </div>
    </form>
  </div>;
}
