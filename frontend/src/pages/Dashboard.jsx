import "../styles/route-dashboard.css";
import { ContextualIntelligenceStrip } from "../components/intelligence/ContextualIntelligenceStrip.jsx";
import "./dashboard.css";
import { SubjectBanner } from "../components/learning/SubjectBanner.jsx";
import { Link } from "react-router-dom";
import RescueEntry from "../rescue/RescueEntry.jsx";
import { RESCUE_ENABLED } from "../rescue/model.js";
import "../rescue/rescue.css";
import OfflineIndicator from "../offline/OfflineIndicator.jsx";
import { progressApi } from "../api/progress.js";
import { reviewApi } from "../api/review.js";
import { studyPlanV3Api } from "../api/studyPlanV3.js";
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
 * Lock-in Visual Refresh Home:
 * Calm, focused landing page that preserves Lock-in's multi-page separation:
 * 1) Compact Resume Last Sheet (or New Student welcome)
 * 2) Two compact summary links -> Study Plan 3.0 & Due Reviews (no full duplication)
 * 3) Up to 3 Recent Subjects with a direct link to Materials
 * 4) Compact Recent Sheets list
 * 5) Quiet on-demand Starmo/Starsea intelligence strip
 * Detailed XP, levels, streaks, and analytics live on /progress.
 */
export default function Dashboard({ user, themeSettings, activeTheme }) {
  const { locale, t } = useI18n();
  const recentStudy = useAsyncData(signal => progressApi.recentCatalogStudy({ signal }), [user?.id], { cacheKey: "progress:recent" });
  const bank = useAsyncData(signal => reviewApi.getBank(user?.id || "", { signal }), [user?.id], { cacheKey: "review:bank" });
  const todayPlan = useAsyncData(
    signal => studyPlanV3Api.getToday({ signal, user }).catch(() => null),
    [user?.id],
    { cacheKey: "studyPlanV3:today" }
  );
  const { materials } = useCatalogMaterials(user, { summary: true });

  const recent = recentStudyEntries(recentStudy.data?.results, getRecentOpenedCatalogSheets(user?.id));
  const otherRecent = recent.slice(1, 4);
  const dueCount = Number.isInteger(bank.data?.due_count) ? bank.data.due_count : (Number.isInteger(bank.data?.active_count) ? bank.data.active_count : 0);

  const todayTasks = Array.isArray(todayPlan.data?.today_tasks) ? todayPlan.data.today_tasks : [];
  const remainingTasks = todayTasks.filter(task => task.status !== "completed" && task.status !== "done").length;
  const hasActivePlans = Array.isArray(todayPlan.data?.plans) && todayPlan.data.plans.length > 0;

  return <Page title="Dashboard" showHeading={false}>
    <div className="dashboard dashboard--refresh">
      <OfflineIndicator userId={user?.id} inline />
      <div className="study-heading">
        <h1>{locale === "ar" ? "دراستي اليوم" : "Study today"}</h1>
        {recent[0] && <Link to="/materials">{t("dashboard.browseMaterials")} <Icon name="chevron-right" className="dashboard-forward" size={16} /></Link>}
      </div>
      <div className="study-overview">
        <ContinueCard
          sheetEntry={recent[0] || null}
          materials={materials}
          character={themeSettings.character}
          theme={activeTheme}
          loading={recentStudy.loading && !recentStudy.data}
        />

        <HomeSummaryPair
          locale={locale}
          hasActivePlans={hasActivePlans}
          remainingTasks={remainingTasks}
          totalTasks={todayTasks.length}
          planLoading={todayPlan.loading && !todayPlan.data}
          dueCount={dueCount}
          reviewLoading={bank.loading && !bank.data}
          reviewError={Boolean(bank.error)}
          reviewRefreshing={bank.loading}
          onRetryReview={bank.reload}
        />
      </div>
      {todayTasks.length > 0 && (
        <section className="daily-completion">
          <strong id="daily-label">{locale === "ar" ? "إنجاز اليوم" : "Today's progress"}</strong>
          <span dir="ltr">{formatNumber(todayTasks.length - remainingTasks)} / {formatNumber(todayTasks.length)}</span>
          <progress aria-labelledby="daily-label" value={todayTasks.length - remainingTasks} max={todayTasks.length} />
        </section>
      )}
      <ContextualIntelligenceStrip surface="home" limit={1} compact />
      {RESCUE_ENABLED && user?.id && <RescueEntry key={user.id} userId={user.id} />}

      {materials.length > 0 && (
        <RecentSubjectsSection materials={materials} recentEntries={recent} locale={locale} />
      )}

      {otherRecent.length > 0 && <RecentContent sheetEntries={otherRecent} />}

      {/* The timetable loads independently; a delayed summary must not hide it. */}
      <div data-p2-stagger><MyGroupCard /></div>
    </div>
  </Page>;
}

function HomeSummaryPair({
  locale,
  hasActivePlans,
  remainingTasks,
  totalTasks,
  planLoading,
  dueCount,
  reviewLoading,
  reviewError = false,
  reviewRefreshing = false,
  onRetryReview
}) {
  const { t } = useI18n();
  const isAr = locale === "ar";

  let planSubtitle;
  if (planLoading) {
    planSubtitle = t("common.loading");
  } else if (remainingTasks > 0) {
    planSubtitle = isAr
      ? `متبقي ${formatNumber(remainingTasks)} مهام اليوم`
      : `${formatNumber(remainingTasks)} ${remainingTasks === 1 ? "task" : "tasks"} remaining today`;
  } else if (hasActivePlans && totalTasks > 0) {
    planSubtitle = isAr ? "أكملت مهام اليوم" : "All today's tasks complete";
  } else if (hasActivePlans) {
    planSubtitle = isAr ? "خطتك اليومية جاهزة" : "Your daily plan is ready";
  } else {
    planSubtitle = isAr ? "أنشئ خطتك الدراسية المرنة" : "Set up your Study Plan 3.0";
  }

  let reviewSubtitle;
  if (reviewLoading) {
    reviewSubtitle = t("common.loading");
  } else if (reviewError) {
    reviewSubtitle = t("dashboard.reviewUnavailable");
  } else if (dueCount > 0) {
    reviewSubtitle = isAr
      ? `${formatNumber(dueCount)} أسئلة جاهزة للمراجعة`
      : `${formatNumber(dueCount)} ${dueCount === 1 ? "item" : "items"} due for recall`;
  } else {
    reviewSubtitle = isAr ? "لا توجد مراجعات مستحقة حاليًا" : "No spaced reviews due right now";
  }

  return (
    <section
      className="home-summary-pair"
      data-testid="home-summary-pair"
      aria-label={isAr ? "ملخص اليوم" : "Today at a glance"}
      aria-busy={planLoading || reviewLoading}
    >
      <Link className="home-summary-link" data-testid="dashboard-plan-link" to="/study-plan">
        <span className="home-summary-left">
          <span className="home-summary-icon" aria-hidden="true"><Icon name="calendar" size={18} /></span>
          <span className="home-summary-copy">
            <strong>{t("nav.studyPlan")}</strong>
            <small>{planSubtitle}</small>
          </span>
        </span>
        <Icon className="home-summary-chevron dashboard-forward" name="chevron-right" size={17} aria-hidden="true" />
      </Link>

      {reviewError ? (
        <div
          className="home-summary-link"
          data-testid="dashboard-review-summary"
          role="status"
          aria-busy={reviewRefreshing}
        >
          <span className="home-summary-left">
            <span className="home-summary-icon is-warn" aria-hidden="true"><Icon name="target" size={18} /></span>
            <span className="home-summary-copy">
              <strong>{t("nav.review")}</strong>
              <small>{reviewSubtitle}</small>
            </span>
          </span>
          <button
            className="btn btn-soft compact"
            type="button"
            onClick={onRetryReview}
            disabled={reviewRefreshing}
          >
            {t(reviewRefreshing ? "common.loading" : "common.tryAgain")}
          </button>
        </div>
      ) : (
        <Link
          className={`home-summary-link${dueCount > 0 ? " is-due" : ""}`}
          data-testid="dashboard-review-link"
          aria-busy={reviewLoading}
          to={dueCount > 0 ? "/review/daily" : "/review"}
        >
          <span className="home-summary-left">
            <span className={`home-summary-icon${dueCount > 0 ? " is-warn" : ""}`} aria-hidden="true"><Icon name="target" size={18} /></span>
            <span className="home-summary-copy">
              <strong>{t("nav.review")}</strong>
              <small>{reviewSubtitle}</small>
            </span>
          </span>
          <Icon className="home-summary-chevron dashboard-forward" name="chevron-right" size={17} aria-hidden="true" />
        </Link>
      )}
    </section>
  );
}

function RecentSubjectsSection({ materials, recentEntries, locale }) {
  const isAr = locale === "ar";
  const recentOrder = new Map();
  recentEntries.forEach((entry, index) => {
    const slug = entry?.material?.slug;
    if (slug && !recentOrder.has(slug)) recentOrder.set(slug, index);
  });

  const sorted = [...materials].sort((a, b) => {
    const aIdx = recentOrder.has(a.slug) ? recentOrder.get(a.slug) : 999;
    const bIdx = recentOrder.has(b.slug) ? recentOrder.get(b.slug) : 999;
    return aIdx - bIdx;
  });
  const topThree = sorted.slice(0, 3);

  return (
    <section className="home-recent-subjects" aria-label={isAr ? "المواد الأخيرة" : "Recent Subjects"}>
      <div className="home-section-head">
        <h2>{isAr ? "المواد الأخيرة" : "Recent Subjects"}</h2>
        <Link className="home-section-link" to="/materials">
          <span>{isAr ? "كل المواد" : "All Materials"}</span>
          <Icon className="dashboard-forward" name="chevron-right" size={15} aria-hidden="true" />
        </Link>
      </div>
      <div className="home-subjects-grid">
        {topThree.map((mat) => {
          const tone = sheetCoverTone(mat);
          const total = Number(mat.sheetCount ?? mat.sheet_count ?? mat.sheets?.length ?? 0);
          const done = Number(mat.completedSheets ?? mat.completed_sheets ?? 0);
          const pct = Number.isFinite(mat.progressPercent)
            ? Math.round(mat.progressPercent)
            : (total > 0 ? Math.round((done / total) * 100) : 0);
          const href = mat.slug ? `/materials/catalog/${encodeURIComponent(mat.slug)}` : "/materials";
          return (
            <Link key={mat.slug || mat.id || mat.title} className="home-subject-card" to={href} data-tone={tone}>
              <div className="home-subject-top">
                <span className="home-subject-badge" aria-hidden="true">
                  <SubjectBanner material={mat} variant="cover" />
                </span>
                {total > 0 && <span className="home-subject-pct">{formatNumber(pct)}%</span>}
              </div>
              <div className="home-subject-copy">
                <strong dir="auto">{mat.title}</strong>
                {total > 0 && (
                  <small>
                    {isAr
                      ? `${formatNumber(done)} من ${formatNumber(total)} شيت`
                      : `${formatNumber(done)} of ${formatNumber(total)} sheets`}
                  </small>
                )}
              </div>
              <div className="home-subject-bar" aria-hidden="true">
                <span style={{ width: `${Math.min(100, Math.max(0, pct))}%` }} />
              </div>
            </Link>
          );
        })}
      </div>
    </section>
  );
}

function ContinueCard({ sheetEntry, materials = [], character = "none", theme, loading = false }) {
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
          {sheet && <p className="continue-sheet-eyebrow">{t("dashboard.lastOpened")}</p>}
          <h2 dir="auto">{sheet?.title || t("dashboard.startStudying")}</h2>
          {sheet && material ? <>
            <p className="progress-meta"><bdi dir={direction}>{material.title}</bdi></p>
            {position && <div className="continue-sheet-progress">
              <div className="continue-sheet-progress-labels"><span>{t("dashboard.readingPage", { page: position.page, total: position.total })}</span><span dir="ltr">{position.percent}%</span></div>
              <div className="continue-sheet-meter" role="progressbar" aria-label={t("dashboard.readingPosition")} aria-valuemin={0} aria-valuemax={100} aria-valuenow={position.percent} aria-valuetext={t("dashboard.readingPage", { page: position.page, total: position.total })}><span style={{ width: `${position.percent}%` }} /></div>
            </div>}
            <Link className="btn btn-primary" to={sheetEntry.path}>{t("dashboard.resumeSheet")}<Icon className="dashboard-forward" name="chevron-right" size={18} aria-hidden="true" /></Link>
          </> : <div className="continue-new-actions">
            <Link className="btn btn-primary" to="/materials">{t("dashboard.browseMaterials")}</Link>
            <Link className="btn btn-soft" to="/study-plan">{t("nav.studyPlan")}</Link>
          </div>}
        </div>
        {!sheet && character !== "none" && <div className="dashboard-art"><DashboardHero character={character} theme={theme} /></div>}
      </article>
    </section>
  );
}

function RecentContent({ sheetEntries }) {
  const { t } = useI18n();
  const visibleSheets = sheetEntries.slice(0, 3);
  return (
    <section className="home-recent-activity" aria-label={t("dashboard.recentSheets")}>
      <div className="home-section-head">
        <h2>{t("dashboard.recentSheets")}</h2>
      </div>
      <div className="home-activity-list">
        {visibleSheets.map((entry) => <RecentSheetLink key={entry.path} entry={entry} />)}
      </div>
    </section>
  );
}

function RecentSheetLink({ entry }) {
  const { t, direction } = useI18n();
  const { material, sheet, path } = entry;
  const displayName = sheet.number ? t("dashboard.sheetName", { name: material.title, number: sheet.number }) : material.title;
  const accessibleName = sheet.title ? `${sheet.title} · ${displayName}` : displayName;
  return (
    <Link className="home-activity-row" to={path} aria-label={t("materials.openNamed", { name: accessibleName })}>
      <span className="home-activity-icon" data-tone={sheetCoverTone(material)} aria-hidden="true">
        <Icon name="file" size={15} />
      </span>
      <span className="home-activity-copy">
        <strong dir="auto">{sheet.title}</strong>
        <small><bdi dir={direction}>{displayName}</bdi></small>
      </span>
      <Icon className="dashboard-forward home-activity-arrow" name="chevron-right" size={15} aria-hidden="true" />
    </Link>
  );
}

function DashboardHero({ character, theme }) {
  const { t } = useI18n();
  const characterLabel = t(character === "white" ? "dashboard.whiteCat" : "dashboard.blackCat");
  return <article className="scene-card" aria-label={t("dashboard.mascotScene")}><ResponsiveThemePreview className="scene-theme" character={character} theme={theme} alt={t("dashboard.mascotAlt", { character: characterLabel, theme })} sizes="(max-width: 639px) 64px, 144px" priority /></article>;
}
