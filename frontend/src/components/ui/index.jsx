import { StudentStateArt } from "./StudentStateArt.jsx";
import SettingsSkeleton from "../settings/SettingsSkeleton.jsx";
import { WorkspaceDocumentSkeleton } from "./WorkspaceDocumentSkeleton.jsx";
import { userErrorMessage, userFieldErrors } from "../../lib/userErrors.js";
import { createContext, Suspense, useContext, useEffect, useMemo, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { Icon } from "../../lib/icons.jsx";
import { LockinIcon } from "../../lib/lockinIcons.jsx";
import { usePageTitle } from "../../hooks/usePageTitle.js";
import { isFeatureComingSoon } from "../../lib/featureAvailability.js";
import { pageIcons } from "../../lib/pageIcons.js";
import { routeMetadata } from "../../lib/routeMetadata.js";
import { translate } from "../../lib/i18n.js";
import { useI18n } from "../I18nProvider.jsx";
import { EXPRESSIVE_MOTION } from "../../lib/motionVariant.js";
import { useMotionPolicy } from "../motion/MotionProvider.jsx";
import ExpressiveRoutes from "../motion/ExpressiveRoutes.jsx";
import { useMotionRouteRegion } from "../motion/useMotionRouteRegion.js";
import { cssVars } from "../../lib/utils.js";

/** @type {import("react").Context<boolean>} */
const PageIdentityContext = createContext(false);
/** True inside a Page that prints its own visible title. */
/** @type {import("react").Context<boolean>} */
const PageHeadingContext = createContext(false);
const RouteLoadingStart = createContext(null);
const ROUTE_SKELETON_DELAY = 160;

/**
 * `width="reading"` sets the page in the one reading column list and detail
 * screens share (catalogue, questions, review, inbox, account). Pages that lay
 * content side by side (dashboard, progress, settings, workspaces) leave it off.
 */
export function Page({ title, subtitle = "", children, showHeading = false, headingHandled = false, width = "", motionStage = "ready", routeFallback = false }) {
  const motionRegion = useMotionRouteRegion(motionStage);
  usePageTitle(title);
  const location = useLocation();
  const { t } = useI18n();
  const metadata = routeMetadata(location.pathname, t);
  const englishMetadata = routeMetadata(location.pathname, (key) => translate("en", key));
  const resolvedTitle = !title || title === englishMetadata.h1 ? metadata.h1 : title;
  return (
    <PageIdentityContext.Provider value={true}>
      <PageHeadingContext.Provider value={Boolean(showHeading || headingHandled)}>
        <div className={width ? `page page--${width}` : "page"} ref={motionRegion.ref} data-motion-route={motionRegion.active || undefined} data-route-fallback={routeFallback || undefined}>
          {showHeading && <header className="section-heading"><h1 dir="auto"><LockinIcon name={pageIcons[metadata.key]} size={24} />{resolvedTitle}</h1>{subtitle && <p dir="auto">{subtitle}</p>}</header>}
          {!showHeading && !headingHandled && <h1 className="visually-hidden" dir="auto">{resolvedTitle}</h1>}
          {children}
        </div>
      </PageHeadingContext.Provider>
    </PageIdentityContext.Provider>
  );
}

export function ProgressLine({ value }) {
  const safeValue = Math.max(0, Math.min(100, Number(value) || 0));
  return (
    <div className="progress-line" role="progressbar" aria-label={`${safeValue}% complete`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={safeValue}>
      <span style={{ width: `${safeValue}%` }}>{safeValue >= 30 ? `${safeValue}%` : ""}</span>
    </div>
  );
}

export function ListRow({ title, meta, icon, action }) {
  return (
    <article className="list-row">
      <span className="stat-icon"><Icon name={icon} /></span>
      <div><h2 dir="auto">{title}</h2><p dir="auto">{meta}</p></div>
      {action || <Icon name="chevron-right" size={18} />}
    </article>
  );
}

/**
 * An empty state is one of the few places worth a concept icon: it is large,
 * it is the only thing on screen, and it is naming a part of the product
 * rather than an action. Pass `icon` with a Lock-in concept name to say which
 * part. Callers that pass nothing keep the generic mark they already had.
 *
 * The icon is decorative here -- the heading and the body text carry the
 * meaning, so it stays out of the accessibility tree.
 */
export function EmptyState({ title, text = "", icon = "", action = null }) {
  // `action` ({ label, to }) turns an ending into a next step: an empty list
  // offers the one place that would fill it.
  return <article className="empty-state student-state">{icon ? <LockinIcon name={icon} size={34} /> : <StudentStateArt kind="empty" />}<h2 dir="auto">{title}</h2>{text && <p dir="auto">{text}</p>}{action && <Link className="btn btn-soft compact empty-state-action" to={action.to}>{action.label}</Link>}</article>;
}

/** Shared decorative placeholder. Keep geometry with the loaded component;
 * only the unified loading stylesheet controls tone and pulse. */
export function Skeleton({ className = "", style = undefined, shape = "line" }) {
  return <span className={`skeleton skeleton--${shape} ${className}`.trim()} style={style} aria-hidden="true" />;
}

export function SkeletonText({ lines = 2, className = "" }) {
  return <span className={`skeleton-text ${className}`.trim()} aria-hidden="true">{Array.from({ length: lines }, (_, index) => <Skeleton key={index} />)}</span>;
}

export function SkeletonAvatar({ className = "" }) {
  return <Skeleton shape="circle" className={`skeleton-avatar ${className}`.trim()} />;
}

export function SkeletonButton({ className = "" }) {
  return <Skeleton shape="pill" className={`skeleton-button ${className}`.trim()} />;
}

function SkeletonCard({ children, className = "" }) {
  return <article className={`skeleton-card ${className}`.trim()} aria-hidden="true">{children}</article>;
}

function SkeletonHeader() {
  // Under a page that already prints its real title, placeholder bars for a
  // title would only stack a second, fake heading beneath the real one.
  const headingVisible = useContext(PageHeadingContext);
  if (headingVisible) return null;
  return <header className="skeleton-page-heading"><Skeleton className="skeleton-kicker" /><Skeleton className="skeleton-title" /><Skeleton className="skeleton-subtitle" /></header>;
}

function CardGridSkeleton({ count = 6, card = "standard" }) {
  return <section className={`skeleton-card-grid skeleton-card-grid--${card}`} aria-hidden="true">{Array.from({ length: count }, (_, index) => (
    <SkeletonCard key={index} className={`skeleton-card--${card}`}>
      <div className="skeleton-card-heading"><SkeletonAvatar /><SkeletonText lines={2} /></div>
      <Skeleton className="skeleton-card-meta" />
      <SkeletonButton />
    </SkeletonCard>
  ))}</section>;
}

function RankSkeleton() {
  return <div className="skeleton-page" aria-hidden="true">
    <SkeletonCard><SkeletonAvatar /><SkeletonText /></SkeletonCard>
    <div className="skeleton-podium">{[0, 1, 2].map(i => <Skeleton key={i} />)}</div>
    <GroupedListSkeleton />
  </div>;
}

function DashboardSkeleton() {
  // Mirrors the current Dashboard silhouette so nothing reflows on arrival:
  // Last Opened Sheet hero + Study Plan/Review pair, 2x2 Recent Subjects,
  // Recent Mistakes card, and My Group card.
  return <div className="skeleton-page skeleton-page--dashboard">
    <div className="skeleton-dash-overview">
      <SkeletonCard className="skeleton-continue-card skeleton-dash-hero">
        <div className="skeleton-dash-hero-copy">
          <Skeleton className="skeleton-dash-pill" />
          <Skeleton className="skeleton-dash-hero-title" />
          <Skeleton className="skeleton-dash-hero-sub" />
          <Skeleton className="skeleton-dash-meter" />
          <Skeleton className="skeleton-dash-cta" />
        </div>
        <Skeleton className="skeleton-dash-art skeleton-dash-art--lg" />
      </SkeletonCard>
      <div className="skeleton-dash-pair">
        {Array.from({ length: 2 }, (_, index) => (
          <SkeletonCard key={index} className="skeleton-dash-shortcut">
            <div className="skeleton-dash-shortcut-copy">
              <Skeleton className="skeleton-dash-card-title" />
              <Skeleton className="skeleton-dash-card-sub" />
              <Skeleton className="skeleton-dash-card-sub is-short" />
            </div>
            <Skeleton className="skeleton-dash-art" />
          </SkeletonCard>
        ))}
      </div>
    </div>

    <section className="skeleton-dash-section">
      <div className="skeleton-dash-section-head">
        <Skeleton className="skeleton-section-heading" />
        <Skeleton className="skeleton-dash-more" />
      </div>
      <div className="skeleton-dash-subjects">
        {Array.from({ length: 4 }, (_, index) => (
          <SkeletonCard key={index} className="skeleton-dash-subject">
            <Skeleton className="skeleton-dash-card-title" />
            <Skeleton className="skeleton-dash-meter is-short" />
            <Skeleton className="skeleton-dash-art skeleton-dash-art--sm" />
          </SkeletonCard>
        ))}
      </div>
    </section>

    <section className="skeleton-dash-section">
      <div className="skeleton-dash-section-head">
        <Skeleton className="skeleton-section-heading" />
        <Skeleton className="skeleton-dash-more" />
      </div>
      <SkeletonCard className="skeleton-dash-mistake">
        <div className="skeleton-dash-hero-copy">
          <Skeleton className="skeleton-dash-pill" />
          <Skeleton className="skeleton-dash-hero-title is-medium" />
          <Skeleton className="skeleton-dash-cta is-sm" />
        </div>
        <Skeleton className="skeleton-dash-art" />
      </SkeletonCard>
    </section>

    <SkeletonCard className="skeleton-dash-group">
      <div className="skeleton-dash-group-head">
        <Skeleton className="skeleton-dash-group-icon" />
        <div className="skeleton-dash-group-text">
          <Skeleton className="skeleton-dash-card-title" />
          <Skeleton className="skeleton-dash-card-sub" />
        </div>
      </div>
      <div className="skeleton-dash-group-pills">
        <Skeleton className="skeleton-dash-pill" />
        <Skeleton className="skeleton-dash-pill" />
      </div>
      <Skeleton className="skeleton-dash-cta is-sm" />
      <Skeleton className="skeleton-dash-art" />
    </SkeletonCard>
  </div>;
}

function MaterialBackSkeleton() {
  return <div className="material-placeholder-back" aria-hidden="true">
    <Skeleton className="material-placeholder-arrow" />
    <Skeleton className="material-placeholder-label" />
  </div>;
}

function MaterialDetailSkeleton({ variant }) {
  const subject = variant === "material-subject";
  const personal = variant === "material-personal";
  return <div className="skeleton-page material-placeholder" aria-hidden="true">
    <MaterialBackSkeleton />
    <SkeletonCard className="material-placeholder-hero">
      <SkeletonText /><SkeletonAvatar />
    </SkeletonCard>
    {subject && <SkeletonCard className="material-placeholder-branch">
      <SkeletonAvatar /><SkeletonText /><SkeletonAvatar />
    </SkeletonCard>}
    {!subject && <Skeleton className="material-placeholder-section" />}
    <div className="material-placeholder-grid">
      {Array.from({ length: subject ? 4 : personal ? 3 : 2 }, (_, index) => (
        <SkeletonCard key={index} className="material-placeholder-card">
          <div className="skeleton-card-heading"><SkeletonAvatar /><SkeletonText /></div>
          {!personal && <div className="material-placeholder-actions">
            {subject && <Skeleton className="skeleton-card-meta" />}<SkeletonButton />
          </div>}
        </SkeletonCard>
      ))}
    </div>
  </div>;
}

function SheetLibrarySkeleton() {
  const { search } = useLocation();
  return <div className="skeleton-page skeleton-page--sheet-library">{new URLSearchParams(search).has("year") && <MaterialBackSkeleton />}<section className="skeleton-sheet-library-grid">{Array.from({ length: 4 }, (_, index) => <SkeletonCard className="skeleton-sheet-library-card" key={index}><Skeleton className="skeleton-sheet-library-cover" /><div className="skeleton-sheet-library-copy"><SkeletonText lines={3} /><div className="skeleton-sheet-library-footer"><Skeleton className="skeleton-sheet-library-meta" /><SkeletonAvatar /></div></div></SkeletonCard>)}</section></div>;
}

function MaterialsListSkeleton({ sheets = false }) {
  return <div className={`skeleton-page skeleton-page--materials${sheets ? " is-sheets" : ""}`}><SkeletonHeader /><section className="skeleton-material-grid">{Array.from({ length: sheets ? 6 : 5 }, (_, index) => <SkeletonCard className="skeleton-material-row" key={index}><SkeletonAvatar /><div><SkeletonText lines={2} /></div><Skeleton className="skeleton-row-end" /></SkeletonCard>)}</section></div>;
}

function SheetSkeleton() {
  return <div className="skeleton-page skeleton-page--sheet"><Skeleton className="skeleton-breadcrumb" /><SkeletonCard className="skeleton-sheet-primary"><div className="skeleton-card-heading"><SkeletonAvatar /><SkeletonText lines={3} /></div><SkeletonButton /></SkeletonCard><section className="skeleton-sheet-options">{Array.from({ length: 3 }, (_, index) => <SkeletonCard className="skeleton-material-row" key={index}><SkeletonAvatar /><SkeletonText lines={2} /><Skeleton className="skeleton-row-end" /></SkeletonCard>)}</section></div>;
}

function ProfileSkeleton() {
  return <div className="skeleton-page skeleton-page--profile skeleton-profile-v2"><SkeletonCard className="skeleton-profile-v2-card"><SkeletonAvatar className="skeleton-avatar--profile" /><SkeletonText lines={4} /></SkeletonCard><SkeletonCard className="skeleton-profile-v2-activity"><Skeleton className="skeleton-heatmap" /></SkeletonCard></div>;
}

function ProgressSkeleton() {
  return <div className="skeleton-page skeleton-page--progress"><SkeletonCard className="skeleton-level-hero"><Skeleton className="skeleton-level-orb" /><SkeletonText lines={3} /><Skeleton className="skeleton-arc" /></SkeletonCard><CardGridSkeleton count={3} card="stat" /><section className="skeleton-two-column"><SkeletonCard><SkeletonText lines={2} />{Array.from({ length: 5 }, (_, index) => <div className="skeleton-list-row" key={index}><SkeletonAvatar /><SkeletonText lines={2} /></div>)}</SkeletonCard><SkeletonCard><SkeletonText lines={2} /><Skeleton className="skeleton-calendar" /></SkeletonCard></section></div>;
}

function QuizSkeleton({ result = false }) {
  return <div className="skeleton-page skeleton-page--quiz">{result ? <><SkeletonCard className="skeleton-result-hero"><SkeletonText lines={3} /><CardGridSkeleton count={3} card="stat" /></SkeletonCard><CardGridSkeleton count={4} card="row" /></> : <><SkeletonCard className="skeleton-question-card"><SkeletonText lines={3} />{Array.from({ length: 4 }, (_, index) => <div className="skeleton-answer" key={index}><Skeleton className="skeleton-radio" /><Skeleton className="skeleton-answer-line" /></div>)}<div className="skeleton-question-actions"><SkeletonButton /><SkeletonButton /></div></SkeletonCard></>}</div>;
}

function DocumentSkeleton() {
  return <WorkspaceDocumentSkeleton showChrome />;
}

/** A single grouped-list silhouette shared by inbox, admin and short result lists. */
function GroupedListSkeleton({ count = 5 }) {
  return <div className="skeleton-page skeleton-page--grouped-list">
    <SkeletonCard className="skeleton-grouped-card">
      <div className="skeleton-grouped-heading"><Skeleton className="skeleton-section-heading" /><Skeleton className="skeleton-grouped-chip" /></div>
      {Array.from({ length: count }, (_, index) => <div className="skeleton-grouped-row" key={index}>
        <SkeletonAvatar className="skeleton-grouped-avatar" />
        <SkeletonText lines={2} />
        <Skeleton className="skeleton-grouped-trailing" />
      </div>)}
    </SkeletonCard>
  </div>;
}

/** The review centre is a daily action, smaller weekly card, then subject rows. */
function ReviewSkeleton() {
  return <div className="skeleton-page skeleton-page--review">
    <SkeletonCard className="skeleton-review-primary">
      <div className="skeleton-review-heading"><SkeletonAvatar /><SkeletonText lines={2} /></div>
      <Skeleton className="skeleton-review-description" />
      <div className="skeleton-review-actions"><SkeletonButton /><SkeletonButton /></div>
    </SkeletonCard>
    <SkeletonCard className="skeleton-review-secondary">
      <div className="skeleton-review-heading"><SkeletonAvatar /><SkeletonText lines={2} /></div>
      <SkeletonButton />
    </SkeletonCard>
    <Skeleton className="skeleton-section-heading" />
    <GroupedListSkeleton count={3} />
  </div>;
}

/** Same hierarchy as the plan: day selector, today's tasks and weekly progress. */
function StudentTabsSkeleton({ count }) {
  return <SkeletonCard className="sk-student-tabs">
    {Array.from({ length: count }, (_, i) => <div key={i}><Skeleton className="sk-tab-icon" /><Skeleton className="sk-tab-label" /></div>)}
  </SkeletonCard>;
}

function StudentHeroSkeleton({ variant }) {
  return <SkeletonCard className={`sk-student-hero sk-${variant}-hero`}>
    <div className="sk-student-copy">
      <Skeleton className="skeleton-kicker" />
      <Skeleton className={variant === "wallet" ? "sk-balance" : "skeleton-title"} />
      {variant === "study-plan" && <SkeletonText lines={2} />}
      {variant !== "store" && <SkeletonButton />}
    </div>
    <Skeleton className="sk-student-art" />
  </SkeletonCard>;
}

function StudyPlanSkeleton() {
  return <div className="skeleton-page skeleton-page--study-plan" aria-hidden="true">
    <div className="skeleton-plan-heading"><SkeletonText lines={2} /><SkeletonButton /></div>
    <StudentTabsSkeleton count={4} />
    <StudentHeroSkeleton variant="study-plan" />
    <div className="sk-plan-stats">
      {[0, 1, 2, 3].map(i => <SkeletonCard key={i}><SkeletonText /></SkeletonCard>)}
    </div>
    <SkeletonCard className="skeleton-plan-week">
      {Array.from({ length: 7 }, (_, index) => <div className="skeleton-plan-day" key={index}>
        <Skeleton className="skeleton-plan-day-label" /><Skeleton shape="circle" className="skeleton-plan-day-date" />
      </div>)}
    </SkeletonCard>
  </div>;
}

function StoreSkeleton() {
  return <div className="skeleton-page skeleton-page--store" aria-hidden="true">
    <StudentHeroSkeleton variant="store" />
    <StudentTabsSkeleton count={3} />
    <div className="sk-store-grid">
      {[0, 1, 2].map(i => <SkeletonCard className="sk-store-theme" key={i}>
        <Skeleton className="sk-store-preview" />
        <SkeletonText />
        <div className="sk-store-actions"><SkeletonButton /><SkeletonButton /></div>
      </SkeletonCard>)}
    </div>
  </div>;
}

function WalletSkeleton() {
  return <div className="skeleton-page skeleton-page--wallet" aria-hidden="true">
    <div className="skeleton-plan-heading"><Skeleton className="skeleton-title" /><SkeletonButton /></div>
    <StudentHeroSkeleton variant="wallet" />
    <SkeletonCard className="sk-wallet-history">
      <Skeleton className="skeleton-title" />
      {[0, 1, 2].map(i => <div className="skeleton-list-row" key={i}>
        <SkeletonAvatar /><SkeletonText /><Skeleton className="sk-wallet-amount" />
      </div>)}
    </SkeletonCard>
  </div>;
}

function NotificationsSkeleton() {
  return <div className="skeleton-page skeleton-page--notifications">
    <div className="skeleton-notification-filters"><SkeletonButton /><SkeletonButton /></div>
    <GroupedListSkeleton count={6} />
  </div>;
}

function PaperSetupSkeleton() {
  return <div className="skeleton-page skeleton-paper-setup" aria-hidden="true">
    <SkeletonCard className="skeleton-paper-banner">
      <div className="skeleton-paper-copy">
        <Skeleton className="skeleton-kicker" />
        <Skeleton className="skeleton-title" />
        <Skeleton className="skeleton-paper-steps" />
      </div>
      <Skeleton className="skeleton-paper-art" />
    </SkeletonCard>
    <GroupedListSkeleton count={4} />
  </div>;
}

function LockInModeSkeleton() {
  if (isFeatureComingSoon("lock-in")) {
    return <div className="skeleton-focus-preview" aria-hidden="true">
      <SkeletonCard className="skeleton-focus-card">
        <Skeleton shape="circle" className="skeleton-focus-art" />
        <SkeletonButton />
        <Skeleton className="skeleton-title" />
        <Skeleton className="skeleton-focus-action" />
        <Skeleton className="skeleton-focus-action" />
      </SkeletonCard>
    </div>;
  }
  return <div className="skeleton-page skeleton-page--lock-in">
    <SkeletonCard className="skeleton-lockin-hero"><Skeleton className="skeleton-lockin-title" /><SkeletonText lines={2} /><Skeleton className="skeleton-lockin-orbit" /></SkeletonCard>
    <div className="skeleton-lockin-modes">
      {Array.from({ length: 2 }, (_, index) => <SkeletonCard key={index} className="skeleton-lockin-mode"><SkeletonAvatar /><SkeletonText lines={2} /><SkeletonButton /></SkeletonCard>)}
    </div>
  </div>;
}

function AdminOverviewSkeleton() {
  const rows = (count) => Array.from({ length: count }, (_, index) => (
    <div className="skeleton-admin-row" key={index}>
      <SkeletonAvatar />
      <SkeletonText lines={2} />
      <Skeleton className="skeleton-admin-count" />
    </div>
  ));
  return <div className="skeleton-page skeleton-admin-overview">
    <SkeletonCard className="skeleton-admin-attention"><div className="skeleton-admin-heading"><Skeleton className="skeleton-admin-title" /><Skeleton className="skeleton-chip" /></div>{rows(5)}</SkeletonCard>
    <SkeletonCard className="skeleton-admin-glance"><Skeleton className="skeleton-admin-title" /><div className="skeleton-admin-stats">{Array.from({ length: 4 }, (_, index) => <div key={index}><Skeleton className="skeleton-admin-label" /><Skeleton className="skeleton-admin-value" /><Skeleton className="skeleton-admin-meta" /></div>)}</div></SkeletonCard>
    <div className="skeleton-admin-secondary">
      <SkeletonCard className="skeleton-admin-health"><Skeleton className="skeleton-admin-title" /><div className="skeleton-admin-stats">{Array.from({ length: 3 }, (_, index) => <div key={index}><Skeleton className="skeleton-admin-label" /><Skeleton className="skeleton-admin-value" /></div>)}</div>{rows(2)}</SkeletonCard>
      <SkeletonCard className="skeleton-admin-chart-card"><div className="skeleton-admin-heading"><SkeletonText lines={2} /><Skeleton className="skeleton-admin-range" /></div><Skeleton className="skeleton-admin-chart" /><Skeleton className="skeleton-admin-chart-meta" /></SkeletonCard>
    </div>
    <SkeletonCard className="skeleton-admin-recent"><Skeleton className="skeleton-admin-title" />{rows(3)}</SkeletonCard>
  </div>;
}

function StandardSkeleton({ variant }) {
  if (variant === "admin-detail") return <div className="skeleton-page"><SkeletonText lines={3} /><SkeletonCard><SkeletonText lines={6} /></SkeletonCard><SkeletonCard><SkeletonText lines={4} /></SkeletonCard></div>;
  if (variant === "admin-list") return <div className="skeleton-page"><SkeletonCard className="skeleton-list-card">{Array.from({ length: 5 }, (_, index) => <div className="skeleton-list-row" key={index}><SkeletonAvatar /><SkeletonText lines={2} /><SkeletonButton /></div>)}</SkeletonCard></div>;
  if (variant === "admin-form") return <div className="skeleton-page"><SkeletonCard><SkeletonText lines={2} />{Array.from({ length: 4 }, (_, index) => <div className="skeleton-list-row" key={index}><SkeletonText lines={2} /><SkeletonButton /></div>)}</SkeletonCard></div>;
  if (variant === "admin-overview") return <AdminOverviewSkeleton />;
  if (variant === "ranked") return <RankSkeleton />;
  if (variant === "wallet") return <WalletSkeleton />;
  if (variant === "store") return <StoreSkeleton />;
  if (variant === "settings") return <SettingsSkeleton />;
  if (variant === "list") return <GroupedListSkeleton />;
  if (variant === "review") return <ReviewSkeleton />;
  if (variant === "study-plan") return <StudyPlanSkeleton />;
  if (variant === "notifications") return <NotificationsSkeleton />;
  if (variant === "paper-session") return <div className="skeleton-page skeleton-paper-session" aria-hidden="true">
    <Skeleton className="skeleton-paper-timer" />
    <Skeleton className="skeleton-paper-search" />
    <Skeleton className="skeleton-paper-player" />
    <SkeletonText />
  </div>;
  if (variant === "paper-setup") return <PaperSetupSkeleton />;
  if (variant === "lock-in") return <LockInModeSkeleton />;
  if (variant === "dashboard") return <DashboardSkeleton />;
  if (variant === "profile") return <ProfileSkeleton />;
  if (variant === "progress") return <ProgressSkeleton />;
  if (variant === "quiz") return <QuizSkeleton />;
  if (variant === "result") return <QuizSkeleton result />;
  if (variant === "document") return <DocumentSkeleton />;
  if (variant === "material-list") return <MaterialsListSkeleton />;
  if (["material-subject", "material-editions", "material-personal"].includes(variant)) return <MaterialDetailSkeleton variant={variant} />;
  if (variant === "sheet-library") return <SheetLibrarySkeleton />;
  if (variant === "card-list") return <MaterialsListSkeleton sheets />;
  if (variant === "sheet") return <SheetSkeleton />;
  return <div className="skeleton-page skeleton-page--grid"><SkeletonHeader /><CardGridSkeleton count={6} card={variant === "list" ? "row" : "standard"} /></div>;
}

function loadingVariant(pathname) {
  if (/^\/operations\/admin\/(overview|analytics)/.test(pathname)) return "admin-overview";
  if (/^\/operations\/admin\/(settings|system)/.test(pathname)) return "admin-form";
  if (/^\/operations\/admin\//.test(pathname)) return "admin-list";
  if (/^\/(dashboard)?$/.test(pathname)) return "dashboard";
  if (pathname.startsWith("/ranked")) return "ranked";
  if (/^\/profile/.test(pathname)) return "profile";
  if (/^\/progress/.test(pathname)) return "progress";
  if (pathname === "/paper-workspace") return "paper-setup";
  if (/\/workspace|^\/focus\/|^\/materials\/catalog\/[^/]+\/sheets\/[^/]+\/summary$/.test(pathname)) return "document";
  if (/\/results?\//.test(pathname)) return "result";
  if (/^\/questions\/(attempts|quizzes)\/|^\/questions\/categories\/mix$|^\/questions\/categories\/[^/]+\/subjects\/[^/]+\/sheets\/[^/]+$/.test(pathname)) return "quiz";
  if (pathname === "/materials") return "sheet-library";
  if (/^\/materials\/catalog\/[^/]+$/.test(pathname)) return "material-subject";
  if (/^\/materials\/catalog\/[^/]+\/mine$/.test(pathname)) return "material-personal";
  if (/^\/materials\/catalog\/[^/]+\/sheets\/[^/]+$/.test(pathname)) return "material-editions";
  if (/^\/questions\/categories\/[^/]+\/subjects\/[^/]+$/.test(pathname)) return "card-list";
  if (/^\/questions\/categories\/[^/]+$/.test(pathname)) return "material-list";
  if (pathname === "/store") return "store";
  if (pathname === "/wallet") return "wallet";
  if (pathname === "/settings") return "settings";
  if (/^\/review\/(daily$|weekly$|bank\/)/.test(pathname)) return "quiz";
  if (pathname.startsWith("/review/source/")) return "sheet";
  if (pathname === "/review/bank") return "list";
  if (/^\/review(?:\/|$)/.test(pathname)) return "review";
  if (/^\/study-plan(?:\/|$)/.test(pathname)) return "study-plan";
  if (/^\/notifications(?:\/|$)/.test(pathname)) return "notifications";
  if (/^\/lock-in(?:\/|$)|^\/lockin(?:\/|$)/.test(pathname)) return "lock-in";
  if (/^\/(bookmarks|community|memory|achievements|subscription|my-group|analysis)/.test(pathname)) return "list";
  return "grid";
}

export function LoadingPanel({ variant = "auto", routePending = false }) {
  const hasPageIdentity = useContext(PageIdentityContext);
  const startedAt = useContext(RouteLoadingStart);
  const location = useLocation();
  const { t } = useI18n();
  const metadata = routeMetadata(location.pathname, t);
  const resolvedVariant = variant === "auto" ? loadingVariant(location.pathname.replace(/\/+$/, "") || "/") : variant;
  const clock = routePending && resolvedVariant !== "document" ? startedAt : null;
  const panel = <LoadingSurface key={clock} startedAt={clock} variant={resolvedVariant} routePending={routePending}
    label={t("common.loading")} heading={hasPageIdentity ? "" : metadata.h1} />;
  if (!routePending || (resolvedVariant === "settings" && hasPageIdentity)) return panel;
  return <div className="route-loading" data-route-loading={resolvedVariant}>{panel}</div>;
}

// Both Suspense and the first data read use the same deadline and animation phase.
function LoadingSurface({ startedAt, variant, routePending, label, heading }) {
  const [phase, setPhase] = useState(() => {
    if (startedAt === null) return 0;
    const remaining = ROUTE_SKELETON_DELAY - (performance.now() - startedAt);
    return remaining > 0 ? null : remaining;
  });
  useEffect(() => {
    if (phase !== null) return undefined;
    const remaining = () => ROUTE_SKELETON_DELAY - (performance.now() - startedAt);
    const timer = window.setTimeout(() => setPhase(Math.min(0, remaining())), Math.max(0, remaining()));
    return () => window.clearTimeout(timer);
  }, [startedAt, phase]);
  if (phase === null) return null;
  return (
    <section data-p2-route-unit={routePending || undefined} className={`loading-panel loading-panel--${variant}`}
      style={cssVars({ "--loading-phase": phase + "ms" })} aria-label={label} aria-busy="true" data-skeleton-system="cupertino">
      <span className="visually-hidden" role="status">{label}</span>
      {heading && <h1 className="visually-hidden">{heading}</h1>}
      <StandardSkeleton variant={variant} />
    </section>
  );
}

export function RouteLoadingBoundary({ children }) {
  const location = useLocation();
  const { direction, enabled } = useMotionPolicy();
  const startedAt = useMemo(() => ({ key: location.key, at: performance.now() }), [location.key]);
  const params = new URLSearchParams(location.search);
  const visit = location.pathname + (params.has("curriculum") || location.pathname === "/materials" && params.has("year") ? location.search : "");
  const content = <Suspense fallback={<RouteLoadingPage />}>{children}</Suspense>;
  return <RouteLoadingStart.Provider value={startedAt.at}>
    {EXPRESSIVE_MOTION && enabled ? <ExpressiveRoutes path={location.pathname} visit={visit} direction={direction}>{content}</ExpressiveRoutes> : content}
  </RouteLoadingStart.Provider>;
}

export function RouteLoadingPage() {
  const { pathname } = useLocation();
  const { t } = useI18n();
  const path = pathname.replace(/\/+$/, "") || "/";
  const variant = loadingVariant(path);
  const frame = ROUTE_LOADING_FRAMES[path]
    ?? (variant === "material-subject" ? { width: "sheets", hideHeading: true } : null)
    ?? (["material-editions", "material-personal"].includes(variant) ? { width: "reading", hideHeading: true } : null)
    ?? (variant === "document" ? { width: "", titleKey: path.endsWith("/summary") ? "materials.sheetSummary" : "route.focus" } : null)
    ?? (path.startsWith("/questions/") ? { width: "reading" } : null);
  return <Page width={frame?.width} title={frame?.titleKey ? t(frame.titleKey) : ""} motionStage="pending" routeFallback showHeading={Boolean(frame && !frame.hideHeading)}>
    <LoadingPanel variant={variant} routePending />
  </Page>;
}

/** Routes whose loaded screen opens with a large title (the route's own name
 * unless `titleKey` says otherwise) and the column it sits in. */
const ROUTE_LOADING_FRAMES = {
  "/materials": { width: "sheets", hideHeading: true },
  "/questions": { width: "reading", hideHeading: true },
  "/review": { width: "reading", hideHeading: true },
  "/review/bank": { width: "reading", titleKey: "review.bank", hideHeading: true },
  "/paper-workspace": { width: "", titleKey: "route.paperWorkspace", hideHeading: true },
  "/search": { width: "reading", hideHeading: true },
  "/bookmarks": { width: "reading", hideHeading: true },
  "/achievements": { width: "reading", hideHeading: true },
  "/notifications": { width: "reading", hideHeading: true },
  "/analysis": { width: "reading", hideHeading: true },
  "/subscription": { width: "reading", hideHeading: true },
  "/my-group": { width: "reading" },
  "/memory": { width: "reading", hideHeading: true },
  "/progression": { width: "reading", hideHeading: true },
  "/progress": { width: "reading", titleKey: "progress.title", hideHeading: true }
};

export function ErrorPanel({ message, onRetry = null }) {
  const hasPageIdentity = useContext(PageIdentityContext);
  const location = useLocation();
  const { t, locale } = useI18n();
  const metadata = routeMetadata(location.pathname, t);
  const [offline, setOffline] = useState(() => typeof navigator !== "undefined" && navigator.onLine === false);
  const [now, setNow] = useState(Date.now);
  const retryAt = Number(message?.retryAt) || 0;
  const waiting = Math.max(0, Math.ceil((retryAt - now) / 1000));
  useEffect(() => {
    if (!retryAt || retryAt <= Date.now()) return;
    const timer = window.setInterval(() => {
      const next = Date.now();
      setNow(next);
      if (next >= retryAt) window.clearInterval(timer);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [retryAt]);
  useEffect(() => {
    const update = () => setOffline(navigator.onLine === false);
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => { window.removeEventListener("online", update); window.removeEventListener("offline", update); };
  }, []);
  // An offline hint must never hide a permission/validation answer.
  const needsConnection = offline && typeof message !== "string" && ["offline", "network_error", "timeout"].includes(message?.code);
  const safeMessage = needsConnection ? t("offline.pageNeedsConnection") : userErrorMessage(message, { locale, fallback: t("error.default") });
  const fields = userFieldErrors(message, locale);
  // References remain in the error object/reporting pipeline, not in student UI.
  const ar = locale.startsWith("ar");
  const status = Number(message?.status);
  const missing = [404, 410].includes(status) || message?.code === "not_found";
  const title = needsConnection ? (ar ? "لا يوجد اتصال" : "You’re offline")
    : missing ? (ar ? "المحتوى غير متاح" : "Content unavailable")
    : status === 429 ? (ar ? "لحظة من فضلك" : "Give it a moment")
    : (ar ? "تعذر فتح المحتوى" : "Could not load");
  const kind = needsConnection ? "offline" : missing ? "missing" : "error";
  const materialsHere = location.pathname === "/materials" || location.pathname.startsWith("/materials/");
  return (
    <section className="panel error-panel student-state" role="alert">
      {!hasPageIdentity && <h1 className="visually-hidden">{metadata.h1}</h1>}
      <StudentStateArt kind={kind} />
      <h2>{title}</h2>
      <p dir="auto">{safeMessage}</p>
      {fields.length > 1 && <ul>{fields.map((item, index) => <li key={`${item.field}-${index}`} dir="auto">{item.label && <strong>{item.label}: </strong>}{item.message}</li>)}</ul>}
      {waiting > 0 && <p className="student-state-wait" aria-live="off">{t("errors.wait", { seconds: waiting })}</p>}
      {needsConnection && !materialsHere && <Link className="btn btn-soft" to="/materials">{t("nav.materials")}</Link>}
      {onRetry && !needsConnection && <button className="btn btn-primary" type="button" disabled={waiting > 0} onClick={onRetry}>{t("common.tryAgain")}</button>}
    </section>
  );
}

export function NotFoundPage({ variant = "default" }) {
  const { t } = useI18n();
  const materialLink = variant === "material-catalog";
  return (
    <Page title={t("route.notFound")} headingHandled>
      <section className="panel error-panel route-not-found student-state" role="status">
        <StudentStateArt kind="missing" />
        <h1>{t("route.notFound")}</h1>
        <p>{t(materialLink ? "error.materialCatalog" : "error.notFound")}</p>
        <Link className="btn btn-primary" to={materialLink ? "/materials" : "/"}>
          {t(materialLink ? "error.backToMaterials" : "error.backToDashboard")}
        </Link>
      </section>
    </Page>
  );
}

export function SessionConfetti() {
  return (
    <div className="session-confetti" aria-hidden="true">
      {Array.from({ length: 14 }, (_, index) => <span key={index} style={cssVars({ "--i": index })} />)}
    </div>
  );
}

export {
  Button,
  IconButton,
  MenuItem,
  NavItem,
  RadioGroup,
  RadioOption,
  SegmentedControl,
  SelectableRow,
  Switch,
  Tab,
  TabList,
  ToggleButton,
  ToolbarButton
} from "./interactive.jsx";
