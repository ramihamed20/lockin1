import { AlertCircle, CheckCircle2 } from "lucide-react";
import { useI18n } from "../I18nProvider.jsx";
import { Icon } from "../../lib/icons.jsx";
import "../assessment/assessment-system.css";

/** Shared presentation only: each question runtime retains its own grading and progress. */
export function QuestionPlayerCard({ question, answer, selected, pending, error = "", recorded = null, onChoose, onSubmit = undefined, noteRef = null, headingId = undefined, disabled = false, explanation }) {
  const { t } = useI18n();
  const multiple = question.question_type === "multiple_select";
  const choices = Array.isArray(question.choices) ? question.choices : [];
  const locked = Boolean(answer) || pending || disabled;
  const picked = answer ? answer.selected_choice_ids : selected;
  const correctIds = answer?.correct_choice_ids || [];
  const tone = answer ? (answer.is_correct ? " answered-correct" : " answered-wrong") : "";
  return (
    <article className={`question-card question-player-card${tone}`} aria-busy={pending}>
      <div className="question-card-meta">
        {question.difficulty && (
          <span className={`question-difficulty is-${question.difficulty}`}>{t(`questions.difficulty.${question.difficulty}`)}</span>
        )}
        {question.xp_value > 0 && !answer && !recorded && <span className="muted">{t("questions.xpValue", { count: question.xp_value })}</span>}
      </div>
      <h2 id={headingId} dir="auto">{question.prompt}</h2>
      {multiple && !answer && <p className="save-hint">{t("assessment.selectEvery")}</p>}
      <div className={`choices${multiple ? " is-multiple" : ""}`}>
        {choices.map((choice, choiceIndex) => {
          const isSelected = picked.includes(choice.id);
          const isCorrect = correctIds.includes(choice.id);
          // The existing answer vocabulary, so a practice card reads exactly
          // like a released attempt result rather than inventing a second one.
          const state = answer ? (isCorrect ? " correct" : isSelected ? " wrong" : "") : "";
          return (
            <button
              key={choice.id}
              type="button"
              // Once graded, the pick is shown as right or wrong, not as a selection.
              className={answer ? state.trim() : isSelected ? `selected${pending ? " is-pending" : ""}` : ""}
              aria-pressed={isSelected}
              disabled={locked}
              onClick={() => onChoose(choice.id)}
            >
              <span className="choice-prefix">{String.fromCharCode(65 + choiceIndex)}</span>
              <span dir="auto">{choice.text}</span>
              {answer && isCorrect && <Icon name="check" size={18} aria-hidden="true" />}
              {answer && isSelected && !isCorrect && <Icon name="x" size={18} aria-hidden="true" />}
            </button>
          );
        })}
      </div>
      {multiple && !answer && (
        <button className="btn btn-primary compact" type="button" disabled={!selected.length || locked} onClick={() => onSubmit(selected)}>
          {t("questions.checkAnswer")}
        </button>
      )}
      {pending && <p className="muted question-pending" role="status">{t("questions.submitting")}</p>}
      {error && <p className="question-error" role="alert">{error}</p>}
      {answer && (
        <div ref={noteRef} className={`answer-note ${answer.is_correct ? "correct" : "wrong"}`} role="status">
          <div className="question-answer-head">
            <strong className="question-answer-verdict">
              {answer.is_correct
                ? <CheckCircle2 size={19} aria-hidden="true" />
                : <AlertCircle size={19} aria-hidden="true" />}
              <span>{answer.is_correct ? t("questions.answerCorrect") : t("questions.answerIncorrect")}</span>
            </strong>
            {answer.xp_awarded > 0 && <span className="question-xp-chip">{t("questions.xpEarned", { count: answer.xp_awarded })}</span>}
          </div>
          {explanation}
        </div>
      )}
    </article>
  );
}
