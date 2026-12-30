import { Icon } from "../../lib/icons.jsx";
import { useI18n } from "../I18nProvider.jsx";
import "./assessment-system.css";

function optionLabel(option, t) {
  return typeof option?.text === "string" ? option.text : t("assessment.optionUnavailable");
}

/** Student attempt snapshot: grading details stay private until release. */
export function AttemptQuestionCard({ question, saving, error, conflict, disabled, onSelect }) {
  const { t } = useI18n();
  const selectedIds = Array.isArray(question?.answer?.selected_option_ids) ? question.answer.selected_option_ids : [];
  const options = Array.isArray(question?.option_snapshot) ? question.option_snapshot : [];
  const multiple = question.question_type === "multiple_select";
  const difficulty = ["easy", "medium", "hard"].includes(question.difficulty) ? question.difficulty : "";
  return (
    <article className="question-card attempt-question-surface" aria-busy={Boolean(saving)}>
      <div className="question-card-meta">
        <span className={`question-difficulty${difficulty ? ` is-${difficulty}` : ""}`} dir="auto">
          {difficulty ? t(`questions.difficulty.${difficulty}`) : (question.difficulty || t("assessment.question"))}
        </span>
        {saving && <span className="muted" role="status">{t("assessment.savingAnswer")}</span>}
        {!saving && selectedIds.length > 0 && (
          <span className="muted" role="status">
            {t("assessment.answerSaved", { count: multiple ? selectedIds.length : 1 })}
          </span>
        )}
      </div>
      <h2 dir="auto">{question.prompt}</h2>
      {multiple && <p className="save-hint">{t("assessment.selectEvery")}</p>}
      <div className={`choices${multiple ? " is-multiple" : ""}`}>
        {options.map((option, index) => {
          const selected = selectedIds.includes(option.id);
          return (
            <button
              key={option.id}
              type="button"
              className={selected ? "selected" : ""}
              disabled={disabled || saving}
              aria-pressed={selected}
              onClick={() => onSelect(option.id)}
            >
              <span className="choice-prefix">{String.fromCharCode(65 + index)}</span>
              <span dir="auto">{optionLabel(option, t)}</span>
              {selected && <Icon name="check" size={18} aria-hidden="true" />}
            </button>
          );
        })}
      </div>
      {conflict && <p className="save-hint" role="status">{t("assessment.newerAnswer")}</p>}
      {error && <p className="inline-error question-error" role="alert" dir="auto">{error}</p>}
    </article>
  );
}
