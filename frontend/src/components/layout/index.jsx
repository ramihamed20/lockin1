import "../../styles/route-shell.css";
import "../../styles/rail.css";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { Icon } from "../../lib/icons.jsx";
import { getStreakTier } from "../../lib/streakTier.js";
import { motivationApi } from "../../api/motivation.js";
import { isApiError } from "../../api/client.js";
import { isKnownNotificationRoute } from "../../lib/notificationRoutes.js";
import { notificationPresentation } from "../../lib/notificationPresentation.js";
import { PROGRESSION_UPDATED_EVENT } from "../../lib/progressionEvents.js";
import { COMPACT_SHELL_QUERY, bottomNavPaths, hubForPath, hubMemberPaths, navItems, railExtraItems, themeOptions } from "../../lib/constants.js";
import { assetPath, cssVars } from "../../lib/utils.js";
import { PRODUCT_ROLES } from "../../api/contracts.js";
import { hasProductRole } from "../../lib/authz.js";
import { hasOperationalCapability } from "../../lib/authz.js";
import { subscribeViewport } from "../../lib/viewport.js";
import { useScrollOverflow } from "../../hooks/useScrollOverflow.js";
import { useSidebarDensity } from "../../hooks/useSidebarDensity.js";
import { useI18n } from "../I18nProvider.jsx";
import { routeMetadata } from "../../lib/routeMetadata.js";
import { formatNumber, greetingKey } from "../../lib/i18n.js";
import { NavItem, RadioGroup, RadioOption, Skeleton, SkeletonAvatar, SkeletonText } from "../ui/index.jsx";
import { UserAvatar } from "../shared/UserAvatar.jsx";
import { GlobalSearch } from "../search/GlobalSearch.jsx";
import { LockinIcon } from "../../lib/lockinIcons.jsx";
import { getFeatureForNavigationPath, isFeatureComingSoon } from "../../lib/featureAvailability.js";
import { acquireBodyScrollLock } from "../../lib/bodyScrollLock.js";
import { useGlide, usePresence } from "../../lib/motion.js";
import { STUDIO_AREAS, STUDIO_GROUPS, STUDIO_PRIMARY_AREAS, isStudioRoute, studioAreaFromPath } from "../../lib/studioAreas.js";

// --- Brand ---

export function Brand() {
  return (
    <div className="brand" translate="no">
      <span className="brand-mark">
        <img src={assetPath("/icons/lockin-logo-transparent.svg")} alt="Lock-in Logo" className="brand-logo-img" draggable="false" />
      </span>
      {/* A name, not a word: machine translation turns it into prose. */}
      <strong className="notranslate">lock-in</strong>
    </div>
  );
}

// --- NavList ---

function roleNavigationItems(user, operationsSession) {
  const productCreator = hasProductRole(user, PRODUCT_ROLES.CREATOR) || hasProductRole(user, PRODUCT_ROLES.ADMINISTRATOR);
  const contentAdministrator = hasOperationalCapability(operationsSession, "content.manage");
  const assessmentAdministrator = hasOperationalCapability(operationsSession, "assessments.manage");
  const creatorItems = productCreator || contentAdministrator || assessmentAdministrator
    ? [{ path: contentAdministrator || productCreator ? "/operations/admin/content" : "/operations/admin/questions", label: productCreator ? "Content Studio" : "Content Administration", labelKey: productCreator ? "nav.creator" : "nav.contentAdmin", icon: "layers", group: "Workspace", groupKey: "group.workspace" }]
    : [];
  const operationsItems = hasOperationalCapability(operationsSession, "overview.view")
    ? [{ path: "/operations/admin/overview", label: "Creator Studio", labelKey: "nav.operations", icon: "settings", group: "Workspace", groupKey: "group.workspace" }]
    : [];
  const moderationItems = hasProductRole(user, PRODUCT_ROLES.MODERATOR)
    ? [{ path: "/moderation", label: "Moderation", labelKey: "nav.moderation", icon: "shield-alert", group: "Workspace", groupKey: "group.workspace" }]
    : [];
  return [...creatorItems, ...moderationItems, ...operationsItems];
}

// The dashboard answers to two paths, so matching "/" on equality alone left
// /dashboard with no highlighted nav item and no aria-current anywhere.
const DASHBOARD_PATHS = new Set(["/", "/dashboard"]);

function isNavigationItemActive(pathname, path, { hubs = true } = {}) {
  if (path === "/") return DASHBOARD_PATHS.has(pathname);
  if (!hubs) return pathname.startsWith(path);
  // A hub's rail entry stays current on every one of its sections.
  return [path, ...hubMemberPaths(path)].some((member) => pathname.startsWith(member));
}

export function NavList({ tabIndex = undefined, onNavigate = undefined, user, operationsSession, rail = false }) {
  const location = useLocation();
  const { t } = useI18n();
  const scrollRef = useScrollOverflow();
  useGlide(scrollRef, "[aria-current='page']", location.pathname);
  // The rail carries the primary destinations and a few standalone pages; hub
  // sections are tabs on their page and everything else is one tap away in More.
  const visibleItems = [...navItems.filter((item) => item.primary), ...(rail ? railExtraItems : []), ...roleNavigationItems(user, operationsSession)];
  let currentGroup = "";
  return (
    <nav className="nav-list" aria-label="Primary" ref={scrollRef}>
      {visibleItems.map((item) => {
        const showGroup = item.group !== currentGroup;
        currentGroup = item.group;
        const active = isNavigationItemActive(location.pathname, item.path);
        const feature = getFeatureForNavigationPath(item.path);
        const comingSoon = isFeatureComingSoon(feature);
        return (
          <div className="nav-entry" key={item.path} data-group={item.group}>
            {showGroup && <span className="nav-section-label">{t(item.groupKey || `group.${item.group.toLowerCase()}`)}</span>}
            <NavItem to={item.path} current={active} className={`nav-btn ${active ? "active" : ""} ${comingSoon ? "nav-btn--coming-soon" : ""}`.trim()} aria-label={comingSoon ? t("features.navigationLabel", { feature: t(item.labelKey || item.label) }) : t(item.labelKey || item.label)} title={rail ? undefined : comingSoon ? t("features.navigationLabel", { feature: t(item.labelKey || item.label) }) : t(item.labelKey || item.label)} tabIndex={tabIndex} onClick={onNavigate} data-feature-id={feature?.id} data-feature-status={comingSoon ? feature.status : undefined}>
              {/* The refined rail has no room for words, so a coming-soon entry keeps
                  its own icon (four identical placeholders were indistinguishable)
                  and carries a small marker instead. */}
              {comingSoon && !rail ? <LockinIcon name="coming-soon" size={19} /> : <Icon name={item.icon} size={19} />}
              {comingSoon && rail && <i className="nav-soon-dot" aria-hidden="true" />}
              <span>{t(item.labelKey || item.label)}</span>
              {comingSoon && <small className="nav-coming-soon-label">{t("features.comingSoon")}</small>}
            </NavItem>
          </div>
        );
      })}
    </nav>
  );
}

// --- Creator Studio navigation ---
// Inside the Studio the one sidebar (and the phone's bottom bar and drawer)
// carries the Studio's areas instead of the study destinations, so the admin
// is one product with one navigation rather than a second app nested inside
// the first. "Back to Lock-in" is always the first entry.

function studioAreasFor(operationsSession) {
  return STUDIO_AREAS.filter(([, , capability]) => hasOperationalCapability(operationsSession, capability));
}

export function StudioNavList({ operationsSession, tabIndex = undefined, onNavigate = undefined, className = "nav-list" }) {
  const location = useLocation();
  const scrollRef = useScrollOverflow();
  const active = studioAreaFromPath(location.pathname);
  const areas = studioAreasFor(operationsSession);
  return (
    <nav className={`${className} studio-nav`} aria-label="Creator Studio" ref={scrollRef}>
      <div className="nav-entry">
        <NavItem to="/" current={false} className="nav-btn studio-nav-exit" tabIndex={tabIndex} onClick={onNavigate}>
          <Icon name="chevron-left" size={18} />
          <span>Back to Lock-in</span>
        </NavItem>
      </div>
      {STUDIO_GROUPS.map((group) => {
        const items = areas.filter(([, , , , itemGroup]) => itemGroup === group);
        if (!items.length) return null;
        return items.map(([key, label, , icon], index) => (
          <div className="nav-entry" key={key}>
            {index === 0 && <span className="nav-section-label">{group}</span>}
            <NavItem to={`/operations/admin/${key}`} current={active === key} className={`nav-btn ${active === key ? "active" : ""}`.trim()} tabIndex={tabIndex} onClick={onNavigate}>
              <Icon name={icon} size={18} />
              <span>{label}</span>
            </NavItem>
          </div>
        ));
      })}
    </nav>
  );
}

// --- DrawerThemeSelector ---

export function DrawerThemeSelector({ activeTheme, onThemeChange, tabIndex }) {
  const { t } = useI18n();
  return (
    <section className="drawer-theme-selector" aria-label={t("common.appearance")}>
      <div>
        <p className="nav-section-label">{t("common.appearance")}</p>
        <strong>{themeOptions.find((item) => item.id === activeTheme)?.label || "Theme"}</strong>
      </div>
      {/* One appearance is in use at a time, so this is a radio group. It used
          to be a row of independent toggles, which announced every theme as a
          pressed button and let two of them look chosen at once. */}
      <RadioGroup className="drawer-theme-options" value={activeTheme} onChange={onThemeChange} label={t("common.appearance")}>
        {themeOptions.map((option) => (
          <RadioOption
            key={option.id}
            value={option.id}
            className={activeTheme === option.id ? "active" : ""}
            aria-label={`Use ${option.label} theme`}
            tabIndex={tabIndex === -1 ? -1 : undefined}
          >
            <span aria-hidden="true" />
            {option.label}
          </RadioOption>
        ))}
      </RadioGroup>
    </section>
  );
}

function drawerRoleLabel(user, t) {
  if (hasProductRole(user, PRODUCT_ROLES.ADMINISTRATOR)) return t("shell.administrator");
  if (hasProductRole(user, PRODUCT_ROLES.CREATOR)) return t("shell.creator");
  if (hasProductRole(user, PRODUCT_ROLES.MODERATOR)) return t("shell.moderator");
  return t("shell.student");
}

function DrawerNavGroup({ label, items, pathname, tabIndex, onNavigate, children = null }) {
  const { t } = useI18n();
  const generatedId = useId();
  const labelId = `mobile-drawer-${generatedId.replace(/:/g, "")}`;
  return (
    <section className="drawer-nav-group" aria-labelledby={labelId}>
      <h3 className="nav-section-label" id={labelId}>{label}</h3>
      <div className="drawer-nav-items">
        {items.map((item) => {
          // The drawer lists hub sections as entries of their own, so each
          // entry matches only its own path here.
          const active = isNavigationItemActive(pathname, item.path, { hubs: false });
          const feature = getFeatureForNavigationPath(item.path);
          const comingSoon = isFeatureComingSoon(feature);
          return (
            <NavItem key={item.path} className={`nav-btn ${active ? "active" : ""} ${comingSoon ? "nav-btn--coming-soon" : ""}`.trim()} to={item.path} current={active} tabIndex={tabIndex} onClick={onNavigate} data-feature-id={feature?.id} data-feature-status={comingSoon ? feature.status : undefined}>
              {comingSoon ? <LockinIcon name="coming-soon" size={19} /> : <Icon name={item.icon} size={19} />}
              <span>{t(item.labelKey || item.label)}</span>
              {comingSoon && <small className="nav-coming-soon-label">{t("features.comingSoon")}</small>}
            </NavItem>
          );
        })}
        {children}
      </div>
    </section>
  );
}

function MobileDrawerNavigation({ user, operationsSession, pathname, tabIndex, onNavigate, onLogout, studio = false }) {
  const { t } = useI18n();
  if (studio) {
    return (
      <nav className="drawer-navigation" aria-label={t("shell.mobileDestinations")}>
        <StudioNavList operationsSession={operationsSession} tabIndex={tabIndex} onNavigate={onNavigate} className="drawer-nav-items" />
        <button className="nav-btn drawer-logout" type="button" tabIndex={tabIndex} onClick={onLogout}>
          <Icon name="logout" size={19} />
          <span>{t("common.logout")}</span>
        </button>
      </nav>
    );
  }
  const primaryItems = navItems.filter((item) => item.primary);
  const secondaryItems = navItems.filter((item) => !item.primary);
  // Scheduled features sit together at the end rather than between pages a
  // student can actually open.
  const plannedItems = secondaryItems.filter((item) => isFeatureComingSoon(getFeatureForNavigationPath(item.path)));
  const exploreItems = [
    ...secondaryItems.filter((item) => !plannedItems.includes(item)),
    { path: "/notifications", label: "Notifications", labelKey: "nav.notifications", icon: "bell" },
    { path: "/achievements", label: "Achievements", labelKey: "nav.achievements", icon: "award" },
    { path: "/settings", label: "Settings", labelKey: "nav.settings", icon: "settings" }
  ];
  const workspaceItems = roleNavigationItems(user, operationsSession);

  return (
    <nav className="drawer-navigation" aria-label={t("shell.mobileDestinations")}>
      <DrawerNavGroup label={t("common.primary")} items={primaryItems} pathname={pathname} tabIndex={tabIndex} onNavigate={onNavigate} />
      {workspaceItems.length > 0 && <DrawerNavGroup label={t("common.workspace")} items={workspaceItems} pathname={pathname} tabIndex={tabIndex} onNavigate={onNavigate} />}
      <DrawerNavGroup label={t("common.explore")} items={exploreItems} pathname={pathname} tabIndex={tabIndex} onNavigate={onNavigate} />
      {plannedItems.length > 0 && <DrawerNavGroup label={t("shell.planned")} items={plannedItems} pathname={pathname} tabIndex={tabIndex} onNavigate={onNavigate} />}
      <button className="nav-btn drawer-logout" type="button" tabIndex={tabIndex} onClick={onLogout}>
        <Icon name="logout" size={19} />
        <span>{t("common.logout")}</span>
      </button>
    </nav>
  );
}

// --- StreakCard ---

export function StreakCard({ user, compact = false }) {
  const { t } = useI18n();
  const [state, setState] = useState({ loading: true, error: "", data: null });
  const userRef = useRef(user);
  userRef.current = user;

  useEffect(() => {
    let active = true;
    let lastLoadedAt = 0;
    const loadStreak = ({ force = false } = {}) => {
      if (!force && Date.now() - lastLoadedAt < 60_000) return;
      lastLoadedAt = Date.now();
      motivationApi.streakSummary({ scope: userRef.current, force })
        .then((data) => { if (active) setState({ loading: false, error: "", data }); })
        .catch((error) => { if (active) setState({ loading: false, error: error.message || "Streak unavailable", data: null }); });
    };
    const refreshWhenVisible = () => {
      if (!document.hidden) loadStreak();
    };
    loadStreak();
    const refreshAfterProgressChange = () => loadStreak({ force: true });
    window.addEventListener(PROGRESSION_UPDATED_EVENT, refreshAfterProgressChange);
    document.addEventListener("visibilitychange", refreshWhenVisible);
    return () => {
      active = false;
      window.removeEventListener(PROGRESSION_UPDATED_EVENT, refreshAfterProgressChange);
      document.removeEventListener("visibilitychange", refreshWhenVisible);
    };
  }, []);

  if (compact) {
    const days = state.data ? Number(state.data.current_days) || 0 : null;
    const style = /** @type {import("react").CSSProperties & { "--streak-tier-color": string }} */ ({ "--streak-tier-color": getStreakTier(days || 0).color });
    return <div className={`streak-mini${days ? " streak-mini--active" : ""}`} role="group" aria-label={days === null ? t(state.loading ? "streak.loading" : "streak.unavailable") : t("streak.daysLabel", { count: days })} aria-busy={state.loading || undefined} style={style}>
      <Icon name="flame" size={18} /><strong aria-hidden="true">{days === null ? "—" : formatNumber(days)}</strong>
    </div>;
  }

  if (state.loading) {
    return <div className="streak-card streak-card--loading" aria-label={t("streak.loading")} aria-busy="true"><div className="streak-card-heading"><Skeleton className="streak-skeleton-icon" /><Skeleton className="streak-skeleton-heading" /></div><Skeleton className="streak-skeleton-value" /><SkeletonText className="streak-skeleton-copy" lines={1} /><Skeleton className="streak-skeleton-track" /></div>;
  }

  if (state.error || !state.data) {
    return <div className="streak-card streak-card--unavailable" role="group" aria-label={t("streak.unavailable")}><div className="streak-card-heading"><Icon name="flame" size={18} /><span>{t("streak.title")}</span><small>{t("streak.thirtyDays")}</small></div><strong className="streak-card-value">— <small>{t("streak.day")}</small></strong><span className="streak-card-track"><i style={{ width: "0%" }} /></span><FreezeRow /></div>;
  }

  const currentDays = Number(state.data.current_days) || 0;
  const streakTier = getStreakTier(currentDays);
  const streakStyle = /** @type {import("react").CSSProperties & { "--streak-tier-color": string }} */ ({ "--streak-tier-color": streakTier.color });
  return (
    // A reading, not a destination: it reports the streak and goes nowhere, so
    // it is not a link and takes no place in the tab order.
    <div className={`streak-card ${currentDays ? "streak-card--active" : "streak-card--ready"}`} role="group" aria-label={t("streak.daysLabel", { count: currentDays })} style={streakStyle}>
      <div className="streak-card-heading"><Icon name="flame" size={18} /><span>{t("streak.title")}</span><small>{t("streak.thirtyDays")}</small></div>
      <strong className="streak-card-value">{currentDays} <small>{t("streak.day")}</small></strong>
      <span className="streak-card-track"><i style={{ width: `${streakTier.progress}%` }} /></span>
      <FreezeRow />
    </div>
  );
}

function FreezeRow() {
  const { t } = useI18n();
  return <div className="streak-freeze"><span className="streak-freeze-icon"><Icon name="snowflake" size={16} /></span><div><strong>{t("streak.freeze")}</strong><small>{t("streak.freezeHint")}</small></div><em>{t("common.soon")}</em></div>;
}

// --- Sidebar ---

export function Sidebar({ user, operationsSession, studio = false, inert = false, onExpand, expanded = false }) {
  const { t } = useI18n();
  const densityRef = useSidebarDensity();
  // Every normal route uses the icon rail; Creator Studio keeps its labelled
  // sidebar. Below the tablet boundary the sidebar is not shown at all.
  const rail = !studio;
  const [tip, setTip] = useState(null);
  // Names for an icon-only rail: shown beside the hovered (mouse/pen) or
  // keyboard-focused destination. Portalled to <body> because the sidebar
  // clips its children; aria-hidden because every link already carries the
  // same accessible name.
  const showTip = (target) => {
    const link = target instanceof window.Element ? target.closest(".nav-btn[aria-label]") : null;
    const aside = link?.closest(".sidebar");
    if (!link || !aside) return setTip(null);
    const box = link.getBoundingClientRect();
    const railBox = aside.getBoundingClientRect();
    const rtl = window.getComputedStyle(aside).direction === "rtl";
    setTip({ text: link.getAttribute("aria-label"), style: rtl ? { top: box.top + box.height / 2, right: window.innerWidth - railBox.left + 6 } : { top: box.top + box.height / 2, left: railBox.right + 6 } });
  };
  const railEvents = rail ? {
    onPointerOver: (event) => { if (event.pointerType !== "touch") showTip(event.target); },
    onPointerLeave: () => setTip(null),
    onFocus: (event) => { if (event.target instanceof window.Element && event.target.matches(":focus-visible")) showTip(event.target); },
    onBlur: () => setTip(null),
    onScroll: () => setTip(null)
  } : {};
  return (
    <aside className={`sidebar ${studio ? "sidebar--studio" : ""} ${rail ? "sidebar--rail" : ""}`.trim()} ref={densityRef} aria-label="Main navigation" inert={inert ? "" : undefined} aria-hidden={inert || undefined} {...railEvents} onScrollCapture={railEvents.onScroll}>
      <div className="sidebar-brand-row">
        <Brand />
        {studio && <span className="studio-badge">Studio</span>}
        {rail && <button className="icon-btn rail-expand" type="button" onClick={onExpand} aria-label={t("shell.expandNavigation")} aria-expanded={expanded} aria-controls="mobile-drawer"><Icon name="menu" size={20} /><span aria-hidden="true">{t("common.more")}</span></button>}
      </div>
      {studio ? <StudioNavList operationsSession={operationsSession} /> : <NavList user={user} operationsSession={operationsSession} rail={rail} />}
      {rail && <StreakCard user={user} compact />}
      {rail && tip && createPortal(<span className="rail-tooltip" aria-hidden="true" style={tip.style}>{tip.text}</span>, document.body)}
    </aside>
  );
}

// --- BottomNav ---

export function BottomNav({ onMore, menuOpen, inert = false, studio = false, operationsSession = null }) {
  const location = useLocation();
  const { t } = useI18n();
  const navRef = useRef(null);
  useGlide(navRef, "[aria-current='page']", location.pathname);
  const studioItems = studio
    ? STUDIO_PRIMARY_AREAS
      .map((key) => studioAreasFor(operationsSession).find(([areaKey]) => areaKey === key))
      .filter(Boolean)
      .map(([key, label, , icon]) => ({ path: `/operations/admin/${key}`, label, labelKey: label, icon }))
    : null;
  const items = studioItems || navItems.filter((item) => bottomNavPaths.includes(item.path));
  return (
    <nav className="bottom-nav" ref={navRef} aria-label={t("shell.mobileNavigation")} inert={inert ? "" : undefined} aria-hidden={inert || undefined}>
      {items.map((item) => {
        const active = isNavigationItemActive(location.pathname, item.path);
        return (
          <NavItem key={item.path} to={item.path} current={active} className={active ? "active" : ""}>
            <Icon name={item.icon} size={20} />
            <span>{t(item.labelKey || item.label)}</span>
          </NavItem>
        );
      })}
      <button type="button" onClick={onMore} aria-label={t("common.more")} aria-expanded={menuOpen} aria-controls="mobile-drawer">
        <Icon name="menu" size={20} />
        <span>{t("common.more")}</span>
      </button>
    </nav>
  );
}

// --- HubTabs ---

/**
 * The sections of one primary destination (Materials, Review, Progress) as a
 * tab strip at the top of the page. They are links, not ARIA tabs: each one is
 * its own route, so back/forward, deep links and reloads keep working.
 */
export function HubTabs({ pathname }) {
  const { t } = useI18n();
  const hub = hubForPath(pathname);
  if (!hub) return null;
  return (
    <nav className="hub-tabs" aria-label={t("hub.sections")}>
      {hub.sections.map((section) => {
        const current = section.path === pathname;
        return <Link key={section.path} to={section.path} className={`hub-tab${current ? " is-current" : ""}`} aria-current={current ? "page" : undefined}>{t(section.labelKey)}</Link>;
      })}
    </nav>
  );
}

// --- Topbar ---

/**
 * The large-title pattern. A page that shows its own visible <h1> owns its
 * title while that heading is on screen; the bar's small title fades in only
 * once the heading has scrolled up under the bar, so the name is never printed
 * twice. The bar's hairline likewise appears only once content scrolls beneath
 * it. Both are published as attributes on the bar and drawn by CSS.
 */
function useLargeTitle(topbarRef, pathname) {
  useEffect(() => {
    const bar = topbarRef.current;
    const main = document.getElementById("main-content");
    if (!bar || !main) return undefined;
    let intersection = null;
    let observed = null;
    let frame = 0;
    let headingFrame = 0;

    const publishScroll = () => {
      frame = 0;
      const scrolled = main.scrollTop > 2 || window.scrollY > 2;
      bar.toggleAttribute("data-scrolled", scrolled);
    };
    const onScroll = () => {
      if (!frame) frame = window.requestAnimationFrame(publishScroll);
    };

    const watchHeading = () => {
      headingFrame = 0;
      if (observed && observed.isConnected && !observed.classList.contains("visually-hidden")) return;
      const heading = [...main.querySelectorAll("h1")].find((node) => !node.classList.contains("visually-hidden") && node.getClientRects().length > 0);
      if (heading === observed) return;
      intersection?.disconnect();
      observed = heading || null;
      if (!heading || !window.IntersectionObserver) {
        bar.removeAttribute("data-large-title");
        return;
      }
      const inset = Math.round(bar.getBoundingClientRect().bottom);
      intersection = new window.IntersectionObserver(([entry]) => {
        bar.setAttribute("data-large-title", entry.isIntersecting ? "visible" : "scrolled");
      }, { rootMargin: `-${inset}px 0px 0px 0px` });
      intersection.observe(heading);
    };
    const queueWatchHeading = () => {
      if (observed && observed.isConnected && !observed.classList.contains("visually-hidden")) return;
      if (!headingFrame) headingFrame = window.requestAnimationFrame(watchHeading);
    };

    // Pages render their heading after their data arrives.
    const mutations = new window.MutationObserver(queueWatchHeading);
    mutations.observe(main, { childList: true, subtree: true });
    watchHeading();
    publishScroll();
    main.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      mutations.disconnect();
      intersection?.disconnect();
      window.cancelAnimationFrame(frame);
      window.cancelAnimationFrame(headingFrame);
      main.removeEventListener("scroll", onScroll);
      window.removeEventListener("scroll", onScroll);
      bar.removeAttribute("data-large-title");
      bar.removeAttribute("data-scrolled");
    };
  }, [pathname, topbarRef]);
}

export function Topbar({ user, operationsSession = null, theme, onThemeChange, onLogout, onMenu, menuOpen, menuButtonRef, onDropdownOpenChange, notificationVersion, onNotificationsChanged, storeCartCount = 0, lockBalance = 0, storeCommerceEnabled = false }) {
  const { t, locale } = useI18n();
  const [profileMenuState, setProfileMenuState] = useState("closed");
  const [isPhone, setIsPhone] = useState(() => window.matchMedia(COMPACT_SHELL_QUERY).matches);
  const [profileMenuPosition, setProfileMenuPosition] = useState({ left: 12, top: 12 });
  const [globalSearchOpen, setGlobalSearchOpen] = useState(false);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [notifications, setNotifications] = useState([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [notificationsLoading, setNotificationsLoading] = useState(false);
  const [notificationError, setNotificationError] = useState("");
  const [notificationBusy, setNotificationBusy] = useState("");
  // The panel plays its exit before unmounting, the way it arrived.
  const notificationsPresence = usePresence(notificationsOpen, 150);
  const topbarRef = useRef(null);
  const profileMenuRef = useRef(null);
  const profileButtonRef = useRef(null);
  const profilePanelRef = useRef(null);
  const profileBackdropRef = useRef(null);
  const profileCloseTimerRef = useRef(null);
  const profilePositionFrameRef = useRef(0);
  const profileGestureRef = useRef(null);
  const suppressProfileClickRef = useRef(false);
  const notificationsRef = useRef(null);
  const notificationRevisionRef = useRef(null);
  const location = useLocation();
  const navigate = useNavigate();
  const isStoreRoute = location.pathname === "/store";
  const isDashboardRoute = location.pathname === "/" || location.pathname === "/dashboard";
  const studioArea = STUDIO_AREAS.find(([key]) => key === studioAreaFromPath(location.pathname));
  const currentRoute = routeMetadata(location.pathname, t);
  const localizedGreeting = t(greetingKey());
  const profileMenuOpen = profileMenuState !== "closed";

  const updateProfileMenuPosition = useCallback(() => {
    const avatar = profileButtonRef.current;
    if (isPhone || !avatar) return;
    const anchor = avatar.getBoundingClientRect();
    const width = Math.min(312, Math.max(280, window.innerWidth * 0.3));
    const left = Math.min(Math.max(12, anchor.right - width), window.innerWidth - width - 12);
    const top = Math.max(12, Math.min(anchor.bottom + 10, window.innerHeight - 276));
    setProfileMenuPosition((current) => current.left === left && current.top === top ? current : { left, top });
  }, [isPhone]);

  const closeProfileMenu = useCallback(({ restoreFocus = true } = {}) => {
    if (!profileMenuOpen) return;
    window.clearTimeout(profileCloseTimerRef.current);
    setProfileMenuState("closing");
    profileCloseTimerRef.current = window.setTimeout(() => {
      setProfileMenuState("closed");
      if (restoreFocus) profileButtonRef.current?.focus();
    }, 180);
  }, [profileMenuOpen]);

  function openProfileMenu() {
    window.clearTimeout(profileCloseTimerRef.current);
    profilePanelRef.current?.classList.remove("is-dragging");
    profilePanelRef.current?.style.removeProperty("transform");
    profileBackdropRef.current?.classList.remove("is-dragging");
    profileBackdropRef.current?.style.removeProperty("opacity");
    updateProfileMenuPosition();
    setProfileMenuState("open");
  }

  function toggleProfileMenu() {
    if (profileMenuOpen) closeProfileMenu();
    else openProfileMenu();
  }

  useEffect(() => {
    closeProfileMenu({ restoreFocus: false });
    setNotificationsOpen(false);
    // Location is deliberately the only dependency: navigating must close an
    // account surface without sending focus back to an avatar on a new page.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- opening the menu must not trigger route cleanup
  }, [location.pathname, menuOpen]);

  useEffect(() => {
    onDropdownOpenChange?.(notificationsOpen || globalSearchOpen);
  }, [globalSearchOpen, notificationsOpen, onDropdownOpenChange]);

  useEffect(() => {
    if (!globalSearchOpen) return;
    closeProfileMenu({ restoreFocus: false });
    setNotificationsOpen(false);
  }, [closeProfileMenu, globalSearchOpen]);

  useEffect(() => {
    const query = window.matchMedia(COMPACT_SHELL_QUERY);
    const update = () => setIsPhone(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);

  // Local navigation strips on Progress, Profile, Settings and the Store stick
  // directly under the top bar. Its height changes with the breakpoint and with
  // the safe-area inset, so publish the measured value rather than letting each
  // strip guess an offset and leave a slit for content to show through.
  useEffect(() => {
    const header = topbarRef.current;
    if (!header) return undefined;
    const publish = () => {
      const height = Math.round(header.getBoundingClientRect().height);
      if (height > 0) document.documentElement.style.setProperty("--app-header-height", `${height}px`);
    };
    publish();
    const observer = new window.ResizeObserver(publish);
    observer.observe(header);
    window.addEventListener("resize", publish, { passive: true });
    window.addEventListener("orientationchange", publish);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", publish);
      window.removeEventListener("orientationchange", publish);
    };
  }, []);

  useLargeTitle(topbarRef, location.pathname);

  useEffect(() => {
    if (!profileMenuOpen) return undefined;
    const handlePointerDown = (event) => {
      if (!profileMenuRef.current?.contains(event.target) && !profilePanelRef.current?.contains(event.target)) closeProfileMenu();
    };
    const handleKeyDown = (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        closeProfileMenu();
      }
    };
    if (!isPhone) document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [closeProfileMenu, isPhone, profileMenuOpen]);

  useEffect(() => {
    if (!profileMenuOpen || isPhone) return undefined;
    const scheduleReposition = () => {
      if (profilePositionFrameRef.current) return;
      profilePositionFrameRef.current = window.requestAnimationFrame(() => {
        profilePositionFrameRef.current = 0;
        updateProfileMenuPosition();
      });
    };
    scheduleReposition();
    window.addEventListener("resize", scheduleReposition);
    window.addEventListener("scroll", scheduleReposition, { capture: true, passive: true });
    return () => {
      window.cancelAnimationFrame(profilePositionFrameRef.current);
      profilePositionFrameRef.current = 0;
      window.removeEventListener("resize", scheduleReposition);
      window.removeEventListener("scroll", scheduleReposition, true);
    };
  }, [isPhone, profileMenuOpen, updateProfileMenuPosition]);

  useEffect(() => {
    if (!profileMenuOpen || !isPhone) return undefined;
    const releaseScrollLock = acquireBodyScrollLock({ touchAction: "none" });
    window.setTimeout(() => profilePanelRef.current?.focus(), 0);
    return () => {
      releaseScrollLock();
    };
  }, [isPhone, profileMenuOpen]);

  useEffect(() => {
    if (!profileMenuOpen) return undefined;
    const panel = profilePanelRef.current;
    const backdrop = profileBackdropRef.current;
    // Popover places this account surface in the browser's top layer. That is
    // stronger than any local z-index and escapes sticky/immersive stacks.
    const show = (element) => {
      if (element?.hasAttribute?.("popover") && element.showPopover && !element.matches(":popover-open")) element.showPopover();
    };
    try {
      show(backdrop);
      show(panel);
    } catch {
      // The fixed, portalled surface remains the fallback for older browsers.
    }
    // React may reparent the topbar while the account identity updates after
    // onboarding. Check again after the portal is committed to the document.
    const frame = window.requestAnimationFrame(() => {
      try { show(profileBackdropRef.current); show(profilePanelRef.current); } catch { /* CSS fallback stays visible. */ }
    });
    return () => {
      window.cancelAnimationFrame(frame);
      try {
        if (panel?.hidePopover && panel.matches(":popover-open")) panel.hidePopover();
        if (backdrop?.hidePopover && backdrop.matches(":popover-open")) backdrop.hidePopover();
      } catch { /* The browser may already have removed the top-layer entry. */ }
    };
  }, [profileMenuOpen]);

  useEffect(() => () => window.clearTimeout(profileCloseTimerRef.current), []);

  useEffect(() => {
    if (!notificationsOpen) return undefined;
    let active = true;
    setNotificationsLoading(true);
    setNotificationError("");
    Promise.all([motivationApi.listNotifications(), motivationApi.notificationSummary()])
      .then(([feed, summary]) => {
        if (!active) return;
        setNotifications(feed.results);
        setUnreadCount(Number(summary.unread_count) || 0);
      })
      .catch((error) => {
        if (active) setNotificationError(error.message || "Notifications could not be loaded.");
      })
      .finally(() => { if (active) setNotificationsLoading(false); });
    const handlePointerDown = (event) => {
      if (!notificationsRef.current?.contains(event.target)) setNotificationsOpen(false);
    };
    const handleKeyDown = (event) => {
      if (event.key === "Escape") setNotificationsOpen(false);
    };
    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      active = false;
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [notificationsOpen]);

  // Refresh only the lightweight revision while visible; reload inbox contents
  // on changes. A temporary network failure keeps the last known unread count.
  useEffect(() => {
    notificationRevisionRef.current = null;
    setNotifications([]);
    setUnreadCount(0);
  }, [user?.id]);

  const notificationsOpenRef = useRef(notificationsOpen);
  notificationsOpenRef.current = notificationsOpen;

  useEffect(() => {
    let active = true;
    let pending = false;
    async function checkUpdates() {
      if (!active || !user?.id || document.visibilityState === "hidden" || pending) return;
      pending = true;
      try {
        const summary = await motivationApi.notificationSummary();
        if (!active) return;
        const revision = Number(summary.revision) || 0;
        const previous = notificationRevisionRef.current;
        notificationRevisionRef.current = revision;
        setUnreadCount(Math.max(0, Number(summary.unread_count) || 0));
        if (notificationsOpenRef.current && previous !== null && revision !== previous) {
          const feed = await motivationApi.listNotifications();
          if (active) setNotifications(feed.results);
        }
      } catch {
        // Do not reset a valid unread badge when a device briefly disconnects.
      } finally {
        pending = false;
      }
    }
    const onResume = () => { if (document.visibilityState === "visible") void checkUpdates(); };
    void checkUpdates();
    const interval = window.setInterval(onResume, 45_000);
    document.addEventListener("visibilitychange", onResume);
    window.addEventListener("focus", onResume);
    window.addEventListener("online", onResume);
    return () => {
      active = false;
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", onResume);
      window.removeEventListener("focus", onResume);
      window.removeEventListener("online", onResume);
    };
  }, [notificationVersion, user?.id]);

  function logoutFromMenu() {
    closeProfileMenu({ restoreFocus: false });
    onLogout();
  }

  function handleProfileMenuKeyDown(event) {
    const actions = [...profilePanelRef.current?.querySelectorAll("a, button") || []]
      .filter((element) => !element.disabled);
    if (event.key === "Tab" && isPhone && actions.length) {
      const first = actions[0];
      const last = actions[actions.length - 1];
      if (event.shiftKey && (document.activeElement === first || document.activeElement === profilePanelRef.current)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
      return;
    }
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    if (!actions.length) return;
    event.preventDefault();
    const current = actions.indexOf(document.activeElement);
    const next = event.key === "Home" ? 0 : event.key === "End" ? actions.length - 1 : event.key === "ArrowDown"
      ? (current + 1 + actions.length) % actions.length
      : (current - 1 + actions.length) % actions.length;
    actions[next].focus();
  }

  function handleProfilePointerDown(event) {
    if (!isPhone || !profileMenuOpen || !event.isPrimary || (event.pointerType === "mouse" && event.button !== 0)) return;
    const panel = profilePanelRef.current;
    if (!panel) return;
    profileGestureRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      lastDistance: 0,
      lastTime: event.timeStamp,
      velocity: 0,
      intent: "pending",
      rtl: document.documentElement.dir === "rtl",
      width: panel.getBoundingClientRect().width
    };
  }

  function handleProfilePointerMove(event) {
    const gesture = profileGestureRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;

    const deltaX = event.clientX - gesture.startX;
    const deltaY = event.clientY - gesture.startY;
    const horizontal = Math.abs(deltaX);
    const vertical = Math.abs(deltaY);
    const closingDistance = gesture.rtl ? -deltaX : deltaX;

    if (gesture.intent === "pending") {
      if (Math.max(horizontal, vertical) < 8) return;
      if (vertical > horizontal * 1.15) {
        gesture.intent = "vertical";
        return;
      }
      if (horizontal > vertical * 1.15 && closingDistance > 0) {
        gesture.intent = "horizontal";
        profilePanelRef.current?.setPointerCapture?.(event.pointerId);
        profilePanelRef.current?.classList.add("is-dragging");
        profileBackdropRef.current?.classList.add("is-dragging");
      } else if (horizontal > vertical * 1.15) {
        gesture.intent = "rejected";
        return;
      } else return;
    }

    if (gesture.intent !== "horizontal") return;
    event.preventDefault();
    const distance = Math.min(gesture.width, Math.max(0, closingDistance));
    const progress = gesture.width ? distance / gesture.width : 0;
    const elapsed = Math.max(1, event.timeStamp - gesture.lastTime);
    const instantaneousVelocity = (distance - gesture.lastDistance) / elapsed;
    gesture.velocity = gesture.lastDistance === 0 ? instantaneousVelocity : gesture.velocity * 0.65 + instantaneousVelocity * 0.35;
    gesture.lastDistance = distance;
    gesture.lastTime = event.timeStamp;

    profilePanelRef.current?.style.setProperty("transform", `translate3d(${gesture.rtl ? -distance : distance}px, 0, 0)`);
    profileBackdropRef.current?.style.setProperty("opacity", String(1 - progress * 0.62));
  }

  function finishProfileGesture(event, cancelled = false) {
    const gesture = profileGestureRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    profileGestureRef.current = null;
    if (gesture.intent !== "horizontal") return;

    suppressProfileClickRef.current = true;
    window.setTimeout(() => { suppressProfileClickRef.current = false; }, 0);
    const panel = profilePanelRef.current;
    if (panel?.hasPointerCapture?.(event.pointerId)) panel.releasePointerCapture(event.pointerId);
    panel?.classList.remove("is-dragging");
    profileBackdropRef.current?.classList.remove("is-dragging");

    const progress = gesture.width ? gesture.lastDistance / gesture.width : 0;
    const shouldClose = !cancelled && (progress >= 0.3 || (gesture.lastDistance >= Math.min(48, gesture.width * 0.12) && gesture.velocity >= 0.5));
    if (shouldClose) {
      panel?.style.removeProperty("transform");
      profileBackdropRef.current?.style.removeProperty("opacity");
      closeProfileMenu();
      return;
    }

    panel?.style.removeProperty("transform");
    profileBackdropRef.current?.style.removeProperty("opacity");
  }

  function handleProfileClickCapture(event) {
    if (!suppressProfileClickRef.current) return;
    event.preventDefault();
    event.stopPropagation();
  }

  async function refreshNotifications() {
    const [feed, summary] = await Promise.all([motivationApi.listNotifications(), motivationApi.notificationSummary()]);
    setNotifications(feed.results);
    setUnreadCount(Number(summary.unread_count) || 0);
  }

  async function handleNotification(notification) {
    if (!notification || notificationBusy) return;
    setNotificationBusy(notification.id);
    setNotificationError("");
    try {
      if (notification.has_target) {
        const result = await motivationApi.openNotification(notification.id);
        await refreshNotifications();
        onNotificationsChanged?.();
        if (!isKnownNotificationRoute(result.route)) {
          setNotificationError("This notification refers to a screen that is not available in the current frontend integration.");
          return;
        }
        setNotificationsOpen(false);
        navigate(result.route);
      } else {
        await motivationApi.markNotificationRead(notification.id);
        await refreshNotifications();
        onNotificationsChanged?.();
        // Informational notices are acknowledged without an unrelated redirect.
        setNotificationsOpen(false);
      }
    } catch (error) {
      setNotificationError(isApiError(error) && error.status === 410 ? "This notification target is no longer available." : error.message || "This notification could not be opened.");
      try { await refreshNotifications(); } catch { /* Keep the actionable server error visible. */ }
    } finally {
      setNotificationBusy("");
    }
  }

  async function handleMarkAllRead() {
    if (!unreadCount || notificationBusy) return;
    setNotificationBusy("all");
    setNotificationError("");
    try {
      await motivationApi.markAllNotificationsRead();
      await refreshNotifications();
      onNotificationsChanged?.();
    } catch (error) {
      setNotificationError(error.message || "Notifications could not be marked read.");
    } finally {
      setNotificationBusy("");
    }
  }

  const profileMenuContent = profileMenuOpen ? <>
    {isPhone && <button className={`account-menu-backdrop ${profileMenuState === "closing" ? "is-closing" : ""}`} ref={profileBackdropRef} popover="manual" type="button" tabIndex={-1} aria-label="Close account menu" onClick={() => closeProfileMenu()} />}
    {/* The panel intentionally owns pointer gestures for swipe-to-dismiss. */}
    {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions */}
    <section
      className={`profile-menu account-menu ${isPhone ? "account-menu--sidepanel" : "account-menu--popover"} ${profileMenuState === "closing" ? "is-closing" : ""}`}
      id="profile-menu"
      ref={profilePanelRef}
      popover={isPhone ? "manual" : undefined}
      role={isPhone ? "dialog" : "menu"}
      aria-modal={isPhone ? "true" : undefined}
      aria-labelledby="account-menu-name"
      tabIndex={-1}
      style={!isPhone ? cssVars({ "--account-menu-left": `${profileMenuPosition.left}px`, "--account-menu-top": `${profileMenuPosition.top}px` }) : undefined}
      onKeyDown={handleProfileMenuKeyDown}
      onPointerDown={handleProfilePointerDown}
      onPointerMove={handleProfilePointerMove}
      onPointerUp={finishProfileGesture}
      onPointerCancel={(event) => finishProfileGesture(event, true)}
      onClickCapture={handleProfileClickCapture}
    >
      {isPhone && (
        <div className="account-menu-drawer-head">
          <span>{t("shell.profileMenu")}</span>
          <button className="icon-btn account-menu-close" type="button" onClick={() => closeProfileMenu()} aria-label={t("common.close")}>
            <Icon name="x" size={19} />
          </button>
        </div>
      )}
      <div className="account-menu-identity">
        <UserAvatar user={user} className="account-menu-avatar" alt="" aria-hidden="true" loading="eager" />
        <div>
          <strong id="account-menu-name" dir="auto">{user.name || t("shell.yourProfile")}</strong>
          <small dir="auto">{user.email || drawerRoleLabel(user, t)}</small>
        </div>
      </div>
      <nav className="account-menu-actions" role={isPhone ? undefined : "none"} aria-label={isPhone ? t("shell.profileMenu") : undefined}>
        <Link to="/profile" role={isPhone ? undefined : "menuitem"} onClick={() => closeProfileMenu({ restoreFocus: false })}><span className="account-menu-icon"><Icon name="user" size={18} /></span><span><b>{t("common.profile")}</b></span><Icon className="account-menu-chevron" name="chevron-right" size={17} /></Link>
        <Link to="/settings" role={isPhone ? undefined : "menuitem"} onClick={() => closeProfileMenu({ restoreFocus: false })}><span className="account-menu-icon"><Icon name="settings" size={18} /></span><span><b>{t("common.settings")}</b></span><Icon className="account-menu-chevron" name="chevron-right" size={17} /></Link>
      </nav>
      <div className="account-menu-separator" aria-hidden="true" />
      <button className="account-menu-signout" type="button" role={isPhone ? undefined : "menuitem"} onClick={logoutFromMenu}><span className="account-menu-icon"><Icon name="logout" size={18} /></span><span><b>{t("common.logout")}</b></span></button>
    </section>
  </> : null;

  return (
    <>
    <header className={`topbar ${isStoreRoute ? "store-topbar" : ""}`} ref={topbarRef}>
      <button className="icon-btn mobile-menu" ref={menuButtonRef} onClick={onMenu} aria-label={t("shell.openNavigation")} aria-expanded={menuOpen} aria-controls="mobile-drawer">
        <Icon name="menu" />
      </button>
      {studioArea ? (
        <div className="page-title">
          <strong>{studioArea[1]}</strong>
          <p>Creator Studio</p>
        </div>
      ) : isDashboardRoute ? (
        <div className="page-title">
          <strong>{localizedGreeting}</strong>
        </div>
      ) : (
        <div className="page-title">
          <strong>{currentRoute.shellLabel}</strong>
        </div>
      )}
      <GlobalSearch onOpenChange={setGlobalSearchOpen} operationsSession={operationsSession} />
      <button className="icon-btn" onClick={() => onThemeChange(theme === "night" ? "day" : "night")} aria-label={t("shell.toggleTheme")}>
        <Icon name={theme === "night" ? "sun" : "moon"} />
      </button>
      {isStoreRoute && storeCommerceEnabled && <>
        <div className="store-balance" aria-label={`${formatNumber(lockBalance, {}, locale)} LOCK`}>
          <Icon name="coins" size={18} />
          <strong>{formatNumber(lockBalance, {}, locale)}</strong><span>LOCK</span>
        </div>
        <button className="icon-btn store-header-cart" type="button" onClick={() => window.dispatchEvent(new window.CustomEvent("lock-in:open-store-cart"))} aria-label={`Open cart, ${storeCartCount} item${storeCartCount === 1 ? "" : "s"}`}>
          <Icon name="shopping-bag" />
          {storeCartCount > 0 && <span className="store-cart-count">{storeCartCount}</span>}
        </button>
      </>}
      
      <div className="notifications-menu-wrap" ref={notificationsRef}>
        <button 
          className="icon-btn"
          onClick={() => setNotificationsOpen(!notificationsOpen)}
          aria-label={unreadCount ? `${t("common.notifications")} · ${t("notifications.unreadCount", { count: unreadCount })}` : t("common.notifications")}
          aria-expanded={notificationsOpen}
          aria-controls="notifications-menu"
        >
          <Icon name="bell" />
          {unreadCount > 0 && <span className="notification-count" aria-hidden="true">{unreadCount > 99 ? "99+" : unreadCount}</span>}
        </button>
        {notificationsPresence.mounted && (
          <section className={`notifications-dropdown ${notificationsPresence.closing ? "is-closing" : ""}`.trim()} id="notifications-menu" aria-label={t("common.notifications")} inert={notificationsPresence.closing ? "" : undefined}>
            <div className="notifications-header">
              <div><p>{t("common.inbox")}</p><h3>{t("common.notifications")}</h3></div>
              {unreadCount > 0 && <button className="text-link" type="button" onClick={() => { void handleMarkAllRead(); }} disabled={notificationBusy === "all"}>{notificationBusy === "all" ? t("common.opening") : t("common.markAllRead")}</button>}
            </div>
            <div className="notifications-list">
              {notificationsLoading ? <div className="notifications-loading" aria-label="Loading notifications" aria-busy="true">{Array.from({ length: 3 }, (_, index) => <div className="notifications-loading-row" key={index}><SkeletonAvatar /><SkeletonText lines={2} /></div>)}</div> : notificationError ? <div className="notifications-empty"><Icon name="alert-triangle" size={20} /><p>{notificationError}</p></div> : notifications.length > 0 ? (
                notifications.map((n) => {
                  const presentation = notificationPresentation(n.category);
                  return <button key={n.id} className={`notification-item notification-item--${presentation.tone} ${n.read_at ? "read" : "unread"}`} type="button" disabled={notificationBusy === n.id} onClick={() => { void handleNotification(n); }}>
                    <span className="notification-item-icon"><Icon name={presentation.icon} size={17} /></span>
                    <span className="notification-item-copy" dir="auto"><span className="notification-item-heading"><strong>{n.title}</strong>{!n.read_at && <i aria-label={t("notifications.unread")} />}</span><small>{notificationBusy === n.id ? t("common.opening") : n.body}</small><em>{t(presentation.labelKey)}</em></span>
                  </button>;
                })
              ) : (
                <div className="notifications-empty">
                  <Icon name="sparkles" size={20} />
                  <p>{t("common.noNotifications")}</p>
                </div>
              )}
            </div>
            <div className="notifications-header"><Link className="text-link" to="/notifications" onClick={() => setNotificationsOpen(false)}>{t("common.viewAllNotifications")}</Link></div>
          </section>
        )}
      </div>

      <div className="profile-menu-wrap" ref={profileMenuRef}>
        <button className="avatar-btn" ref={profileButtonRef} onClick={toggleProfileMenu} aria-label={t("shell.openProfileMenu")} aria-haspopup={isPhone ? "dialog" : "menu"} aria-expanded={profileMenuOpen} aria-controls="profile-menu">
          <UserAvatar user={user} alt={t("shell.openProfileMenu")} loading="eager" />
        </button>
      </div>
    </header>
    {createPortal(profileMenuContent, document.body)}
    </>
  );
}

// --- Shell ---

export function Shell({ children, user, operationsSession, theme, onThemeChange, onLogout, notificationVersion, onNotificationsChanged, storeCartCount, lockBalance, storeCommerceEnabled = false }) {
  const { t } = useI18n();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [dropdownActive, setDropdownActive] = useState(false);
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  const drawerRef = useRef(null);
  const drawerScrollRef = useScrollOverflow();
  const drawerBackdropRef = useRef(null);
  const drawerCloseRef = useRef(null);
  const topbarMenuRef = useRef(null);
  const drawerTriggerRef = useRef(null);
  const drawerGestureRef = useRef(null);
  const suppressDrawerClickRef = useRef(false);
  const restoreDrawerFocusRef = useRef(true);
  const drawerTabIndex = drawerOpen ? undefined : -1;
  const location = useLocation();
  // Finger placement can drift a few pixels during an ordinary tap. Starting
  // pointer capture too early steals the resulting click from drawer links,
  // which made destinations such as Materials and Ranked appear to need a
  // second tap. A real swipe still activates comfortably beyond this slop.
  const drawerSwipeActivationDistance = 18;

  function resetDrawerGestureStyles() {
    const drawer = drawerRef.current;
    const backdrop = drawerBackdropRef.current;
    drawer?.classList.remove("is-dragging");
    backdrop?.classList.remove("is-dragging");
    drawer?.style.setProperty("--drawer-drag-translate", "0px");
    backdrop?.style.setProperty("--drawer-backdrop-progress", "1");
  }

  function openDrawer(event) {
    drawerTriggerRef.current = event?.currentTarget || topbarMenuRef.current;
    restoreDrawerFocusRef.current = true;
    resetDrawerGestureStyles();
    setDrawerOpen(true);
  }

  function closeDrawer({ restoreFocus = true } = {}) {
    restoreDrawerFocusRef.current = restoreFocus;
    setDrawerOpen(false);
  }

  function handleDrawerPointerDown(event) {
    if (!drawerOpen || !event.isPrimary || (event.pointerType === "mouse" && event.button !== 0)) return;
    const drawer = drawerRef.current;
    if (!drawer) return;
    drawerGestureRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      lastDistance: 0,
      lastTime: event.timeStamp,
      velocity: 0,
      intent: "pending",
      rtl: document.documentElement.dir === "rtl",
      width: drawer.getBoundingClientRect().width
    };
  }

  function handleDrawerPointerMove(event) {
    const gesture = drawerGestureRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;

    const deltaX = event.clientX - gesture.startX;
    const deltaY = event.clientY - gesture.startY;
    const horizontal = Math.abs(deltaX);
    const vertical = Math.abs(deltaY);
    const closingDistance = gesture.rtl ? deltaX : -deltaX;

    if (gesture.intent === "pending") {
      if (Math.max(horizontal, vertical) < drawerSwipeActivationDistance) return;
      if (vertical > horizontal * 1.15) {
        gesture.intent = "vertical";
        return;
      }
      if (horizontal > vertical * 1.15 && closingDistance > 0) {
        gesture.intent = "horizontal";
        drawerRef.current?.setPointerCapture?.(event.pointerId);
        drawerRef.current?.classList.add("is-dragging");
        drawerBackdropRef.current?.classList.add("is-dragging");
      } else if (horizontal > vertical * 1.15) {
        gesture.intent = "rejected";
        return;
      } else {
        return;
      }
    }

    if (gesture.intent !== "horizontal") return;
    event.preventDefault();

    const distance = Math.min(gesture.width, Math.max(0, closingDistance));
    const progress = gesture.width > 0 ? distance / gesture.width : 0;
    const elapsed = Math.max(1, event.timeStamp - gesture.lastTime);
    const instantaneousVelocity = (distance - gesture.lastDistance) / elapsed;
    gesture.velocity = gesture.lastDistance === 0
      ? instantaneousVelocity
      : gesture.velocity * 0.65 + instantaneousVelocity * 0.35;
    gesture.lastDistance = distance;
    gesture.lastTime = event.timeStamp;

    const translate = gesture.rtl ? distance : -distance;
    drawerRef.current?.style.setProperty("--drawer-drag-translate", `${translate}px`);
    drawerBackdropRef.current?.style.setProperty("--drawer-backdrop-progress", String(1 - progress));
  }

  function finishDrawerGesture(event, cancelled = false) {
    const gesture = drawerGestureRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    drawerGestureRef.current = null;

    if (gesture.intent !== "horizontal") return;
    suppressDrawerClickRef.current = true;
    window.setTimeout(() => { suppressDrawerClickRef.current = false; }, 0);

    const drawer = drawerRef.current;
    if (drawer?.hasPointerCapture?.(event.pointerId)) drawer.releasePointerCapture(event.pointerId);
    drawer?.classList.remove("is-dragging");
    drawerBackdropRef.current?.classList.remove("is-dragging");

    const progress = gesture.width > 0 ? gesture.lastDistance / gesture.width : 0;
    const intentionalFlickDistance = Math.min(48, gesture.width * 0.12);
    const shouldClose = !cancelled && (
      progress >= 0.3 ||
      (gesture.lastDistance >= intentionalFlickDistance && gesture.velocity >= 0.5)
    );
    if (shouldClose) {
      closeDrawer();
      return;
    }

    // Read once on release so the browser commits the dragged position before
    // transitioning the two composited properties back to their open state.
    drawer?.getBoundingClientRect();
    resetDrawerGestureStyles();
  }

  function handleDrawerClickCapture(event) {
    if (!suppressDrawerClickRef.current) return;
    event.preventDefault();
    event.stopPropagation();
  }

  useEffect(() => {
    restoreDrawerFocusRef.current = false;
    setDrawerOpen(false);
    // Focus management: scroll to top and focus main content on navigation
    window.scrollTo(0, 0);
    const main = document.getElementById("main-content");
    if (main) {
      main.scrollTo(0, 0);
      main.focus({ preventScroll: true });
    }
  }, [location.pathname]);

  useEffect(() => {
    if (!drawerOpen) return undefined;
    const releaseScrollLock = acquireBodyScrollLock();
    window.setTimeout(() => drawerCloseRef.current?.focus(), 0);
    const handleKeyDown = (event) => {
      if (event.key === "Escape") closeDrawer();
      if (event.key === "Tab") {
        const focusable = Array.from(
          drawerRef.current?.querySelectorAll("a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex='-1'])") || []
        );
        if (!focusable.length) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      const trigger = drawerTriggerRef.current;
      const shouldRestoreFocus = restoreDrawerFocusRef.current;
      releaseScrollLock();
      document.removeEventListener("keydown", handleKeyDown);
      drawerGestureRef.current = null;
      resetDrawerGestureStyles();
      if (shouldRestoreFocus) window.setTimeout(() => trigger?.focus(), 0);
      restoreDrawerFocusRef.current = true;
    };
  }, [drawerOpen]);

  // The keyboard is measured once, for the whole application, by the viewport
  // sync layer. The shell only reacts to the answer: the bottom bar stands down
  // while a field is being typed into so it cannot be mis-tapped, and stops
  // reserving the space it no longer occupies.
  useEffect(() => subscribeViewport(({ keyboardOpen: open }) => setKeyboardOpen(open)), []);

  // Lock In Mode is a real immersive route, not an overlay. Keep the shared
  // shell mounted so authentication and route state remain intact, but do not
  // render any normal product navigation around the session.
  // While Lockin Mode is scheduled, its path shows the shared coming-soon page
  // inside the normal shell instead.
  const inLockInSession = !isFeatureComingSoon("lock-in") && (location.pathname === "/lock-in" || location.pathname.startsWith("/lock-in/"));
  if (inLockInSession || location.pathname.endsWith("/workspace")) {
    return children;
  }
  const studio = isStudioRoute(location.pathname);

  return (
      <div className={`app-shell ${keyboardOpen ? "keyboard-open" : ""} ${studio ? "" : "app-shell--rail"}`.trim()}>
        <Sidebar user={user} operationsSession={operationsSession} studio={studio} inert={drawerOpen} onExpand={openDrawer} expanded={drawerOpen} />
        <div className="content-frame" inert={drawerOpen ? "" : undefined} aria-hidden={drawerOpen || undefined}>
          <Topbar
            user={user}
            operationsSession={operationsSession}
            theme={theme}
            onThemeChange={onThemeChange}
            onLogout={onLogout}
            onMenu={openDrawer}
            menuOpen={drawerOpen}
            menuButtonRef={topbarMenuRef}
            onDropdownOpenChange={setDropdownActive}
            notificationVersion={notificationVersion}
            onNotificationsChanged={onNotificationsChanged}
            storeCartCount={storeCartCount}
            lockBalance={lockBalance}
            storeCommerceEnabled={storeCommerceEnabled}
          />
          <main className="page-shell" id="main-content" tabIndex={-1} aria-label="Lock-in page content">{!studio && <HubTabs pathname={location.pathname} />}{children}</main>
        </div>
        <BottomNav onMore={openDrawer} menuOpen={drawerOpen} inert={drawerOpen} studio={studio} operationsSession={operationsSession} />
        <div className={`dropdown-backdrop ${dropdownActive ? "open" : ""}`} />
        <div className={`drawer-backdrop ${drawerOpen ? "open" : ""}`} ref={drawerBackdropRef} aria-hidden="true" onClick={() => closeDrawer()} />
        <aside
          className={`mobile-drawer ${drawerOpen ? "open" : ""}`}
          id="mobile-drawer"
          ref={drawerRef}
          aria-labelledby="mobile-drawer-title"
          aria-hidden={drawerOpen ? undefined : "true"}
          aria-modal={drawerOpen ? "true" : undefined}
          inert={drawerOpen ? undefined : ""}
          role="dialog"
          onPointerDown={handleDrawerPointerDown}
          onPointerMove={handleDrawerPointerMove}
          onPointerUp={finishDrawerGesture}
          onPointerCancel={(event) => finishDrawerGesture(event, true)}
          onClickCapture={handleDrawerClickCapture}
        >
          <h2 className="visually-hidden" id="mobile-drawer-title">{t("shell.mobileNavigation")}</h2>
          <div className="drawer-head">
            <Brand />
            <button className="icon-btn drawer-close" ref={drawerCloseRef} onClick={() => closeDrawer()} aria-label={t("shell.closeNavigation")} tabIndex={drawerTabIndex}>
              <Icon name="x" />
            </button>
          </div>
          <div className="drawer-scroll" ref={drawerScrollRef}>
            <MobileDrawerNavigation studio={studio} user={user} operationsSession={operationsSession} pathname={location.pathname} tabIndex={drawerTabIndex} onNavigate={() => closeDrawer({ restoreFocus: false })} onLogout={() => { closeDrawer({ restoreFocus: false }); onLogout(); }} />
            <DrawerThemeSelector activeTheme={theme} onThemeChange={onThemeChange} tabIndex={drawerTabIndex} />
            {/* The same streak the sidebar shows, in the place the phone keeps
                its navigation. It is the identical component, so it reads the
                same here as it does on a tablet or a laptop. */}
            {!studio && <StreakCard user={user} />}
          </div>
        </aside>
      </div>
  );
}
