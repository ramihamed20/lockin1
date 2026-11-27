import { useState } from "react";
import { request } from "../../api/client.js";
import { useAsyncData } from "../../hooks/useAsyncData.js";
import { useI18n } from "../I18nProvider.jsx";
import { EmptyState, ErrorPanel, LoadingPanel } from "../ui/index.jsx";
import { CatalogTile } from "./CatalogTile.jsx";
import { DirectoryState } from "./QuestionDirectory.jsx";
import "./written-questions.css";

function useLabels() {
  const { locale } = useI18n();
  const ar = locale.startsWith("ar");
  return (english, arabic) => ar ? arabic : english;
}

export function WrittenTile({ user }) {
  const label = useLabels();
  const data = useAsyncData((signal) => request("/written-questions", { signal }), [user?.id]);
  if (!data.data?.results?.length) return null;
  return <CatalogTile title={label("Written questions", "الأسئلة الكتابية")} meta={label("Write and get a score out of 10", "اكتب إجابتك واحصل على تقييم من 10")} icon="file-question" kind="question" to="/questions/categories/written" />;
}

export function WrittenCategory({ user }) {
  const label = useLabels();
  const [subject, setSubject] = useState(null);
  const data = useAsyncData((signal) => request("/written-questions", { signal }), [user?.id]);
  const title = label("Written questions", "الأسئلة الكتابية");
  if (subject) return <WrittenSubject key={subject.id} subject={subject} user={user} onBack={() => setSubject(null)} />;
  return <DirectoryState title={title} backTo="/questions" backLabel={label("Questions", "الأسئلة")}>
    {data.loading ? <LoadingPanel /> : data.error ? <ErrorPanel message={data.error} onRetry={data.reload} /> : data.data?.results?.length ? <div className="written-grid">{data.data.results.map((item) => <button className="written-card" type="button" key={item.id} onClick={() => setSubject(item)}><strong dir="auto">{item.title}</strong><span>{item.count} {label("questions", "سؤال")}</span></button>)}</div> : <EmptyState title={label("No written questions yet", "لا توجد أسئلة كتابية بعد")} />}
  </DirectoryState>;
}

function WrittenSubject({ subject, user, onBack }) {
  const label = useLabels();
  const data = useAsyncData((signal) => request("/written-questions/subjects/" + subject.id, { signal }), [subject.id, user?.id]);
  const [index, setIndex] = useState(0);
  const rows = data.data?.results || [];
  const current = rows[Math.min(index, Math.max(0, rows.length - 1))];
  return <DirectoryState title={subject.title} backTo="/questions" backLabel={label("Questions", "الأسئلة")}>
    <button type="button" className="btn btn-soft" onClick={onBack}>{label("All written subjects", "جميع مواد Written")}</button>
    {data.loading ? <LoadingPanel /> : data.error ? <ErrorPanel message={data.error} onRetry={data.reload} /> : !current ? <EmptyState title={label("No questions", "لا توجد أسئلة")} /> : <>
      <div className="written-pagination"><button type="button" className="btn btn-soft" disabled={!index} onClick={() => setIndex(index - 1)}>{label("Previous", "السابق")}</button><span>{Math.min(index + 1, rows.length)} / {rows.length}</span><button type="button" className="btn btn-soft" disabled={index + 1 >= rows.length} onClick={() => setIndex(index + 1)}>{label("Next", "التالي")}</button></div>
      <WrittenAnswer key={current.id} question={current} aiAvailable={data.data.ai_available} onRefresh={data.reload} />
    </>}
  </DirectoryState>;
}

function WrittenAnswer({ question, aiAvailable, onRefresh }) {
  const label = useLabels();
  const [answer, setAnswer] = useState("");
  const [allowAi, setAllowAi] = useState(false);
  const [saved, setSaved] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const result = question.result?.final ? question.result : saved || question.result;
  async function submit(event) {
    event.preventDefault();
    if (busy || !answer.trim()) return;
    setBusy(true);
    setError("");
    try {
      const value = await request("/written-questions/" + question.id + "/answer", { method: "POST", body: { answer, allow_ai: allowAi } });
      setSaved(value);
      onRefresh();
    } catch (failure) { setError(failure?.message || label("Submission failed", "تعذر إرسال الإجابة")); }
    finally { setBusy(false); }
  }
  return <article className="written-card written-player">
    <h2 dir="auto">{question.prompt}</h2>
    {result ? <>
      <p className="written-score">{result.score} / 10 <small>{result.final ? label("Final score", "الدرجة النهائية") : label("Provisional · awaiting review", "درجة مبدئية · بانتظار المراجعة")}</small></p>
      <p dir="auto" className="written-response">{result.answer}</p>
      {result.criteria.map((item, index) => <div className="written-criterion" key={index}><span dir="auto">{item.concept}</span><strong>{item.verdict === "supported" ? item.points : item.verdict === "missing" ? "0" : "?"} / {item.points}</strong></div>)}
      {result.final && <details><summary>{label("Model answer", "الإجابة النموذجية")}</summary><p dir="auto" className="written-response">{result.reference_answer}</p></details>}
      {!result.final && <button type="button" className="btn btn-soft" onClick={() => { setSaved(null); onRefresh(); }}>{label("Refresh grade", "تحديث الدرجة")}</button>}
    </> : <form onSubmit={submit} className="written-form">
      <label className="field"><span>{label("Your answer", "إجابتك")}</span><textarea dir="auto" rows={7} maxLength={2400} required value={answer} onChange={(event) => setAnswer(event.target.value)} /></label>
      <small>{answer.length} / 2400</small>
      {aiAvailable && <label className="check-row"><input type="checkbox" checked={allowAi} onChange={(event) => setAllowAi(event.target.checked)} />{label("Allow Cloudflare AI to review unclear concepts in my answer", "أوافق على إرسال إجابتي إلى Cloudflare AI لتقييم المفاهيم غير الواضحة")}</label>}
      <p>{label("Your answer is saved once. Unclear criteria may require review.", "تُحفظ الإجابة مرة واحدة، وقد تحتاج بعض المعايير إلى مراجعة.")}</p>
      {error && <p role="alert">{error}</p>}
      <button type="submit" className="btn btn-primary" disabled={busy || !answer.trim()}>{busy ? label("Grading…", "جاري التصحيح…") : label("Submit answer", "إرسال الإجابة")}</button>
    </form>}
  </article>;
}
