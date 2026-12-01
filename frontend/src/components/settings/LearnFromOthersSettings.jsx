import { Link } from "react-router-dom";
import { useState } from "react";
import { learnFromOthersApi } from "../../api/learnFromOthers.js";
import { useAsyncData } from "../../hooks/useAsyncData.js";
import { useI18n } from "../I18nProvider.jsx";
import { ErrorPanel, LoadingPanel, Switch } from "../ui/index.jsx";

export default function LearnFromOthersSettings({ userId }) {
  const { t, direction } = useI18n();
  const { data, loading, error, reload } = useAsyncData(learnFromOthersApi.options, [userId]);
  const [saved, setSaved] = useState(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const state = saved ?? data;
  const selected = state?.selected;
  const options = state?.results ?? [];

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
    <div className="ui-group-block">
      <h3>{t("pilot.title")} <small>{t("pilot.beta")}</small></h3>
      <p>{t("pilot.description")}</p>
      {loading ? <LoadingPanel /> : error ? <ErrorPanel message={error} onRetry={reload} /> : options.length ? (
        <>
          <Switch label={t("pilot.title")} checked={Boolean(selected)} busy={saving} disabled={saving} onCheckedChange={() => save(selected ? null : options[0].id)} />
          {selected && <label>
            {t("pilot.university")}
            <select value={selected.id} disabled={saving} onChange={event => save(event.target.value)}>
              {options.map(option => <option key={option.id} value={option.id}>{direction === "rtl" ? option.program_name_ar : option.program_name_en}</option>)}
            </select>
          </label>}
          {selected && <nav className="button-row" aria-label={t("pilot.curriculum")}>
            {selected.sheets && <Link className="btn btn-soft" to={`/materials?curriculum=${selected.id}`}>{t("route.materials")}</Link>}
            {selected.question_sources.length > 0 && <Link className="btn btn-soft" to={`/questions?curriculum=${selected.id}`}>{t("route.questions")}</Link>}
          </nav>}
        </>
      ) : <p role="status">{t("pilot.unavailable")}</p>}
      {saveError && <ErrorPanel message={saveError} />}
    </div>
  </section>;
}
