import { Check, Clock3, FileCheck2, RotateCcw, Send } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { request } from "../../api/client.js";
import { generateIdempotencyKey } from "../../api/pagination.js";
import { useAsyncData } from "../../hooks/useAsyncData.js";
import { readWrittenDraft, writeWrittenDraft, writtenDraftKey } from "../../lib/writtenAnswerDraft.js";
import { useI18n } from "../I18nProvider.jsx";
import { EmptyState, ErrorPanel, LoadingPanel } from "../ui/index.jsx";
import { WrittenExamDirectory, WrittenExamSessionPage, WrittenExamSubject } from "./WrittenExam.jsx";
import { WrittenBlankFields } from "./WrittenExamFields.jsx";
import { CatalogTile } from "./CatalogTile.jsx";
import { DirectoryState } from "./QuestionDirectory.jsx";
import "./written-questions.css";

export const WRITTEN_KINDS = [
  { id: "complete", en: "Complete", ar: "أكمل", detailEn: "One or two blanks", detailAr: "فراغ واحد أو فراغان" },
  { id: "enumerate", en: "Enumerate", ar: "عدّد", detailEn: "Up to ten distinct points", detailAr: "حتى عشر نقاط مستقلة" },
  { id: "explain", en: "Explain / Mention", ar: "علّل / اذكر", detailEn: "Write freely", detailAr: "إجابة كتابية حرة" }
];

function useLabels() {
  const { locale } = useI18n();
  const ar = locale.startsWith("ar");
  return (english, arabic) => ar ? arabic : english;
}

export function WrittenTile() {
  const label = useLabels();
  return <CatalogTile title={label("Written Questions", "الأسئلة الكتابية")} meta={label("Sheet exams and practice", "امتحانات الشيتات والتدريب")} icon="file-question" kind="question" to="/questions/categories/written" />;
}

export function WrittenCategory({ user }) {
  const label = useLabels();
  const [params, setParams] = useSearchParams();
  const subject = params.get("subject");
  const planTask = params.get("plan_task");
  const session = params.get("session");
  const exam = params.get("exam");
  const sheet = params.get("sheet");
  const round = params.get("practice_round") || "";
  if (session) return <WrittenExamSessionPage key={`${user?.id}:${session}`} id={session} userId={user?.id} />;
  if (subject && exam) return <WrittenExamSubject key={`${subject}:${exam}`} subject={subject} userId={user?.id} planExam={exam} />;
  if (subject && (planTask || params.get("legacy"))) return <WrittenSubject key={planTask || `${subject}:${sheet || ""}:${round}`} subject={{ id: subject }} sheetId={sheet || ""} round={round} planTask={planTask || ""} user={user}
    onSelectSheet={(id) => setParams({ subject, legacy: "1", sheet: id })}
    onBack={() => setParams(planTask ? {} : { subject })} />;
  return <WrittenLanding key={subject || "directory"} user={user} subject={subject} sheet={sheet} round={round} label={label} />;
}

function WrittenLanding({ user, subject, sheet, round, label }) {
  const data = useAsyncData((signal) => request("/written-exams", { signal }), [user?.id]);
  if (data.loading) return <DirectoryState title={label("Written Questions", "الأسئلة الكتابية")} backTo="/questions" backLabel={label("Questions", "الأسئلة")}><LoadingPanel /></DirectoryState>;
  if (data.error) return <DirectoryState title={label("Written Questions", "الأسئلة الكتابية")} backTo="/questions" backLabel={label("Questions", "الأسئلة")}><ErrorPanel message={data.error} onRetry={data.reload} /></DirectoryState>;
  if (data.data?.enabled) return subject ? <WrittenExamSubject subject={subject} sheetId={sheet} userId={user?.id} /> : <WrittenExamDirectory subjects={data.data.results} />;
  return <WrittenDirectory user={user} subjectId={subject} sheetId={sheet} round={round} />;
}

function WrittenDirectory({ user, subjectId, sheetId, round }) {
  const label = useLabels();
  const [, setParams] = useSearchParams();
  const data = useAsyncData((signal) => request("/written-questions", { signal }), [user?.id]);
  const title = label("Written Questions", "الأسئلة الكتابية");
  const subjects = data.data?.results || [];
  if (subjectId) return <WrittenSubject key={`${subjectId}:${sheetId || ""}:${round}`} subject={{ id: subjectId }} sheetId={sheetId || ""} round={round} user={user}
    onSelectSheet={(id) => setParams({ subject: subjectId, sheet: id })}
    onBack={() => setParams(sheetId ? { subject: subjectId } : {})} />;
  return <DirectoryState title={title} backTo="/questions" backLabel={label("Questions", "الأسئلة")}>
    {data.loading ? <LoadingPanel /> : data.error ? <ErrorPanel message={data.error} onRetry={data.reload} /> : subjects.length ? <div className="written-grid">
      {subjects.map((item) => <button className="written-card" type="button" key={item.id} onClick={() => setParams({ subject: item.id })}><strong dir="auto">{item.title}</strong><span>{item.count} {label("questions", "سؤال")}</span></button>)}
    </div> : <EmptyState title={label("No written questions", "لا توجد أسئلة كتابية")} />}
  </DirectoryState>;
}

function WrittenSubject({ subject, sheetId = "", round = "", planTask = "", user, onBack, onSelectSheet }) {
  const label = useLabels();
  const path = `/written-questions/subjects/${encodeURIComponent(subject.id)}`;
  const [, setParams] = useSearchParams();
  const query = new URLSearchParams();
  if (planTask) query.set("plan_task", planTask);
  else {
    if (sheetId) query.set("sheet", sheetId);
    if (round) query.set("practice_round", round);
  }
  const search = query.size ? `?${query}` : "";
  const data = useAsyncData((signal) => request(path + search, { signal }), [path, search, user?.id]);
  const [index, setIndex] = useState(0);
  const [kind, setKind] = useState("");
  const questionRef = useRef(null);
  const navigateRef = useRef(false);
  const [confirmRepeat, setConfirmRepeat] = useState(false);
  const allRows = data.data?.results || [];
  const sheets = data.data?.sheets || [];
  const choosingSheet = !planTask && !sheetId && sheets.some((sheet) => sheet.id !== "general");
  const selectedTitle = sheetId && sheets.find((sheet) => sheet.id === sheetId)?.title;
  const rows = allRows.filter((row) => !kind || row.kind === kind);
  const current = rows[Math.min(index, Math.max(0, rows.length - 1))];
  const answered = rows.filter((row) => row.result).length;
  const totalAnswered = allRows.filter((row) => row.result).length;
  useLayoutEffect(() => {
    if (!navigateRef.current || !current || data.loading) return;
    navigateRef.current = false;
    questionRef.current?.focus({ preventScroll: true });
    questionRef.current?.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
  }, [current, data.loading]);
  function navigate(next) {
    navigateRef.current = true;
    setIndex(next);
  }
  function repeat() {
    setParams((previous) => {
      const next = new URLSearchParams(previous);
      next.set("practice_round", generateIdempotencyKey());
      return next;
    });
  }
  return <DirectoryState title={selectedTitle || (sheetId === "general" ? label("General practice", "تدريب عام") : data.data?.title) || subject.title || label("Written Questions", "الأسئلة الكتابية")} backTo="/questions" backLabel={label("Questions", "الأسئلة")}>
    <button type="button" className="btn btn-soft" onClick={onBack}>{sheetId ? label("Back to sheets", "العودة إلى الشيتات") : label("Back to subjects", "العودة إلى المواد")}</button>
    {data.loading ? <LoadingPanel /> : data.error ? <ErrorPanel message={data.error} onRetry={data.reload} /> : choosingSheet ? <div className="written-grid">
      {sheets.map((sheet) => <button className="written-card" type="button" key={sheet.id} onClick={() => onSelectSheet(sheet.id)}>
        <strong dir="auto">{sheet.title || label("General practice", "تدريب عام")}</strong>
        <span>{sheet.count} {label("questions", "سؤال")}</span>
      </button>)}
    </div> : !current ? <EmptyState title={label("No questions", "لا توجد أسئلة")} text={label("No published questions in this section.", "لا توجد أسئلة منشورة في هذا القسم.")} /> : <>
      {!planTask && <div className="written-type-filters" role="group" aria-label={label("Question type", "نوع السؤال")}>
        {[{ id: "", en: "All", ar: "الكل" }, ...WRITTEN_KINDS].map((type) => <button type="button" key={type.id} className={kind === type.id ? "btn btn-primary" : "btn btn-soft"} aria-pressed={kind === type.id}
          disabled={Boolean(type.id) && !allRows.some((row) => row.kind === type.id)} onClick={() => { if (kind !== type.id) { navigateRef.current = true; setKind(type.id); setIndex(0); } }}>{label(type.en, type.ar)}</button>)}
      </div>}
      <div className="written-progress written-practice-summary"><div><strong>{label("Your progress", "تقدمك")}</strong><span>{answered} / {rows.length} {label("answered", "تمت الإجابة")}</span></div><progress aria-label={label("Study progress", "تقدم الدراسة")} value={answered} max={rows.length} /></div>
      <div className="written-question-anchor" ref={questionRef} tabIndex={-1} aria-label={label("Current question", "السؤال الحالي")}>
        <div className="written-pagination written-question-nav"><button type="button" className="btn btn-soft" disabled={!index} onClick={() => navigate(index - 1)}>{label("Previous", "السابق")}</button><span>{Math.min(index + 1, rows.length)} / {rows.length}</span><button type="button" className="btn btn-primary" disabled={index + 1 >= rows.length} onClick={() => navigate(index + 1)}>{label("Next", "التالي")}</button></div>
        <WrittenAnswer key={user?.id + ":" + round + ":" + current.id} userId={user?.id} round={planTask ? "" : round} question={current} aiAvailable={data.data.ai_available} refreshing={data.refreshing} onRefresh={data.reload} />
        <div className="written-pagination written-question-nav"><button type="button" className="btn btn-soft" disabled={!index} onClick={() => navigate(index - 1)}>{label("Previous", "السابق")}</button><span>{Math.min(index + 1, rows.length)} / {rows.length}</span><button type="button" className="btn btn-primary" disabled={index + 1 >= rows.length} onClick={() => navigate(index + 1)}>{label("Next", "التالي")}</button></div>
      </div>
      {!planTask && totalAnswered > 0 && <section className="written-card written-repeat">
        <strong>{totalAnswered === allRows.length ? label("Practice completed", "اكتمل التدريب") : label("Practice again", "إعادة التدريب")}</strong>
        <p>{label("Start with blank answers. Previous grades remain saved.", "ابدأ بإجابات فارغة مع الاحتفاظ بدرجاتك السابقة.")}</p>
        {confirmRepeat ? <div className="written-pagination"><button type="button" className="btn btn-soft" onClick={() => setConfirmRepeat(false)}>{label("Cancel", "إلغاء")}</button><button type="button" className="btn btn-primary" onClick={repeat}>{label("Confirm new attempt", "تأكيد المحاولة الجديدة")}</button></div> : <button type="button" className="btn btn-soft" onClick={() => setConfirmRepeat(true)}><RotateCcw size={16} aria-hidden="true" /> {label("Start a new attempt", "بدء محاولة جديدة")}</button>}
      </section>}
    </>}
  </DirectoryState>;
}

function WrittenAnswer({ userId, round, question, aiAvailable, refreshing, onRefresh }) {
  const label = useLabels();
  const free = question.kind === "explain";
  const baseDraftKey = writtenDraftKey(userId, question);
  const draftKey = round ? `${baseDraftKey}:${round}` : baseDraftKey;
  const [responses, setResponses] = useState(() => readWrittenDraft(draftKey, question.response_slots, free ? 2400 : 600));
  const [draftSaved, setDraftSaved] = useState(() => responses.some((value) => value.length));
  const [allowAi, setAllowAi] = useState(false);
  const [saved, setSaved] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const resultRef = useRef(null);
  const result = question.result?.final ? question.result : saved || question.result;
  const submitted = Boolean(result);
  useEffect(() => {
    if (submitted) writeWrittenDraft(draftKey, []);
  }, [draftKey, submitted]);
  useEffect(() => {
    if (saved) resultRef.current?.focus({ preventScroll: true });
  }, [saved]);
  const length = responses.reduce((sum, value) => sum + value.length, 0);
  const valid = length <= 2400 && responses.some((value) => value.trim());
  const type = WRITTEN_KINDS.find((item) => item.id === question.kind);
  const resultTone = !result?.final ? "pending" : Number(result.score) === 10 ? "correct" : "graded";
  const ResultIcon = resultTone === "correct" ? Check : resultTone === "pending" ? Clock3 : FileCheck2;
  function change(index, value) {
    const next = responses.map((item, i) => i === index ? value : item);
    setResponses(next);
    setDraftSaved(writeWrittenDraft(draftKey, next));
  }
  async function submit(event) {
    event.preventDefault();
    if (busy || !valid) return;
    setBusy(true);
    setError("");
    try {
      const body = free ? { answer: responses[0], allow_ai: allowAi } : { responses, allow_ai: allowAi };
      const value = await request("/written-questions/" + question.id + "/answer", { method: "POST", body: round ? { ...body, practice_round: round } : body });
      writeWrittenDraft(draftKey, []);
      setSaved(value);
      onRefresh();
    } catch (failure) { setError(failure?.message || label("Submission failed", "تعذر إرسال الإجابة")); }
    finally { setBusy(false); }
  }
  return <article className="written-card written-player">
    <span className="written-type">{label(type?.en, type?.ar)}</span>
    {(result || question.kind !== "complete") && <h2 dir="auto">{question.prompt.replaceAll("___", "…")}</h2>}
    {result ? <>
      <div className={`written-score-panel${saved ? " written-score-reveal" : ""}`} data-tone={resultTone} role="status" ref={resultRef} tabIndex={-1}>
        <span className="written-score-icon" aria-hidden="true"><ResultIcon size={24} /></span>
        <p className="written-score"><bdi>{result.score} / 10</bdi>
          <small>{result.final ? label("Final score", "الدرجة النهائية") : label("Provisional · awaiting review", "درجة مبدئية · بانتظار المراجعة")}</small></p>
      </div>
      {free ? <p dir="auto" className="written-response">{result.answer}</p> : <ol className="written-result-list">{(result.responses || [result.answer]).map((value, index) => <li key={index} dir="auto">{value || label("Unanswered", "لم تتم الإجابة")}</li>)}</ol>}
      {Boolean(result.corrections?.length) && <div className="written-spelling"><strong>{label("Accepted with spelling corrections", "إجابتك مقبولة مع تصحيح الإملاء")}</strong>{result.corrections.map((item, index) => <p key={index} dir="auto"><s>{item.typed}</s> → <b>{item.correct}</b></p>)}</div>}
      {result.criteria.map((item, index) => <div className="written-criterion" key={index}><span dir="auto">{item.concept}<small>{item.verdict === "supported" ? label("Correct", "صحيح") : item.verdict === "missing" ? label("Missing / incorrect", "ناقص / خطأ") : label("Needs review", "يحتاج مراجعة")}</small></span><strong>{item.verdict === "supported" ? item.points : item.verdict === "missing" ? "0" : "?"} / {item.points}</strong></div>)}
      {result.final && <details><summary>{label("Model answer", "الإجابة النموذجية")}</summary><p dir="auto" className="written-response">{result.reference_answer}</p></details>}
      {!result.final && <button type="button" className="btn btn-soft" disabled={refreshing} onClick={onRefresh}>{label("Refresh grade", "تحديث الدرجة")}</button>}
    </> : <form onSubmit={submit} className="written-form" aria-busy={busy}>
      {question.kind === "complete" ? (
        <WrittenBlankFields question={question} responses={responses} onChange={change} maxLength={600} readOnly={busy} />
      ) : question.kind === "enumerate" ? (
        <div className="written-form">
          <p>{label("Write one different point in each field. Order does not matter.", "اكتب نقطة مختلفة في كل خانة. الترتيب غير مهم.")}</p>
          {responses.map((value, index) => <label className="written-point" key={index}>
            <span aria-hidden="true">{index + 1}</span>
            <textarea aria-label={label("Point", "النقطة") + " " + (index + 1)} dir="auto" rows={2} maxLength={600}
              value={value} readOnly={busy} onChange={event => change(index, event.target.value)} />
          </label>)}
        </div>
      ) : (
        <label className="field"><span>{label("Your answer", "إجابتك")}</span>
          <textarea dir="auto" rows={7} maxLength={2400} required value={responses[0]} readOnly={busy}
            onChange={event => change(0, event.target.value)} />
        </label>
      )}
      <div className="written-form-meta">
        <small role="status">{length > 0 && (draftSaved ? label("Draft saved in this tab", "المسودة محفوظة في هذا التبويب") : label("This tab could not save your draft.", "تعذّر حفظ المسودة في هذا التبويب."))}</small>
        <small><bdi>{length} / 2400</bdi></small>
      </div>
      {aiAvailable && <label className="check-row"><input type="checkbox" checked={allowAi} disabled={busy} onChange={(event) => setAllowAi(event.target.checked)} />{label("Allow Cloudflare AI to review unclear concepts in my answer", "أوافق على إرسال إجابتي إلى Cloudflare AI لتقييم المفاهيم غير الواضحة")}</label>}
      <p>{label("Clear minor spelling mistakes are accepted. Uncertain meanings may need review.", "تُقبل الأخطاء الإملائية البسيطة الواضحة، وقد تحتاج المعاني غير المؤكدة إلى مراجعة.")}</p>
      {error && <p role="alert">{error}</p>}
      <button type="submit" className="btn btn-primary written-submit" disabled={busy || !valid} aria-busy={busy}>
        {!busy && <Send size={17} aria-hidden="true" />}{busy ? label("Grading…", "جاري التصحيح…") : label("Submit answer", "إرسال الإجابة")}
      </button>
    </form>}
  </article>;
}
