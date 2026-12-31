import { normalizeUserError } from "../lib/errors.js";
import "../styles/route-questions.css";
import "../styles/study-flow.css";
import { useMemo, useState } from "react";
import { ChevronDown } from "lucide-react";
import { ContextualIntelligenceStrip } from "../components/intelligence/ContextualIntelligenceStrip.jsx";
import { Link, useLocation, useParams } from "react-router-dom";
import { assessmentsApi } from "../api/assessments.js";
import { useAsyncData } from "../hooks/useAsyncData.js";
import { useContentReveal } from "../hooks/useContentReveal.js";
import { ErrorPanel, Page, RouteLoadingPage } from "../components/ui/index.jsx";
import { useI18n } from "../components/I18nProvider.jsx";
import { QuestionExplanation } from "../components/shared/QuestionExplanation.jsx";
import { AssessmentCompletion } from "../components/assessment/AssessmentCompletion.jsx";
import { formatDuration } from "../lib/utils.js";
import { Icon } from "../lib/icons.jsx";

const REPORT_CATEGORY_KEYS = [
  ["answer_key", "assessment.reportAnswerKey"], ["ambiguous", "assessment.reportAmbiguous"], ["outdated", "assessment.reportOutdated"], ["typo", "assessment.reportTypo"], ["explanation", "assessment.reportExplanation"], ["other", "assessment.reportOther"]
];

function optionText(question, optionIds, t) {
  const options = Array.isArray(question.option_snapshot) ? question.option_snapshot : [];
  const names = options.filter((option) => optionIds?.includes(option.id)).map((option) => option.text).filter(Boolean);
  return names.length ? names.join(", ") : t("assessment.noAnswer");
}

function errorText(error, t) {
  if (!error) return "";
  const field = error.fields && Object.values(error.fields).flat().find((value) => typeof value === "string");
  return normalizeUserError(field || error.message, t("assessment.reportError"));
}

function returnPath(state) {
  return typeof state?.returnTo === "string" && state.returnTo.startsWith("/questions") ? state.returnTo : "/questions";
}

function questionStatus(question) {
  if (question.correct === true) return "correct";
  const selected = Array.isArray(question.selected_option_ids) && question.selected_option_ids.length > 0;
  return selected ? "incorrect" : "unanswered";
}

export default function AssessmentResult() {
  const { t } = useI18n();
  const { resultId } = useParams();
  const location = useLocation();
  const result = useAsyncData(() => assessmentsApi.getResult(resultId), [resultId]);
  const scoreRef = useContentReveal(result.data?.released ? resultId : null);
  const [filter, setFilter] = useState("all");
  const returnTo = returnPath(location.state);
  const data = result.data;

  const questions = useMemo(() => (Array.isArray(data?.questions) ? data.questions : []), [data?.questions]);
  const filteredQuestions = useMemo(() => {
    if (filter === "all") return questions;
    return questions.filter((question) => questionStatus(question) === filter);
  }, [filter, questions]);

  if (result.loading) return <RouteLoadingPage />;
  if (result.error) return <ErrorPanel message={result.errorDetails || result.error} onRetry={result.reload} />;

  if (!data.released) {
    return (
      <Page width="reading" title={data.quiz_title || t("assessment.resultTitle")} subtitle={t("assessment.pendingSubtitle")}>
        <section className="assessment-result-page">
          <AssessmentCompletion
            tone="accent"
            title={t("assessment.awaitingRelease")}
            subtitle={t("assessment.pendingBody")}
            actions={
              <>
                <Link className="btn btn-soft" to="/review">{t("assessment.reviewQueue")}</Link>
                <Link className="btn btn-primary" to={returnTo}>{t("assessment.backToQuizzes")}</Link>
              </>
            }
          />
        </section>
      </Page>
    );
  }

  const correctCount = questions.filter((question) => question.correct === true).length;
  const incorrectCount = questions.filter((question) => question.correct === false && question.selected_option_ids?.length).length;
  const unansweredCount = Math.max(0, questions.length - correctCount - incorrectCount);
  const durationSeconds = Number(data.duration_seconds ?? data.elapsed_seconds);
  const hasDuration = Number.isFinite(durationSeconds) && durationSeconds > 0;
  const stats = [
    { label: t("assessment.points"), value: `${data.score_points}/${data.maximum_points}`, tone: "accent" },
    { label: t("assessment.correct"), value: correctCount, tone: "success" },
    { label: t("assessment.incorrect"), value: incorrectCount, tone: incorrectCount > 0 ? "danger" : "neutral" },
    ...(unansweredCount > 0 ? [{ label: t("questions.statUnanswered"), value: unansweredCount, tone: "neutral" }] : []),
    ...(hasDuration ? [{ label: t("questions.statDuration"), value: formatDuration(durationSeconds), tone: "neutral" }] : [])
  ];
  const filterOptions = [
    { id: "all", label: `${t("questions.filterAll")} (${questions.length})` },
    ...(incorrectCount > 0 ? [{ id: "incorrect", label: `${t("questions.filterIncorrect")} (${incorrectCount})` }] : []),
    ...(correctCount > 0 ? [{ id: "correct", label: `${t("questions.filterCorrect")} (${correctCount})` }] : []),
    ...(unansweredCount > 0 ? [{ id: "unanswered", label: `${t("questions.filterUnanswered")} (${unansweredCount})` }] : [])
  ];

  const computedPercent = Number.isFinite(Number(data.percentage))
    ? Number(data.percentage)
    : (Number(data.maximum_points) > 0 ? Math.round((Number(data.score_points) / Number(data.maximum_points)) * 100) : 0);
  const scoreSub = Number(data.maximum_points) > 0 ? `${data.score_points} / ${data.maximum_points}` : "";

  return (
    <Page width="reading" title={data.quiz_title || t("assessment.resultTitle")} subtitle={t("assessment.resultsSubtitle")}>
      <section className="assessment-result-page">
        <div className="assessment-result-topbar">
          <Link className="catalog-back-link" to={returnTo}>
            <Icon name="arrow-left" size={18} aria-hidden="true" />
            <span>{t("assessment.exitResults")}</span>
          </Link>
        </div>

        <div ref={scoreRef}>
          <AssessmentCompletion
            scorePercent={computedPercent}
            scoreSub={scoreSub}
            tone={data.passed ? "success" : "warning"}
            title={data.quiz_title || t("assessment.completedQuiz")}
            subtitle={t(data.passed ? "assessment.passed" : "assessment.notPassed")}
            stats={stats}
            actions={
              <>
                <Link className="btn btn-soft" to={returnTo}>{t("assessment.exit")}</Link>
                <Link className="btn btn-primary" to={`/community/context/quiz/${data.quiz_id}`}>{t("assessment.discussQuiz")}</Link>
              </>
            }
          />
        </div>

        <ContextualIntelligenceStrip surface="assessment_result" limit={1} compact />

        <article className="assessment-result-review">
          <div className="assessment-result-review__head">
            <h2>{t("assessment.reviewEach")}</h2>
            {filterOptions.length > 1 && (
              <div className="assessment-filter-bar" role="group" aria-label={t("assessment.questionReview")}>
                {filterOptions.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className="assessment-filter-pill"
                    aria-pressed={filter === item.id}
                    onClick={() => setFilter(item.id)}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            )}
          </div>
          {filteredQuestions.map((question) => (
            <ResultQuestion key={question.id} resultId={data.id} question={question} />
          ))}
        </article>
      </section>
    </Page>
  );
}

function ResultQuestion({ resultId, question }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [category, setCategory] = useState("ambiguous");
  const [details, setDetails] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const [sent, setSent] = useState(false);
  const status = questionStatus(question);
  const statusLabel = t(status === "correct" ? "assessment.correct" : status === "incorrect" ? "assessment.incorrect" : "assessment.statusUnanswered");
  const explanation = typeof question.explanation === "string" && question.explanation.trim() ? question.explanation : "";

  async function submitReport(event) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await assessmentsApi.reportQuestionIssue(resultId, { attemptQuestionId: question.id, category, details });
      setSent(true);
      setOpen(false);
    } catch (requestError) {
      setError(requestError);
    } finally {
      setSaving(false);
    }
  }

  return (
    <details className={`assessment-review-item is-${status} result-question result-question--${status}`}>
      <summary>
        <span className="assessment-review-item__badge">{statusLabel}</span>
        <strong className="assessment-review-item__prompt" dir="auto">{question.prompt}</strong>
        <ChevronDown size={17} className="assessment-review-item__chevron" aria-hidden="true" />
      </summary>
      <div className="assessment-review-item__detail result-question-detail">
        <div className="assessment-review-compare">
          <div className={`assessment-review-row ${status === "correct" ? "is-correct" : status === "incorrect" ? "is-incorrect" : ""}`}>
            <small>{t("assessment.yourAnswerIs")}</small>
            <strong dir="auto">{optionText(question, question.selected_option_ids, t)}</strong>
          </div>
          {status !== "correct" && (
            <div className="assessment-review-row is-correct">
              <small>{t("assessment.correctAnswerIs")}</small>
              <strong dir="auto">{optionText(question, question.correct_option_ids, t)}</strong>
            </div>
          )}
        </div>
        {status === "incorrect" && (explanation ? <QuestionExplanation className="result-explanation" explanation={explanation} labelKey="assessment.explainQuestion" hideLabelKey="assessment.hideExplanation" /> : <p className="save-hint">{t("assessment.noExplanation")}</p>)}
        {status === "correct" && explanation && <p className="save-hint">{t("assessment.explanationIncorrectOnly")}</p>}
        {sent ? <p className="save-hint" role="status">{t("assessment.reportSent")}</p> : <button className="btn btn-soft compact" type="button" onClick={() => setOpen((value) => !value)}>{t(open ? "assessment.closeReport" : "assessment.reportIssue")}</button>}
        {open && <form className="password-form" onSubmit={submitReport}><label className="field"><span>{t("assessment.category")}</span><select value={category} onChange={(event) => setCategory(event.target.value)}>{REPORT_CATEGORY_KEYS.map(([value, labelKey]) => <option key={value} value={value}>{t(labelKey)}</option>)}</select></label><label className="field"><span>{t("assessment.details")}</span><textarea value={details} onChange={(event) => setDetails(event.target.value)} maxLength={4000} required /></label>{error && <p className="inline-error" role="alert" dir="auto">{errorText(error, t)}</p>}<button className="btn btn-primary" type="submit" disabled={saving}>{t(saving ? "assessment.sending" : "assessment.sendReport")}</button></form>}
      </div>
    </details>
  );
}
