import { FREE_APPEARANCE_MODE } from "./themes/freeAppearanceMode.js";

export const SETTINGS_SECTIONS = [
  { id: "account", group: "account", labelKey: "common.account", icon: "user" },
  { id: "security", group: "account", labelKey: "settings.security", icon: "lock" },
  { id: "devices", group: "account", labelKey: "settings.devices", icon: "devices" },
  ...(import.meta.env?.VITE_PAYMENT_DISTRIBUTION_MODE !== "consumption_only" ? [{ id: "billing", group: "account", labelKey: "settings.billing", icon: "coins" }] : []),
  { id: "privacy", group: "account", labelKey: "settings.privacy", icon: "shield-alert" },
  { id: "companion", group: "preferences", labelKey: "settings.companion", icon: "sparkles" },
  { id: "appearance", group: "preferences", labelKey: "common.appearance", icon: "palette" },
  { id: "notifications", group: "preferences", labelKey: "settings.notifications", icon: "bell" },
  { id: "offline", group: "preferences", labelKey: "offline.title", icon: "package" },
  { id: "personalization", group: "preferences", labelKey: "pilot.personalization", icon: "book-open" },
  { id: "subjects", group: "preferences", labelKey: "subjects.section", icon: "layers" },
  { id: "suggest", group: "help", labelKey: "settings.suggest.section", icon: "messages" },
  { id: "updates", group: "help", labelKey: "settings.updates.section", icon: "download" },
  { id: "about", group: "help", labelKey: "settings.public.about", icon: "globe" },
  { id: "support", group: "help", labelKey: "settings.public.support", icon: "headphones" }
];

const LEGACY = {
  character: ["appearance", "settings-themes"],
  "app-icon": ["appearance", "settings-app-icon"],
  themes: ["appearance", "settings-themes"],
  reminder: ["notifications", "settings-reminder"]
};

export function resolveSettingsSection(requested, token, focus) {
  if (token) return { section: "privacy", anchor: "settings-deletion" };
  if (focus === "password" && requested === "account") return { section: "security", anchor: "settings-password" };
  if (LEGACY[requested]) return { section: LEGACY[requested][0], anchor: LEGACY[requested][1] };
  const section = SETTINGS_SECTIONS.some(entry => entry.id === requested) ? requested : "";
  const target = SETTINGS_TARGETS.find(entry => entry.section === section && entry.focus === focus);
  return { section, anchor: target ? "settings-" + target.focus : "" };
}

/** Search both interface languages, including the settings inside each section. */
export function searchSettingsSections(sections, query, translate) {
  const normalize = value => value.toLocaleLowerCase().normalize("NFKD").replace(/[\u064B-\u065F\u0670]/g, "").replace(/[أإآ]/g, "ا").replace(/\s+/g, " ").trim();
  const words = normalize(query).split(" ").filter(Boolean);
  return sections.filter(section => {
    const text = normalize(`${translate(section.labelKey)} ${translate(`settings.hint.${section.id}`)} ${translate(`settings.keywords.${section.id}`)}`);
    return words.every(word => text.includes(word));
  });
}

// Only allow known route targets; every item maps to a real settings group.
export const SETTINGS_TARGETS = [
  ["account", "username", "settings.changeUsername", "username change handle اسم مستخدم يوزر"],
  ["security", "connected-accounts", "settings.connectedAccounts", "connected accounts sign in google telegram جوجل قوقل تيلي تليجرام تلغرام ربط طرق تسجيل الدخول"],
  ["security", "password", "settings.changePassword", "change password reset كلمة مرور رمز سر تغيير"],
  ["security", "email", "settings.changeEmail", "change email mail بريد ايميل تغيير"],
  ["devices", "qr", "auth.qr.openScanner", "qr scan link device رمز مسح سكان ربط جهاز"],
  ["devices", "passkeys", "settings.connectedPasskeys", "passkey passkeys face id fingerprint بصمة مفتاح مرور باس كي"],
  ["devices", "sessions", "settings.sessions", "sessions sign out phone tablet ipad جلسات تسجيل خروج اجهزة"],
  ["billing", "subscription", "subscription.title", "current plan subscription اشتراك باقة"],
  ["billing", "payment-history", "settings.payment.title", "payment history receipt refund سجل دفع دفوعات مدفوعات فاتورة استرداد"],
  ["privacy", "deletion", "settings.deleteAccount", "delete account حذف حساب حدف حساب"],
  ["privacy", "data-export", "settings.exportData", "export personal data تنزيل بيانات"],
  ["appearance", "themes", "settings.themeLabel", "theme themes colors appearance ثيم ثيمات الوان مظهر"],
  ["appearance", "owned-themes", FREE_APPEARANCE_MODE ? "route.themes" : "settings.ownedThemes", FREE_APPEARANCE_MODE ? "free themes ثيمات مجانية" : "owned store themes ثيمات مملوكة متجر"],
  ["appearance", "language", "settings.language", "language english arabic لغة عربي انجليزي"],
  ["appearance", "app-icon", "settings.appIcon", "app icon ايقونة تطبيق"],
  ["notifications", "device-push", "push.title", "push device notifications اشعارات جهاز"],
  ["notifications", "reminder", "reminder.title", "study reminder time تذكير دراسة موعد"],
  ["notifications", "notification-preferences", "settings.serverNotifications", "server notifications categories اشعارات سيرفر خادم", true]
].map(([section, focus, labelKey, keywords, adminOnly]) => ({ section, focus, labelKey, keywords, adminOnly }));

function normalizeTarget(value) {
  return String(value || "").toLocaleLowerCase().normalize("NFKD").replace(/[\u064B-\u065F\u0670]/g, "").replace(/[أإآ]/g, "ا").replace(/\s+/g, " ").trim();
}

export function searchSettingsTargets(sections, query, translate, { isAdmin = false, translateOther = translate } = {}) {
  const words = normalizeTarget(query).split(" ").filter(Boolean);
  if (!words.length) return sections;
  const matches = text => words.every(word => normalizeTarget(text).includes(word));
  const results = [];
  for (const section of sections) {
    const targets = SETTINGS_TARGETS.filter(target => target.section === section.id && (!target.adminOnly || isAdmin) &&
      matches(translate(target.labelKey) + " " + translateOther(target.labelKey) + " " + target.keywords));
    if (targets.length) {
      results.push(...targets.map(target => ({ ...section, focus: target.focus, label: translate(target.labelKey) })));
    } else if (searchSettingsSections([section], query, translate).length) {
      results.push(section);
    }
  }
  return results;
}
