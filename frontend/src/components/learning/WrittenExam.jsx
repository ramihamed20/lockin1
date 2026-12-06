import { ArrowUpRight, BookOpen, FileText } from "lucide-react";
import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { request } from "../../api/client.js";
import { useAsyncData } from "../../hooks/useAsyncData.js";
import { EmptyState, ErrorPanel, LoadingPanel } from "../ui/index.jsx";
import { DirectoryState } from "./QuestionDirectory.jsx";
import { CatalogTile } from "./CatalogTile.jsx";
import { useI18n } from "../I18nProvider.jsx";
import { stages, useWrittenLabels } from "./WrittenExamFields.jsx";
import { WrittenExamPlayer } from "./WrittenExamPlayer.jsx";
import { WrittenExamAnalysis, WrittenExamResult } from "./WrittenExamResult.jsx";
import "./written-exam.css";

const route = "/questions/categories/written";

function writtenLink(values) {
  return `${route}?${new URLSearchParams(values)}`;
}

function State({ data, children }) {
  if (data.loading) return <LoadingPanel />;
  if (data.error) return <ErrorPanel message={data.error} onRetry={data.reload} />;
  return children;
}

export function WrittenExamDirectory({ subjects }) {
  const label = useWrittenLabels();
  const hasQuestions = subject => subject.questions > 0 || subject.has_legacy;
  const sorted = [...subjects].sort((left, right) => Number(hasQuestions(right)) - Number(hasQuestions(left)));
  return <DirectoryState title={label("Written Questions", "الأسئلة الكتابية")} backTo="/questions" backLabel={label("Questions", "الأسئلة")}>
    {sorted.length ? <div className="written-grid">{sorted.map((subject) => {
      const practiceOnly = subject.has_legacy && !subject.sheets;
      const destination = practiceOnly ? { subject: subject.id, legacy: "1" } : { subject: subject.id };
      return <Link key={subject.id} to={writtenLink(destination)} className="written-exam-surface written-exam-directory-card">
        <span className="written-exam-emblem"><BookOpen size={21} aria-hidden="true" /></span><strong dir="auto">{subject.title}</strong>
        {practiceOnly ? <span>{label("Written practice", "تدريب كتابي")}</span>
          : <span><bdi dir="ltr">{subject.exam_sheets} / {subject.sheets}</bdi> {label("sheets with exams", "شيتات بها امتحان")} · {subject.questions} {label("questions", "سؤال")}</span>}
      </Link>;
    })}</div> : <EmptyState title={label("No assigned subjects", "لا توجد مواد ضمن منهجك")} />}
  </DirectoryState>;
}

export function WrittenExamSubject({ subject, sheetId, userId, planExam }) {
  const label = useWrittenLabels();
  const { t } = useI18n();
  const [, setParams] = useSearchParams();
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const data = useAsyncData((signal) => request(`/written-exams/subjects/${subject}`, { signal }), [subject, userId]);
  const sheets = data.data?.results ?? [];
  const visible = sheets.filter(sheet => sheet.exams.length
    && (!sheetId || sheet.id === sheetId)
    && (!planExam || sheet.exams.some(exam => exam.id === planExam)));
  const choosingSheet = !sheetId && !planExam;
  const title = (sheetId && visible[0]?.title) || data.data?.title || label("Written exams by sheet", "الامتحانات الكتابية حسب الشيت");
  async function open(exam) {
    if (exam.session) {
      setParams({ subject, session: exam.session });
      return;
    }
    setBusy(exam.id);
    setError("");
    try {
      const next = await request(`/written-exams/${exam.id}/start`, {
        method: "POST", body: { key: window.crypto.randomUUID() }, allowOfflineQueue: false,
      });
      setParams({ subject, session: next.id });
    } catch (problem) { setError(problem.message); }
    finally { setBusy(""); }
  }

  return <DirectoryState title={title}
    backTo={sheetId ? writtenLink({ subject }) : route}
    backLabel={sheetId ? data.data?.title || label("Sheets", "الشيتات") : label("Written Questions", "الأسئلة الكتابية")}>
    <State data={data}>
      {error && <p role="alert">{error}</p>}
      {choosingSheet ? <section className="material-grid catalog-material-grid" aria-label={t("questions.sheetsLabel")}>
        {visible.map(sheet => {
          const count = sheet.exams.filter(exam => exam.available).reduce((sum, exam) => sum + exam.question_count, 0);
          return <CatalogTile key={sheet.id} title={sheet.title} icon="file-question" kind="question"
            meta={count ? t("questions.questionCount", { count }) : label("Past attempts", "المحاولات السابقة")}
            to={writtenLink({ subject, sheet: sheet.id })} />;
        })}
      </section> : <div className="written-exam-list">{visible.map((sheet) => <section key={sheet.id} className="written-exam-surface written-exam-sheet">
        <header><span className="written-exam-emblem"><FileText size={20} aria-hidden="true" /></span><h2 dir="auto">{sheet.title}</h2></header>
        {sheet.exams.filter((exam) => !planExam || exam.id === planExam).map((exam) =>
          <div className="written-exam-sheet-row" key={exam.id}><div><strong dir="auto">{exam.title}</strong><span className="written-exam-muted">{exam.question_count} {label("questions", "سؤال")} · {label("Out of", "من")} {exam.total} {exam.status && `· ${label(...stages[exam.status])}`}</span></div>
            <button type="button" className="btn btn-primary" disabled={Boolean(busy)} onClick={() => open(exam)}>{exam.status === "in_progress" ? label("Resume exam", "استكمال الامتحان") : exam.session ? label("View attempt", "عرض المحاولة") : label("Start exam", "بدء الامتحان")} <ArrowUpRight size={16} aria-hidden="true" /></button>
          </div>)}
      </section>)}</div>}
      {!visible.length && <EmptyState title={label("No eligible sheets or exams", "لا توجد شيتات أو امتحانات متاحة")} />}
      {data.data?.has_legacy && choosingSheet && <Link className="btn btn-soft" to={writtenLink({ subject, legacy: "1" })}>{label("Previous written practice", "التدريب الكتابي السابق")}</Link>}
    </State>
  </DirectoryState>;
}

function History({ session, subject, userId }) {
  const label = useWrittenLabels();
  const [before, setBefore] = useState("");
  const data = useAsyncData((signal) => request(`/written-exams/${session.exam}/history${before ? `?before=${before}` : ""}`, { signal }), [session.exam, userId, before]);
  return <details className="written-exam-surface written-exam-detail"><summary>{label("Attempt history", "المحاولات السابقة")}</summary>
    <State data={data}><ol>{data.data?.results.map((item) => <li key={item.id}>
      <Link aria-current={item.id === session.id ? "page" : undefined} to={writtenLink({ subject, session: item.id })}>{new Date(item.created_at).toLocaleString()} · {label(...stages[item.status])}{item.score !== null && <bdi> · {item.score}/{item.total}</bdi>}</Link>
    </li>)}</ol>{before && <button type="button" className="btn btn-soft" onClick={() => setBefore("")}>{label("Latest attempts", "أحدث المحاولات")}</button>}
      {data.data?.before && <button type="button" className="btn btn-soft" onClick={() => setBefore(data.data.before)}>{label("Older attempts", "محاولات أقدم")}</button>}
    </State>
  </details>;
}

function SessionBody({ initial, userId }) {
  const label = useWrittenLabels();
  const [session, setSession] = useState(initial);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [, setParams] = useSearchParams();
  async function practice() {
    setBusy(true);
    setError("");
    try {
      const next = await request(`/written-exams/${session.exam}/start`, {
        method: "POST", body: { key: window.crypto.randomUUID(), previous: session.id }, allowOfflineQueue: false,
      });
      setParams({ subject: session.subject, session: next.id });
    } catch (problem) { setError(problem.message); }
    finally { setBusy(false); }
  }
  return <DirectoryState title={session.title} backTo={writtenLink({ subject: session.subject, sheet: session.sheet })} backLabel={label("Back to sheet", "العودة إلى الشيت")}>
    {error && <p role="alert">{error}</p>}
    {session.status === "in_progress" ? <WrittenExamPlayer session={session} userId={userId} onUpdate={setSession} />
      : session.status === "completed" ? <WrittenExamResult session={session} onPractice={practice} busy={busy} practiceAvailable={session.practice_available} />
        : <WrittenExamAnalysis session={session} onUpdate={setSession} />}
    {session.status !== "in_progress" && <History session={session} subject={session.subject} userId={userId} />}
  </DirectoryState>;
}

export function WrittenExamSessionPage({ id, userId }) {
  const label = useWrittenLabels();
  const data = useAsyncData((signal) => request(`/written-exams/sessions/${id}`, { signal }), [id, userId]);
  if (data.loading || data.error) return <DirectoryState title={label("Written exam", "الامتحان الكتابي")} backTo={route} backLabel={label("Written Questions", "الأسئلة الكتابية")}><State data={data} /></DirectoryState>;
  return <SessionBody initial={data.data} userId={userId} />;
}
