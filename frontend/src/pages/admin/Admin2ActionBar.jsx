import { Link } from "react-router-dom";
import { canOpenStudioArea } from "../../lib/studioAreas.js";
import { useI18n } from "../../components/I18nProvider.jsx";
import { titles } from "../../features/admin/navigation.js";
import { Icon } from "../../lib/icons.jsx";

// Related destinations for each administration workspace.
const WORKFLOWS = {
  overview: ["automation", "purchases", "reports"],
  analytics: ["automation", "users", "content", "exports"],
  users: ["automation", "subscriptions", "purchases", "audit"],
  purchases: ["automation", "subscriptions", "users", "audit"],
  subscriptions: ["automation", "users", "purchases", "settings"],
  content: ["questions", "quality", "automation", "audit"],
  automation: ["content", "questions", "audit"],
  questions: ["content", "quality", "automation", "audit"],
  quality: ["content", "questions", "analytics"],
  roles: ["users", "audit", "settings"],
  notifications: ["automation", "feedback", "analytics", "audit"],
  feedback: ["automation", "reports", "notifications", "content"],
  reports: ["automation", "feedback", "users", "audit"],
  audit: ["system", "settings", "exports"],
  exports: ["analytics", "audit", "system"],
  system: ["automation", "audit", "settings", "overview"],
  settings: ["audit", "system", "overview"]
};

const LABELS = {
  automation: ["Automation jobs", "sparkles", "content.view"],
  content: ["Open library", "file", "content.view"],
  questions: ["Question banks", "file-question", "assessments.view"],
  purchases: ["Payment review", "coins", "payments.view"],
  subscriptions: ["Student access", "layers", "subscriptions.view"],
  users: ["Find students", "user", "users.view"],
  reports: ["Moderation queue", "messages", "moderation.view"],
  feedback: ["Student feedback", "messages", "moderation.view"],
  notifications: ["Student updates", "bell", "notifications.view"],
  analytics: ["Learning analytics", "analytics", "analytics.view"],
  exports: ["Reports export", "file", "reports.export"],
  audit: ["Audit changes", "activity", "audit.view"],
  settings: ["Configuration", "settings", "configuration.view"],
  system: ["System health", "activity", "system_health.view"],
  quality: ["Content readiness", "check", "content.view"],
  overview: ["Overview", "home", "overview.view"]
};

export default function Admin2ActionBar({ active, operationsSession }) {
  const ar = useI18n().locale === "ar";
  const links = (WORKFLOWS[active] || WORKFLOWS.overview)
    .filter((key) => LABELS[key] && canOpenStudioArea(operationsSession, key, LABELS[key][2]));
  if (!links.length) return null;
  const label = ar ? "أقسام مرتبطة" : "Related sections";
  return <nav className="a3-section-nav" aria-label={label}>
    <span className="a3-section-nav-label"><Icon name="layers" size={16} aria-hidden="true" />{label}</span>
    <div className="a3-section-nav-links">
      {links.map((key) => <Link key={key} to={`/operations/admin/${key}`}>
        <Icon name={LABELS[key][1]} size={17} aria-hidden="true" />
        <span>{ar ? titles[key][1] : LABELS[key][0]}</span>
      </Link>)}
    </div>
  </nav>;
}
