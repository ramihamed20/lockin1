import { FREE_APPEARANCE_MODE } from "./themes/freeAppearanceMode.js";

/**
 * The viewport range that gets the compact shell: bottom bar and drawer rather
 * than a sidebar. It matches the media query the stylesheet uses, so anything
 * the shell decides in JavaScript stays in step with what CSS paints. A phone
 * in landscape is wider than 640px but far too short for a sidebar, which is
 * why height is part of the condition.
 */
export const COMPACT_SHELL_QUERY = "(max-width: 639px), (max-height: 559px)";

export const assets = {
  login: "/assets/login-scene-new.webp",
  mascot: "/assets/mascot-study-320.webp"
};

// Every student destination, in drawer order. Only `primary` entries sit in
// the rail and the phone's bottom bar; an entry with a `hub` is reached as a
// tab inside that primary destination (see navHubs), and the rest live in the
// drawer, which still lists everything so nothing becomes undiscoverable.
export function commerceNavigationItems(walletEnabled) {
  return walletEnabled
    ? [{ path: "/wallet", label: "My wallet", labelKey: "route.wallet", icon: "coins" }]
    : [{ path: "/subscription", label: "Plans", labelKey: "nav.subscription", icon: "sparkles" }];
}

const playBuild = import.meta.env?.VITE_PAYMENT_DISTRIBUTION_MODE === "consumption_only";
const commerceNavigation = playBuild ? [] : commerceNavigationItems(import.meta.env?.VITE_WALLET_PILOT === "true");

export const navItems = [
  { path: "/", label: "Dashboard", labelKey: "nav.dashboard", icon: "home", group: "Study", groupKey: "group.study", primary: true },
  { path: "/study-plan", label: "Study Plan", labelKey: "nav.studyPlan", icon: "calendar", group: "Study", groupKey: "group.study" },
  { path: "/materials", label: "Materials", labelKey: "nav.materials", icon: "book-open", group: "Study", groupKey: "group.study", primary: true },
  { path: "/paper-workspace", label: "Paper Workspace", labelKey: "nav.paperWorkspace", icon: "file", group: "Study", groupKey: "group.study", hub: "/materials" },
  { path: "/lock-in", label: "Lock-in Mode", labelKey: "nav.lockInMode", icon: "clock", group: "Study", groupKey: "group.study" },
  { path: "/questions", label: "Questions", labelKey: "nav.questions", icon: "help", group: "Study", groupKey: "group.study", primary: true },
  { path: "/review", label: "Review", labelKey: "nav.review", icon: "target", group: "Review", groupKey: "group.review", primary: true },
  { path: "/bookmarks", label: "Bookmarks", labelKey: "nav.bookmarks", icon: "bookmark", group: "Review", groupKey: "group.review", hub: "/review" },
  ...(FREE_APPEARANCE_MODE ? [{ path: "/themes", label: "Themes", labelKey: "route.themes", icon: "palette", group: "Personal", groupKey: "group.personal" }] : [{ path: "/store", label: "Store", labelKey: "nav.store", icon: "shopping-bag", group: "Personal", groupKey: "group.personal" }]),
  // Wallet is the financial entry point; its subscriptions button opens checkout.
  // Builds without wallet support keep Plans directly accessible.
  ...commerceNavigation.map(item => ({ ...item, group: "Personal", groupKey: "group.personal" })),
  { path: "/progress", label: "Progress", labelKey: "nav.progress", icon: "activity", group: "Personal", groupKey: "group.personal", primary: true },
  { path: "/analysis", label: "Analysis", labelKey: "nav.analysis", icon: "analytics", group: "Personal", groupKey: "group.personal", hub: "/progress" },
  { path: "/community", label: "Community", labelKey: "nav.community", icon: "messages", group: "Social", groupKey: "group.social" },
  { path: "/ranked", label: "Ranked", labelKey: "nav.ranked", icon: "trophy", group: "Social", groupKey: "group.social" }
];

// Keep Store next to its finance destination in both wallet configurations.
export const railExtraItems = [
  ...navItems.filter(item => !item.primary),
  { path: "/achievements", labelKey: "nav.achievements", icon: "award" },
  { path: "/notifications", labelKey: "nav.notifications", icon: "bell" },
  { path: "/settings", labelKey: "nav.settings", icon: "settings" }
].map(item => ({ ...item, group: "Personal", groupKey: "group.personal" }));

export const bottomNavPaths = navItems.filter(item => item.primary).map(item => item.path);

/**
 * Sections that share one primary destination. Each hub shows its sections as
 * a tab strip at the top of the page, on exactly these paths (deeper pages such
 * as a subject's sheets have their own back link instead), and keeps its rail
 * entry current on every one of them.
 */
export const navHubs = [
  { path: "/materials", sections: [
    { path: "/materials", labelKey: "hub.subjects" },
    { path: "/paper-workspace", labelKey: "nav.paperWorkspace" },
    { path: "/materials/summaries", labelKey: "summary.mine" }
  ] },
  { path: "/review", sections: [
    { path: "/review", labelKey: "review.center" },
    { path: "/bookmarks", labelKey: "nav.bookmarks" }
  ] },
  { path: "/progress", sections: [
    { path: "/progress", labelKey: "hub.overview" },
    { path: "/analysis", labelKey: "nav.analysis" },
    { path: "/achievements", labelKey: "nav.achievements" }
  ], extraPaths: ["/memory", "/bundles"] }
];

export function hubForPath(pathname) {
  return navHubs.find((hub) => hub.sections.some((section) => section.path === pathname)) || null;
}

/** Every path that keeps a primary destination current, beyond its own prefix. */
export function hubMemberPaths(primaryPath) {
  const hub = navHubs.find((item) => item.path === primaryPath);
  return hub ? [...hub.sections.map((section) => section.path), ...(hub.extraPaths || [])] : [];
}

/** Paths owned by a primary destination that do not have their own dedicated rail icon. */
export function hubExtraPaths(primaryPath) {
  const hub = navHubs.find((item) => item.path === primaryPath);
  return hub?.extraPaths || [];
}

export const quotes = [
  "Discipline today, a confident dentist tomorrow.",
  "Weakness is just a topic asking for time.",
  "One focused block can rescue a whole week.",
  "Small reviews build calm exam days.",
  "Accuracy is built before pressure arrives."
];

export const defaultThemeSettings = {
  character: "white",
  theme: "night",
  autoTheme: false,
  appIcon: "light"
};

// SVG artwork is used in the UI and browser tabs. PNG exports from the same
// artwork remain available for Apple touch icons and installed PWA compatibility.
export const appIconOptions = [
  {
    id: "light",
    label: "Light",
    preview: "/icons/lockin-logo.svg",
    favicon16: "/icons/lockin-logo.svg",
    favicon: "/icons/lockin-logo.svg",
    appleTouchIcon: "/icons/lockin-light-180-v3.png"
  },
  {
    id: "midnight",
    label: "Midnight",
    preview: "/icons/lockin-midnight.svg",
    favicon16: "/icons/lockin-midnight.svg",
    favicon: "/icons/lockin-midnight.svg",
    appleTouchIcon: "/icons/lockin-midnight-180-v3.png"
  },
  {
    id: "gold",
    label: "Gold",
    preview: "/icons/lockin-gold.svg",
    favicon16: "/icons/lockin-gold.svg",
    favicon: "/icons/lockin-gold.svg",
    appleTouchIcon: "/icons/lockin-gold-180-v3.png"
  }
];

export const characterOptions = [
  { id: "black", label: "Black Cat" },
  { id: "white", label: "White Cat" },
  { id: "none", label: "None" }
];

export const themeOptions = [
  { id: "dawn", preview: "/icons/lockin-theme-dawn.svg", label: "Dawn", time: "05:00 - 08:00" },
  { id: "day", preview: "/icons/lockin-theme-day.svg", label: "Day", time: "08:00 - 17:00" },
  { id: "sunset", preview: "/icons/lockin-theme-sunset.svg", label: "Sunset", time: "17:00 - 20:00" },
  { id: "night", preview: "/icons/lockin-theme-night.svg", label: "Night", time: "20:00 - 05:00" }
];

export const reminderDefaults = {
  enabled: false,
  time: "20:00",
  lastSentDate: ""
};
