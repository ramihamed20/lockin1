import { useState } from "react";
import { Link } from "react-router-dom";
import { adminControlApi } from "../../api/adminControl.js";
import { hasOperationalCapability } from "../../lib/authz.js";
import { useI18n } from "../../components/I18nProvider.jsx";
import { canOpenStudioArea } from "../../lib/studioAreas.js";
import { Icon } from "../../lib/icons.jsx";
import { useAsyncData } from "../../hooks/useAsyncData.js";
import { ErrorPanel, LoadingPanel } from "../../components/ui/index.jsx";
import { formatNumber } from "../../lib/i18n.js";
import { revenueAmount, humanize, dateWindow, shortDate, RangePicker, ActivityChart } from "./shared.jsx";

const areaPath = area => `/operations/admin/${area}`;
const count = number => number == null ? "—" : formatNumber(number);
const rows = result => Array.isArray(result) ? result : result?.results ?? [];

function ReadState({ state, children }) {
  if (state.loading) return <LoadingPanel variant="admin-list" />;
  if (state.error && !state.data) return <ErrorPanel message={state.errorDetails || state.error} onRetry={state.reload} />;
  return <>{state.error && <ErrorPanel message={state.errorDetails || state.error} onRetry={state.reload} />}{children}</>;
}

export function Overview({ operationsSession }) {
  const ar = useI18n().locale === "ar";
  const t = (en, arabic) => ar ? arabic : en;
  const [days, setDays] = useState(30);
  const period = dateWindow(days);
  const can = code => hasOperationalCapability(operationsSession, code);
  const canAnalytics = can("analytics.view");
  const canContent = can("content.view");
  const canAudit = can("audit.view");
  const canJobs = canOpenStudioArea(operationsSession, "automation", "content.view");
  const canHealth = can("system_health.view");
  const overview = useAsyncData(() => adminControlApi.overview(), []);
  const analytics = useAsyncData(() => canAnalytics ? adminControlApi.analytics(period) : null, [canAnalytics, period.from, period.to]);
  const catalog = useAsyncData(signal => canContent ? adminControlApi.contentSubjects({ signal }) : null, [canContent]);
  const audit = useAsyncData(() => canAudit ? adminControlApi.audit({ page: 1, pageSize: 5 }) : null, [canAudit]);
  const jobs = useAsyncData(signal => canJobs ? adminControlApi.automationJobs({ page_size: 1 }, signal) : null, [canJobs]);
  const health = useAsyncData(() => canHealth ? adminControlApi.systemHealth() : null, [canHealth]);
  const queue = overview.data?.queues;
  const report = analytics.data;
  const learning = report?.learning;
  const subscriptions = report?.subscriptions ?? overview.data?.subscriptions;
  const todo = [
    ["purchases", "payments.view", "coins", t("Payments awaiting review", "مدفوعات بانتظار المراجعة"), queue?.pending_payment_reviews],
    ["reports", "moderation.view", "messages", t("Student reports", "بلاغات الطلبة"), queue?.moderation],
    ["questions", "assessments.view", "file-question", t("Questions awaiting review", "أسئلة بانتظار المراجعة"), report?.creators?.content_awaiting_review],
    ["notifications", "notifications.view", "bell", t("Undelivered notifications", "إشعارات تعذّر تسليمها"), queue?.failed_notifications ?? report?.operations?.failed_notification_deliveries],
    ["subscriptions", "subscriptions.view", "layers", t("Expiring within 14 days", "اشتراكات تنتهي خلال 14 يومًا"), subscriptions?.upcoming_expirations],
  ].filter(([, capability, , , value]) => can(capability) && value != null);
  const metrics = [
    ["user", t("Students", "الطلبة"), report?.users?.total],
    ["activity", t("Online now", "متصلون الآن"), report?.users?.online_now],
    ["layers", t("Active subscriptions", "اشتراكات فعّالة"), can("subscriptions.view") ? subscriptions?.active : null],
    ["clock", t("Study sessions today", "جلسات الدراسة اليوم"), learning?.focus_sessions_today],
  ].filter(([, , value]) => value != null);
  if (can("payments.view") && report?.revenue) metrics.push(["coins", t("Net revenue", "صافي الإيرادات"), revenueAmount(report.revenue, "net_minor")]);
  const actions = [
    ["content", "content.view", "file", t("Manage sheets", "إدارة الشيتات")],
    ["questions", "assessments.view", "file-question", t("Manage questions", "إدارة الأسئلة")],
    ["users", "users.view", "user", t("Find a student", "البحث عن طالب")],
    ["purchases", "payments.view", "coins", t("Review payments", "مراجعة المدفوعات")]
  ].filter(([, capability]) => can(capability));

  return <div className="studio-dashboard">
    {actions.length > 0 && <nav className="studio-shortcuts" aria-label={t("Quick actions", "وصول سريع")}>
      {actions.map(([area, , icon, label]) => <Link key={area} to={areaPath(area)}><Icon name={icon} size={20} aria-hidden="true" /><span>{label}</span><Icon name="chevron-right" size={15} aria-hidden="true" /></Link>)}
    </nav>}
    {metrics.length > 0 && <dl className="studio-metrics">
      {metrics.map(([icon, label, value]) => <div key={label}><Icon name={icon} size={21} aria-hidden="true" /><dt>{label}</dt><dd>{typeof value === "number" ? count(value) : value}</dd></div>)}
    </dl>}
    <div className="studio-dashboard-grid">
      {canAnalytics && <section className="studio-dashboard-panel">
        <header><div><h2>{t("Learning activity", "نشاط الدراسة")}</h2>
          <p>{learning ? `${count(learning.focus_sessions)} ${t("focus sessions", "جلسة تركيز")}` : t("Study sessions by day", "جلسات الدراسة حسب اليوم")}</p>
        </div><RangePicker days={days} onChange={setDays} /></header>
        <ReadState state={analytics}>
          {learning && <><ActivityChart points={learning.focus_activity ?? []} days={days} />
            <div className="studio-inline-metrics">
              <div><strong>{count(learning.active_learners)}</strong><span>{t("Active learners", "الطلبة النشطون")}</span></div>
              <div><strong>{count(learning.material_completions)}</strong><span>{t("Materials completed", "مواد أُكملت")}</span></div>
              <div><strong>{count(learning.quiz_attempts)}</strong><span>{t("Quiz attempts", "محاولات الاختبارات")}</span></div>
            </div></>}
        </ReadState>
      </section>}
      <section className="studio-dashboard-panel">
        <header><h2>{t("Needs attention", "تحتاج متابعة")}</h2><button className="studio-icon" type="button" onClick={() => [overview, analytics, catalog, audit, jobs, health].forEach(state => state.reload())} aria-label={t("Refresh dashboard", "تحديث اللوحة")}><Icon name="reset" size={17} aria-hidden="true" /></button></header>
        <ReadState state={overview}>
          {todo.length ? <ul className="studio-dashboard-list">{todo.map(([area, , icon, label, value]) => <li key={area}>
            <Link to={areaPath(area)}><Icon name={icon} size={18} aria-hidden="true" /><span>{label}</span><b>{count(value)}</b></Link>
          </li>)}</ul> : <p>{t("No queues to display.", "لا توجد قوائم متابعة متاحة.")}</p>}
        </ReadState>
      </section>
      {canContent && <section className="studio-dashboard-panel">
        <header><h2>{t("Content readiness", "جاهزية المحتوى")}</h2><Link to={areaPath("content")}>{t("Open content", "فتح المحتوى")}</Link></header>
        <ReadState state={catalog}><ul className="studio-dashboard-list">{rows(catalog.data).filter(subject => subject.draft_count > 0).slice(0, 5).map(subject =>
          <li key={subject.id}><Link to={areaPath("content") + "?subject=" + encodeURIComponent(subject.id)}><Icon name="file" size={18} aria-hidden="true" /><span>{subject.title}</span><b>{count(subject.draft_count)} {t("drafts", "مسودات")}</b></Link></li>)}</ul></ReadState>
      </section>}
      {canAudit && <section className="studio-dashboard-panel">
        <header><h2>{t("Recent operations", "آخر عمليات الإدارة")}</h2><Link to={areaPath("audit")}>{t("Open log", "فتح السجل")}</Link></header>
        <ReadState state={audit}><ul className="studio-dashboard-list">{rows(audit.data).slice(0, 5).map(record =>
          <li key={record.id}><span className="studio-audit-row"><Icon name="clock" size={18} aria-hidden="true" /><span><strong>{humanize(record.action)}</strong><small>{record.actor_name} {record.occurred_at && shortDate(record.occurred_at)}</small></span></span></li>)}</ul></ReadState>
      </section>}
      {canJobs && <section className="studio-dashboard-panel">
        <header><h2>{t("Automation", "الأتمتة")}</h2><Link to={areaPath("automation")}>{t("Open jobs", "فتح المهام")}</Link></header>
        <ReadState state={jobs}><div className="studio-inline-metrics">
          {[["queued", t("Queued", "في الانتظار")], ["needs_review", t("Needs review", "تحتاج مراجعة")], ["failed", t("Failed", "فشلت")]].map(([key, label]) => <div key={key}><strong>{count(jobs.data?.status_counts?.[key])}</strong><span>{label}</span></div>)}
        </div></ReadState>
      </section>}
      {canHealth && <section className="studio-dashboard-panel">
        <header><h2>{t("Service health", "حالة الخدمات")}</h2><Link to={areaPath("system")}>{t("Open status", "فتح الحالة")}</Link></header>
        <ReadState state={health}>{health.data && <p>{health.data.status === "ok" ? t("Core services operational", "الخدمات الأساسية تعمل") : t("Check service status", "راجع حالة الخدمات")}</p>}</ReadState>
      </section>}
    </div>
  </div>;
}
