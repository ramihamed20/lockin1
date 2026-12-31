import { ChevronDown, Clock3, RotateCcw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { request } from "../../api/client.js";
import { ContextualIntelligenceStrip } from "../intelligence/ContextualIntelligenceStrip.jsx";
import { AssessmentCompletion } from "../assessment/AssessmentCompletion.jsx";
import { stages, useWrittenLabels, writtenKinds } from "./WrittenExamFields.jsx";

const activeStates = ["submitted", "queued", "analyzing", "grading"];

export function WrittenExamAnalysis({ session, onUpdate, children }) {
  const label = useWrittenLabels();
  const [error, setError] = useState("");
  const [retrying, setRetrying] = useState(false);
  const active = activeStates.includes(session.status);
  const waitingReview = session.status === "pending_review";
  const endpoint = `/written-exams/sessions/${session.id}`;
  const heading = useRef(null);
  useEffect(() => { heading.current?.focus(); }, []);
  useEffect(() => {
    const controller = new AbortController();
    let timer;
    async function poll() {
      try {
        const next = await request(endpoint, { signal: controller.signal });
        if (controller.signal.aborted) return;
        setError("");
        onUpdate(next);
      } catch (problem) {
        if (controller.signal.aborted) return;
        setError(problem.message);
      }
      if (!controller.signal.aborted) timer = setTimeout(poll, active ? 3000 : 15000);
    }
    timer = setTimeout(poll, active ? 1500 : 15000);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [active, endpoint, onUpdate]);

  async function retry() {
    setRetrying(true);
    try {
      const next = await request(`${endpoint}/retry`, { method: "POST", allowOfflineQueue: false });
      setError("");
      onUpdate(next);
    } catch (problem) { setError(problem.message); }
    finally { setRetrying(false); }
  }

  return <section className="written-exam-surface written-exam-analysis">
    <div className={`written-exam-orbit ${active ? "is-running" : ""}`} aria-hidden="true"><Clock3 size={34} /></div>
    <h2 ref={heading} tabIndex={-1}>{active ? label("Analyzing your answers", "يتم تحليل إجاباتك") : label(...stages[session.status])}</h2>
    {active && <ol className="written-exam-stages" aria-label={label("Grading stages", "مراحل التصحيح")}>
      {activeStates.map((state, index) => <li key={state} aria-current={state === session.status ? "step" : undefined} data-done={index < activeStates.indexOf(session.status)}>{label(...stages[state])}</li>)}
    </ol>}
    <p role="status" className="written-exam-muted">{active
      ? <>{label(...stages[session.status])} · <bdi dir="ltr">{session.graded} / {session.question_count}</bdi></>
      : waitingReview ? label("Your answers are saved. A reviewer will check the unresolved criteria.", "إجاباتك محفوظة. سيراجع المسؤول المعايير التي تعذّر حسمها.")
        : label("Your answers are saved. Return to check the result or retry grading when available.", "إجاباتك محفوظة. ارجع لاحقًا للتحقق من النتيجة أو إعادة التصحيح عند توفره.")}</p>
    {active && <progress aria-label={label("Questions graded", "الأسئلة المصححة")} value={session.graded} max={session.question_count} />}
    {error && <p className="question-error" role="alert">{error}</p>}
    <div className="written-exam-toolbar">
      {session.retry_available && <button className="btn btn-soft" type="button" disabled={retrying} onClick={retry}>{label("Retry grading", "إعادة التصحيح")}</button>}
      {children}
    </div>
  </section>;
}

function formatMark(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return String(value ?? 0);
  return Number.isInteger(num) ? String(num) : Number(num.toFixed(2)).toString();
}

export function WrittenExamResult({ session, onPractice, busy, practiceAvailable = true }) {
  const label = useWrittenLabels();
  const result = session.result;
  const heading = useRef(null);
  useEffect(() => { heading.current?.focus(); }, []);
  const numericTotal = Number(session.total) || 0;
  const numericScore = session.score != null && Number.isFinite(Number(session.score))
    ? Number(session.score)
    : (numericTotal > 0 ? Number(((Number(result.percentage) || 0) / 100 * numericTotal).toFixed(2)) : 0);
  const percentage = Number.isFinite(Number(result.percentage))
    ? Number(result.percentage)
    : (numericTotal > 0 ? (numericScore / numericTotal) * 100 : 0);
  const scoreDisplay = `${formatMark(numericScore)} / ${formatMark(numericTotal)}`;
  const stats = [
    { label: label("Correct", "صحيحة"), value: result.counts.correct, tone: "success" },
    { label: label("Partial", "جزئية"), value: result.counts.partial, tone: result.counts.partial > 0 ? "warning" : "neutral" },
    { label: label("Incorrect or unanswered", "خاطئة أو بلا إجابة"), value: result.counts.incorrect, tone: result.counts.incorrect > 0 ? "danger" : "neutral" }
  ];
  return <div className="written-exam-results">
    <AssessmentCompletion
      className="written-exam-reveal"
      scorePercent={percentage}
      scoreSub={scoreDisplay}
      tone={percentage >= 75 ? "success" : "auto"}
      headingRef={heading}
      title={label("Exam results", "نتيجة الامتحان")}
      subtitle={`${Math.round(percentage)}% ${label("of available marks", "من الدرجة الكلية")}`}
      stats={stats}
      actions={practiceAvailable ? (
        <button className="btn btn-primary" type="button" onClick={onPractice} disabled={busy}>
          <RotateCcw size={17} aria-hidden="true" /> {label("Start a new attempt", "بدء محاولة جديدة")}
        </button>
      ) : null}
    />
    <ContextualIntelligenceStrip surface="written_result" limit={1} compact />
    <section className="written-exam-surface written-form">
      <div className="written-exam-section-head">
        <h2>{label("Performance by question type", "الأداء حسب نوع السؤال")}</h2>
        <span className="written-exam-muted">{label("Average out of 10", "المتوسط من 10")}</span>
      </div>
      {Object.entries(result.by_type).map(([kind, value]) => {
        const avg = Number(value.average) || 0;
        const avgPct = Math.round(Math.min(100, Math.max(0, avg * 10)));
        return <div className="written-exam-breakdown" key={kind}>
          <span>{label(...writtenKinds[kind])} · {value.count}</span>
          <progress aria-label={label(...writtenKinds[kind])} max={10} value={avg} />
          <strong dir="ltr">{formatMark(avg)} / 10 <small>({avgPct}%)</small></strong>
        </div>;
      })}
    </section>
    <section className="written-exam-surface written-form">
      <h2>{label("Question breakdown", "تفاصيل التصحيح")}</h2>
      {result.questions.map((question, index) => {
        const tone = Number(question.score) >= 9 ? "correct" : Number(question.score) > 0 ? "partial" : "incorrect";
        return <details className={`written-exam-detail is-${tone}`} key={index}>
          <summary>
            <span className="written-exam-detail__prompt" dir="auto">{index + 1}. {question.prompt}</span>
            <span className="written-exam-detail__end">
              <strong className="written-exam-detail__score" dir="ltr">{question.score} / 10</strong>
              <ChevronDown size={16} className="written-exam-detail__chevron" aria-hidden="true" />
            </span>
          </summary>
          <div className="written-exam-detail__body">
            <h3>{label("Your answer", "إجابتك")}</h3>
            <ol className="written-exam-answer-list">{question.responses.map((answer, slot) => <li className="written-response" dir="auto" key={slot}>{answer || label("Unanswered", "لم تتم الإجابة")}</li>)}</ol>
            <h3>{label("Model answer", "الإجابة النموذجية")}</h3>
            <p className="written-response written-exam-model" dir="auto">{question.reference_answer}</p>
            <ul className="written-exam-criteria">{question.criteria.map((row, criterion) => <li key={criterion} data-verdict={row.verdict}>
              <span dir="auto">{row.concept}</span>
              <strong>{row.verdict === "supported" ? label("Correct", "صحيح") : label("Missing / incorrect", "ناقص أو غير صحيح")} · <bdi dir="ltr">{row.verdict === "supported" ? row.points : 0}/{row.points}</bdi></strong>
            </li>)}</ul>
            {question.corrections.length > 0 && <><h3>{label("Accepted spelling corrections", "تصحيحات إملائية مقبولة")}</h3><ul className="written-exam-corrections">{question.corrections.map((fix, i) => <li key={i} dir="auto"><s>{fix.typed}</s> → <b>{fix.correct}</b></li>)}</ul></>}
            {question.assessment.some((row) => row.feedback || row.contradictions.length) && <><h3>{label("Feedback", "الملاحظات")}</h3><ul className="written-exam-feedback">{question.assessment.filter((row) => row.feedback || row.contradictions.length).map((row) => <li key={row.criterion} dir="auto">{row.feedback}{row.contradictions.map((quote) => <blockquote key={quote}>{quote}</blockquote>)}</li>)}</ul></>}
          </div>
        </details>;
      })}
    </section>
  </div>;
}
