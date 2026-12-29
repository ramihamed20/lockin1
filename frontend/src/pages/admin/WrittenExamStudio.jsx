import { useEffect, useState } from "react";
import { request } from "../../api/client.js";
import { useAsyncData } from "../../hooks/useAsyncData.js";
import { ExamAnswerFields, stages, useWrittenLabels, writtenKinds } from "../../components/learning/WrittenExamFields.jsx";
import { ErrorPanel, LoadingPanel } from "../../components/ui/index.jsx";
import { buildWrittenExamPrompt } from "../../lib/writtenExamPrompt.js";
import "../../components/learning/written-exam.css";
import "../../components/learning/written-questions.css";

const base = "/operations/admin/written";
const types = Object.keys(writtenKinds);

function Loading({ data }) {
  return data.error ? <ErrorPanel message={data.error} onRetry={data.reload} /> : <LoadingPanel />;
}

export function WrittenExamSubjects({ onSelect }) {
  const label = useWrittenLabels();
  const data = useAsyncData((signal) => request(`${base}/exam-subjects`, { signal }), []);
  const [university, setUniversity] = useState("");
  const [year, setYear] = useState("");
  if (data.loading || data.error) return <Loading data={data} />;
  const rows = data.data.results;
  const universities = [...new Set(rows.map((row) => row.university))];
  const byUniversity = rows.filter((row) => !university || row.university === university);
  const years = [...new Set(byUniversity.map((row) => row.year))];
  return <section className="written-form">
    <h2>{label("Written exams by university and year", "الامتحانات الكتابية حسب الجامعة والسنة")}</h2>
    <div className="written-exam-points">
      <label className="field"><span>{label("University", "الجامعة")}</span><select value={university} onChange={(event) => { setUniversity(event.target.value); setYear(""); }}><option value="">{label("All universities", "جميع الجامعات")}</option>{universities.map((value) => <option key={value}>{value}</option>)}</select></label>
      <label className="field"><span>{label("Year", "السنة")}</span><select value={year} onChange={(event) => setYear(event.target.value)}><option value="">{label("All years", "جميع السنوات")}</option>{years.map((value) => <option key={value}>{value}</option>)}</select></label>
    </div>
    <div className="written-grid">{byUniversity.filter((row) => !year || row.year === year).map((row) => <button className="written-card" type="button" key={row.id} onClick={() => onSelect(row.id)}><strong dir="auto">{row.title}</strong><span dir="auto">{row.university} · {row.year}</span></button>)}</div>
  </section>;
}

export function WrittenExamStudio({ subjectId, canManage, onBack, onLegacy }) {
  const label = useWrittenLabels();
  const subjectUrl = `${base}/subjects/${subjectId}`;
  const data = useAsyncData((signal) => request(`${subjectUrl}/exam-sheets`, { signal }), [subjectId]);
  const [sheetId, setSheetId] = useState("");
  const [examId, setExamId] = useState("");
  const [selected, setSelected] = useState([]);
  const [state, setState] = useState({ busy: false, message: "", error: "" });
  if (data.loading || data.error) return <Loading data={data} />;
  const sheet = data.data.results.find((row) => row.id === sheetId);
  const allExams = data.data.results.flatMap((row) => row.exams);
  const opened = examId && allExams.find((row) => row.id === examId);

  async function publish(value) {
    setState({ busy: true, message: "", error: "" });
    try {
      await request(`${subjectUrl}/exam-publication`, { method: "POST", body: {
        publish: value, exams: allExams.filter((exam) => selected.includes(exam.id)).map(({ id, revision }) => ({ id, revision })),
      } });
      setSelected([]);
      setState({ busy: false, message: value ? label("Exams published", "تم النشر") : label("Exams unpublished", "تم إلغاء النشر"), error: "" });
      data.reload();
    } catch (problem) { setState({ busy: false, message: "", error: problem.message }); }
  }

  return <section className="admin-content-section written-form">
    <div className="written-exam-toolbar"><button className="btn btn-soft" type="button" onClick={onBack}>{label("Back to subjects", "العودة إلى المواد")}</button><button className="btn btn-soft" type="button" onClick={onLegacy}>{label("Previous written bank", "بنك الأسئلة الكتابية السابق")}</button></div>
    <h2 dir="auto">{data.data.title}</h2>
    <label className="field"><span>{label("Sheet", "الشيت")}</span><select value={sheetId} onChange={(event) => { setSheetId(event.target.value); setExamId(""); }}><option value="">{label("Choose a sheet", "اختر الشيت")}</option>{data.data.results.map((row) => <option key={row.id} value={row.id}>{row.title} ({row.exams.length})</option>)}</select></label>
    {sheet && <>
      <div className="written-exam-toolbar"><h3>{label("Written exams", "الامتحانات الكتابية")}</h3>{canManage && <button type="button" className="btn btn-primary" onClick={() => setExamId("new")}>{label("New draft", "مسودة جديدة")}</button>}</div>
      {sheet.exams.map((exam) => <div className="written-exam-surface written-exam-toolbar" key={exam.id}>
        {canManage && <input type="checkbox" aria-label={`${label("Select", "حدد")} ${exam.title}`} checked={selected.includes(exam.id)} onChange={() => setSelected(selected.includes(exam.id) ? selected.filter((id) => id !== exam.id) : [...selected, exam.id])} />}
        <strong dir="auto">{exam.title}</strong><span>{exam.published ? label("Published", "منشور") : label("Draft", "مسودة")} · {exam.question_count} · /{exam.total}</span>
        <button type="button" className="btn btn-soft" onClick={() => setExamId(exam.id)}>{label("Open exam", "فتح الامتحان")}</button>
      </div>)}
      {examId === "new" && <>
        <ExamEditor key={`new:${sheet.id}`} sheet={sheet} canManage createUrl={`${subjectUrl}/sheets/${sheet.id}/exams`} onSaved={(exam) => { setExamId(exam.id); data.reload(); }} />
        <ExamImport key={`import:${sheet.id}`} subject={data.data.title} sheet={sheet} url={`${subjectUrl}/sheets/${sheet.id}/exams`} onSaved={(exam) => { setExamId(exam.id); data.reload(); }} />
      </>}
      {opened && <ExamWorkspace key={`${opened.id}:${opened.revision}`} examId={opened.id} canManage={canManage} onSaved={data.reload} />}
    </>}
    {selected.length > 0 && <div className="written-exam-surface written-exam-toolbar"><span>{selected.length} {label("selected across sheets", "محددة عبر الشيتات")}</span><button className="btn btn-primary" type="button" disabled={state.busy} onClick={() => publish(true)}>{label("Publish selected", "نشر المحددة")}</button><button className="btn btn-soft" type="button" disabled={state.busy} onClick={() => publish(false)}>{label("Unpublish selected", "إلغاء نشر المحددة")}</button></div>}
    {state.message && <p role="status">{state.message}</p>}{state.error && <p role="alert">{state.error}</p>}
  </section>;
}

function makeRubric(size, previous = []) {
  return Array.from({ length: size }, (_, index) => ({ concept: previous[index]?.concept ?? "",
    phrases: previous[index]?.phrases ?? [], points: (Math.floor(100 / size) + (index < 100 % size ? 1 : 0)) / 10 }));
}

const newQuestion = () => ({ prompt: "", kind: "discuss", response_slots: 1, ordered: false, reference_answer: "", source_quote: "", rubric: makeRubric(1) });

function ExamEditor({ initial = null, sheet = null, createUrl = "", canManage, onSaved }) {
  const label = useWrittenLabels();
  const [title, setTitle] = useState(initial?.title ?? sheet?.title ?? "");
  const [total, setTotal] = useState(initial?.total ?? 10);
  const [rows, setRows] = useState(initial?.questions ?? [newQuestion()]);
  const [reviewed, setReviewed] = useState(initial?.source_reviewed ?? false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const editable = canManage && !initial?.published;
  const counts = Object.fromEntries(types.map((kind) => [kind, rows.filter((row) => row.kind === kind).length]));
  function edit(index, change) { setRows(rows.map((row, i) => i === index ? { ...row, ...change } : row)); setReviewed(false); }
  function move(index, direction) {
    const copy = [...rows];
    [copy[index], copy[index + direction]] = [copy[index + direction], copy[index]];
    setRows(copy);
  }
  async function save(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const body = { title, total, questions: rows.map((row) => ({ ...row, rubric: row.rubric.map((criterion) => ({ ...criterion, phrases: criterion.phrases.map((value) => value.trim()).filter(Boolean) })) })), source_reviewed: reviewed };
      if (initial) body.revision = initial.revision;
      const exam = await request(initial ? `${base}/exams/${initial.id}` : createUrl, { method: initial ? "PUT" : "POST", body });
      onSaved(exam);
    } catch (problem) { setError(problem.message); }
    finally { setBusy(false); }
  }
  return <form className="written-exam-surface written-form" onSubmit={save}>
    <h3>{initial?.published ? label("Published exam", "امتحان منشور") : label("Exam draft", "مسودة الامتحان")}</h3>
    <fieldset disabled={!editable || busy} className="written-form">
      <div className="written-exam-points"><label className="field"><span>{label("Exam title", "عنوان الامتحان")}</span><input required maxLength={180} dir="auto" value={title} onChange={(event) => setTitle(event.target.value)} /></label><label className="field"><span>{label("Exam total", "المجموع")}</span><select value={total} onChange={(event) => setTotal(Number(event.target.value))}><option value={10}>10</option><option value={20}>20</option></select></label></div>
      <p>{types.map((kind) => `${label(...writtenKinds[kind])} ${counts[kind]}`).join(" · ")}</p>
      {rows.map((row, index) => <details className="written-exam-detail" key={index} open={rows.length === 1 ? true : undefined}>
        <summary>{index + 1}. {label(...writtenKinds[row.kind])} <bdi>{row.prompt}</bdi></summary>
        <div className="written-form">
          <div className="written-exam-toolbar"><button className="btn btn-soft" type="button" disabled={index === 0} onClick={() => move(index, -1)}>{label("Move up", "تقديم السؤال")}</button><button className="btn btn-soft" type="button" disabled={index + 1 === rows.length} onClick={() => move(index, 1)}>{label("Move down", "تأخير السؤال")}</button><button className="btn btn-soft" type="button" disabled={rows.length === 1} onClick={() => { setRows(rows.filter((_, at) => at !== index)); setReviewed(false); }}>{label("Remove question", "حذف السؤال")}</button></div>
          <div className="written-exam-points">
            <label className="field"><span>{label("Type", "النوع")}</span><select value={row.kind} onChange={(event) => edit(index, { kind: event.target.value, response_slots: 1, ordered: false, rubric: makeRubric(1, row.rubric) })}>{types.map((kind) => <option value={kind} key={kind}>{label(...writtenKinds[kind])}</option>)}</select></label>
            <label className="field"><span>{row.kind === "discuss" ? label("Concepts", "المفاهيم") : label("Answer fields", "خانات الإجابة")}</span><select value={row.rubric.length} onChange={(event) => { const size = Number(event.target.value); edit(index, { response_slots: row.kind === "discuss" ? 1 : size, rubric: makeRubric(size, row.rubric) }); }}>{Array.from({ length: row.kind === "discuss" ? 12 : 10 }, (_, n) => <option key={n}>{n + 1}</option>)}</select></label>
          </div>
          {row.kind === "mention" && <label><input type="checkbox" checked={row.ordered} onChange={(event) => edit(index, { ordered: event.target.checked })} /> {label("Require this order", "اشترط الترتيب")}</label>}
          <label className="field"><span>{label("Question", "السؤال")}</span><textarea maxLength={1200} rows={2} dir="auto" value={row.prompt} onChange={(event) => edit(index, { prompt: event.target.value })} /></label>
          {row.kind === "complete" && <small>{label("Enter ___ wherever a blank should appear.", "اكتب ___ في موضع كل فراغ.")}</small>}
          <label className="field"><span>{label("Model answer", "الإجابة النموذجية")}</span><textarea maxLength={2000} rows={2} dir="auto" value={row.reference_answer} onChange={(event) => edit(index, { reference_answer: event.target.value })} /></label>
          <label className="field"><span>{label("Source excerpt", "مقتطف المصدر")}</span><textarea maxLength={1600} rows={2} dir="auto" value={row.source_quote} onChange={(event) => edit(index, { source_quote: event.target.value })} /></label>
          <h4>{label("Rubric", "معايير التصحيح")} · {Math.round(row.rubric.reduce((sum, item) => sum + Number(item.points), 0) * 10) / 10} / 10</h4>
          {row.rubric.map((criterion, criterionIndex) => {
            function change(field, value) { edit(index, { rubric: row.rubric.map((item, i) => i === criterionIndex ? { ...item, [field]: value } : item) }); }
            return <div className="written-exam-points" key={criterionIndex}>
              <label className="field"><span>{label("Concept", "المفهوم")} {criterionIndex + 1}</span><input maxLength={180} dir="auto" value={criterion.concept} onChange={(event) => change("concept", event.target.value)} /></label>
              <label className="field"><span>{label("Points", "الدرجة")}</span><input type="number" step={0.1} min={0.1} max={10} value={criterion.points} onChange={(event) => change("points", event.target.value)} /></label>
              <label className="field"><span>{label("Accepted phrases, separated by |", "العبارات المقبولة، افصل بينها بـ |")}</span><input dir="auto" value={criterion.phrases.join("|")} onChange={(event) => change("phrases", event.target.value.split("|"))} /></label>
            </div>;
          })}
        </div>
      </details>)}
      {editable && <><button className="btn btn-soft" type="button" disabled={rows.length >= 50} onClick={() => { setRows([...rows, newQuestion()]); setReviewed(false); }}>{label("Add question", "إضافة سؤال")}</button><label><input type="checkbox" checked={reviewed} onChange={(event) => setReviewed(event.target.checked)} /> {label("I checked each question, answer, and rubric against the sheet.", "راجعت كل سؤال وإجابة ومعيار تصحيح على الشيت.")}</label><button className="btn btn-primary" type="submit">{label("Save draft", "حفظ المسودة")}</button></>}
    </fieldset>
    {error && <p role="alert">{error}</p>}
  </form>;
}

function ExamImport({ subject, sheet, url, onSaved }) {
  const label = useWrittenLabels();
  const [title, setTitle] = useState(sheet.title);
  const [total, setTotal] = useState(10);
  const [counts, setCounts] = useState({ mention: 3, discuss: 2, complete: 3 });
  const [source, setSource] = useState("");
  const [raw, setRaw] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const count = Object.values(counts).reduce((sum, value) => sum + value, 0);
  const prompt = count > 0 && count <= 50 ? buildWrittenExamPrompt({ subject, sheet: sheet.title, title, counts, total }) : "";
  async function importDraft(event) {
    event.preventDefault();
    setBusy(true); setError("");
    try {
      const json = JSON.parse(raw);
      const exam = await request(url, { method: "POST", body: { ...json, source_text: source } });
      onSaved(exam);
    } catch (problem) { setError(problem.message); }
    finally { setBusy(false); }
  }
  return <details className="written-exam-surface written-exam-detail"><summary>{label("Written Question Prompt and JSON import", "مولّد الأسئلة الكتابية واستيراد JSON")}</summary>
    <form className="written-form" onSubmit={importDraft}>
      <div className="written-exam-points"><label className="field"><span>{label("Exam title", "عنوان الامتحان")}</span><input maxLength={180} dir="auto" value={title} onChange={(event) => setTitle(event.target.value)} /></label><label className="field"><span>{label("Exam total", "المجموع")}</span><select value={total} onChange={(event) => setTotal(Number(event.target.value))}><option>10</option><option>20</option></select></label></div>
      <div className="written-exam-points">{types.map((kind) => <label className="field" key={kind}><span>{label(...writtenKinds[kind])}</span><input type="number" min={0} max={50} value={counts[kind]} onChange={(event) => { setCounts({ ...counts, [kind]: Number(event.target.value) }); setCopied(false); }} /></label>)}</div>
      <label className="field"><span>{label("Generation prompt", "نص التوليد")}</span><textarea rows={6} readOnly value={prompt} /></label>
      <button type="button" className="btn btn-soft" disabled={!prompt} onClick={async () => { try { await navigator.clipboard.writeText(prompt); setCopied(true); } catch (problem) { setError(problem.message); } }}>{copied ? label("Copied", "تم النسخ") : label("Copy prompt", "نسخ نص التوليد")}</button>
      <label className="field"><span>{label("Sheet text used for the generated questions", "نص الشيت المستخدم لتوليد الأسئلة")}</span><textarea required maxLength={80000} rows={4} dir="auto" value={source} onChange={(event) => setSource(event.target.value)} /></label>
      <label className="field"><span>{label("Generated JSON", "ملف JSON المولّد")}</span><textarea required rows={5} dir="ltr" value={raw} onChange={(event) => setRaw(event.target.value)} /></label>
      <button className="btn btn-primary" type="submit" disabled={busy}>{label("Validate and import draft", "تحقق واستورد المسودة")}</button>
      {error && <p role="alert">{error}</p>}
    </form>
  </details>;
}

function ExamWorkspace({ examId, canManage, onSaved }) {
  const data = useAsyncData((signal) => request(`${base}/exams/${examId}`, { signal }), [examId]);
  if (data.loading || data.error) return <Loading data={data} />;
  return <><ExamEditor key={data.data.revision} initial={data.data} canManage={canManage} onSaved={() => { data.reload(); onSaved(); }} />
    {canManage && <GradePreview exam={data.data} />}<ExamAttempts examId={examId} canManage={canManage} />
  </>;
}

function GradePreview({ exam }) {
  const label = useWrittenLabels();
  const [position, setPosition] = useState(0);
  const [responses, setResponses] = useState({});
  const [grade, setGrade] = useState(null);
  const [preview, setPreview] = useState(null);
  const [aiKey, setAiKey] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const question = exam.questions[position];
  const current = responses[position] ?? Array(question.response_slots).fill("");
  const path = `${base}/exams/${exam.id}/preview`;
  const pending = preview && ["submitted", "queued", "analyzing", "grading"].includes(preview.status) ? preview.id : "";
  useEffect(() => {
    if (!pending) return undefined;
    const controller = new AbortController();
    let timer;
    async function poll() {
      try {
        const next = await request(`${path}/${pending}`, { signal: controller.signal });
        if (controller.signal.aborted) return;
        setPreview(next);
        if (next.results.length) setGrade(next.results);
        setError("");
      } catch (problem) {
        if (controller.signal.aborted) return;
        setError(problem.message);
      }
      timer = setTimeout(poll, 2500);
    }
    timer = setTimeout(poll, 1500);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [path, pending]);
  async function test(useAi) {
    setGrade(null); setPreview(null); setError(""); setBusy(true);
    const key = useAi ? aiKey || window.crypto.randomUUID() : "";
    if (useAi) setAiKey(key);
    try {
      const body = { revision: exam.revision, responses };
      if (key) body.ai_key = key;
      const next = await request(path, { method: "POST", body, allowOfflineQueue: false });
      if (key) setPreview(next);
      if (next.results.length) setGrade(next.results);
    } catch (problem) { setError(problem.message); }
    finally { setBusy(false); }
  }
  return <details className="written-exam-surface written-exam-detail"><summary>{label("Student preview and local grading test", "معاينة تجربة الطالب وتجربة التصحيح المحلي")}</summary><div className="written-form">
    <label className="field"><span>{label("Preview question", "معاينة سؤال")}</span><select value={position} onChange={(event) => setPosition(Number(event.target.value))}>{exam.questions.map((item, index) => <option value={index} key={index}>{index + 1}. {item.prompt}</option>)}</select></label>
    <ExamAnswerFields question={question} responses={current} disabled={busy || Boolean(pending)} onChange={(slot, value) => { setResponses({ ...responses, [position]: current.map((entry, index) => index === slot ? value : entry) }); setGrade(null); setPreview(null); setAiKey(""); }} />
    <div className="written-exam-toolbar"><button className="btn btn-soft" type="button" disabled={busy || Boolean(pending)} onClick={() => test(false)}>{label("Test grading", "جرّب التصحيح")}</button><button className="btn btn-soft" type="button" disabled={busy || Boolean(pending)} onClick={() => test(true)}>{label("Send sample to Workers AI", "أرسل العينة إلى Workers AI")}</button></div>
    <small>{label("Use synthetic answers without personal information for an AI preview.", "استخدم إجابات اصطناعية خالية من المعلومات الشخصية عند تجربة AI.")}</small>
    {preview && <p role="status">{label(...stages[preview.status])}{preview.failure && <> · <code>{preview.failure}</code></>}</p>}
    {grade?.[position] && <ul>{question.rubric.map((row, index) => <li key={index} dir="auto">{row.concept} · {grade[position].verdicts[index] === "supported" ? label("Correct", "صحيح") : grade[position].verdicts[index] === "missing" ? label("Missing or incorrect", "ناقص أو خاطئ") : label("Needs semantic review", "يحتاج مراجعة المعنى")}{grade[position].assessment?.find((item) => item.criterion === index)?.feedback && <p>{grade[position].assessment.find((item) => item.criterion === index).feedback}</p>}</li>)}</ul>}
    {error && <p role="alert">{error}</p>}
  </div></details>;
}

function ExamAttempts({ examId, canManage }) {
  const label = useWrittenLabels();
  const [page, setPage] = useState(1);
  const [state, setState] = useState("");
  const [attempt, setAttempt] = useState("");
  const data = useAsyncData((signal) => request(`${base}/exams/${examId}/attempts?${new URLSearchParams({ page: String(page), state })}`, { signal }), [examId, page, state]);
  return <details className="written-exam-surface written-exam-detail"><summary>{label("Attempts and results", "المحاولات والنتائج")}</summary>
    <div className="written-form"><label className="field"><span>{label("Status", "الحالة")}</span><select value={state} onChange={(event) => { setPage(1); setState(event.target.value); }}><option value="">{label("All submitted attempts", "جميع المحاولات المسلّمة")}</option>{Object.entries(stages).filter(([key]) => key !== "in_progress").map(([key, title]) => <option key={key} value={key}>{label(...title)}</option>)}</select></label>
      {data.loading || data.error ? <Loading data={data} /> : <><ul>{data.data.results.map((row) => <li key={row.id}><button type="button" className="btn btn-soft" onClick={() => setAttempt(row.id)}>{new Date(row.created_at).toLocaleString()} · {label(...stages[row.status])} {row.score === null ? "" : `· ${row.score}/${row.total}`}</button></li>)}</ul>
        {!data.data.results.length && <p>{label("No attempts to show", "لا توجد محاولات")}</p>}
        {data.data.pages > 1 && <div className="written-exam-toolbar"><button className="btn btn-soft" type="button" disabled={page <= 1} onClick={() => setPage(page - 1)}>{label("Previous page", "الصفحة السابقة")}</button><span>{page} / {data.data.pages}</span><button className="btn btn-soft" type="button" disabled={page >= data.data.pages} onClick={() => setPage(page + 1)}>{label("Next page", "الصفحة التالية")}</button></div>}
      </>}
      {attempt && <AttemptReview key={attempt} id={attempt} canManage={canManage} onSaved={data.reload} />}
    </div>
  </details>;
}

function AttemptReview({ id, canManage, onSaved }) {
  const data = useAsyncData((signal) => request(`${base}/exam-attempts/${id}`, { signal }), [id]);
  return data.loading || data.error ? <Loading data={data} /> : <ReviewForm key={data.data.revision} attempt={data.data} canManage={canManage} onSaved={() => { data.reload(); onSaved(); }} />;
}

function ReviewForm({ attempt, canManage, onSaved }) {
  const label = useWrittenLabels();
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [verdicts, setVerdicts] = useState(() => attempt.questions.map((question, index) => question.rubric.map((_, i) => {
    const value = attempt.grades[index]?.verdicts[i];
    return value === "uncertain" ? "" : value || "";
  })));
  const editable = canManage && ["completed", "failed", "pending_review"].includes(attempt.status);
  async function save(event) {
    event.preventDefault();
    setBusy(true); setError("");
    try {
      await request(`${base}/exam-attempts/${attempt.id}`, { method: "POST", body: { revision: attempt.revision, reason, verdicts } });
      onSaved();
    } catch (problem) { setError(problem.message); }
    finally { setBusy(false); }
  }
  return <form className="written-form" onSubmit={save}>
    {attempt.failure && <p>{label("Grading issue", "مشكلة التصحيح")} <code>{attempt.failure}</code></p>}
    {attempt.questions.map((question, index) => <details className="written-exam-detail" key={index}><summary dir="auto">{index + 1}. {question.prompt}</summary>
      <p className="written-response" dir="auto">{label("Student answer", "إجابة الطالب")} · {attempt.responses[index]?.join("\n") || label("Unanswered", "بلا إجابة")}</p><p dir="auto">{label("Model answer", "الإجابة النموذجية")} · {question.reference_answer}</p>
      {question.rubric.map((row, i) => <label className="field" key={i}><span dir="auto">{row.concept} · {row.points}</span><select disabled={!editable || busy} required value={verdicts[index][i]} onChange={(event) => setVerdicts(verdicts.map((group, at) => at === index ? group.map((value, criterion) => criterion === i ? event.target.value : value) : group))}><option value="">{label("Review needed", "يحتاج مراجعة")}</option><option value="supported">{label("Correct", "صحيح")}</option><option value="missing">{label("Missing or incorrect", "ناقص أو خاطئ")}</option></select></label>)}
    </details>)}
    {editable && <><label className="field"><span>{label("Reason for audit log", "السبب لسجل التدقيق")}</span><input maxLength={500} required value={reason} onChange={(event) => setReason(event.target.value)} /></label><button className="btn btn-primary" type="submit" disabled={busy || verdicts.some((row) => row.includes(""))}>{label("Save reviewed grade", "حفظ الدرجة بعد المراجعة")}</button></>}
    {error && <p role="alert">{error}</p>}
  </form>;
}

export function WrittenExamSettings({ canManage, onBack }) {
  const label = useWrittenLabels();
  const data = useAsyncData((signal) => request(`${base}/exam-settings`, { signal }), []);
  return <section className="written-form"><button className="btn btn-soft" type="button" onClick={onBack}>{label("Back to written exams", "العودة إلى الامتحانات الكتابية")}</button>
    {data.loading || data.error ? <Loading data={data} /> : <SettingsForm initial={data.data} canManage={canManage} />}
  </section>;
}

function SettingsForm({ initial, canManage }) {
  const label = useWrittenLabels();
  const [config, setConfig] = useState(initial);
  const [enabled, setEnabled] = useState(initial.enabled);
  const [ai, setAi] = useState(initial.ai_enabled);
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function save(event) {
    event.preventDefault(); setBusy(true); setError("");
    try { setConfig(await request(`${base}/exam-settings`, { method: "PUT", body: { enabled, ai_enabled: ai, reason } })); setReason(""); }
    catch (problem) { setError(problem.message); }
    finally { setBusy(false); }
  }
  return <><form className="written-exam-surface written-form" onSubmit={save}><h2>{label("Written exams settings", "إعدادات الامتحانات الكتابية")}</h2>
    <fieldset disabled={!canManage || busy} className="written-form"><label><input type="checkbox" checked={enabled} onChange={(event) => setEnabled(event.target.checked)} /> {label("Enable written exams", "تفعيل الامتحانات الكتابية")}</label>
      <label><input type="checkbox" checked={ai} onChange={(event) => setAi(event.target.checked)} /> {label("Allow external AI grading", "السماح بالتصحيح الخارجي بالذكاء الاصطناعي")}</label>
      {canManage && <><label className="field"><span>{label("Reason for change", "سبب التعديل")}</span><input required maxLength={500} value={reason} onChange={(event) => setReason(event.target.value)} /></label><button type="submit" className="btn btn-primary">{label("Save settings", "حفظ الإعدادات")}</button></>}
    </fieldset>
    <p role="status">{label("Effective exam flag", "حالة الامتحانات الفعلية")} · {config.enabled && config.environment_enabled ? label("On", "مفعّلة") : label("Off", "متوقفة")} · AI {config.ai_available ? label("ready", "جاهز") : config.ai_enabled && config.ai_environment_enabled ? label("credentials missing", "بيانات الاعتماد ناقصة") : label("Off", "متوقف")}</p>
    {config.budget_today && <p className="written-exam-muted">{label("Today budget", "حصة اليوم")} ({config.budget_today.day}) · <bdi dir="ltr">{config.budget_today.reserved_calls} / {config.budget_today.site_daily_limit}</bdi> {label("calls", "طلبات")} · <bdi dir="ltr">{config.budget_today.reserved_neurons} / {config.budget_today.daily_neuron_limit}</bdi> {label("neurons", "Neurons")}{config.budget_today.provider_exhausted ? ` · ${label("Provider daily cap reached", "بلغ الحد اليومي للمزود")}` : ""}</p>}
    {error && <p role="alert">{error}</p>}
  </form><section className="written-exam-surface written-form"><h3>{label("AI usage · last 7 days", "استهلاك الذكاء الاصطناعي خلال آخر 7 أيام")}</h3>
    {config.usage_7d.length ? <ul>{config.usage_7d.map((row) => <li key={`${row.model}:${row.state}`} dir="auto">{row.model} · {row.state} · {row.calls} {label("calls", "طلبات")} · {row.measured_calls} {label("with token counts", "بقياس رموز")} · {row.input_tokens ?? "—"} / {row.output_tokens ?? "—"} {label("input/output tokens", "رموز الإدخال/الإخراج")}{row.reserved_neurons ? ` · ${row.reserved_neurons} reserved neurons` : ""}{row.provider_neurons ? ` · ${row.provider_neurons} provider neurons` : ""}{row.estimated_usd && <> · ≈ USD {row.estimated_usd}</>}</li>)}</ul> : <p>{label("No recorded usage", "لا يوجد استهلاك مسجّل")}</p>}
  </section></>;
}
