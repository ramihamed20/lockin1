import { Check, Clock3, RotateCcw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { request } from "../../api/client.js";
import { ContextualIntelligenceStrip } from "../intelligence/ContextualIntelligenceStrip.jsx";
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
    <div className={`written-exam-orbit ${active ? "is-running" : ""}`} aria-hidden="true"><Clock3 size={36} /></div>
    <h2 ref={heading} tabIndex={-1}>{active ? label("Analyzing your answers", "يتم تحليل إجاباتك") : label(...stages[session.status])}</h2>
    {active && <ol className="written-exam-stages" aria-label={label("Grading stages", "مراحل التصحيح")}>
      {activeStates.map((state, index) => <li key={state} aria-current={state === session.status ? "step" : undefined} data-done={index < activeStates.indexOf(session.status)}>{label(...stages[state])}</li>)}
    </ol>}
    <p role="status" className="written-exam-muted">{active
      ? <>{label(...stages[session.status])} · <bdi dir="ltr">{session.graded} / {session.question_count}</bdi></>
      : waitingReview ? label("Your answers are saved. A reviewer will check the unresolved criteria.", "إجاباتك محفوظة. سيراجع المسؤول المعايير التي تعذّر حسمها.")
        : label("Your answers are saved. Return to check the result or retry grading when available.", "إجاباتك محفوظة. ارجع لاحقًا للتحقق من النتيجة أو إعادة التصحيح عند توفره.")}</p>
    {active && <progress aria-label={label("Questions graded", "الأسئلة المصححة")} value={session.graded} max={session.question_count} />}
    {error && <p role="alert">{error}</p>}
    <div className="written-exam-toolbar">
      {session.retry_available && <button className="btn btn-soft" type="button" disabled={retrying} onClick={retry}>{label("Retry grading", "إعادة التصحيح")}</button>}
      {children}
    </div>
  </section>;
}

export function WrittenExamResult({ session, onPractice, busy, practiceAvailable = true }) {
  const label = useWrittenLabels();
  const result = session.result;
  const heading = useRef(null);
  useEffect(() => { heading.current?.focus(); }, []);
  return <div className="written-exam-results">
    <section className="written-exam-surface written-exam-analysis written-exam-reveal">
      <div className="written-exam-orbit is-complete" aria-hidden="true"><Check size={44} strokeWidth={2.25} /></div>
      <h2 ref={heading} tabIndex={-1}>{label("Exam results", "نتيجة الامتحان")}</h2>
      <strong className="written-exam-total" dir="ltr">{session.score} <small>/ {session.total}</small></strong>
      <p>{result.percentage}% {label("of available marks", "من الدرجة الكلية")}</p>
      {practiceAvailable && <button className="btn btn-primary" type="button" onClick={onPractice} disabled={busy}><RotateCcw size={18} aria-hidden="true" /> {label("Start a new attempt", "بدء محاولة جديدة")}</button>}
    </section>
    <div className="written-exam-stats">
      {[["correct", "Correct", "صحيحة"], ["partial", "Partial", "جزئية"], ["incorrect", "Incorrect or unanswered", "خاطئة أو بلا إجابة"]].map(([key, en, ar]) =>
        <div className="written-exam-surface" key={key}><strong>{result.counts[key]}</strong><span>{label(en, ar)}</span></div>)}
    </div>
    <ContextualIntelligenceStrip surface="written_result" limit={1} compact />
    <section className="written-exam-surface written-form">
      <h2>{label("Performance by question type", "الأداء حسب نوع السؤال")}</h2>
      {Object.entries(result.by_type).map(([kind, value]) => <div className="written-exam-breakdown" key={kind}><span>{label(...writtenKinds[kind])} · {value.count}</span><progress aria-label={label(...writtenKinds[kind])} max={10} value={value.average} /><strong dir="ltr">{value.average} / 10</strong></div>)}
    </section>
    <section className="written-exam-surface written-form">
      <h2>{label("Question breakdown", "تفاصيل التصحيح")}</h2>
      {result.questions.map((question, index) => <details className="written-exam-detail" key={index}>
        <summary><span dir="auto">{index + 1}. {question.prompt}</span> <strong dir="ltr">{question.score} / 10</strong></summary>
        <h3>{label("Your answer", "إجابتك")}</h3>
        <ol>{question.responses.map((answer, slot) => <li className="written-response" dir="auto" key={slot}>{answer || label("Unanswered", "لم تتم الإجابة")}</li>)}</ol>
        <h3>{label("Model answer", "الإجابة النموذجية")}</h3><p className="written-response" dir="auto">{question.reference_answer}</p>
        <ul className="written-exam-criteria">{question.criteria.map((row, criterion) => <li key={criterion}><span dir="auto">{row.concept}</span><strong>{row.verdict === "supported" ? label("Correct", "صحيح") : label("Missing / incorrect", "ناقص أو غير صحيح")} · {row.verdict === "supported" ? row.points : 0}/{row.points}</strong></li>)}</ul>
        {question.corrections.length > 0 && <><h3>{label("Accepted spelling corrections", "تصحيحات إملائية مقبولة")}</h3><ul>{question.corrections.map((fix, i) => <li key={i} dir="auto"><s>{fix.typed}</s> → {fix.correct}</li>)}</ul></>}
        {question.assessment.some((row) => row.feedback || row.contradictions.length) && <><h3>{label("AI feedback", "ملاحظات الذكاء الاصطناعي")}</h3><ul>{question.assessment.filter((row) => row.feedback || row.contradictions.length).map((row) => <li key={row.criterion} dir="auto">{row.feedback}{row.contradictions.map((quote) => <blockquote key={quote}>{quote}</blockquote>)}</li>)}</ul></>}
      </details>)}
    </section>
  </div>;
}
