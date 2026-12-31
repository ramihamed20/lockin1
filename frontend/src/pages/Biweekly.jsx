import "../styles/route-review.css";
import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { studyPlanApi } from "../api/studyPlan.js";
import { biweeklyApi } from "../api/biweekly.js";
import { BiweeklyArchive } from "../components/biweekly/BiweeklyArchive.jsx";
import { SubjectCardArt } from "../components/learning/SubjectCardArt.jsx";
import { useI18n } from "../components/I18nProvider.jsx";
import { ErrorPanel, LoadingPanel, Page } from "../components/ui/index.jsx";
import { useAsyncData } from "../hooks/useAsyncData.js";
import { periodLabel } from "../lib/biweekly.js";
import { formatNumber } from "../lib/i18n.js";
import { subjectCardStyle } from "../lib/subjectCards.js";

/**
 * Condense verbose backend insight sentences into short, scannable lines
 * while keeping their full meaning in both English and Arabic.
 */
function condenseInsight(text, t) {
  const trimmed = String(text || "").trim();
  if (!trimmed) return "";
  if (/accuracy improved (?:over|compared with)/i.test(trimmed)) {
    return t("biweekly.insightImproved");
  }
  if (/not enough question activity/i.test(trimmed)) {
    return t("biweekly.insightLowActivity");
  }
  if (/not enough answers in any one subject/i.test(trimmed)) {
    return t("biweekly.insightSmallSubjectSample");
  }
  const highestMatch = trimmed.match(/^(.+?)\s+had your highest subject accuracy/i);
  if (highestMatch) {
    return t("biweekly.insightStrongestSubject", { subject: highestMatch[1].trim() });
  }
  if (/hard question accuracy remained below medium/i.test(trimmed)) {
    return t("biweekly.insightHardBelowMedium");
  }
  return trimmed
    .replace(/\s+compared with your previous period\.?$/i, ".")
    .replace(/\s+among subjects with at least \d+ answers\.?$/i, ".")
    .replace(/^Review your weaker\s+/i, "Focus on ")
    .trim();
}

export function AnalysisPage() {
  const { t } = useI18n();
  return (
    <Page width="reading" title={t("nav.analysis")} showHeading={false}>
      <BiweeklyArchive type="analysis" />
    </Page>
  );
}

export function BiweeklyDetail({ type }) {
  const { id } = useParams();
  const { t, locale } = useI18n();
  const state = useAsyncData(() => biweeklyApi.report(type, id), [type, id]);
  const isAnalysis = type === "analysis";

  if (state.loading) return <Page width="reading" title={t("biweekly.view")} showHeading={false}><LoadingPanel /></Page>;
  if (state.error) return <Page width="reading" title={t("biweekly.view")} showHeading={false}><ErrorPanel message={state.errorDetails || state.error} onRetry={state.reload} /></Page>;
  const report = state.data;
  const data = report.data;
  const period = periodLabel(report.period_start, report.period_end, locale);

  if (isAnalysis) {
    return (
      <Page width="reading" title={t("biweekly.analysisTitle")} showHeading={false}>
        <div className="analysis-v2 analysis-detail-v2">
          <p className="analysis-detail-period" dir="auto">{period}</p>
          <div className="biweekly-detail-actions analysis-detail-actions">
            <Link className="analysis-action-btn analysis-action-btn--soft" to="/analysis">{t("biweekly.history")}</Link>
            <a className="analysis-action-btn analysis-action-btn--soft" href={biweeklyApi.pdfUrl(type, id, true)} target="_blank" rel="noopener noreferrer">{t("biweekly.previewPdf")}</a>
            <a className="analysis-action-btn analysis-action-btn--primary" href={biweeklyApi.pdfUrl(type, id)}>{t("biweekly.downloadPdf")}</a>
          </div>
          <ReportPlanAction reportId={id} />
          <AnalysisDetail data={data} t={t} />
        </div>
      </Page>
    );
  }

  return (
    <Page title={t("biweekly.reviewTitle")} subtitle={period}>
      <div className="biweekly-detail-actions">
        <Link className="btn btn-soft" to="/review">{t("biweekly.history")}</Link>
        <a className="btn btn-soft" href={biweeklyApi.pdfUrl(type, id, true)} target="_blank" rel="noopener noreferrer">{t("biweekly.previewPdf")}</a>
        <a className="btn btn-primary" href={biweeklyApi.pdfUrl(type, id)}>{t("biweekly.downloadPdf")}</a>
      </div>
      <ReportPlanAction reportId={id} />
      <ReviewDetail data={data} reportId={id} t={t} />
    </Page>
  );
}

/** The latest closed week: the numbers and the mistakes quiz side by side, one PDF for each. */
export function WeeklySummaryPage() {
  const { t, locale } = useI18n();
  // Phones show one part at a time; wide screens show both and ignore this.
  const [part, setPart] = useState("analysis");
  const state = useAsyncData(async () => {
    const [analysisHistory, reviewHistory] = await Promise.all([biweeklyApi.history("analysis"), biweeklyApi.history("review")]);
    const analysis = analysisHistory.history[0];
    const review = reviewHistory.history.find((row) => row.period_start === analysis?.period_start) || reviewHistory.history[0];
    const [analysisReport, reviewReport] = await Promise.all([
      analysis ? biweeklyApi.report("analysis", analysis.id) : null,
      review ? biweeklyApi.report("review", review.id) : null
    ]);
    return { analysis: analysisReport, review: reviewReport };
  }, []);
  if (state.loading) return <Page title={t("weekly.title")}><LoadingPanel /></Page>;
  if (state.error) return <Page title={t("weekly.title")}><ErrorPanel message={state.errorDetails || state.error} onRetry={state.reload} /></Page>;
  const { analysis, review } = state.data;
  if (!analysis && !review) return <Page title={t("weekly.title")}><p>{t("biweekly.noHistory")}</p></Page>;
  const period = analysis || review;
  return (
    <Page width="wide" title={t("weekly.title")} subtitle={periodLabel(period.period_start, period.period_end, locale)}>
      <div className="weekly-summary-tabs" role="tablist" aria-label={t("weekly.title")}>
        {[["analysis", "biweekly.analysisTitle"], ["review", "biweekly.reviewTitle"]].map(([key, label]) => (
          <button key={key} type="button" role="tab" id={`weekly-tab-${key}`} aria-selected={part === key} aria-controls={`weekly-panel-${key}`} className={part === key ? "is-active" : ""} onClick={() => setPart(key)}>{t(label)}</button>
        ))}
      </div>
      <div className="weekly-summary-grid">
        <section id="weekly-panel-analysis" role="tabpanel" aria-labelledby="weekly-tab-analysis" className={`weekly-summary-column${part === "analysis" ? " is-current" : ""}`} aria-label={t("biweekly.analysisTitle")}>
          <div className="weekly-summary-head"><h2>{t("biweekly.analysisTitle")}</h2>{analysis && <a className="btn btn-primary compact" href={biweeklyApi.pdfUrl("analysis", analysis.id)}>{t("weekly.downloadSummary")}</a>}</div>
          {analysis ? <div className="analysis-v2"><ReportPlanAction reportId={analysis.id} /><AnalysisDetail data={analysis.data} t={t} /></div> : <p>{t("biweekly.lowActivity")}</p>}
        </section>
        <section id="weekly-panel-review" role="tabpanel" aria-labelledby="weekly-tab-review" className={`weekly-summary-column${part === "review" ? " is-current" : ""}`} aria-label={t("biweekly.reviewTitle")}>
          <div className="weekly-summary-head"><h2>{t("biweekly.reviewTitle")}</h2>{review && <a className="btn btn-primary compact" href={biweeklyApi.pdfUrl("review", review.id)}>{t("weekly.downloadQuestions")}</a>}</div>
          {review ? <ReviewDetail data={review.data} reportId={review.id} t={t} /> : <p>{t("biweekly.noMistakes")}</p>}
        </section>
      </div>
    </Page>
  );
}

function AnalysisDetail({ data, t }) {
  const metrics = data.metrics || {};
  const studySeconds = Number(metrics.study_time_seconds) || 0;
  const studyTimeText = `${Math.floor(studySeconds / 3600)}h ${String(Math.floor((studySeconds % 3600) / 60)).padStart(2, "0")}m`;
  const gridMetrics = [
    { key: "questions", value: formatNumber(metrics.questions_answered ?? 0), label: t("biweekly.questionsAnswered") },
    { key: "accuracy", value: metrics.accuracy == null ? "—" : `${formatNumber(metrics.accuracy)}%`, label: t("biweekly.accuracy") },
    { key: "activeDays", value: formatNumber(metrics.active_days ?? 0), label: t("biweekly.activeDays") },
    { key: "mastered", value: formatNumber(metrics.mistakes_mastered ?? 0), label: t("biweekly.mistakesMastered") },
  ];
  const insights = Array.isArray(data.insights)
    ? data.insights.map((item) => condenseInsight(item, t)).filter(Boolean).slice(0, 3)
    : [];
  const subjects = Array.isArray(data.subject_performance) ? data.subject_performance : [];

  return (
    <div className="analysis-detail-stack">
      <section className="analysis-card">
        <h2>{t("biweekly.studySummary")}</h2>
        <div className="analysis-time-tile">
          <strong dir="ltr">{studyTimeText}</strong>
          <span>{t("biweekly.studyTime")}</span>
        </div>
        <dl className="analysis-metrics-grid">
          {gridMetrics.map((item) => (
            <div className="analysis-metric-box" key={item.key}>
              <dd>{item.value}</dd>
              <dt>{item.label}</dt>
            </div>
          ))}
        </dl>
      </section>

      <section className="analysis-card">
        <h2>{t("biweekly.insights")}</h2>
        {insights.length ? (
          <ul className="analysis-insights-list">
            {insights.map((insight) => (
              <li className="analysis-insight-item" key={insight} dir="auto">{insight}</li>
            ))}
          </ul>
        ) : (
          <p className="analysis-empty-copy">{t("biweekly.lowActivity")}</p>
        )}
      </section>

      <section className="analysis-card">
        <h2>{t("biweekly.subjects")}</h2>
        {subjects.length ? (
          <ul className="analysis-subjects-list">
            {subjects.map((subject) => {
              const material = { slug: subject.slug || subject.subject, title: subject.subject };
              const pct = subject.reliable && subject.accuracy != null ? Math.max(0, Math.min(100, Number(subject.accuracy))) : 0;
              return (
                <li className="analysis-subject-row" key={subject.subject} style={subjectCardStyle(material)}>
                  <span className="analysis-subject-well" aria-hidden="true">
                    <SubjectCardArt material={material} className="analysis-subject-art" />
                  </span>
                  <div className="analysis-subject-body">
                    <div className="analysis-subject-head">
                      <div className="analysis-subject-title-wrap">
                        <strong dir="auto">{subject.subject}</strong>
                        <small>{t("biweekly.answeredCount", { count: formatNumber(subject.answered ?? 0) })}</small>
                      </div>
                      <span className="analysis-subject-score">
                        {subject.reliable ? `${formatNumber(subject.accuracy)}%` : t("biweekly.smallSample")}
                      </span>
                    </div>
                    <div className="analysis-subject-bar" aria-hidden="true">
                      <i style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="analysis-empty-copy">{t("biweekly.lowActivity")}</p>
        )}
      </section>
    </div>
  );
}

function ReviewDetail({ data, reportId, t }) {
  return <div className="biweekly-detail"><section className="biweekly-current"><h2>{t("biweekly.mistakes", { count: data.mistake_count })}</h2>{data.mistake_count ? <Link className="btn btn-primary" to={`/review/biweekly/${reportId}/test`}>{t("biweekly.startTest")}</Link> : <p>{t("biweekly.noMistakes")}</p>}</section>
    {data.questions.map((question, index) => <article className="biweekly-history" key={question.review_item_id}><small>{question.subject} · {question.sheet}{question.repetitions > 1 ? ` · ${t("biweekly.missedTimes", { count: question.repetitions })}` : ""}</small><h2>{index + 1}. {question.prompt}</h2><ol type="A">{question.options.map((option) => <li key={option.id}>{option.text}</li>)}</ol><p>{t("biweekly.studentAnswer")}: {question.student_answers.join(", ")}</p><p>{t("biweekly.correctAnswer")}: {question.correct_answers.join(", ")}</p><p>{t("biweekly.why")}: {question.explanation || "—"}</p></article>)}
  </div>;
}

export function BiweeklyTest() {
  const { id } = useParams();
  const { t } = useI18n();
  const state = useAsyncData(() => biweeklyApi.test(id), [id]);
  const [selected, setSelected] = useState({});
  const [result, setResult] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  if (state.loading) return <Page title={t("biweekly.startTest")}><LoadingPanel /></Page>;
  if (state.error) return <Page title={t("biweekly.startTest")}><ErrorPanel message={state.errorDetails || state.error} onRetry={state.reload} /></Page>;
  const questions = state.data.questions;
  const outcome = result || state.data.result;
  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try { const response = await biweeklyApi.submitTest(id, selected); setResult(response.result); }
    catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }
  return <Page title={t("biweekly.startTest")}><div className="biweekly-detail-actions"><Link to={`/review/biweekly/${id}`} className="btn btn-soft">{t("biweekly.viewReview")}</Link></div>
    {outcome && <p role="status">{t("biweekly.testScore", { correct: Object.values(outcome).filter((answer) => answer.was_correct).length, total: questions.length })}</p>}
    <form className="biweekly-test" onSubmit={submit}>{questions.map((question, index) => <fieldset className="biweekly-history" key={question.review_item_id} disabled={Boolean(outcome)}><legend>{index + 1}. {question.prompt}</legend><p>{question.subject} · {question.sheet}</p>{question.options.map((option) => <label key={option.id} className="biweekly-option"><input type={question.question_type === "multiple_select" ? "checkbox" : "radio"} name={question.review_item_id} value={option.id} checked={(selected[question.review_item_id] || []).includes(option.id)} onChange={() => setSelected((current) => { const before = current[question.review_item_id] || []; const next = question.question_type === "multiple_select" ? before.includes(option.id) ? before.filter((value) => value !== option.id) : [...before, option.id] : [option.id]; return { ...current, [question.review_item_id]: next }; })} />{option.text}</label>)}{outcome?.[question.review_item_id] && <strong>{outcome[question.review_item_id].was_correct ? t("biweekly.correct") : t("biweekly.needsReview")}</strong>}</fieldset>)}
      {!outcome && questions.length > 0 && <button className="btn btn-primary" type="submit" disabled={busy || questions.some((question) => !(selected[question.review_item_id] || []).length)}>{t("biweekly.submitTest")}</button>}{error && <p role="alert">{error}</p>}
    </form>
  </Page>;
}

function ReportPlanAction({ reportId }) {
  const { t } = useI18n();
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const controller = new AbortController(); setReady(false);
    studyPlanApi.getExams({ signal: controller.signal }).then(exams => { if (!controller.signal.aborted) setReady(exams.length > 0); }).catch(() => { if (!controller.signal.aborted) setReady(false); });
    return () => controller.abort();
  }, [reportId]);
  return ready ? <Link className="btn btn-soft analysis-plan-link" to={`/study-plan?report=${reportId}`}>{t("connected.planReport")}</Link> : null;
}
