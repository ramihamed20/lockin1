import "../styles/route-dashboard.css";
import { ContextualIntelligenceStrip } from "../components/intelligence/ContextualIntelligenceStrip.jsx";
import "./dashboard.css";
import { SubjectBanner } from "../components/learning/SubjectBanner.jsx";
import { Link } from "react-router-dom";
import RescueEntry from "../rescue/RescueEntry.jsx";
import { RESCUE_ENABLED } from "../rescue/model.js";
import "../rescue/rescue.css";
import OfflineIndicator from "../offline/OfflineIndicator.jsx";
import { request } from "../api/client.js";
import { progressApi } from "../api/progress.js";
import { motivationApi } from "../api/motivation.js";
import { reviewApi } from "../api/review.js";
import { Icon } from "../lib/icons.jsx";
import { getRecentOpenedCatalogSheets } from "../lib/materialCatalog.js";
import { recentStudyEntries } from "../lib/recentStudy.js";
import { useAsyncData } from "../hooks/useAsyncData.js";
import { Page, Skeleton, SkeletonButton, SkeletonText } from "../components/ui/index.jsx";
import { ResponsiveThemePreview } from "../components/shared/ResponsiveThemePreview.jsx";
import { useI18n } from "../components/I18nProvider.jsx";
import { formatNumber } from "../lib/i18n.js";
import { MyGroupCard } from "../components/myGroup/MyGroupCard.jsx";
import { useCatalogMaterials } from "../hooks/useCatalogMaterials.js";
import { sheetCoverTone, sheetReadingPosition } from "../lib/sheetPresentation.js";

/**
 * Lock-in Smart Study Workspace Dashboard:
 * Priority next action & resume last sheet -> 1 contextual Starmo insight ->
 * 1-click study tools strip -> Today's Study Plan + Due Reviews alongside
 * Real Subject Progress + Recent Sheets + My Group.
 * Every card reads from existing, offline-capable Lock-in APIs with zero invented data.
 */
export default function Dashboard({ user, themeSettings, activeTheme }) {
  const { t, locale } = useI18n();
  const learning = useAsyncData(signal => progressApi.learningDashboard({ signal }), [user?.id], { cacheKey: "progress:dashboard" });
  const recentStudy = useAsyncData(signal => progressApi.recentCatalogStudy({ signal }), [user?.id], { cacheKey: "progress:recent" });
  const bank = useAsyncData(signal => reviewApi.getBank(user?.id || "", { signal }), [user?.id], { cacheKey: "review:bank" });
  const xp = useAsyncData(signal => motivationApi.xpSummary({ signal }), [user?.id], { cacheKey: "progress:xp" });
  const streak = useAsyncData(signal => motivationApi.streakSummary({ signal }), [user?.id], { cacheKey: "progress:streak" });
  const review = useAsyncData(signal => reviewApi.getQueue(user?.id || "", { signal }), [user?.id], { cacheKey: "review:queue" });
  const todayPlan = useAsyncData(
    signal => request("/study-plan/v3/today", { signal }).catch(() => null),
    [user?.id],
    { cacheKey: "study-plan:v3:today" }
  );
  const { materials } = useCatalogMaterials(user, { summary: true });
  const summaries = [learning, bank, xp, streak];
  const summaryLoading = summaries.some(section => section.loading);
  const failedSummaries = summaries.filter(section => section.error);
  const recent = recentStudyEntries(recentStudy.data?.results, getRecentOpenedCatalogSheets(user?.id));
  const hasActivity = learning.data?.completed_count > 0 || xp.data?.total_points > 0;
  const emptyState = hasActivity && bank.data?.active_count === 0 ? "cleared" : "new";
  const otherRecent = recent.slice(1);
  const dueCount = Number(bank.data?.due_count) || 0;
  const todayTasks = Array.isArray(todayPlan.data?.today_tasks) ? todayPlan.data.today_tasks : [];
  const pendingTodayCount = todayTasks.filter(task => task.state !== "completed" && task.status !== "completed").length;

  return <Page title="Dashboard" showHeading={false}>
    <div className="dashboard dashboard--smart">
      <OfflineIndicator userId={user?.id} inline />
      <ContinueCard sheetEntry={recent[0] || null}
        materials={materials}
        dueCount={dueCount}
        streakDays={Number.isInteger(streak.data?.current_days) ? streak.data.current_days : null}
        level={Number.isInteger(xp.data?.level) ? xp.data.level : null}
        character={themeSettings.character}
        theme={activeTheme}
        loading={recentStudy.loading && !recentStudy.data}
      />
      <ContextualIntelligenceStrip surface="home" limit={1} compact />
      <SmartToolsStrip subjectCount={materials.length} pendingPlanCount={pendingTodayCount} locale={locale} t={t} />
      {RESCUE_ENABLED && user?.id && <RescueEntry key={user.id} userId={user.id} />}
      <StudyStates learning={learning.data} bank={bank.data} xp={xp.data} streak={streak.data} loading={summaryLoading} />
      {failedSummaries.length > 0 && <div className="dashboard-summary-error">
        <p role="status">{t("dashboard.summaryUnavailable")}</p>
        <button className="btn btn-soft compact" type="button" disabled={failedSummaries.some(section => section.refreshing)} onClick={() => failedSummaries.forEach(section => section.reload())}>{t("common.tryAgain")}</button>
      </div>}
      <section data-p2-route-unit className="dashboard-smart-grid" aria-label={t("dashboard.studyAndReview")}>
        <div className="dashboard-smart-col">
          {todayTasks.length > 0 && <StudyPlanTodayCard tasks={todayTasks} locale={locale} />}
          <ReviewQueue dueCount={dueCount} items={review.data?.results || []} loading={review.loading} refreshing={review.refreshing} error={review.error} onRetry={review.reload} emptyState={emptyState} />
        </div>
        <div className="dashboard-smart-col">
          {materials.length > 0 && <SubjectProgressCard materials={materials} locale={locale} t={t} />}
          {recent.length > 0 && <RecentContent sheetEntries={otherRecent} />}
          <div data-p2-stagger><MyGroupCard /></div>
        </div>
      </section>
    </div>
  </Page>;
}

function SmartToolsStrip({ subjectCount, pendingPlanCount, locale, t }) {
  return (
    <nav className="smart-tools-strip" aria-label={locale === "ar" ? "أدوات الدراسة السريعة" : "Quick study tools"}>
      <Link className="smart-tool-chip" to="/materials">
        <Icon name="book-open" size={16} aria-hidden="true" />
        <span>{t("nav.materials")}</span>
        {subjectCount > 0 && <span className="smart-tool-badge">{formatNumber(subjectCount)}</span>}
      </Link>
      <Link className="smart-tool-chip" to="/questions">
        <Icon name="help" size={16} aria-hidden="true" />
        <span>{t("nav.questions")}</span>
      </Link>
      <Link className="smart-tool-chip" to="/study-plan">
        <Icon name="calendar" size={16} aria-hidden="true" />
        <span>{t("nav.studyPlan")}</span>
        {pendingPlanCount > 0 && <span className="smart-tool-badge">{formatNumber(pendingPlanCount)}</span>}
      </Link>
      <Link className="smart-tool-chip" to="/paper-workspace">
        <Icon name="file" size={16} aria-hidden="true" />
        <span>{t("nav.paperWorkspace")}</span>
      </Link>
    </nav>
  );
}

function StudyPlanTodayCard({ tasks, locale }) {
  const visible = tasks.slice(0, 3);
  return (
    <article className="panel dashboard-review-card smart-plan-card">
      <div className="panel-title">
        <h2>{locale === "ar" ? "خطة اليوم" : "Today's Study Plan"}</h2>
        <Link className="smart-card-link" to="/study-plan">{locale === "ar" ? "فتح الخطة" : "Open plan"}</Link>
      </div>
      <div className="smart-plan-list">
        {visible.map((task, index) => {
          const done = task.state === "completed" || task.status === "completed";
          const title = task.title || task.sheet_title || task.subject_title || (locale === "ar" ? "مهمة دراسية" : "Study task");
          const subtitle = [task.subject_title, task.estimated_minutes ? (locale === "ar" ? `${formatNumber(task.estimated_minutes)} د` : `${formatNumber(task.estimated_minutes)}m`) : ""].filter(Boolean).join(" · ");
          return (
            <Link key={task.id || index} to="/study-plan" className={`smart-plan-row${done ? " is-done" : ""}`}>
              <span className={`smart-plan-check${done ? " is-done" : ""}`} aria-hidden="true">{done ? <Icon name="check" size={12} /> : null}</span>
              <span className="smart-plan-copy">
                <strong dir="auto">{title}</strong>
                {subtitle && <small dir="auto">{subtitle}</small>}
              </span>
              <Icon className="dashboard-forward" name="chevron-right" size={15} aria-hidden="true" />
            </Link>
          );
        })}
      </div>
    </article>
  );
}

function SubjectProgressCard({ materials, locale, t }) {
  const visible = materials.slice(0, 4);
  const tones = ["#4f7cff", "#2ab78a", "#e5a336", "#a855f7"];
  return (
    <article className="panel dashboard-review-card smart-subjects-card">
      <div className="panel-title">
        <h2>{locale === "ar" ? "تقدّمك في المواد" : "Subject Progress"}</h2>
        <Link className="smart-card-link" to="/materials">{t("dashboard.browseMaterials")}</Link>
      </div>
      <div className="smart-subjects-list">
        {visible.map((material, index) => {
          const label = (locale === "ar" ? material.title_ar || material.title : material.title) || material.slug;
          const total = Number(material.sheet_count) || 0;
          const done = Number(material.completed_sheet_count) || 0;
          const pct = Number.isFinite(Number(material.progress_percent))
            ? Math.max(0, Math.min(100, Math.round(Number(material.progress_percent))))
            : (total > 0 ? Math.round((done / total) * 100) : 0);
          const color = material.color || tones[index % tones.length];
          return (
            <Link key={material.slug || material.id || index} to={`/materials/${encodeURIComponent(material.slug)}`} className="smart-subject-row">
              <div className="smart-subject-top">
                <span className="smart-subject-name"><i className="smart-subject-dot" style={{ background: color }} aria-hidden="true" /><strong dir="auto">{label}</strong></span>
                <small dir="ltr">{pct}%</small>
              </div>
              <div className="smart-subject-meter" aria-hidden="true"><span style={{ width: `${pct}%`, background: color }} /></div>
            </Link>
          );
        })}
      </div>
    </article>
  );
}

/**
 * The five numbers a student checks on arrival, each opening the page that
 * holds the detail. Colour appears only where it means something (a review
 * queue with work in it, the level's progress). The values are the same fields
 * the dashboard always read; nothing here recalculates them.
 */
function StudyStates({ learning, bank, xp, streak, loading }) {
  const { t, direction } = useI18n();
  const whole = (value) => (Number.isInteger(value) ? value : null);
  const shown = (value) => (value === null ? "—" : formatNumber(value));
  const level = whole(xp?.level);
  const levelProgress = Number(xp?.level_progress) || 0;
  const levelTarget = Number(xp?.level_target) || 0;
  const levelPercent = levelTarget ? Math.min(100, Math.round((levelProgress / levelTarget) * 100)) : 0;
  const streakDays = whole(streak?.current_days);
  const bestDays = whole(streak?.longest_days);
  const reviewCount = whole(bank?.due_count ?? bank?.active_count);
  const completed = whole(learning?.completed_count);
  const saved = whole(learning?.bookmark_count);

  return (
    <section className="dash-states" aria-label={t("stats.summary")} aria-busy={loading}>
      {loading && <p className="visually-hidden" role="status">{t("common.loading")}</p>}
      <ul className="dash-states-grid">
        <li className="dash-states-item dash-states-item--wide">
          <Link className="dash-state" to="/progress">
            <strong className="dash-state-value">{loading && level === null ? <Skeleton className="skeleton-dash-stat-number" /> : shown(level)}</strong>
            <span className="dash-state-label">{t("dashboard.level")}</span>
            {xp && <span className="dash-state-foot">
              <small className="dash-state-note"><bdi dir={direction}>{t("dashboard.xpProgress", { progress: formatNumber(levelProgress), target: formatNumber(levelTarget) })}</bdi></small>
              <span className="progress-line dash-state-meter" aria-hidden="true"><span style={{ width: `${levelPercent}%` }} /></span>
            </span>}
          </Link>
        </li>
        <li className="dash-states-item">
          <Link className="dash-state" to="/progress">
            <strong className="dash-state-value">{loading && streakDays === null ? <Skeleton className="skeleton-dash-stat-number" /> : shown(streakDays)}{streakDays !== null && <small>{t("progress.dayCount", { count: streakDays })}</small>}</strong>
            <span className="dash-state-label">{t("dashboard.streak")}</span>
            {bestDays !== null && streakDays !== null && bestDays > streakDays && <small className="dash-state-note" dir="auto">{t("dashboard.streakBest", { count: bestDays })}</small>}
          </Link>
        </li>
        <li className="dash-states-item">
          <Link className={`dash-state${reviewCount > 0 ? " dash-state--due" : ""}`} to="/review">
            <strong className="dash-state-value">{loading && reviewCount === null ? <Skeleton className="skeleton-dash-stat-number" /> : shown(reviewCount)}</strong>
            <span className="dash-state-label">{t("dashboard.stateReview")}</span>
          </Link>
        </li>
        <li className="dash-states-item">
          <Link className="dash-state" to="/materials">
            <strong className="dash-state-value">{loading && completed === null ? <Skeleton className="skeleton-dash-stat-number" /> : shown(completed)}</strong>
            <span className="dash-state-label">{t("dashboard.stateCompleted")}</span>
          </Link>
        </li>
        <li className="dash-states-item">
          <Link className="dash-state" to="/bookmarks">
            <strong className="dash-state-value">{loading && saved === null ? <Skeleton className="skeleton-dash-stat-number" /> : shown(saved)}</strong>
            <span className="dash-state-label">{t("dashboard.stateSaved")}</span>
          </Link>
        </li>
      </ul>
    </section>
  );
}

function ContinueCard({ sheetEntry, materials = [], dueCount = 0, streakDays = null, level = null, character = "none", theme, loading = false }) {
  const { t, direction } = useI18n();
  const material = materials.find(item => item.slug === sheetEntry?.material?.slug) || sheetEntry?.material;
  const sheet = sheetEntry?.sheet;
  const position = sheetReadingPosition(sheetEntry);
  if (loading) return <section className="continue-section has-sheet" aria-busy="true">
    <span className="visually-hidden" role="status">{t("common.loading")}</span>
    <article className="panel continue-card continue-card--sheet continue-card--loading">
      <div className="continue-sheet-cover" aria-hidden="true"><Skeleton className="skeleton-continue-cover" /></div>
      <div className="continue-sheet-content" aria-hidden="true">
        <Skeleton className="skeleton-continue-eyebrow" />
        <SkeletonText lines={2} />
        <Skeleton className="skeleton-continue-meter" />
        <SkeletonButton />
      </div>
    </article>
  </section>;
  return (
    <section className={`continue-section${sheet ? " has-sheet" : ""}`} aria-label={t("dashboard.pickUp")}>
      <article className={`panel continue-card${sheet ? " continue-card--sheet" : ""}`}>
      {sheet && <div className="continue-sheet-cover" data-tone={sheetCoverTone(material)} aria-hidden="true"><SubjectBanner material={material} variant="cover" /><span dir="auto">{material?.title}</span>{sheet.number ? <strong dir="ltr">{String(sheet.number).padStart(2, "0")}</strong> : null}</div>}
      <div className="continue-sheet-content">
      {(sheet || streakDays !== null || level !== null) && (
        <div className="continue-meta-row">
          {sheet && <p className="continue-sheet-eyebrow">{t("dashboard.lastOpened")}</p>}
          {streakDays !== null && streakDays > 0 && <span className="continue-meta-pill">{formatNumber(streakDays)} {t("progress.dayCount", { count: streakDays })}</span>}
          {level !== null && level > 0 && <span className="continue-meta-pill">{t("dashboard.level")} {formatNumber(level)}</span>}
        </div>
      )}
      <h2 dir="auto">{sheet?.title || t("dashboard.startStudying")}</h2>
      {sheet && material ? <>
        <p className="progress-meta"><bdi dir={direction}>{material.title}</bdi></p>
        {position && <div className="continue-sheet-progress">
          <div className="continue-sheet-progress-labels"><span>{t("dashboard.readingPage", { page: position.page, total: position.total })}</span><span dir="ltr">{position.percent}%</span></div>
          <div className="continue-sheet-meter" role="progressbar" aria-label={t("dashboard.readingPosition")} aria-valuemin={0} aria-valuemax={100} aria-valuenow={position.percent} aria-valuetext={t("dashboard.readingPage", { page: position.page, total: position.total })}><span style={{ width: `${position.percent}%` }} /></div>
        </div>}
        <div className="continue-actions-row">
          <Link className="btn btn-primary" to={sheetEntry.path}>{t("dashboard.resumeSheet")}<Icon className="dashboard-forward" name="chevron-right" size={18} aria-hidden="true" /></Link>
          {dueCount > 0 && <Link className="btn btn-soft" to="/review/daily">{t("review.dashboardDaily")} ({formatNumber(dueCount)})</Link>}
        </div>
      </> : <>
        <div className="continue-actions-row">
          <Link className="btn btn-primary" to="/materials">{t("dashboard.browseMaterials")}</Link>
          {dueCount > 0 && <Link className="btn btn-soft" to="/review/daily">{t("review.dashboardDaily")} ({formatNumber(dueCount)})</Link>}
        </div>
      </>}
      </div>
      {!sheet && character !== "none" && <div className="dashboard-art"><DashboardHero character={character} theme={theme} /></div>}
      </article>
    </section>
  );
}

function RecentContent({ sheetEntries }) {
  const { t } = useI18n();
  const visibleSheets = sheetEntries.slice(0, 4);
  return (
    <article className={`panel dashboard-review-card dashboard-recent-sheets${visibleSheets.length ? "" : " is-empty"}`}>
      <div className="panel-title"><h2>{t("dashboard.recentSheets")}</h2><span><Icon name="layers" size={16} /></span></div>
      <div className="dashboard-review-list">
        {visibleSheets.length
          ? visibleSheets.map((entry) => <RecentSheetLink key={entry.path} entry={entry} />)
          : <p className="dashboard-recent-empty"><span aria-hidden="true"><Icon name="layers" size={20} /></span>{t("dashboard.recentOthersEmpty")}</p>}
      </div>
    </article>
  );
}

function RecentSheetLink({ entry }) {
  const { t, direction } = useI18n();
  const { material, sheet, path } = entry;
  const displayName = sheet.number ? t("dashboard.sheetName", { name: material.title, number: sheet.number }) : material.title;
  const accessibleName = sheet.title ? `${sheet.title} · ${displayName}` : displayName;
  return <Link className="dashboard-review-item dashboard-recent-material" to={path} aria-label={t("materials.openNamed", { name: accessibleName })}><span><strong dir="auto">{sheet.title}</strong><small><bdi dir={direction}>{displayName}</bdi></small></span><Icon className="dashboard-forward" name="arrow-up-right" size={15} aria-hidden="true" /></Link>;
}

function ReviewQueue({ items, loading, error, onRetry, refreshing = false, emptyState = "new", dueCount = 0 }) {
  const { t } = useI18n();
  const visibleItems = items.slice(0, 4);
  return (
    <article className="panel dashboard-review-card dashboard-review-queue" aria-busy={loading}>
      <header className="review-queue-header">
        <div className="review-queue-title"><span><Icon name="target" size={18} /></span><h2>{loading || error || items.length ? t("dashboard.latestMistakes") : t("dashboard.noRecentMistakes")}</h2></div>
      </header>
      {loading ? <div className="dashboard-review-loading" aria-busy="true">
          <span className="visually-hidden" role="status">{t("common.loading")}</span>
          {Array.from({ length: 3 }, (_, index) => <div className="dashboard-review-loading-row" key={index} aria-hidden="true"><SkeletonText lines={2} /><Skeleton className="dashboard-review-loading-arrow" /></div>)}
        </div>
        : error ? <div className="review-queue-empty"><div><p role="status">{t("dashboard.reviewUnavailable")}</p><button className="btn btn-soft compact" type="button" onClick={onRetry} disabled={refreshing}>{t(refreshing ? "common.loading" : "common.tryAgain")}</button></div></div>
          : items.length ? <div className="review-queue-list">
            {visibleItems.map((item) => {
              const contents = <><div className="review-queue-item-copy"><h3 dir="auto">{item.prompt || t("dashboard.questionUnavailable")}</h3>{item.subject_label && <p dir="auto">{item.subject_label}</p>}</div><Icon className="review-queue-chevron" name="chevron-right" size={18} /></>;
              if (!item.subject_key) return <div key={item.id} className="review-queue-item">{contents}</div>;
              return <Link key={item.id} className="review-queue-item review-queue-link" to={`/review/bank/${encodeURIComponent(item.subject_key)}`} aria-label={t("dashboard.reviewNamed", { name: item.prompt || t("dashboard.missedQuestion") })}>
                {contents}
              </Link>;
            })}
          </div>
            : <div className="review-queue-empty"><span><Icon name={emptyState === "new" ? "target" : "check"} size={18} /></span><div><h3>{t(emptyState === "cleared" ? "dashboard.reviewCleared" : "dashboard.reviewFirstStep")}</h3><p>{t(emptyState === "cleared" ? "dashboard.reviewClearedBody" : "dashboard.reviewFirstStepBody")}</p></div></div>}
      <Link className={`btn ${dueCount > 0 ? "btn-primary" : "btn-soft"} compact`} to={dueCount > 0 ? "/review/daily" : "/review"}>{t(dueCount > 0 ? "review.dashboardDaily" : "dashboard.openReviewCenter")} <Icon className="dashboard-forward" name="arrow-up-right" size={15} aria-hidden="true" /></Link>
    </article>
  );
}

function DashboardHero({ character, theme }) {
  const { t } = useI18n();
  const characterLabel = t(character === "white" ? "dashboard.whiteCat" : "dashboard.blackCat");
  return <article className="scene-card" aria-label={t("dashboard.mascotScene")}><ResponsiveThemePreview className="scene-theme" character={character} theme={theme} alt={t("dashboard.mascotAlt", { character: characterLabel, theme })} sizes="(max-width: 639px) 64px, 144px" priority /></article>;
}
