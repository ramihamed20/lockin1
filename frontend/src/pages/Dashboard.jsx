import "../styles/route-dashboard.css";
import { ContextualIntelligenceStrip } from "../components/intelligence/ContextualIntelligenceStrip.jsx";
import "./dashboard.css";
import { SubjectCardArt } from "../components/learning/SubjectCardArt.jsx";
import { Link } from "react-router-dom";
import RescueEntry from "../rescue/RescueEntry.jsx";
import { RESCUE_ENABLED } from "../rescue/model.js";
import "../rescue/rescue.css";
import OfflineIndicator from "../offline/OfflineIndicator.jsx";
import { progressApi } from "../api/progress.js";
import { reviewApi } from "../api/review.js";
import { studyPlanV3Api } from "../api/studyPlanV3.js";
import { DashboardCardArt } from "../components/learning/DashboardCardArt.jsx";
import { Icon } from "../lib/icons.jsx";
import { getRecentOpenedCatalogSheets } from "../lib/materialCatalog.js";
import { recentStudyEntries } from "../lib/recentStudy.js";
import { useAsyncData } from "../hooks/useAsyncData.js";
import { Page, Skeleton } from "../components/ui/index.jsx";
import { ResponsiveThemePreview } from "../components/shared/ResponsiveThemePreview.jsx";
import { useI18n } from "../components/I18nProvider.jsx";
import { formatNumber } from "../lib/i18n.js";
import { MyGroupCard } from "../components/myGroup/MyGroupCard.jsx";
import { useCatalogMaterials } from "../hooks/useCatalogMaterials.js";
import { sheetCoverTone, sheetReadingPosition } from "../lib/sheetPresentation.js";
import { subjectCardStyle } from "../lib/subjectCards.js";

/**
 * Lock-in Visual Refresh Home:
 * Calm, focused landing page that preserves Lock-in's multi-page separation:
 * 1) Compact Resume Last Sheet (or New Student welcome)
 * 2) Illustrated study plan and review shortcuts
 * 3) Recent Subjects colorful 3D cards
 * 4) Recent Mistakes colorful card section
 * 5) Compact Recent Sheets list & My Group colorful card
 * 6) Quiet on-demand Starmo/Starsea intelligence strip
 * Detailed XP, levels, streaks, and analytics live on /progress.
 */
export default function Dashboard({ user, themeSettings, activeTheme }) {
  const { locale } = useI18n();
  const recentStudy = useAsyncData(signal => progressApi.recentCatalogStudy({ signal }), [user?.id], { cacheKey: "progress:recent" });
  const bank = useAsyncData(signal => reviewApi.getBank(user?.id || "", { signal }), [user?.id], { cacheKey: "review:bank" });
  const reviewQueue = useAsyncData(
    signal => reviewApi.getQueue(user?.id || "", { signal }).catch(() => null),
    [user?.id],
    { cacheKey: "review:queue" }
  );
  const todayPlan = useAsyncData(
    signal => studyPlanV3Api.getToday({ signal, user }).catch(() => null),
    [user?.id],
    { cacheKey: "studyPlanV3:today" }
  );
  const { materials, loading: materialsLoading } = useCatalogMaterials(user, { summary: true });

  const recent = recentStudyEntries(recentStudy.data?.results, getRecentOpenedCatalogSheets(user?.id));
  const otherRecent = recent.slice(1, 4);
  const dueCount = Number.isInteger(bank.data?.due_count) ? bank.data.due_count : (Number.isInteger(bank.data?.active_count) ? bank.data.active_count : 0);
  const recentMistakes = Array.isArray(reviewQueue.data?.results) ? reviewQueue.data.results.slice(0, 3) : [];

  const todayTasks = Array.isArray(todayPlan.data?.today_tasks) ? todayPlan.data.today_tasks : [];
  const remainingTasks = todayTasks.filter(task => task.status !== "completed" && task.status !== "done").length;
  const hasActivePlans = Array.isArray(todayPlan.data?.plans) && todayPlan.data.plans.length > 0;

  return <Page title="Dashboard" showHeading={false}>
    <div className="dashboard dashboard--refresh">
      <OfflineIndicator userId={user?.id} inline />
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
      <ContextualIntelligenceStrip surface="home" limit={1} compact />
      {RESCUE_ENABLED && user?.id && <RescueEntry key={user.id} userId={user.id} />}

      {(materials.length > 0 || materialsLoading) && (
        <RecentSubjectsSection
          materials={materials}
          recentEntries={recent}
          loading={materialsLoading && materials.length === 0}
          locale={locale}
        />
      )}

      <RecentMistakesSection
        mistakes={recentMistakes}
        loading={reviewQueue.loading && !reviewQueue.data}
        locale={locale}
      />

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

  const completed = totalTasks - remainingTasks;
  const percent = totalTasks > 0 ? Math.round(100 * completed / totalTasks) : 0;
  let planSubtitle;
  if (planLoading) {
    planSubtitle = t("common.loading");
  } else if (totalTasks > 0) {
    const count = formatNumber(completed);
    const total = formatNumber(totalTasks);
    planSubtitle = isAr
      ? `أنجزت ${count} من ${total} اليوم`
      : `${count} of ${total} done today`;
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
      <Link className="home-summary-link home-summary-link--plan" data-testid="dashboard-plan-link" aria-busy={planLoading} to="/study-plan">
        <span className="home-summary-copy">
          <strong>{t("nav.studyPlan")}</strong>
          {planLoading ? <Skeleton className="home-summary-skeleton-line" /> : <small>{planSubtitle}</small>}
        </span>
        {!planLoading && totalTasks > 0 && (
          <span className="home-summary-progress">
            <span className="daily-ring" style={/** @type {import("react").CSSProperties & { "--pct": string }} */ ({ "--pct": `${percent}%` })}>
              <b dir="ltr">{formatNumber(percent)}%</b>
            </span>
            <span className="home-summary-bar" aria-hidden="true">
              <span style={{ width: `${Math.min(100, Math.max(8, percent))}%` }} />
            </span>
          </span>
        )}
        <span className="home-summary-art-well" aria-hidden="true">
          <DashboardCardArt variant="plan" className="home-summary-art" />
        </span>
      </Link>

      {reviewError ? (
        <div
          className="home-summary-link home-summary-link--review home-summary-link--error"
          data-testid="dashboard-review-summary"
          role="status"
          aria-busy={reviewRefreshing}
        >
          <span className="home-summary-copy">
            <strong>{t("nav.review")}</strong>
            <small>{reviewSubtitle}</small>
          </span>
          <button
            className="btn btn-soft compact"
            type="button"
            onClick={onRetryReview}
            disabled={reviewRefreshing}
          >
            {t(reviewRefreshing ? "common.loading" : "common.tryAgain")}
          </button>
          <span className="home-summary-art-well" aria-hidden="true">
            <DashboardCardArt variant="review" className="home-summary-art" />
          </span>
        </div>
      ) : (
        <Link
          className={`home-summary-link home-summary-link--review${dueCount > 0 ? " is-due" : ""}`}
          data-testid="dashboard-review-link"
          aria-busy={reviewLoading}
          to={dueCount > 0 ? "/review/daily" : "/review"}
        >
          <span className="home-summary-copy">
            <strong>{t("nav.review")}</strong>
            {reviewLoading ? <Skeleton className="home-summary-skeleton-line" /> : <small>{reviewSubtitle}</small>}
          </span>
          {!reviewLoading && dueCount > 0 && (
            <span className="home-summary-progress">
              <span className="home-summary-pill" dir="ltr">{formatNumber(dueCount)}</span>
              <span className="home-summary-bar" aria-hidden="true">
                <span style={{ width: "68%" }} />
              </span>
            </span>
          )}
          <span className="home-summary-art-well" aria-hidden="true">
            <DashboardCardArt variant="review" className="home-summary-art" />
          </span>
        </Link>
      )}
    </section>
  );
}

function RecentSubjectsSection({ materials, recentEntries, loading = false, locale }) {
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
  const visibleSubjects = sorted.slice(0, 4);

  return (
    <section className="home-recent-subjects" aria-label={isAr ? "المواد الأخيرة" : "Recent Subjects"} aria-busy={loading}>
      <div className="home-section-head">
        <h2>{isAr ? "المواد الأخيرة" : "Recent Subjects"}</h2>
        <Link className="home-section-more" to="/materials">
          <span>{isAr ? "كل المواد" : "All subjects"}</span>
          <Icon className="dashboard-forward" name="chevron-right" size={15} aria-hidden="true" />
        </Link>
      </div>
      <div className="home-subjects-grid">
        {loading ? (
          Array.from({ length: 4 }, (_, index) => (
            <article key={index} className="skeleton-card skeleton-dash-subject" aria-hidden="true">
              <Skeleton className="skeleton-dash-card-title" />
              <Skeleton className="skeleton-dash-meter is-short" />
              <Skeleton className="skeleton-dash-art skeleton-dash-art--sm" />
            </article>
          ))
        ) : (
          visibleSubjects.map((mat) => {
            const total = Number(mat.sheetCount ?? mat.sheet_count ?? mat.sheets?.length ?? 0);
            const done = Number(mat.completedSheets ?? mat.completed_sheets ?? 0);
            const pct = Number.isFinite(mat.progressPercent)
              ? Math.round(mat.progressPercent)
              : (total > 0 ? Math.round((done / total) * 100) : 0);
            const fillWidth = pct > 0 ? Math.min(100, Math.max(8, pct)) : 0;
            const href = mat.slug ? `/materials/catalog/${encodeURIComponent(mat.slug)}` : "/materials";
            return (
              <Link
                key={mat.slug || mat.id || mat.title}
                className="home-subject-card home-subject-card--colorful"
                to={href}
                style={subjectCardStyle(mat)}
              >
                <div className="home-subject-head">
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
                  <span className="home-subject-art-well" aria-hidden="true">
                    <SubjectCardArt material={mat} className="home-subject-art" />
                  </span>
                </div>
                <div className="home-subject-progress">
                  <div className="home-subject-bar" aria-hidden="true">
                    <span style={{ width: `${fillWidth}%` }} />
                  </div>
                  <span className="home-subject-pct" dir="ltr">{formatNumber(pct)}%</span>
                </div>
              </Link>
            );
          })
        )}
      </div>
    </section>
  );
}

function RecentMistakesSection({ mistakes = [], loading = false, locale }) {
  const { t } = useI18n();
  const isAr = locale === "ar";

  return (
    <section className="home-recent-mistakes" aria-label={t("review.recentMistakes")} aria-busy={loading}>
      <div className="home-section-head">
        <h2>{t("review.recentMistakes")}</h2>
        <Link className="home-section-more" to="/review">
          <span>{isAr ? "مركز المراجعة" : "Review center"}</span>
          <Icon className="dashboard-forward" name="chevron-right" size={15} aria-hidden="true" />
        </Link>
      </div>
      {loading ? (
        <article className="skeleton-card skeleton-dash-mistake" aria-hidden="true">
          <div className="skeleton-dash-hero-copy">
            <Skeleton className="skeleton-dash-pill" />
            <Skeleton className="skeleton-dash-hero-title is-medium" />
            <Skeleton className="skeleton-dash-cta is-sm" />
          </div>
          <Skeleton className="skeleton-dash-art" />
        </article>
      ) : mistakes.length > 0 ? (
        <div className="home-mistakes-grid">
          {mistakes.map((item) => {
            const target = item.subject_key ? `/review/bank/${encodeURIComponent(item.subject_key)}` : "/review";
            const subjectLabel = item.subject_label || t("review.otherSubject");
            return (
              <Link
                key={item.id}
                className="home-mistake-card"
                to={target}
              >
                <div className="home-mistake-copy">
                  <span className="home-mistake-tag" dir="auto">{subjectLabel}</span>
                  <strong dir="auto">{item.prompt}</strong>
                  {item.mistake_count > 1 && (
                    <small>{t("review.missedTimes", { count: item.mistake_count })}</small>
                  )}
                </div>
                <span className="home-mistake-action" aria-hidden="true">
                  <span>{isAr ? "راجع الآن" : "Review now"}</span>
                  <Icon className="dashboard-forward" name="chevron-right" size={15} />
                </span>
                <span className="home-mistake-art-well" aria-hidden="true">
                  <SubjectCardArt artKey="mistakes" className="home-mistake-art" />
                </span>
              </Link>
            );
          })}
        </div>
      ) : (
        <Link className="home-mistake-card home-mistake-card--empty" to="/review">
          <div className="home-mistake-copy">
            <span className="home-mistake-tag">{isAr ? "بنك الأخطاء" : "Mistake Bank"}</span>
            <strong>{isAr ? "لا توجد أخطاء حديثة" : "No recent mistakes"}</strong>
            <small>{isAr ? "أخطاؤك في الأسئلة ستظهر هنا لمراجعتها بسرعة" : "Questions you miss will appear here for quick recall"}</small>
          </div>
          <span className="home-mistake-action" aria-hidden="true">
            <span>{isAr ? "افتح المراجعة" : "Open review"}</span>
            <Icon className="dashboard-forward" name="chevron-right" size={15} />
          </span>
          <span className="home-mistake-art-well" aria-hidden="true">
            <SubjectCardArt artKey="mistakes" className="home-mistake-art" />
          </span>
        </Link>
      )}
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
      <div className="skeleton-dash-hero-copy" aria-hidden="true">
        <Skeleton className="skeleton-dash-pill" />
        <Skeleton className="skeleton-dash-hero-title" />
        <Skeleton className="skeleton-dash-hero-sub" />
        <Skeleton className="skeleton-dash-meter" />
        <Skeleton className="skeleton-dash-cta" />
      </div>
      <Skeleton className="skeleton-dash-art skeleton-dash-art--lg" />
    </article>
  </section>;

  return (
    <section className={`continue-section${sheet ? " has-sheet" : ""}`} aria-label={t("dashboard.pickUp")}>
      <article className={`panel continue-card${sheet ? " continue-card--sheet" : ""}`}>
        {sheet ? (
          <>
            <div className="continue-sheet-content">
              <div className="continue-sheet-badges">
                <p className="continue-sheet-eyebrow">{t("dashboard.lastOpened")}</p>
                {sheet.number ? <span className="continue-sheet-num" dir="ltr">{String(sheet.number).padStart(2, "0")}</span> : null}
              </div>
              <h2 dir="auto">{sheet.title}</h2>
              {material && (
                <p className="progress-meta">
                  <bdi dir={direction}>{material.title}</bdi>
                </p>
              )}
              {position && (
                <div className="continue-sheet-progress">
                  <span className="continue-sheet-pct" dir="ltr">{position.percent}%</span>
                  <div className="continue-sheet-meter" role="progressbar" aria-label={t("dashboard.readingPosition")} aria-valuemin={0} aria-valuemax={100} aria-valuenow={position.percent} aria-valuetext={t("dashboard.readingPage", { page: position.page, total: position.total })}>
                    <span style={{ width: `${Math.max(8, position.percent)}%` }} />
                  </div>
                </div>
              )}
              <Link className="btn btn-primary continue-sheet-cta" to={sheetEntry.path}>
                <span>{t("dashboard.resumeSheet")}</span>
                <Icon className="dashboard-forward" name="chevron-right" size={17} aria-hidden="true" />
              </Link>
            </div>
            <span className="continue-sheet-art-frame" aria-hidden="true">
              <DashboardCardArt variant="sheet" className="continue-sheet-art" />
            </span>
          </>
        ) : (
          <>
            <div className="continue-sheet-content">
              <h2 dir="auto">
                <Link className="start-study" to="/materials">
                  {t("dashboard.startStudying")} <Icon className="dashboard-forward" name="chevron-right" size={18} />
                </Link>
              </h2>
            </div>
            {!sheet && character !== "none" && <div className="dashboard-art"><DashboardHero character={character} theme={theme} /></div>}
          </>
        )}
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
