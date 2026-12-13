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
    <div className="sp3-settings-hero">
      <div className="sp3-settings-hero-copy">
        <span className="sp3-settings-eyebrow"><SlidersHorizontal size={16} aria-hidden="true" />{copy("Personalize your plan", "خصّص خطتك")}</span>
        <h2>{copy("Study at your own pace", "ادرس بإيقاع يناسبك")}</h2>
        <p>{copy("Choose the time and style that fit your day. Your active plans share this daily time budget.", "حدّد الوقت والأسلوب المناسبين ليومك. جميع خططك النشطة تشترك في ميزانية الوقت اليومية.")}</p>
      </div>
      <div className="sp3-settings-summary">
        <div><Clock size={18} aria-hidden="true" /><small>{copy("Daily time", "الوقت اليومي")}</small><strong dir="auto">{formatTime(daily)}</strong></div>
        <div><Timer size={18} aria-hidden="true" /><small>{copy("Session", "الجلسة")}</small><strong dir="auto">{formatTime(session)}</strong></div>
      </div>
    </div>
    <form onSubmit={onSave} className="sp3-settings-form">
      <fieldset className="sp3-settings-fields" disabled={busy}>
        <section className="sp3-card sp3-settings-card">
          <SectionHeading icon={Clock} title={copy("Study time", "وقت الدراسة")} description={copy("Set your daily availability and preferred session length.", "حدّد وقت الدراسة اليومي والمدة المفضلة لكل جلسة.")} />
          <div className="sp3-settings-two">
            <div className="sp3-settings-control">
              <NumberField id="sp3-daily-min" label={tr("settingsDailyMinutes")} value={draft.daily_minutes} onChange={v => update("daily_minutes", v)} min={10} max={960} step={5} unit={tr("minutesUnit")} />
              <Presets values={[60,120,180,240,360,480]} value={daily} onChange={v => update("daily_minutes",v)} format={formatTime} label={copy("Daily time presets","خيارات الوقت اليومي")} />
              <p className="sp3-reason">{copy("Maximum 16 hours. More than 8 hours requires confirmation.", "الحد الأقصى 16 ساعة، وما فوق 8 ساعات يتطلب تأكيدًا.")}</p>
            </div>
            <div className="sp3-settings-control">
              <NumberField id="sp3-session-min" label={tr("settingsSessionMinutes")} value={draft.session_minutes} onChange={v => update("session_minutes",v)} min={10} max={120} step={5} unit={tr("minutesUnit")} />
              <Presets values={[15,25,45,60,90,120]} value={session} onChange={v => update("session_minutes",v)} format={formatTime} label={copy("Session length presets","خيارات مدة الجلسة")} />
            </div>
          </div>
          {over8h && <div className="sp3-banner rescue" role="alert">
            <div className="sp3-settings-control"><strong>{tr("settingsOver8hWarning")}</strong>
              <label className="sp3-checkbox-row"><input type="checkbox" checked={draft.acknowledge_over_8h} onChange={e => update("acknowledge_over_8h",e.target.checked)} /><span>{tr("settingsOver8hAck")}</span></label>
            </div>
          </div>}
        </section>
        <section className="sp3-card sp3-settings-card">
          <SectionHeading icon={BookOpen} title={copy("Study style", "أسلوب الدراسة")} description={copy("Choose how your schedule is organized.", "اختر الطريقة التي ينظّم بها النظام جدولك.")} />
          <div className="sp3-settings-control">
            <div className="sp3-settings-label" id="sp3-mode-label">{tr("wizardMode")}</div>
            <div className="sp3-settings-choices" role="radiogroup" aria-labelledby="sp3-mode-label">
              {["beginning","normal","custom"].map(mode => <label key={mode} className="sp3-settings-choice">
                <input type="radio" name="sp3-mode" value={mode} checked={draft.mode === mode} onChange={() => update("mode",mode)} />
                <span className="sp3-settings-choice-body"><strong>{tr("mode_"+mode)}</strong><small>{tr("modeDesc_"+mode)}</small></span>
                <span className="sp3-settings-check"><Check size={14} aria-hidden="true" /></span>
              </label>)}
            </div>
          </div>
          <div className="sp3-settings-control">
            <div className="sp3-settings-label" id="sp3-rhythm-label">{tr("settingsRhythm")}</div>
            <div className="sp3-settings-choices" role="radiogroup" aria-labelledby="sp3-rhythm-label">
              {rhythmOptions.map(([rhythm,desc]) => <label key={rhythm} className="sp3-settings-choice">
                <input type="radio" name="sp3-rhythm" value={rhythm} checked={draft.study_rhythm === rhythm} onChange={() => update("study_rhythm",rhythm)} />
                <span className="sp3-settings-choice-body"><strong>{tr("rhythm_"+rhythm)}</strong><small>{desc}</small></span>
                <span className="sp3-settings-check"><Check size={14} aria-hidden="true" /></span>
              </label>)}
            </div>
          </div>
        </section>
        <section className="sp3-card sp3-settings-card">
          <SectionHeading icon={CalendarDays} title={copy("Review & exam days", "المراجعة وأيام الامتحانات")} description={copy("Balance reviews with other tasks and your exam schedule.", "وازن بين المراجعة وباقي المهام ومواعيد امتحاناتك.")} />
          <div className="sp3-settings-control">
            <NumberField id="sp3-review-share" label={tr("settingsReviewShare")} value={draft.daily_review_share_pct} onChange={v => update("daily_review_share_pct",v)} min={5} max={50} unit="%" />
            <div className="sp3-settings-meter" aria-hidden="true"><span style={{width: review+"%"}} /></div>
            <div className="sp3-settings-meter-labels"><span>{copy("Review cap", "سقف المراجعة")} · {review}%</span><span>{copy("Other study", "باقي الدراسة")}</span></div>
            <Presets values={[10,20,30,40,50]} value={draft.daily_review_share_pct} onChange={v => update("daily_review_share_pct",v)} format={v => v+"%"} label={copy("Review share presets","خيارات نسبة المراجعة")} />
          </div>
          <div className="sp3-settings-divider" />
          <label className="sp3-settings-switch-row">
            <span><strong>{tr("settingsPostExam")}</strong><small>{copy("Use a lighter schedule for the rest of an exam day.", "خفّف الجدول في بقية يوم الامتحان.")}</small></span>
            <input type="checkbox" role="switch" checked={draft.post_exam_study_enabled} onChange={e => update("post_exam_study_enabled",e.target.checked)} />
            <span className="sp3-settings-switch" aria-hidden="true" />
          </label>
          {draft.post_exam_study_enabled && <div className="sp3-settings-post-exam">
            <NumberField id="sp3-post-exam-pct" label={tr("settingsPostExamPct")} value={draft.post_exam_capacity_pct} onChange={v => update("post_exam_capacity_pct",v)} min={0} max={100} unit="%" />
            <Presets values={[0,25,40,50,75,100]} value={draft.post_exam_capacity_pct} onChange={v => update("post_exam_capacity_pct",v)} format={v => v+"%"} label={copy("Post-exam capacity presets","خيارات سعة ما بعد الامتحان")} />
          </div>}
        </section>
        <section className="sp3-card sp3-settings-card">
          <SectionHeading icon={Globe} title={copy("Local time", "التوقيت المحلي")} description={copy("Your planner uses this timezone to determine study days.", "تستخدم الخطة هذه المنطقة الزمنية لتحديد أيام الدراسة.")} />
          <div className="sp3-field"><label htmlFor="sp3-tz">{tr("settingsTimezone")}</label><input id="sp3-tz" dir="ltr" type="text" value={draft.timezone} onChange={e => update("timezone",e.target.value)} /></div>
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
