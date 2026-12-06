import { Link } from "react-router-dom";
import { useState } from "react";
import { learnFromOthersApi } from "../../api/learnFromOthers.js";
import { useAsyncData } from "../../hooks/useAsyncData.js";
import { useI18n } from "../I18nProvider.jsx";
import { ErrorPanel, LoadingPanel, Switch } from "../ui/index.jsx";

export default function LearnFromOthersSettings({ userId }) {
  const { t, direction } = useI18n();
  const enableLabel = direction === "rtl" ? "تفعيل التعلّم من الآخرين" : "Enable Learn from Others";
  const { data, loading, error, reload } = useAsyncData(learnFromOthersApi.options, [userId]);
  const [saved, setSaved] = useState(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [choice, setChoice] = useState("");
  const state = saved ?? data;
  const selected = state?.selected;
  const options = state?.results ?? [];
  const destinationId = selected?.id || options.find(option => option.id === choice)?.id || options[0]?.id || "";

  async function save(destination) {
    setSaving(true);
    setSaveError("");
    try {
      setSaved(await learnFromOthersApi.save(destination));
    } catch (reason) {
      setSaveError(reason.message);
    } finally {
      setSaving(false);
    }
  }

  return <section className="settings-v2-section" id="settings-personalization" aria-labelledby="settings-personalization-heading">
    <h2 id="settings-personalization-heading" tabIndex={-1}>{t("pilot.personalization")}</h2>
    <div className="ui-group-block settings-v2-block">
      <h3 className="ui-group-title">{t("pilot.title")}</h3>
      <p>{t("pilot.description")}</p>
      {loading ? <LoadingPanel /> : error ? <ErrorPanel message={error} onRetry={reload} /> : options.length ? (
        <>
          <div className="ui-group">
            <div className="ui-row">
              <span className="ui-row-body">{enableLabel}</span>
              <Switch label={enableLabel} checked={Boolean(selected)} busy={saving} disabled={saving} onCheckedChange={checked => {
                setChoice(destinationId);
                void save(checked ? destinationId : null);
              }} />
            </div>
          </div>
          <label className="field">
            <span>{t("pilot.university")}</span>
            <select value={destinationId} disabled={saving} onChange={event => {
              setChoice(event.target.value);
              if (selected) void save(event.target.value);
            }}>
              {options.map(option => <option key={option.id} value={option.id}>{direction === "rtl" ? option.program_name_ar : option.program_name_en}</option>)}
            </select>
          </label>
          {selected?.sheets && <Link className="btn btn-soft" to={`/materials?curriculum=${selected.id}`}>
            {t("materials.openNamed", { name: direction === "rtl" ? selected.program_name_ar : selected.program_name_en })}
          </Link>}
          {selected && !selected.sheets && <Link className="btn btn-soft" to={`/questions?curriculum=${selected.id}`}>{t("route.questions")}</Link>}
        </>
      ) : <p role="status">{t("pilot.unavailable")}</p>}
      {saveError && <ErrorPanel message={saveError} />}
    </div>
  </section>;
}
