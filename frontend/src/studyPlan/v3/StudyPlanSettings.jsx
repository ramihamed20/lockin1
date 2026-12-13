import { useState } from "react";
import { Clock, Timer, BookOpen, CalendarDays, Globe, ShieldCheck, RotateCcw, Check, Save, SlidersHorizontal } from "lucide-react";
import { ConfirmDialog } from "../../components/shared/ConfirmDialog.jsx";

function SectionHeading({ icon: Icon, title, description }) {
  return <div className="sp3-settings-heading">
    <span className="sp3-settings-icon"><Icon size={20} strokeWidth={1.8} aria-hidden="true" /></span>
    <div><h2>{title}</h2><p>{description}</p></div>
  </div>;
}

function Presets({ values, value, onChange, format, label }) {
  return <div className="sp3-settings-presets" role="group" aria-label={label}>
    {values.map(v => <button key={v} type="button" aria-pressed={Number(value) === v}
      onClick={() => onChange(v)}>{format(v)}</button>)}
  </div>;
}

function NumberField({ id, label, value, onChange, min, max, step = 1, unit }) {
  return <div className="sp3-field sp3-settings-number">
    <label htmlFor={id}>{label}</label>
    <div className="sp3-settings-input">
      <input id={id} type="number" min={min} max={max} step={step} required
        value={value} onChange={e => onChange(e.target.value === "" ? "" : Number(e.target.value))} />
      <span aria-hidden="true">{unit}</span>
    </div>
  </div>;
}

export default function StudyPlanSettings({ locale, tr, draft, setDraft, busyKey, onSave, onReset }) {
  const ar = locale === "ar";
  const copy = (en, arabic) => ar ? arabic : en;
  const [confirmReset, setConfirmReset] = useState(false);
  const update = (key, value) => setDraft(prev => ({ ...prev, [key]: value,
    ...(key === "daily_minutes" && Number(value) > 480 && Number(prev.daily_minutes) <= 480
      ? { acknowledge_over_8h: false } : {}) }));
  const daily = Number(draft.daily_minutes);
  const session = Number(draft.session_minutes);
  const review = Math.max(5, Math.min(50, Number(draft.daily_review_share_pct) || 5));
  const over8h = daily > 480;
  const busy = Boolean(busyKey);
  const formatTime = (minutes) => {
    const total = Math.max(0, Math.floor(Number(minutes) || 0));
    const h = Math.floor(total / 60), m = total % 60;
    return [h ? h + " " + copy("h", "س") : "", m ? m + " " + tr("minutesUnit") : ""].filter(Boolean).join(" ") || "0 " + tr("minutesUnit");
  };
  const rhythmOptions = [
    ["mixed", copy("A mix of short and long sessions", "مزيج من الجلسات القصيرة والطويلة")],
    ["fragmented", copy("Study in smaller blocks", "قسّم الدراسة إلى فترات قصيرة")],
    ["continuous", copy("Longer periods of focus", "فترات تركيز متواصلة")],
  ];

  return <section className="sp3-settings" aria-label={tr("tabSettings")}>
    <form onSubmit={onSave} className="sp3-settings-form">
      <fieldset className="sp3-settings-fields" disabled={busy}>
        <section className="sp3-card sp3-settings-card">
          <SectionHeading icon={Clock} title={copy("Study time", "وقت الدراسة")} description={copy("Choose your available time.", "حدّد وقتك المتاح.")} />
          <div className="sp3-settings-two">
            <div className="sp3-settings-control">
              <NumberField id="sp3-daily-min" label={tr("settingsDailyMinutes")} value={draft.daily_minutes} onChange={v => update("daily_minutes", v)} min={10} max={960} step={5} unit={tr("minutesUnit")} />
              <Presets values={[60,120,180,240,360,480]} value={daily} onChange={v => update("daily_minutes",v)} format={formatTime} label={copy("Daily time presets","خيارات الوقت اليومي")} />
              <p className="sp3-reason">{copy("Maximum 16 hours. More than 8 hours requires confirmation.", "الحد الأقصى 16 ساعة، وما فوق 8 ساعات يتطلب تأكيدًا.")}</p>
            </div>

          </div>
          {over8h && <div className="sp3-banner rescue" role="alert">
            <div className="sp3-settings-control"><strong>{tr("settingsOver8hWarning")}</strong>
              <label className="sp3-checkbox-row"><input type="checkbox" checked={draft.acknowledge_over_8h} onChange={e => update("acknowledge_over_8h",e.target.checked)} /><span>{tr("settingsOver8hAck")}</span></label>
            </div>
          </div>}
        </section>
        <section className="sp3-card">
          <h3>{copy("Smart planning", "التخطيط الذكي")}</h3>
          <p className="sp3-reason">{copy("Your plan uses your study profile and available time to organize tasks and reviews.", "تستخدم الخطة ملف تعلّمك ووقتك المتاح لتنظيم المهام والمراجعات.")}</p>
        </section>
      </fieldset>
      <div className="sp3-settings-save">
        <span className="sp3-reason">{copy("Changes apply to your shared study availability.", "تُطبّق التغييرات على وقت الدراسة المشترك.")}</span>
        <button type="submit" className="btn btn-primary" disabled={busy || (over8h && !draft.acknowledge_over_8h)}>
          <Save size={17} aria-hidden="true" />{busyKey === "save-avail" ? tr("settingsSaving") : tr("settingsSaveBtn")}
        </button>
      </div>
    </form>
    <section className="sp3-card sp3-settings-card sp3-settings-privacy">
      <SectionHeading icon={ShieldCheck} title={tr("settingsPrivacyTitle")} description={tr("settingsPrivacyDesc")} />
      <button type="button" className="btn btn-soft sp3-settings-reset" disabled={busy} onClick={() => setConfirmReset(true)}>
        <RotateCcw size={16} aria-hidden="true" />{tr("settingsResetProfileBtn")}
      </button>
    </section>
    <ConfirmDialog open={confirmReset} busy={busyKey === "reset-profile"} title={copy("Reset your learning profile?", "إعادة ضبط ملف التعلّم؟")}
      message={tr("settingsPrivacyDesc")} confirmLabel={tr("settingsResetProfileBtn")} cancelLabel={tr("cancelBtn")}
      onCancel={() => setConfirmReset(false)} onConfirm={async () => { await onReset(); setConfirmReset(false); }} />
  </section>;
}
