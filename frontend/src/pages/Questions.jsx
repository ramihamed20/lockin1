import "../styles/route-questions.css";
import { WrittenCategory, WrittenTile } from "../components/learning/WrittenQuestions.jsx";
import "../styles/study-flow.css";
import { ContextualIntelligenceStrip } from "../components/intelligence/ContextualIntelligenceStrip.jsx";
import { SearchableDirectory } from "../components/learning/SearchableDirectory.jsx";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { Link, Navigate, useParams, useSearchParams } from "react-router-dom";
import { learnFromOthersApi } from "../api/learnFromOthers.js";
import { catalogWorkspaceApi } from "../api/catalogWorkspace.js";
import { getCohortQuestionCategories } from "../lib/materialCatalog.js";
import { useAsyncData } from "../hooks/useAsyncData.js";
import { Icon } from "../lib/icons.jsx";
import { EmptyState, ErrorPanel, LoadingPanel, Page } from "../components/ui/index.jsx";
import { CatalogTile } from "../components/learning/CatalogTile.jsx";
import { QuestionSubjectCard } from "../components/learning/QuestionSubjectCard.jsx";
import { CurriculumSwitch } from "../components/learning/CurriculumSwitch.jsx";
import { useI18n } from "../components/I18nProvider.jsx";
import { QuestionPlayerCard } from "../components/shared/QuestionPlayerCard.jsx";
import { QuestionExplanation } from "../components/shared/QuestionExplanation.jsx";
import { ConfirmDialog } from "../components/shared/ConfirmDialog.jsx";
import { AssessmentHeader } from "../components/assessment/AssessmentHeader.jsx";
import { AssessmentCompletion } from "../components/assessment/AssessmentCompletion.jsx";
import { QuestionCategoryCard } from "../components/assessment/QuestionCategoryCard.jsx";
import { gradeRecordedRetry } from "../lib/practiceRetry.js";
import { prefersReducedMotion } from "../lib/motion.js";
import { DirectoryState, QuestionBreadcrumbs, QuestionDirectoryHeader } from "../components/learning/QuestionDirectory.jsx";
import { PracticeCategory, PracticeSubject, PracticePlayerPage } from "../components/learning/PracticeQuestions.jsx";
import { FreeAccessUpgradeModal } from "../components/subscription/FreeAccessUpgradeModal.jsx";

/**
 * Exam and AI sheet questions share the player, but use separate published banks.
 */
const QUESTION_CATEGORIES = [
  { id: "lab", titleKey: "questions.lab", metaKey: "questions.labMeta", icon: "microscope", available: true },
  { id: "years", titleKey: "questions.years", metaKey: "questions.yearsMeta", icon: "calendar", available: true },
  { id: "ai-sheet", titleKey: "questions.aiSheet", metaKey: "questions.aiSheetMeta", icon: "file-question", available: true }
];

// Lab is one entry point. Preserve the original cohort eligibility separately
// for image sets and the lab multiple-choice bank, including legacy links.
function cohortCategories(user) {
  const allowed = getCohortQuestionCategories(user);
  return QUESTION_CATEGORIES.filter(category => category.id === "lab"
    ? allowed.includes("lab") || allowed.includes("practice")
    : allowed.includes(category.id));
}

function examCategory(user, categoryId) {
  if (!getCohortQuestionCategories(user).includes(categoryId)) return undefined;
  const category = QUESTION_CATEGORIES.find(item => item.id === categoryId);
  return category ? { ...category, directoryPath: `/questions/categories/${categoryId}${categoryId === "lab" ? "?bank=questions" : ""}` } : undefined;
}

function imageCategory(user) {
  const allowed = getCohortQuestionCategories(user);
  return allowed.includes("practice") ? {
    id: "practice", titleKey: "questions.labImages", metaKey: "questions.practiceMeta",
    icon: "microscope", available: true,
    backTo: allowed.includes("lab") ? "/questions/categories/lab" : "/questions",
    backLabelKey: allowed.includes("lab") ? "questions.lab" : "route.questions"
  } : undefined;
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
  const permitted = Boolean(examCategory(user, categoryId));
  const data = useAsyncData(signal => permitted ? catalogWorkspaceApi.questionMaterials(sourceForCategory(categoryId), user?.id, { signal }) : Promise.resolve(null), [key, permitted], { cacheKey: permitted ? `questions:${key}` : "" });
  const materials = useMemo(() => (Array.isArray(data.data?.results) ? data.data.results : []), [data.data]);
  return { ...data, materials };
}

export default function Questions({ user = null }) {
  const { t, direction } = useI18n();
  const [params] = useSearchParams();
  const pilot = useAsyncData(
    (signal) => user?.id ? learnFromOthersApi.options(signal) : Promise.resolve(null), [user?.id], { cacheKey: "curriculum:options" }
  );
  const selected = pilot.data?.selected?.question_sources?.length ? pilot.data.selected : null;
  const isPilot = Boolean(selected?.id && params.get("curriculum") === selected.id);
  const categories = cohortCategories(user);
  const university = direction === "rtl" ? selected?.program_name_ar : selected?.program_name_en;

  return (
    <Page width="reading" title={t("route.questions")} headingHandled>
      <section className="question-directory" aria-labelledby="question-sources-heading">
        <QuestionDirectoryHeader id="question-sources-heading" title={t("route.questions")} />
        <ContextualIntelligenceStrip surface="questions" limit={1} compact />
        {selected && (isPilot || !params.has("curriculum")) && <CurriculumSwitch university={university}
          to={isPilot ? "/questions" : pilotQuestionPath(selected.id)} showingPilot={isPilot} />}
        {isPilot ? <PilotQuestions key={`${user.id}/${selected.id}/${params.get("source")}/${params.get("sheet")}`}
          destination={selected} source={params.get("source")} sheetId={params.get("sheet")} />
          : params.has("curriculum")
            ? pilot.loading ? <LoadingPanel routePending /> : <ErrorPanel message={t("pilot.unavailable")} />
            : <section className="questions-category-grid questions-category-grid--assessment" aria-label={t("questions.categoriesLabel")}>
              {categories.map((category) => <Fragment key={category.id}>
                <CategoryCard category={category} />
                {category.id === "ai-sheet" && <WrittenTile />}
              </Fragment>)}
              {!categories.some(category => category.id === "ai-sheet") && <WrittenTile />}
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
  const sourceMeta = {
    "ai-sheet": { id: "ai-sheet", icon: "file-question" },
    exam: { id: "years", icon: "calendar" },
    lab: { id: "lab", icon: "microscope" }
  };
  const allowed = destination.question_sources.includes(source);
  const { data, loading, error } = useAsyncData(
    (signal) => allowed ? learnFromOthersApi.questions(destination.id, source, sheetId, signal) : Promise.resolve(null),
    [destination.id, source, sheetId, allowed]
  );
  const backTo = pilotQuestionPath(destination.id, source);
  if (!allowed) return <section className="questions-category-grid questions-category-grid--assessment" aria-label={t("questions.categoriesLabel")}>
    {destination.question_sources.filter(item => sources[item]).map(item =>
      <QuestionCategoryCard key={item} id={sourceMeta[item]?.id || item} title={t(sources[item])} meta={t(`${sources[item]}Meta`)} icon={sourceMeta[item]?.icon || "book-open"} to={pilotQuestionPath(destination.id, item)} />
    )}
  </section>;
  if (loading) return <LoadingPanel routePending />;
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
  return <QuestionCategoryCard id={category.id} title={t(category.titleKey)} meta={t(category.metaKey)} icon={category.icon} to={category.available ? `/questions/categories/${category.id}` : ""} status={category.available ? "" : t("common.soon")} />;
}

export function QuestionCategory({ user = null }) {
  const { categoryId } = useParams();
  if (categoryId === "written") return <WrittenCategory user={user} />;
  if (categoryId === "mix") return <Navigate to="/questions" replace />;
  if (categoryId === "practice") return <PracticeCategory user={user} category={imageCategory(user)} />;
  if (categoryId === "lab") return <LabCategory user={user} />;
  return <ExamCategory user={user} />;
}

function LabCategory({ user = null }) {
  const { t } = useI18n();
  const [params] = useSearchParams();
  const images = imageCategory(user);
  const mcq = examCategory(user, "lab");
  if (mcq && (!images || params.get("bank") === "questions")) return <ExamCategory user={user} />;
  if (images && !mcq) return <Navigate to="/questions/categories/practice" replace />;
  if (!images || !mcq) return <DirectoryState title={t("questions.lab")} backTo="/questions" backLabel={t("route.questions")}><ErrorPanel message={t("questions.subjectUnavailable")} /></DirectoryState>;
  return <Page width="reading" title={t("questions.lab")} headingHandled>
    <section className="question-directory" aria-labelledby="lab-category-heading">
      <QuestionDirectoryHeader id="lab-category-heading" title={t("questions.lab")} backTo="/questions" backLabel={t("route.questions")} />
      <section className="questions-category-grid questions-category-grid--assessment" aria-label={t("questions.categoriesLabel")}>
        <QuestionCategoryCard id="lab" title={t("questions.labImages")} to="/questions/categories/practice" />
        <QuestionCategoryCard id="ai-sheet" title={t("questions.labMcq")} to="/questions/categories/lab?bank=questions" />
      </section>
    </section>
  </Page>;
}

function ExamCategory({ user = null }) {
  const { categoryId } = useParams();
  const { t } = useI18n();
  const category = examCategory(user, categoryId);
  const { materials, loading, error, reload } = useQuestionMaterials(user, categoryId);

  const back = categoryId === "lab" && imageCategory(user) ? { backTo: "/questions/categories/lab", backLabel: t("questions.lab") } : { backTo: "/questions", backLabel: t("route.questions") };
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
        <QuestionDirectoryHeader id="question-category-heading" title={t(category.titleKey)} backTo={back.backTo} backLabel={back.backLabel} breadcrumbs={<QuestionBreadcrumbs category={category} />} />
<SearchableDirectory key={category.id} items={materials}>{(visible, listRef) => (
        <section className="sheet-grid catalog-sheet-grid question-subject-grid" ref={listRef} aria-label={t("questions.subjectsLabel")}>
          {visible.map((material) => (
            <QuestionSubjectCard
              key={material.slug}
              subject={material}
              meta={t("questions.questionCount", { count: material.questionCount || 0 })}
              icon="file-question"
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
  if (categoryId === "mix") return <Navigate to="/questions" replace />;
  if (categoryId === "practice") return <PracticeSubject user={user} category={imageCategory(user)} />;
  return <ExamSubjectSheets user={user} />;
}

function ExamSubjectSheets({ user = null }) {
  const { categoryId, subjectId } = useParams();
  const { t, locale } = useI18n();
  const [lockedSheet, setLockedSheet] = useState(null);
  const category = examCategory(user, categoryId);
  const { materials, loading, error, reload } = useQuestionMaterials(user, categoryId);
  const material = materials.find((item) => item.slug === subjectId) || null;

  const back = category?.available ? { backTo: category.directoryPath || `/questions/categories/${category.id}`, backLabel: t(category.titleKey) } : { backTo: "/questions", backLabel: t("route.questions") };
  if (!category?.available) return <DirectoryState title={t("materials.notFoundTitle")} {...back}><ErrorPanel message={t("questions.subjectUnavailable")} /></DirectoryState>;
  if (loading) return <DirectoryState title={t(category.titleKey)} {...back}><LoadingPanel routePending /></DirectoryState>;
  if (error) return <DirectoryState title={t(category.titleKey)} {...back}><ErrorPanel message={error} onRetry={reload} /></DirectoryState>;
  if (!material) return <DirectoryState title={t("materials.notFoundTitle")} {...back}><ErrorPanel message={t("questions.subjectUnavailable")} /></DirectoryState>;
  if (!material.sheets.length) return <DirectoryState title={material.title} {...back}><EmptyState icon="study" title={t("questions.noQuestionsTitle")} text={t("questions.noQuestionsText")} /></DirectoryState>;

  return (
    <Page width="reading" title={material.title} headingHandled>
      <section className="question-directory" aria-labelledby="question-subject-heading">
        <QuestionDirectoryHeader id="question-subject-heading" title={material.title} backTo={category.directoryPath || `/questions/categories/${category.id}`} backLabel={t(category.titleKey)} breadcrumbs={<QuestionBreadcrumbs category={category} material={material} />} />
        <section className="material-grid catalog-material-grid" aria-label={t("questions.sheetsLabel")}>
          {material.sheets.map((sheet) => {
            const isLocked = sheet.is_locked === true;
            const isFreeBadge = !isLocked && sheet.access_status === "free";
            const metaText = t("questions.questionCount", { count: sheet.questionCount || 0 });
            const badgeText = isFreeBadge ? (locale === "ar" ? "مجاني" : "Free") : "";
            return isLocked ? (
              <article key={sheet.id} className="catalog-tile catalog-tile--question is-actionable is-locked">
                <button type="button" className="catalog-tile__surface" data-locked="true" onClick={() => setLockedSheet(sheet)}>
                  <span className="catalog-tile__icon" aria-hidden="true"><Icon name="lock" size={20} /></span>
                  <span className="catalog-tile__copy" dir="auto"><strong>{sheet.title}</strong><small>{metaText}</small></span>
                  <span className="catalog-tile__end is-status">{locale === "ar" ? "للمشتركين" : "Locked"}</span>
                </button>
              </article>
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
  if (categoryId === "mix") return <Navigate to="/questions" replace />;
  if (categoryId === "practice") return <PracticePlayerPage category={imageCategory(user)} />;
  return <ExamSheetQuestions user={user} />;
}

function ExamSheetQuestions({ user = null }) {
  const { categoryId, subjectId, sheetId } = useParams();
  const [searchParams] = useSearchParams();
  const planTask = searchParams.get("plan_task") || "";
  const questionIds = searchParams.get("question_ids") || "";
  const { t } = useI18n();
  const category = examCategory(user, categoryId);
  const data = useAsyncData(
    (signal) => category ? catalogWorkspaceApi.sheetQuestions(sheetId, {
      signal,
      source: sourceForCategory(categoryId),
      userId: user?.id,
      planTask,
      questionIds
    }) : Promise.resolve(null),
    [sheetId, categoryId, user?.id, planTask, questionIds, Boolean(category)]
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
  // it. A first correct retry can earn reduced XP, and a question never
  // answered still goes to the server like any first answer.
  const [replay, setReplay] = useState(/** @type {Record<string, any> | null} */ (null));
  const [round, setRound] = useState(0);
  const [confirmRestartOpen, setConfirmRestartOpen] = useState(false);
  const activeRound = useRef(0);
  const playerRef = useRef(null);
  const total = questions.length;
  const question = questions[index];
  const position = index + 1;
  const answeredCount = Object.keys(answers).length;
  const shown = replay || answers;
  const answered = Boolean(question && shown[question.id]);
  const railItems = useMemo(() => questions.map((item, itemIndex) => {
    const itemAnswer = shown[item.id];
    const state = itemAnswer ? (itemAnswer.is_correct ? "correct" : "wrong") : "open";
    return { id: item.id, state, label: t("questions.questionLabel", { number: itemIndex + 1 }) };
  }), [questions, shown, t]);

  function record(questionId, answer, local = false) {
    if (!local) setAnswers((current) => (current[questionId] ? current : { ...current, [questionId]: answer }));
    if (round !== activeRound.current) return;
    setReplay((current) => (current && (local || !current[questionId]) ? { ...current, [questionId]: answer } : current));
  }

  function restart() {
    setConfirmRestartOpen(false);
    setReplay({});
    activeRound.current += 1;
    setRound(activeRound.current);
    setFinished(false);
    setTravel("back");
    setIndex(0);
    setStarted(true);
  }

  function requestRestart() {
    if (Object.keys(shown).length > 0 && !finished) {
      setConfirmRestartOpen(true);
      return;
    }
    restart();
  }

  function go(next) {
    if (next < 0 || next >= total || next === index) return;
    setTravel(next > index ? "forward" : "back");
    setIndex(next);
  }

  useEffect(() => {
    if (!started || finished) return;
    const frame = requestAnimationFrame(() => {
      const player = playerRef.current;
      if (!player) return;
      const card = player.querySelector(".question-player-card");
      if (card) card.scrollTop = 0;
      if (window.matchMedia("(max-width: 720px)").matches) {
        player.scrollIntoView({ block: "start", behavior: "instant" });
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [index, round, started, finished]);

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
    const answeredEntries = questions.map((item) => shown[item.id]).filter(Boolean);
    const correct = answeredEntries.filter((answer) => answer.is_correct).length;
    const incorrect = answeredEntries.filter((answer) => !answer.is_correct).length;
    const unanswered = Math.max(0, total - answeredEntries.length);
    const xp = answeredEntries.reduce((sum, answer) => sum + (answer.xp_awarded || 0), 0);
    const firstMistake = questions.findIndex((item) => shown[item.id] && !shown[item.id].is_correct);
    const score = total ? Math.round((correct / total) * 100) : 0;
    const stats = [
      { label: t("questions.statCorrect"), value: correct, tone: "success" },
      { label: t("questions.statIncorrect"), value: incorrect, tone: incorrect > 0 ? "danger" : "neutral" },
      ...(unanswered > 0 ? [{ label: t("questions.statUnanswered"), value: unanswered, tone: "neutral" }] : []),
      { label: t("questions.statAccuracy"), value: `${score}%`, tone: "accent" }
    ];
    return (
      <AssessmentCompletion
        scorePercent={score}
        scoreSub={`${correct} / ${total}`}
        tone={correct === total ? "success" : "auto"}
        title={correct === total ? t("questions.allCorrect") : t("questions.sheetComplete")}
        subtitle={t("questions.sheetScore", { correct, total })}
        xpLabel={xp > 0 ? t("questions.xpEarned", { count: xp }) : ""}
        stats={stats}
        railItems={railItems}
        onSelectIndex={(targetIndex) => { setFinished(false); setTravel("back"); setIndex(targetIndex); }}
        actions={
          <>
            {firstMistake >= 0
              ? <button className="btn btn-soft" type="button" onClick={() => { setFinished(false); setTravel("back"); setIndex(firstMistake); }}>{t("questions.reviewMistakes")}</button>
              : <button className="btn btn-soft" type="button" onClick={() => { setFinished(false); setTravel("back"); setIndex(0); }}>{t("questions.reviewAnswers")}</button>}
            <button className="btn btn-soft" type="button" onClick={restart}><Icon name="reset" size={16} />{t("questions.restart")}</button>
            <Link className="btn btn-primary" to={backTo}>{t("questions.backToSheets")}</Link>
          </>
        }
      />
    );
  }

  return (
    <section className="question-player" ref={playerRef} data-travel={travel} aria-label={t("questions.sheetQuestionsLabel")}>
      <AssessmentHeader
        current={position}
        total={total}
        ariaProgress={t("questions.progress", { index: position, total })}
        progressLabel={t("questions.progressLabel")}
        items={railItems}
        currentIndex={index}
        onSelectIndex={go}
        actions={[{ id: "restart", label: t("questions.restart"), icon: "reset", onClick: requestRestart }]}
      />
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
      <ConfirmDialog
        open={confirmRestartOpen}
        title={t("questions.restartConfirmTitle")}
        message={t("questions.restartConfirmMessage")}
        confirmLabel={t("questions.restartConfirmAction")}
        onConfirm={restart}
        onCancel={() => setConfirmRestartOpen(false)}
      />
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
  const locked = Boolean(answer) || pending;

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
      inFlight.current = true;
      setError("");
      const immediate = gradeRecordedRetry(question, recorded, choiceIds);
      const correctIds = recorded.correct_choice_ids || [];
      const fallback = immediate || {
        ...recorded, correct_choice_ids: correctIds, selected_choice_ids: choiceIds,
        is_correct: choiceIds.length === correctIds.length && choiceIds.every(id => correctIds.includes(id)),
        xp_awarded: 0
      };
      answeredHere.current = true;
      if (immediate) {
        onAnswered(question.id, immediate, true);
      } else {
        setPending(true);
      }
      try {
        const response = await catalogWorkspaceApi.retryQuestion(sheetId, question.id, choiceIds);
        onAnswered(question.id, {
          ...fallback,
          correct_choice_ids: response.correct_choice_ids ?? fallback.correct_choice_ids,
          is_correct: response.is_correct ?? fallback.is_correct,
          xp_awarded: response.xp_awarded ?? 0
        }, true);
      } catch {
        if (!immediate) onAnswered(question.id, fallback, true);
      } finally {
        inFlight.current = false;
        setPending(false);
      }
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

  return <QuestionPlayerCard question={question} answer={answer} selected={selected} pending={pending} error={error} recorded={recorded} onChoose={choose} onSubmit={submit} noteRef={noteRef} explanation={<QuestionExplanation explanation={answer?.explanation} />} />;
}
