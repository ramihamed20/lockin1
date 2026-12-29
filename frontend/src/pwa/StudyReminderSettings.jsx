import { useSettingsLoading } from "../components/settings/SettingsPanel.jsx";
import { useEffect, useState } from "react";
import { motivationApi } from "../api/motivation.js";
import { useAsyncData } from "../hooks/useAsyncData.js";
import { useI18n } from "../components/I18nProvider.jsx";
import { ErrorPanel, Switch } from "../components/ui/index.jsx";
import { reminderDefaults, reminderRequest, reminderValidation } from "./studyReminder.js";
import "./StudyReminderSettings.css";

/** Account scheduling and OS push permission remain separate, explicit choices. */
export default function StudyReminderSettings({ userId }) {
  const { t, locale } = useI18n();
  const state = useAsyncData(() => motivationApi.studyReminder(), [userId]);
  const [draft, setDraft] = useState(null);
  useSettingsLoading(state.loading || (Boolean(state.data) && !draft));
  const [saved, setSaved] = useState(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    if (state.data) { setDraft({ ...reminderDefaults, ...state.data }); setSaved(state.data); }
  }, [state.data]);
  const ar = locale === "ar";
  const legacy = saved?.enabled && (saved.study_enabled ?? true);
  const options = [
    ["review_enabled", t("reminder.review")],
    ["weekly_enabled", t("reminder.weekly")]
  ];
  async function save() {
    if (!draft || busy) return;
    const enabled = Boolean(draft.enabled && (draft.review_enabled || draft.weekly_enabled));
    const next = { ...draft, enabled, study_enabled: false };
    const pauseHours = saved?.paused_until ? 0 : undefined;
    const invalid = reminderValidation(next);
    if (invalid) { setError(t(invalid)); return; }
    setBusy(true); setError(""); setMessage("");
    try {
      const result = await motivationApi.saveStudyReminder(reminderRequest(next, locale, pauseHours), draft.revision);
      setDraft({ ...reminderDefaults, ...result }); setSaved(result);
      setMessage(t("reminder.saved"));
    } catch (failure) { setError(t(failure?.status === 409 ? "reminder.conflict" : "reminder.saveFailed")); }
    finally { setBusy(false); }
  }
  return <div className="ui-group-block settings-v2-block" id="settings-reminder">
    <h3 className="ui-group-title" id="settings-reminder-heading" tabIndex={-1}>{t("reminder.title")}</h3>
    {state.loading && <p role="status">{t("common.loading")}</p>}
    {state.error && <ErrorPanel message={state.error} onRetry={state.reload} />}
    {draft && !state.error && <form className="ui-group settings-v2-form study-alert-form" onSubmit={event => { event.preventDefault(); void save(); }}>
      <fieldset disabled={busy} className="study-alert-fields" aria-labelledby="settings-reminder-heading">
        {options.map(([key, label]) => (
          <div key={key} className="study-alert-toggle">
            <span>{label}</span>
            <Switch label={label} checked={Boolean(draft.enabled && draft[key])}
              onCheckedChange={checked => {
                setDraft(current => ({
                  ...current,
                  review_enabled: current.enabled && current.review_enabled,
                  weekly_enabled: current.enabled && current.weekly_enabled,
                  enabled: true,
                  [key]: checked
                }));
                setMessage("");
                setError("");
              }} />
          </div>
        ))}
        {saved?.paused_until && Date.parse(saved.paused_until) > Date.now() && <small>{ar ? "الحفظ ينهي الإيقاف المؤقت." : "Saving ends the current pause."}</small>}
        {legacy && <small>{ar ? "حفظ الاختيارات يوقف التذكير اليومي السابق." : "Saving turns off your previous daily reminder."}</small>}
        <button type="submit" className="btn btn-primary">{t(busy ? "common.loading" : "common.save")}</button>
      </fieldset>
    </form>}
    {message && <p role="status">{message}</p>}
    {error && <div role="alert"><p>{error}</p><button type="button" className="btn btn-soft compact" onClick={state.reload} disabled={busy}>{t("reminder.reload")}</button></div>}
  </div>;
}
