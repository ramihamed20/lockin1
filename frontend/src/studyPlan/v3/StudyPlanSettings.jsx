import { useId, useState } from "react";
import { ConfirmDialog } from "../../components/shared/ConfirmDialog.jsx";

const WEEKDAYS = [0, 1, 2, 3, 4, 5, 6];

export function availabilityDraft(availability) {
  return {
    daily_minutes: availability?.daily_minutes ?? 60,
    weekdays: availability?.weekdays ?? [0, 1, 2, 3, 4],
    weekly_minutes: availability?.weekly_minutes ?? {},
    date_minutes: availability?.date_minutes ?? {},
    acknowledge_over_8h: Boolean(availability?.high_hours_acknowledged_at),
    revision: availability?.revision ?? 0
  };
}

export function availabilityInput(draft) {
  return {
    expected_revision: draft.revision,
    daily_minutes: Number(draft.daily_minutes),
    weekdays: draft.weekdays,
    date_minutes: draft.date_minutes,
    acknowledge_over_8h: draft.acknowledge_over_8h
  };
}

function overEightHours(draft) {
  return Math.max(draft.daily_minutes, ...Object.values(draft.weekly_minutes), ...Object.values(draft.date_minutes)) > 480;
}

export function StudyAvailabilityFields({ locale, tr, draft, setDraft, busy }) {
  const id = useId();
  const [date, setDate] = useState("");
  const ar = locale === "ar";
  const copy = (en, arabic) => ar ? arabic : en;
  const weekdays = new Intl.DateTimeFormat(locale, { weekday: "short", timeZone: "UTC" });
  const dates = Object.entries(draft.date_minutes).sort(([a], [b]) => a.localeCompare(b));
  const update = (patch) => setDraft((previous) => {
    const next = { ...previous, ...patch };
    if (!overEightHours(previous) && overEightHours(next)) next.acknowledge_over_8h = false;
    return next;
  });

  function removeDate(key) {
    const next = { ...draft.date_minutes };
    delete next[key];
    update({ date_minutes: next });
  }

  return <fieldset className="sp3-settings-fields" disabled={busy}>
    <div className="sp3-field">
      <label htmlFor={`${id}-minutes`}>{tr("settingsDailyMinutes")}</label>
      <input id={`${id}-minutes`} type="number" min={10} max={960} required value={draft.daily_minutes}
        onChange={(event) => update({ daily_minutes: event.target.value === "" ? "" : Number(event.target.value) })} />
    </div>
    <fieldset className="sp3-choice-group">
      <legend>{copy("Weekly rest days", "أيام الراحة الأسبوعية")}</legend>
      <div className="sp3-form-grid">
        {WEEKDAYS.map((day) => (
          <label className="sp3-checkbox-row" key={day}>
            <input type="checkbox" checked={!draft.weekdays.includes(day)}
              onChange={(event) => update({
                weekdays: event.target.checked ? draft.weekdays.filter((value) => value !== day) : [...draft.weekdays, day]
              })} />
            {weekdays.format(new Date(Date.UTC(2026, 0, 5 + day)))}
          </label>
        ))}
      </div>
    </fieldset>
    <fieldset className="sp3-choice-group">
      <legend>{copy("Unavailable dates and commitments", "الأيام غير المتاحة والالتزامات")}</legend>
      <div className="sp3-form-grid">
        <div className="sp3-field">
          <label htmlFor={`${id}-date`}>{copy("Date", "التاريخ")}</label>
          <input id={`${id}-date`} type="date" value={date} onChange={(event) => setDate(event.target.value)} />
        </div>
        <button type="button" className="btn btn-soft" disabled={!date || date in draft.date_minutes || dates.length >= 90}
          onClick={() => { update({ date_minutes: { ...draft.date_minutes, [date]: 0 } }); setDate(""); }}>
          {copy("Add date", "إضافة تاريخ")}
        </button>
      </div>
      {dates.map(([key, minutes]) => (
        <div className="sp3-form-grid" key={key}>
          <div className="sp3-field">
            <label htmlFor={`${id}-date-${key}`}>{key} · {copy("Available minutes (0 = unavailable)", "الدقائق المتاحة (٠ = غير متاح)")}</label>
            <input id={`${id}-date-${key}`} type="number" min={0} max={960} value={minutes} required
              onChange={(event) => update({ date_minutes: { ...draft.date_minutes, [key]: Number(event.target.value) } })} />
          </div>
          <button type="button" className="btn btn-soft" onClick={() => removeDate(key)} aria-label={`${copy("Remove date", "حذف التاريخ")} ${key}`}>
            {copy("Remove", "حذف")}
          </button>
        </div>
      ))}
    </fieldset>
    {overEightHours(draft) && <label className="sp3-checkbox-row">
      <input type="checkbox" checked={draft.acknowledge_over_8h} required
        onChange={(event) => update({ acknowledge_over_8h: event.target.checked })} />
      {tr("settingsOver8hAck")}
    </label>}
  </fieldset>;
}

export function OutsideStudyFields({ materials, selected, onChange, tr }) {
  const sheets = materials.flatMap((material) => (material.sheets || []).map((sheet) => ({
    id: sheet.learningObjectId || sheet.id, title: sheet.title, subject: material.title
  }))).filter((sheet) => sheet.id);
  if (!sheets.length) return null;
  return <details className="sp3-card">
    <summary>{tr("wizardExternalExclude")} ({selected.length})</summary>
    <div className="sp3-task-list">
      {sheets.map((sheet) => (
        <label key={sheet.id} className="sp3-checkbox-row">
          <input type="checkbox" checked={selected.includes(sheet.id)}
            onChange={(event) => onChange(event.target.checked
              ? [...selected, sheet.id] : selected.filter((id) => id !== sheet.id))} />
          <span>{sheet.subject} · {sheet.title}</span>
        </label>
      ))}
    </div>
  </details>;
}

export default function StudyPlanSettings({ locale, tr, draft, setDraft, busyKey, onSave, onReset }) {
  const [confirmReset, setConfirmReset] = useState(false);
  return <section className="sp3-settings" aria-label={tr("tabSettings")}>
    <form onSubmit={onSave} className="sp3-card sp3-settings-form">
      <StudyAvailabilityFields locale={locale} tr={tr} draft={draft} setDraft={setDraft} busy={Boolean(busyKey)} />
      <div className="sp3-settings-save">
        <button type="submit" className="btn btn-primary" disabled={Boolean(busyKey)}>
          {busyKey === "save-avail" ? tr("settingsSaving") : tr("settingsSaveBtn")}
        </button>
      </div>
    </form>
    <section className="sp3-card sp3-settings-privacy">
      <h2>{tr("settingsPrivacyTitle")}</h2>
      <button type="button" className="btn btn-soft" disabled={Boolean(busyKey)} onClick={() => setConfirmReset(true)}>
        {tr("settingsResetProfileBtn")}
      </button>
    </section>
    <ConfirmDialog open={confirmReset} busy={busyKey === "reset-profile"}
      title={locale === "ar" ? "إعادة ضبط ملف التعلّم؟" : "Reset your learning profile?"}
      message={tr("settingsPrivacyDesc")} confirmLabel={tr("settingsResetProfileBtn")} cancelLabel={tr("cancelBtn")}
      onCancel={() => setConfirmReset(false)} onConfirm={async () => { await onReset(); setConfirmReset(false); }} />
  </section>;
}
