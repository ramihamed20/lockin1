import "../styles/route-questions.css";
import { WrittenCategory, WrittenTile } from "../components/learning/WrittenQuestions.jsx";
import "../styles/study-flow.css";
import { SearchableDirectory } from "../components/learning/SearchableDirectory.jsx";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { learnFromOthersApi } from "../api/learnFromOthers.js";
import { catalogWorkspaceApi } from "../api/catalogWorkspace.js";
import { getCohortQuestionCategories } from "../lib/materialCatalog.js";
import { useAsyncData } from "../hooks/useAsyncData.js";
import { Icon } from "../lib/icons.jsx";
import { EmptyState, ErrorPanel, LoadingPanel, Page } from "../components/ui/index.jsx";
import { CatalogTile } from "../components/learning/CatalogTile.jsx";
import { useI18n } from "../components/I18nProvider.jsx";
import { QuestionExplanation } from "../components/shared/QuestionExplanation.jsx";
import { gradeRecordedRetry } from "../lib/practiceRetry.js";
import { prefersReducedMotion } from "../lib/motion.js";
import { DirectoryState, QuestionBreadcrumbs, QuestionDirectoryHeader } from "../components/learning/QuestionDirectory.jsx";
import { PracticeCategory, PracticeSubject, PracticePlayerPage } from "../components/learning/PracticeQuestions.jsx";
import { FreeAccessUpgradeModal } from "../components/subscription/FreeAccessUpgradeModal.jsx";

/**
 * Exam and AI sheet questions share the player, but use separate published banks.
 */
const QUESTION_CATEGORIES = [
  { id: "practice", titleKey: "questions.practice", metaKey: "questions.practiceMeta", icon: "brain", available: true },
  { id: "years", titleKey: "questions.years", metaKey: "questions.yearsMeta", icon: "calendar", available: true },
  { id: "ai-sheet", titleKey: "questions.aiSheet", metaKey: "questions.aiSheetMeta", icon: "file-question", available: true },
  { id: "lab", titleKey: "questions.lab", metaKey: "questions.labMeta", icon: "microscope", available: true },
  { id: "mix", titleKey: "questions.mix", metaKey: "questions.mixMeta", icon: "shuffle", available: false }
];

/** A category the cohort is not enrolled in is not reachable at all. */
function cohortCategories(user) {
  const allowed = getCohortQuestionCategories(user);
  return QUESTION_CATEGORIES.filter((category) => allowed.includes(category.id)).map((category) => (
    category.id === "mix" && user?.cohort?.program?.code === "dentistry-tripoli" && user?.cohort?.code === "year-2"
      ? { ...category, available: true }
      : category
  ));
}

function categoryEmptyState(category, t) {
  return <EmptyState title={t(category.titleKey)} text={t("common.soon")} />;
}

/**
 * The Questions directory, served by the same catalog Materials is.
 *
 * This list used to be the client's own hard-coded subject table, which is why
 * questions an administrator published were never reachable: the page knew the
 * subject names but had no sheet and no request behind them, so every subject
 * ended at "no questions yet". Reading `/catalog/questions` means a sheet
 * appears here under the exact title Materials and the Questions admin show,
 * for the cohort that owns it and no other.
 */
function sourceForCategory(categoryId) { return categoryId === "years" ? "exam" : categoryId === "lab" ? "lab" : "ai-sheet"; }

function useQuestionMaterials(user, categoryId) {
  const key = [user?.id || "", user?.cohort?.id || "", categoryId].join("|");
  const data = useAsyncData(() => catalogWorkspaceApi.questionMaterials(sourceForCategory(categoryId), user?.id), [key], { cacheKey: `questions:${key}` });
  const materials = useMemo(() => (Array.isArray(data.data?.results) ? data.data.results : []), [data.data]);
  return { ...data, materials };
}

export default function Questions({ user = null }) {
  const { t } = useI18n();
  const { direction } = useI18n();
  const [params] = useSearchParams();
  const pilot = useAsyncData(
    (signal) => user?.id ? learnFromOthersApi.options(signal) : Promise.resolve(null), [user?.id]
  );
  const selected = pilot.data?.selected?.question_sources?.length ? pilot.data.selected : null;
  const isPilot = Boolean(selected?.id && params.get("curriculum") === selected.id);
  const categories = cohortCategories(user);
  const university = direction === "rtl" ? selected?.program_name_ar : selected?.program_name_en;
  const universityPath = selected ? `/materials?curriculum=${selected.id}` : "";

  return (
    <Page width="reading" title={t("route.questions")} headingHandled>
      <section className="question-directory" aria-labelledby="question-sources-heading">
        <QuestionDirectoryHeader id="question-sources-heading" title={t("route.questions")}
          subtitle={isPilot ? university : ""} backTo={isPilot ? universityPath : ""}
          backLabel={university || ""} />
        {selected && !params.has("curriculum") && <Link className="btn btn-soft" to={universityPath}>
          {t("materials.openNamed", { name: university })}
        </Link>}
        {isPilot ? <PilotQuestions key={`${user.id}/${selected.id}/${params.get("source")}/${params.get("sheet")}`}
          destination={selected} source={params.get("source")} sheetId={params.get("sheet")} />
          : params.has("curriculum")
            ? pilot.loading ? <LoadingPanel /> : <ErrorPanel message={t("pilot.unavailable")} />
            : <section className="questions-category-grid" aria-label={t("questions.categoriesLabel")}>
              {categories.map((category) => <Fragment key={category.id}>
                <CategoryCard category={category} />
                {category.id === "ai-sheet" && <WrittenTile user={user} />}
              </Fragment>)}
              {!categories.some(category => category.id === "ai-sheet") && <WrittenTile user={user} />}
            </section>}
      </section>
    </Page>
  );
}

function pilotQuestionPath(destination, source, sheetId) {
  const params = new URLSearchParams({ curriculum: destination });
  if (source) params.set("source", source);
  if (sheetId) params.set("sheet", sheetId);
  return `/questions?${params}`;
}

function PilotQuestions({ destination, source, sheetId }) {
  const { t } = useI18n();
  const sources = {
    "ai-sheet": "questions.aiSheet",
    exam: "questions.years",
    lab: "questions.lab"
  };
  const allowed = destination.question_sources.includes(source);
  const { data, loading, error } = useAsyncData(
    (signal) => allowed ? learnFromOthersApi.questions(destination.id, source, sheetId, signal) : Promise.resolve(null),
    [destination.id, source, sheetId, allowed]
  );
  const backTo = pilotQuestionPath(destination.id, source);
  if (!allowed) return <section className="questions-category-grid" aria-label={t("questions.categoriesLabel")}>
    {destination.question_sources.filter(item => sources[item]).map(item =>
      <CatalogTile key={item} title={t(sources[item])} meta={t(`${sources[item]}Meta`)} kind="question" icon="book-open" to={pilotQuestionPath(destination.id, item)} />
    )}
  </section>;
  if (loading) return <LoadingPanel />;
  if (error) return <ErrorPanel message={error} />;
  if (sheetId) return <section aria-label={data.title}>
    <QuestionDirectoryHeader id="pilot-question-sheet" title={data.title} backTo={backTo} backLabel={t(sources[source])} />
    <QuestionPlayer sheetId={sheetId} source={source} questions={data.results} backTo={backTo} pilotDestination={destination.id} />
  </section>;
  return <section aria-label={t(sources[source])}>
    <QuestionDirectoryHeader id="pilot-question-source" title={t(sources[source])} backTo={pilotQuestionPath(destination.id)} backLabel={t("route.questions")} />
    {data.results.length ? data.results.map(subject => <section key={subject.slug}>
      <h3 dir="auto">{subject.title}</h3>
      <div className="questions-category-grid">
        {subject.sheets.map(sheet => <CatalogTile key={sheet.id} title={sheet.title} meta={t("questions.questionCount", { count: sheet.questionCount })} kind="question" icon="file-question" to={pilotQuestionPath(destination.id, source, sheet.id)} />)}
      </div>
    </section>) : <EmptyState title={t("questions.noQuestionsTitle")} text={t("questions.noSubjectsText")} />}
  </section>;
}

function CategoryCard({ category }) {
  const { t } = useI18n();
  return <CatalogTile title={t(category.titleKey)} meta={t(category.metaKey)} icon={category.icon} kind="question" to={category.available ? `/questions/categories/${category.id}` : ""} status={category.available ? "" : t("common.soon")} />;
}

export function QuestionCategory({ user = null }) {
  const { categoryId } = useParams();
  if (categoryId === "written") return <WrittenCategory user={user} />;
  if (categoryId === "practice") return <PracticeCategory user={user} category={cohortCategories(user).find((item) => item.id === "practice")} />;
  if (categoryId === "mix") return <MixedQuestions user={user} />;
  return <ExamCategory user={user} />;
}

function MixedQuestions({ user = null }) {
  const { t } = useI18n();
  const allowed = cohortCategories(user).find((item) => item.id === "mix")?.available;
  const data = useAsyncData((signal) => catalogWorkspaceApi.mixedQuestions({ signal }), [user?.id]);
  const questions = Array.isArray(data.data?.results) ? data.data.results : [];
  const back = { backTo: "/questions", backLabel: t("route.questions") };
  if (!allowed) return <DirectoryState title={t("questions.mix")} {...back}><ErrorPanel message={t("questions.subjectUnavailable")} /></DirectoryState>;
  if (data.loading) return <DirectoryState title={t("questions.mix")} {...back}><LoadingPanel routePending /></DirectoryState>;
  if (data.error) return <DirectoryState title={t("questions.mix")} {...back}><ErrorPanel message={data.error} onRetry={data.reload} /></DirectoryState>;
  if (!questions.length) return <DirectoryState title={t("questions.mix")} {...back}><EmptyState icon="study" title={t("questions.noQuestionsTitle")} text={t("questions.noQuestionsText")} /></DirectoryState>;
  return <Page width="reading" title={t("questions.mix")} headingHandled>
    <section className="question-session-shell">
      <QuestionDirectoryHeader id="mixed-questions-heading" title={t("questions.mix")} backTo="/questions" backLabel={t("route.questions")} />
      <QuestionPlayer key={questions.map((item) => item.id).join(":")} sheetId={null} userId={user?.id} source="" questions={questions} backTo="/questions" />
    </section>
  </Page>;
}

function ExamCategory({ user = null }) {
  const { categoryId } = useParams();
  const { t } = useI18n();
  const category = cohortCategories(user).find((item) => item.id === categoryId);
  const { materials, loading, error, reload } = useQuestionMaterials(user, categoryId);

  const back = { backTo: "/questions", backLabel: t("route.questions") };
  if (!category) return <DirectoryState title={t("questions.sourceNotFoundTitle")} {...back}><ErrorPanel message={t("questions.sourceNotFoundText")} /></DirectoryState>;
  if (!category.available) return <DirectoryState title={t(category.titleKey)} {...back}>{categoryEmptyState(category, t)}</DirectoryState>;
  // A directory still in flight is not an empty directory, and a failed one is
  // not a curriculum with nothing in it.
  if (loading) return <DirectoryState title={t(category.titleKey)} {...back}><LoadingPanel routePending /></DirectoryState>;
  if (error) return <DirectoryState title={t(category.titleKey)} {...back}><ErrorPanel message={error} onRetry={reload} /></DirectoryState>;
  if (!materials.length) return <DirectoryState title={t(category.titleKey)} {...back}><EmptyState icon="study" title={t("questions.noQuestionsTitle")} text={t("questions.noSubjectsText")} /></DirectoryState>;

  return (
    <Page width="reading" title={t(category.titleKey)} headingHandled>
      <section className="question-directory" aria-labelledby="question-category-heading">
        <QuestionDirectoryHeader id="question-category-heading" title={t(category.titleKey)} backTo="/questions" backLabel={t("route.questions")} breadcrumbs={<QuestionBreadcrumbs category={category} />} />
<SearchableDirectory key={category.id} items={materials}>{(visible, listRef) => (
        <section className="material-grid catalog-material-grid" ref={listRef} aria-label={t("questions.subjectsLabel")}>
          {visible.map((material) => (
            <CatalogTile
              key={material.slug}
              title={material.title}
              meta={t("questions.questionCount", { count: material.questionCount || 0 })}
              icon="book-open"
              to={`/questions/categories/${category.id}/subjects/${material.slug}`}
            />
          ))}
        </section>
)}</SearchableDirectory>
      </section>
    </Page>
  );
}

/** The sheets of one subject that carry questions, under their own names. */
export function QuestionSubjectSheets({ user = null }) {
  const { categoryId } = useParams();
  if (categoryId === "practice") return <PracticeSubject user={user} category={cohortCategories(user).find((item) => item.id === "practice")} />;
  return <ExamSubjectSheets user={user} />;
}

function ExamSubjectSheets({ user = null }) {
  const { categoryId, subjectId } = useParams();
  const { t, locale } = useI18n();
  const [lockedSheet, setLockedSheet] = useState(null);
  const category = cohortCategories(user).find((item) => item.id === categoryId);
  const { materials, loading, error, reload } = useQuestionMaterials(user, categoryId);
  const material = materials.find((item) => item.slug === subjectId) || null;

  const back = category?.available ? { backTo: `/questions/categories/${category.id}`, backLabel: t(category.titleKey) } : { backTo: "/questions", backLabel: t("route.questions") };
  if (!category?.available) return <DirectoryState title={t("materials.notFoundTitle")} {...back}><ErrorPanel message={t("questions.subjectUnavailable")} /></DirectoryState>;
  if (loading) return <DirectoryState title={t(category.titleKey)} {...back}><LoadingPanel routePending /></DirectoryState>;
  if (error) return <DirectoryState title={t(category.titleKey)} {...back}><ErrorPanel message={error} onRetry={reload} /></DirectoryState>;
  if (!material) return <DirectoryState title={t("materials.notFoundTitle")} {...back}><ErrorPanel message={t("questions.subjectUnavailable")} /></DirectoryState>;
  if (!material.sheets.length) return <DirectoryState title={material.title} {...back}><EmptyState icon="study" title={t("questions.noQuestionsTitle")} text={t("questions.noQuestionsText")} /></DirectoryState>;

  return (
    <Page width="reading" title={material.title} headingHandled>
      <section className="question-directory" aria-labelledby="question-subject-heading">
        <QuestionDirectoryHeader id="question-subject-heading" title={material.title} backTo={`/questions/categories/${category.id}`} backLabel={t(category.titleKey)} breadcrumbs={<QuestionBreadcrumbs category={category} material={material} />} />
        <section className="material-grid catalog-material-grid" aria-label={t("questions.sheetsLabel")}>
          {material.sheets.map((sheet) => {
            const isLocked = sheet.is_locked === true;
            const isFreeBadge = !isLocked && sheet.access_status === "free";
            const metaText = t("questions.questionCount", { count: sheet.questionCount || 0 });
            const badgeText = isFreeBadge ? (locale === "ar" ? "مجاني" : "Free") : "";
            return isLocked ? (
              <button
                key={sheet.id}
                type="button"
                className="catalog-tile catalog-tile--question is-actionable is-locked"
                data-locked="true"
                onClick={() => setLockedSheet(sheet)}
              >
                <span className="catalog-tile-icon" aria-hidden="true"><Icon name="lock" size={20} /></span>
                <span className="catalog-tile-copy" dir="auto">
                  <strong>{sheet.title}</strong>
                  <small>{metaText}</small>
                </span>
                <span className="locked-badge-pill">{locale === "ar" ? "للمشتركين" : "Locked"}</span>
              </button>
            ) : (
              <CatalogTile
                key={sheet.id}
                title={sheet.title}
                meta={badgeText ? `${metaText} · ${badgeText}` : metaText}
                icon="file-question"
                kind="question"
                to={`/questions/categories/${category.id}/subjects/${material.slug}/sheets/${sheet.id}`}
              />
            );
          })}
        </section>
      </section>
      <FreeAccessUpgradeModal
        open={Boolean(lockedSheet)}
        onClose={() => setLockedSheet(null)}
        surface={`questions:${category.id}`}
        resourceId={lockedSheet?.id || ""}
        learningObjectId={lockedSheet?.id || ""}
      />
    </Page>
  );
}

/**
 * One sheet's published questions, one at a time.
 *
 * The server grades every answer: the payload carries no correct choice and no
 * explanation until the student has answered, and the reply to that answer is
 * what reveals both along with the XP it earned. An answered question comes
 * back answered on every later visit, so reopening a sheet can neither re-grade
 * nor re-award it.
 */
export function QuestionSheetQuestions({ user = null }) {
  const { categoryId } = useParams();
  if (categoryId === "practice") return <PracticePlayerPage category={cohortCategories(user).find((item) => item.id === "practice")} />;
  return <ExamSheetQuestions user={user} />;
}

function ExamSheetQuestions({ user = null }) {
  const { categoryId, subjectId, sheetId } = useParams();
  const [searchParams] = useSearchParams();
  const planTask = searchParams.get("plan_task") || "";
  const questionIds = searchParams.get("question_ids") || "";
  const { t } = useI18n();
  const category = cohortCategories(user).find((item) => item.id === categoryId);
  const data = useAsyncData(
    (signal) => catalogWorkspaceApi.sheetQuestions(sheetId, {
      signal,
      source: sourceForCategory(categoryId),
      userId: user?.id,
      planTask,
      questionIds
    }),
    [sheetId, categoryId, user?.id, planTask, questionIds]
  );
  const questions = useMemo(() => (Array.isArray(data.data?.results) ? data.data.results : []), [data.data]);
  const sheetTitle = data.data?.sheet?.title || t("questions.aiSheet");

  const back = category?.available ? { backTo: `/questions/categories/${categoryId}/subjects/${subjectId}`, backLabel: data.data?.sheet?.subject_title || t(category.titleKey) } : { backTo: "/questions", backLabel: t("route.questions") };
  if (!category?.available) return <DirectoryState title={t("materials.notFoundTitle")} {...back}><ErrorPanel message={t("questions.subjectUnavailable")} /></DirectoryState>;
  if (data.loading) return <DirectoryState title={t(category.titleKey)} {...back}><LoadingPanel routePending /></DirectoryState>;
  if (data.error) return <DirectoryState title={t(category.titleKey)} {...back}><ErrorPanel message={data.errorDetails || data.error} onRetry={data.reload} /></DirectoryState>;
  if (!questions.length) return <DirectoryState title={sheetTitle} {...back}><EmptyState icon="study" title={t("questions.noQuestionsTitle")} text={t("questions.noQuestionsText")} /></DirectoryState>;

  const subjectTitle = data.data?.sheet?.subject_title || t("questions.aiSheet");
  const backTo = `/questions/categories/${categoryId}/subjects/${subjectId}`;
  return (
    <Page width="reading" title={sheetTitle} headingHandled>
      <section className="question-session-shell" aria-labelledby="question-sheet-heading">
        <QuestionDirectoryHeader id="question-sheet-heading" title={sheetTitle} subtitle={subjectTitle} backTo={backTo} backLabel={subjectTitle} breadcrumbs={<QuestionBreadcrumbs category={category} material={{ slug: subjectId, title: subjectTitle }} sheetTitle={sheetTitle} />} />
        <QuestionPlayer
          key={`${categoryId}:${sheetId}:${planTask}:${questionIds}`}
          sheetId={sheetId}
          userId={user?.id}
          source={sourceForCategory(categoryId)}
          questions={questions}
          backTo={backTo}
        />
      </section>
    </Page>
  );
}

function initialAnswers(questions) {
  return Object.fromEntries(questions.filter((question) => question.answer).map((question) => [question.id, question.answer]));
}

function QuestionPlayer({ sheetId, userId = "", source, questions, backTo, pilotDestination = "" }) {
  const { t, direction: textDirection } = useI18n();
  const [answers, setAnswers] = useState(() => initialAnswers(questions));
  const [started, setStarted] = useState(false);
  // A reopened sheet resumes at the first question still to answer.
  const [index, setIndex] = useState(() => Math.max(questions.findIndex((question) => !question.answer), 0));
  const [finished, setFinished] = useState(false);
  // Which way the last move went, so the next card arrives from that side.
  const [travel, setTravel] = useState("forward");
  // Restart is a practice round over the same sheet. The server keeps each
  // student's one graded answer (and its XP) for good, so a round never touches
  // it: questions already answered are re-graded here from the verdict the
  // server already revealed, and a question never answered still goes to the
  // server like any first answer.
  const [replay, setReplay] = useState(/** @type {Record<string, any> | null} */ (null));
  const [round, setRound] = useState(0);
  const playerRef = useRef(null);
  const total = questions.length;
  const question = questions[index];
  const position = index + 1;
  const answeredCount = Object.keys(answers).length;
  const shown = replay || answers;
  const answered = Boolean(question && shown[question.id]);

  function record(questionId, answer, local = false) {
    if (!local) setAnswers((current) => (current[questionId] ? current : { ...current, [questionId]: answer }));
    setReplay((current) => (current && !current[questionId] ? { ...current, [questionId]: answer } : current));
  }

  function restart() {
    setReplay({});
    setRound((current) => current + 1);
    setFinished(false);
    setTravel("back");
    setIndex(0);
    setStarted(true);
  }

  function go(next) {
    if (next < 0 || next >= total || next === index) return;
    setTravel(next > index ? "forward" : "back");
    setIndex(next);
  }

  // Keyboard: letters or digits pick a choice, the arrows move (mirrored in
  // Arabic), and Enter advances once the current question is answered.
  useEffect(() => {
    if (!started || finished) return undefined;
    const onKey = (event) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target;
      if (target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) return;
      // Only an open modal or the search panel owns the keyboard; the closed
      // phone drawer keeps its dialog role in the tree and must not count.
      if (document.querySelector("[aria-modal='true'], .global-search-panel")) return;
      const forwardKey = textDirection === "rtl" ? "ArrowLeft" : "ArrowRight";
      const backKey = textDirection === "rtl" ? "ArrowRight" : "ArrowLeft";
      if (event.key === forwardKey && index < total - 1) { event.preventDefault(); go(index + 1); return; }
      if (event.key === backKey && index > 0) { event.preventDefault(); go(index - 1); return; }
      if (event.key === "Enter" && answered && !(target instanceof window.HTMLButtonElement)) {
        event.preventDefault();
        if (index < total - 1) go(index + 1); else setFinished(true);
        return;
      }
      const letter = /^[a-z]$/i.test(event.key) ? event.key.toLowerCase().charCodeAt(0) - 97 : /^[1-9]$/.test(event.key) ? Number(event.key) - 1 : -1;
      if (letter < 0) return;
      const choice = playerRef.current?.querySelectorAll(".question-player-card .choices button")[letter];
      if (choice instanceof window.HTMLButtonElement && !choice.disabled) { event.preventDefault(); choice.click(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  if (!started) {
    const resuming = answeredCount > 0 && answeredCount < total;
    const reviewing = answeredCount >= total;
    return <section className="question-session-intro" aria-labelledby="question-session-intro-title">
      <span className="question-session-intro-icon"><Icon name="file-question" size={22} /></span>
      <div><h2 id="question-session-intro-title">{t("questions.readyTitle")}</h2><p>{answeredCount ? t("questions.answeredOf", { answered: answeredCount, total }) : t("questions.sessionIntro", { count: total })}</p></div>
      {answeredCount > 0 && <QuestionRail questions={questions} answers={answers} current={-1} />}
      <div className="question-session-intro-actions">
        {answeredCount > 0 && <button className="btn btn-soft" type="button" onClick={restart}><Icon name="reset" size={16} />{t("questions.restart")}</button>}
        <button className="btn btn-primary" type="button" onClick={() => setStarted(true)}>{reviewing ? t("questions.reviewAnswers") : resuming ? t("questions.resumeAt", { index: position }) : t("questions.startQuestions")}</button>
      </div>
    </section>;
  }

  if (finished) {
    const results = Object.values(shown);
    const correct = results.filter((answer) => answer.is_correct).length;
    const xp = results.reduce((sum, answer) => sum + (answer.xp_awarded || 0), 0);
    const firstMistake = questions.findIndex((item) => shown[item.id] && !shown[item.id].is_correct);
    const score = total ? Math.round((correct / total) * 100) : 0;
    return (
      <section className="question-player question-player-summary" aria-live="polite">
        <div className="question-score" style={/** @type {import("react").CSSProperties} */ ({ "--score": score })} aria-hidden="true">
          <strong>{score}<small>%</small></strong>
        </div>
        <h2>{correct === total ? t("questions.allCorrect") : t("questions.sheetComplete")}</h2>
        <p className="muted">{t("questions.sheetScore", { correct, total })}</p>
        {xp > 0 && <span className="question-xp-chip">{t("questions.xpEarned", { count: xp })}</span>}
        <QuestionRail questions={questions} answers={shown} current={-1} />
        <div className="question-player-actions">
          {firstMistake >= 0
            ? <button className="btn btn-soft" type="button" onClick={() => { setFinished(false); setTravel("back"); setIndex(firstMistake); }}>{t("questions.reviewMistakes")}</button>
            : <button className="btn btn-soft" type="button" onClick={() => { setFinished(false); setTravel("back"); setIndex(0); }}>{t("questions.reviewAnswers")}</button>}
          <button className="btn btn-soft" type="button" onClick={restart}><Icon name="reset" size={16} />{t("questions.restart")}</button>
          <Link className="btn btn-primary" to={backTo}>{t("questions.backToSheets")}</Link>
        </div>
      </section>
    );
  }

  return (
    <section className="question-player" ref={playerRef} data-travel={travel} aria-label={t("questions.sheetQuestionsLabel")}>
      <header className="question-progress">
        <div className="question-progress-meta">
          <strong aria-live="polite">{t("questions.progress", { index: position, total })}</strong>
          <span className="question-progress-side">
            <span className="muted">{t("questions.remaining", { count: total - position })}</span>
            {Object.keys(shown).length > 0 && <button className="btn btn-ghost compact" type="button" onClick={restart}><Icon name="reset" size={14} />{t("questions.restart")}</button>}
          </span>
        </div>
        <div
          className="question-progress-track"
          role="progressbar"
          aria-label={t("questions.progressLabel")}
          aria-valuemin={0}
          aria-valuemax={total}
          aria-valuenow={position}
        >
          <span style={{ transform: `scaleX(${position / total})` }} />
          <QuestionRail questions={questions} answers={shown} current={index} />
        </div>
      </header>
      {replay && <p className="save-hint question-replay-note" role="status">{t("questions.restartNote")}</p>}
      <PracticeItem
        key={`${round}:${question.id}`}
        sheetId={question.sheet_id || sheetId}
        userId={userId}
        pilotDestination={pilotDestination}
        source={source}
        question={question}
        answer={shown[question.id] || null}
        recorded={replay ? answers[question.id] || null : null}
        onAnswered={record}
      />
      <nav className="question-player-actions" aria-label={t("questions.navigationLabel")}>
        <button className="btn btn-soft" type="button" disabled={index === 0} onClick={() => go(index - 1)}>
          <Icon name="chevron-left" size={17} /> {t("questions.previousQuestion")}
        </button>
        {position < total ? (
          <button className={`btn ${shown[question.id] ? "btn-primary" : "btn-soft"}`} type="button" onClick={() => go(index + 1)}>
            {t("questions.nextQuestion")} <Icon name="chevron-right" size={17} />
          </button>
        ) : (
          <button className={`btn ${shown[question.id] ? "btn-primary" : "btn-soft"}`} type="button" disabled={!Object.keys(shown).length} onClick={() => setFinished(true)}>
            {t("questions.finishSheet")}
          </button>
        )}
      </nav>
      <p className="question-keys" aria-hidden="true">
        <span><kbd>A</kbd><kbd>D</kbd>{t("questions.keyAnswer")}</span>
        <span><kbd>←</kbd><kbd>→</kbd>{t("questions.keyMove")}</span>
        <span><kbd>↵</kbd>{t("questions.keyNext")}</span>
      </p>
    </section>
  );
}

/**
 * One mark per question: where you are, what you have answered, and which
 * answers were right. Decorative -- the text beside it and the progressbar
 * carry the same facts for assistive technology. Long sheets fall back to the
 * continuous bar, where individual marks would be too thin to read.
 */
function QuestionRail({ questions, answers, current }) {
  if (questions.length > 60) return null;
  return <span className="question-rail" aria-hidden="true">{questions.map((item, itemIndex) => {
    const answer = answers[item.id];
    const state = answer ? (answer.is_correct ? "correct" : "wrong") : "open";
    return <i key={item.id} data-state={state} data-current={itemIndex === current ? "" : undefined} />;
  })}</span>;
}

/**
 * A question card. A single-answer question is submitted by the tap that picks
 * it; a multiple-select question needs the student to say when the set is
 * complete, so only that type keeps a check button. The card locks while the
 * request is in flight and for good once the server has graded it.
 */
function PracticeItem({ sheetId, userId, source, pilotDestination, question, answer, recorded = null, onAnswered }) {
  const { t } = useI18n();
  const [selected, setSelected] = useState([]);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const inFlight = useRef(false);
  const noteRef = useRef(null);
  const answeredHere = useRef(false);

  // The verdict appears where the student is looking. On a short screen it can
  // land below the fold or under the pinned action bar, so a verdict that the
  // student just earned is brought into view -- gently, and only if hidden.
  // A question reopened already answered is left where it is.
  useEffect(() => {
    if (!answer || !answeredHere.current) return;
    const note = noteRef.current;
    if (!note) return;
    const box = note.getBoundingClientRect();
    const bar = document.querySelector(".question-player > .question-player-actions")?.getBoundingClientRect();
    const limit = bar && window.getComputedStyle(document.querySelector(".question-player > .question-player-actions")).position === "sticky" ? bar.top : window.innerHeight;
    if (box.bottom <= limit - 8) return;
    note.scrollIntoView({ block: "nearest", behavior: prefersReducedMotion() ? "auto" : "smooth" });
  }, [answer]);
  const multiple = question.question_type === "multiple_select";
  const choices = Array.isArray(question.choices) ? question.choices : [];
  const locked = Boolean(answer) || pending;
  const picked = answer ? answer.selected_choice_ids : selected;
  const correctIds = answer?.correct_choice_ids || [];

  async function submit(choiceIds) {
    if (answer || inFlight.current || !choiceIds.length) return;
    if (recorded && pilotDestination) {
      const correctIds = recorded.correct_choice_ids;
      answeredHere.current = true;
      onAnswered(question.id, {
        ...recorded, selected_choice_ids: choiceIds,
        is_correct: choiceIds.length === correctIds.length && choiceIds.every(id => correctIds.includes(id))
      }, true);
      return;
    }
    if (recorded) {
      // Practice round on a question the server already graded: worth no XP.
      // The server counts a wrong try as another mistake in Review; if it cannot
      // be reached the try is still judged here against the recorded verdict.
      inFlight.current = true;
      setPending(true);
      setError("");
      const immediate = gradeRecordedRetry(question, recorded, choiceIds);
      if (immediate) {
        answeredHere.current = true;
        onAnswered(question.id, immediate, true);
        setPending(false);
        // Only practice feedback is immediate. The server still records the
        // retry, counts mistakes and enforces access; this never awards XP.
        void catalogWorkspaceApi.retryQuestion(sheetId, question.id, choiceIds).catch(() => undefined);
        return;
      }
      let correctIds = recorded.correct_choice_ids || [];
      let isCorrect = choiceIds.length === correctIds.length && choiceIds.every((id) => correctIds.includes(id));
      try {
        const response = await catalogWorkspaceApi.retryQuestion(sheetId, question.id, choiceIds);
        if (typeof response?.is_correct === "boolean") {
          isCorrect = response.is_correct;
          if (Array.isArray(response.correct_choice_ids)) correctIds = response.correct_choice_ids;
        }
      } catch {
        // Offline or rejected: keep the local verdict.
      }
      answeredHere.current = true;
      onAnswered(question.id, { ...recorded, correct_choice_ids: correctIds, selected_choice_ids: choiceIds, is_correct: isCorrect, xp_awarded: 0 }, true);
      inFlight.current = false;
      setPending(false);
      return;
    }
    inFlight.current = true;
    setPending(true);
    setError("");
    try {
      const response = pilotDestination
        ? await learnFromOthersApi.answer(pilotDestination, source, sheetId, question.id, choiceIds)
        : await catalogWorkspaceApi.answerQuestion(sheetId, question.id, choiceIds, { userId, source });
      if (response?.answer) {
        answeredHere.current = true;
        onAnswered(question.id, response.answer);
      }
    } catch (reason) {
      setSelected([]);
      setError(reason?.message || t("questions.answerFailed"));
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  }

  function choose(id) {
    if (locked) return;
    if (!multiple) {
      setSelected([id]);
      submit([id]);
      return;
    }
    setSelected((current) => (current.includes(id) ? current.filter((item) => item !== id) : [...current, id]));
  }

  const tone = answer ? (answer.is_correct ? " answered-correct" : " answered-wrong") : "";
  return (
    <article className={`question-card question-player-card${tone}`} aria-busy={pending}>
      <div className="question-card-meta">
        <span className={`question-difficulty is-${question.difficulty}`}>{t(`questions.difficulty.${question.difficulty}`)}</span>
        {question.xp_value > 0 && !answer && !recorded && <span className="muted">{t("questions.xpValue", { count: question.xp_value })}</span>}
      </div>
      <h2 dir="auto">{question.prompt}</h2>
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
              onClick={() => choose(choice.id)}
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
        <button className="btn btn-primary compact" type="button" disabled={!selected.length || pending} onClick={() => submit(selected)}>
          {t("questions.checkAnswer")}
        </button>
      )}
      {pending && <p className="muted question-pending" role="status">{t("questions.submitting")}</p>}
      {error && <p className="question-error" role="alert">{error}</p>}
      {answer && (
        <div ref={noteRef} className={`answer-note ${answer.is_correct ? "correct" : "wrong"}`} role="status">
          <div className="question-answer-head">
            <strong>{answer.is_correct ? t("questions.answerCorrect") : t("questions.answerIncorrect")}</strong>
            {answer.xp_awarded > 0 && <span className="question-xp-chip">{t("questions.xpEarned", { count: answer.xp_awarded })}</span>}
          </div>
          <QuestionExplanation explanation={answer.explanation} />
        </div>
      )}
    </article>
  );
}
