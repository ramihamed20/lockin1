import { useId, useState } from "react";
import { ConfirmDialog } from "../../components/shared/ConfirmDialog.jsx";

const WEEKDAYS = [0, 1, 2, 3, 4, 5, 6];

function dayOffDateMinutes(dateMinutes) {
  return Object.fromEntries(
    Object.entries(dateMinutes || {})
      .filter(([, minutes]) => Number(minutes) === 0)
      .map(([day]) => [day, 0])
  );
}

export function availabilityDraft(availability) {
  return {
    daily_minutes: availability?.daily_minutes ?? 60,
    weekdays: availability?.weekdays ?? [0, 1, 2, 3, 4],
    weekly_minutes: {},
    date_minutes: dayOffDateMinutes(availability?.date_minutes),
    acknowledge_over_8h: Boolean(availability?.high_hours_acknowledged_at),
    revision: availability?.revision ?? 0
  };
}

export function availabilityInput(draft) {
  return {
    expected_revision: draft.revision,
    daily_minutes: Number(draft.daily_minutes),
    weekdays: draft.weekdays,
    weekly_minutes: {},
    date_minutes: dayOffDateMinutes(draft.date_minutes),
    acknowledge_over_8h: draft.acknowledge_over_8h
  };
}

function overEightHours(draft) {
  return Number(draft.daily_minutes) > 480;
}

export function StudyAvailabilityFields({ locale, tr, draft, setDraft, busy }) {
  const id = useId();
  const [date, setDate] = useState("");
  const ar = locale === "ar";
  const copy = (en, arabic) => ar ? arabic : en;
  const weekdays = new Intl.DateTimeFormat(locale, { weekday: "short", timeZone: "UTC" });
  const dates = Object.entries(draft.date_minutes).filter(([, minutes]) => minutes === 0).sort(([a], [b]) => a.localeCompare(b));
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
    <div className="sp3-availability-block">
      <div className="sp3-availability-heading"><label htmlFor={`${id}-minutes`}>{copy("Daily study time", "وقت الدراسة اليومي")}</label><small>{copy("How much time can you study on a regular day?", "كم من الوقت تستطيع الدراسة في يوم عادي؟")}</small></div>
      <div className="sp3-time-presets" role="group" aria-label={copy("Suggested study time", "أوقات مقترحة للدراسة")}>
        {[60, 120, 180, 240, 360, 480].map(minutes => <button type="button" key={minutes} aria-pressed={Number(draft.daily_minutes) === minutes} onClick={() => update({ daily_minutes: minutes })}>{new Intl.NumberFormat(locale).format(minutes / 60)} {copy(minutes === 60 ? "hr" : "hrs", "س")}</button>)}
      </div>
      <div className="sp3-field sp3-custom-time"><label htmlFor={`${id}-minutes`}>{copy("Custom time (minutes)", "وقت مخصص (بالدقائق)")}</label>
      <input id={`${id}-minutes`} type="number" min={10} max={960} required value={draft.daily_minutes}
        onChange={(event) => update({ daily_minutes: event.target.value === "" ? "" : Number(event.target.value) })} />
      </div>
    </div>
    <fieldset className="sp3-choice-group sp3-availability-block">
      <legend>{copy("Weekly rest days", "أيام الراحة الأسبوعية")}</legend>
      <small>{copy("Select the days you do not study.", "حدد الأيام التي لا تدرس فيها.")}</small>
      <div className="sp3-rest-days">
        {WEEKDAYS.map((day) => (
          <label className="sp3-rest-day" key={day} data-selected={!draft.weekdays.includes(day)}>
            <input type="checkbox" checked={!draft.weekdays.includes(day)}
              onChange={(event) => update({
                weekdays: event.target.checked ? draft.weekdays.filter((value) => value !== day) : [...draft.weekdays, day]
              })} />
            <span>{weekdays.format(new Date(Date.UTC(2026, 0, 5 + day)))}</span>
          </label>
        ))}
      </div>
    </fieldset>
    <fieldset className="sp3-choice-group sp3-availability-block">
      <legend>{copy("Other days off", "أيام عدم الدراسة الإضافية")}</legend>
      <small>{copy("Add a date to keep it free of study tasks.", "أضف أي تاريخ لا تريد الدراسة فيه.")}</small>
      <div className="sp3-date-add">
        <div className="sp3-field">
          <label htmlFor={`${id}-date`}>{copy("Date", "التاريخ")}</label>
          <input id={`${id}-date`} type="date" value={date} onChange={(event) => setDate(event.target.value)} />
        </div>
        <button type="button" className="btn btn-soft" disabled={!date || draft.date_minutes[date] === 0 || Object.keys(draft.date_minutes).length >= 90}
          onClick={() => { update({ date_minutes: { ...draft.date_minutes, [date]: 0 } }); setDate(""); }}>
          {copy("Add date", "إضافة تاريخ")}
        </button>
      </div>
      {dates.map(([key]) => (
        <div className="sp3-date-row" key={key}>
          <span><bdi>{key}</bdi> · {copy("No study", "راحة")}</span>
          <button type="button" className="btn btn-soft compact" onClick={() => removeDate(key)} aria-label={copy("Remove date", "حذف التاريخ") + " " + key}>{copy("Remove", "حذف")}</button>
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
    <div className="sp3-settings-intro"><h2>{locale === "ar" ? "إعدادات الخطة" : "Plan settings"}</h2><p>{locale === "ar" ? "اضبط وقتك، وسيتولى Lock-in تنظيم دراستك." : "Set your availability. Lock-in organizes your study schedule."}</p></div>
    <form onSubmit={onSave} className="sp3-card sp3-settings-form">
      <StudyAvailabilityFields locale={locale} tr={tr} draft={draft} setDraft={setDraft} busy={Boolean(busyKey)} />
      <div className="sp3-settings-save">
        <button type="submit" className="btn btn-primary" disabled={Boolean(busyKey) || Number(draft.daily_minutes) < 10 || Number(draft.daily_minutes) > 960 || (overEightHours(draft) && !draft.acknowledge_over_8h)}>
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
