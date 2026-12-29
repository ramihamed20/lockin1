import { useSettingsLoading } from "./SettingsPanel.jsx";
import { Link } from "react-router-dom";
import { useState } from "react";
import { learnFromOthersApi } from "../../api/learnFromOthers.js";
import { useAsyncData } from "../../hooks/useAsyncData.js";
import { useI18n } from "../I18nProvider.jsx";
import { EmptyState, ErrorPanel, LoadingPanel, Switch } from "../ui/index.jsx";

export default function LearnFromOthersSettings({ userId }) {
  const { t, direction } = useI18n();
  const isRtl = direction === "rtl";
  const toggleLabel = isRtl ? "عرض مناهج الكليات الأخرى" : "Explore other colleges' curricula";
  const subtitle = isRtl
    ? "اختر كلية أو أكثر ضمن تخصصك نفسه لاستعراض مناهجها المنشورة دون تغيير جامعتك أو سنتك الأساسية."
    : "Select one or more colleges in your same specialty to view their published curricula without changing your primary university or year.";

  const { data, loading, error, reload } = useAsyncData(learnFromOthersApi.options, [userId]);
  useSettingsLoading(loading);
  const [saved, setSaved] = useState(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");

  const state = saved ?? data;
  const options = state?.results ?? [];
  const selectedIds = state?.selected_ids
    ?? (state?.selected ? [state.selected.id] : []);
  const enabled = selectedIds.length > 0;
  const selectedOptions = options.filter((opt) => selectedIds.includes(opt.id));

  async function saveSelection(nextEnabled, nextIds) {
    setSaving(true);
    setSaveError("");
    try {
      setSaved(
        await learnFromOthersApi.saveSelection({
          enabled: nextEnabled,
          destinationIds: nextEnabled ? nextIds : []
        })
      );
    } catch (reason) {
      setSaveError(reason.message || (isRtl ? "تعذّر حفظ الإعداد." : "Could not save setting."));
    } finally {
      setSaving(false);
    }
  }

  function handleToggleAll(checked) {
    if (!checked) {
      void saveSelection(false, []);
      return;
    }
    const initial = selectedIds.length ? selectedIds : (options[0] ? [options[0].id] : []);
    void saveSelection(true, initial);
  }

  function handleToggleOption(optionId) {
    const exists = selectedIds.includes(optionId);
    const nextIds = exists
      ? selectedIds.filter((id) => id !== optionId)
      : [...selectedIds, optionId];
    void saveSelection(nextIds.length > 0, nextIds);
  }

  return (
    <section className="settings-v2-section" id="settings-personalization" aria-labelledby="settings-personalization-heading">
      <h2 id="settings-personalization-heading" tabIndex={-1}>{t("pilot.personalization")}</h2>
      <div className="ui-group-block settings-v2-block">
        <h3 className="ui-group-title">{toggleLabel}</h3>
        <p>{subtitle}</p>
        {loading ? (
          <LoadingPanel />
        ) : error ? (
          <ErrorPanel message={error} onRetry={reload} />
        ) : options.length ? (
          <>
            <div className="ui-group">
              <div className="ui-row">
                <span className="ui-row-body">{toggleLabel}</span>
                <Switch
                  label={isRtl ? toggleLabel : `${toggleLabel} — ${t("pilot.title")}`}
                  checked={enabled}
                  busy={saving}
                  disabled={saving}
                  onCheckedChange={handleToggleAll}
                />
              </div>
            </div>

            <div className="curriculum-option-list" data-testid="curriculum-options-list">
              {options.map((option) => {
                const isSelected = selectedIds.includes(option.id);
                const collegeName = isRtl ? option.program_name_ar : option.program_name_en;
                const yearLabel = isRtl ? option.year_label_ar : option.year_label_en;
                return (
                  <div
                    key={option.id}
                    className={`curriculum-option-card ${isSelected ? "is-selected" : ""}`}
                  >
                    <div className="curriculum-option-meta">
                      <strong>{collegeName}</strong>
                      {yearLabel && <span className="curriculum-year-badge">{yearLabel}</span>}
                    </div>
                    <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
                      <button
                        type="button"
                        className={`btn ${isSelected ? "btn-soft" : "btn-primary"}`}
                        disabled={saving}
                        onClick={() => handleToggleOption(option.id)}
                      >
                        {isSelected
                          ? (isRtl ? "إخفاء" : "Hide")
                          : (isRtl ? "إظهار" : "Show")}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            {selectedOptions.length > 0 && (
              <div style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem", marginTop: "0.75rem" }}>
                {selectedOptions.map((item) => {
                  const name = isRtl ? item.program_name_ar : item.program_name_en;
                  const year = isRtl ? item.year_label_ar : item.year_label_en;
                  const label = year ? `${name} · ${year}` : name;
                  return item.sheets ? (
                    <Link key={item.id} className="btn btn-soft" to={`/materials?curriculum=${item.id}`}>
                      {t("materials.openNamed", { name: label })}
                    </Link>
                  ) : (
                    <Link key={item.id} className="btn btn-soft" to={`/questions?curriculum=${item.id}`}>
                      {label}
                    </Link>
                  );
                })}
              </div>
            )}
          </>
        ) : (
          <EmptyState
            title={isRtl ? "لا توجد مناهج كليات أخرى متاحة حاليًا" : "No other college curricula available yet"}
            text={isRtl
              ? "عند نشر مناهج كليات أخرى مطابقة لتخصصك ستظهر هنا لتتمكن من اختيارها."
              : "When published curricula from other colleges in your specialty become available, they will appear here."}
          />
        )}
        {saveError && <ErrorPanel message={saveError} />}
      </div>
    </section>
  );
}
