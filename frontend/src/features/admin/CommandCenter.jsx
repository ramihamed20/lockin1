import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { adminControlApi } from "../../api/adminControl.js";
import { hasOperationalCapability } from "../../lib/authz.js";
import { useI18n } from "../../components/I18nProvider.jsx";
import { canOpenStudioArea } from "../../lib/studioAreas.js";
import { Icon } from "../../lib/icons.jsx";
import { useAsyncData } from "../../hooks/useAsyncData.js";
import { EmptyState, ErrorPanel, LoadingPanel } from "../../components/ui/index.jsx";
import { formatNumber } from "../../lib/i18n.js";
import { revenueAmount, humanize, dateWindow, shortDate, RangePicker, ActivityChart } from "./shared.jsx";

function AttentionItem({ label, count, hint, to, icon, tone = "accent", priority = false }) {
  const ar = useI18n().locale === "ar";
  const waiting = Number(count) > 0;
  return <Link className={`ov-attention-item${waiting ? ` is-waiting tone-${tone}` : ""}${priority ? " is-primary" : ""}`} to={to}>
    <span className="ov-attention-icon"><Icon name={icon} size={17} /></span>
    <span className="ov-attention-copy"><strong>{label}</strong><small>{waiting ? hint : (ar ? "لا توجد مهام معلقة" : "Nothing waiting")}</small></span>
    <b>{formatNumber(count || 0)}</b>
    <Icon className="ov-attention-chevron" name="chevron-right" size={16} />
  </Link>;
}

function GlanceStat({ label, value, detail = "" }) {
  return <div className="ui-stat"><span>{label}</span><strong>{value}</strong>{detail && <small>{detail}</small>}</div>;
}

// Content health from the subject list the Content area already serves: no
// extra endpoint, and every number links to where it is fixed.

function contentHealth(subjects) {
  const list = Array.isArray(subjects) ? subjects : [];
  const withSheets = list.filter((subject) => Number(subject.sheet_count) > 0);
  return {
    subjects: withSheets.length,
    published: withSheets.reduce((total, subject) => total + (Number(subject.published_count) || 0), 0),
    drafts: withSheets.reduce((total, subject) => total + (Number(subject.draft_count) || 0), 0),
    subjectsWithDrafts: withSheets.filter((subject) => Number(subject.draft_count) > 0),
    empty: list.filter((subject) => !Number(subject.sheet_count)).length
  };
}

function ServicePulse({ automation, health, tr }) {
  const jobs = useAsyncData(signal => automation ? adminControlApi.automationJobs({ page_size: 1 }, signal) : Promise.resolve(null), [automation]);
  const services = useAsyncData(() => health ? adminControlApi.systemHealth() : Promise.resolve(null), [health]);
  return <div className="a3-pulse">{automation && <section className="creator-panel"><h3>{tr("Automation", "الأتمتة")}</h3>
    {jobs.loading ? <LoadingPanel /> : jobs.error ? <ErrorPanel message={jobs.error} onRetry={jobs.reload}/> : <>
      <div className="ui-stat-row">{[["queued", tr("Queued","في الانتظار")], ["needs_review", tr("Needs review","قيد المراجعة")], ["failed", tr("Failed","فشلت")]].map(([key, label]) =>
        <GlanceStat key={key} label={label} value={formatNumber(jobs.data?.status_counts?.[key] ?? 0)} />)}</div>
      <Link to="/operations/admin/automation">{tr("Open jobs", "فتح المهام")}</Link></>}</section>}
    {health && <section className="creator-panel"><h3>{tr("Service health", "حالة الخدمات")}</h3>
      {services.loading ? <LoadingPanel /> : services.error ? <ErrorPanel message={services.error} onRetry={services.reload}/> :
        <><p>{services.data?.status === "ok" ? tr("Core services operational", "الخدمات الأساسية تعمل") : tr("Check service status", "تحقّق من حالة الخدمات")}</p>
          <Link to="/operations/admin/system">{tr("Service details", "تفاصيل الخدمات")}</Link></>}</section>}</div>;
}

export function Overview({ operationsSession }) {
  const ar = useI18n().locale === "ar";
  const tr = (en, arabic) => ar ? arabic : en;
  const [pulse, setPulse] = useState(false);
  const [days, setDays] = useState(30);
  const period = useMemo(() => dateWindow(days), [days]);
  const canSeeContent = hasOperationalCapability(operationsSession, "content.view");
  const permitted = code => hasOperationalCapability(operationsSession, code);
  const canSeeAnalytics = permitted("analytics.view");
  const canSeeAudit = permitted("audit.view");
  const canSeeJobs = canOpenStudioArea(operationsSession, "automation", "content.view");
  const canSeeHealth = permitted("system_health.view");
  const data = useAsyncData(() => Promise.all([
    adminControlApi.overview(),
    canSeeAnalytics ? adminControlApi.analytics(period) : null,
    canSeeAudit ? adminControlApi.audit({ page: 1, pageSize: 5 }) : null,
    canSeeContent ? adminControlApi.contentSubjects().catch(() => null) : Promise.resolve(null)
  ]).then(([overview, analytics, audit, subjects]) => ({ overview, analytics, audit, subjects: subjects?.results || subjects })), [period.from, period.to, canSeeContent, canSeeAnalytics, canSeeAudit], { keepPreviousData: true });
  if (data.loading) return <LoadingPanel variant="admin-overview" />;
  if (data.error) return <ErrorPanel message={data.errorDetails || data.error} onRetry={data.reload} />;
  const { analytics, overview, audit, subjects } = data.data;
  const queues = overview.queues || {};
  const health = subjects ? contentHealth(subjects) : null;
  const attention = [
    { label: tr("Payments awaiting approval", "مدفوعات تنتظر الاعتماد"), count: queues.pending_payment_reviews, hint: tr("Recharge cards to check and approve", "بانتظار مراجعة بطاقات الشحن"), to: "/operations/admin/purchases", icon: "coins", tone: "warning", priority: true },
    { label: tr("Reports to review", "بلاغات تحتاج مراجعة"), count: queues.moderation, hint: tr("Raised by students", "أرسلها الطلبة"), to: "/operations/admin/reports", icon: "messages", tone: "warning" },
    { label: tr("Content awaiting review", "محتوى بانتظار المراجعة"), count: analytics?.creators.content_awaiting_review, hint: tr("Submitted for publishing", "مقدّم للنشر"), to: "/operations/admin/questions", icon: "file-question" },
    ...(health ? [{ label: tr("Subjects with draft sheets", "مواد فيها مسودات"), count: health.subjectsWithDrafts.length, hint: `${health.drafts} ${tr("draft sheets", "شيتات مسودة")}`, to: "/operations/admin/content", icon: "file" }] : []),
    { label: tr("Failed payments", "مدفوعات فشلت"), count: queues.failed_payments ?? analytics?.revenue.failed_payments, hint: tr("Check the payment and contact the student", "راجع الدفعة وتواصل مع الطالب"), to: "/operations/admin/purchases", icon: "alert-triangle", tone: "danger" },
    { label: tr("Failed notifications", "إشعارات تعذر تسليمها"), count: queues.failed_notifications ?? analytics?.operations.failed_notification_deliveries, hint: tr("Deliveries that did not reach students", "إشعارات لم تصل للطلبة"), to: "/operations/admin/notifications", icon: "bell", tone: "danger" },
    { label: tr("Subscriptions ending within 14 days", "اشتراكات تنتهي خلال 14 يومًا"), count: analytics?.subscriptions.upcoming_expirations, hint: tr("Students who may need to renew", "طلبة قد يحتاجون إلى التجديد"), to: "/operations/admin/subscriptions", icon: "layers" }
  ].filter(item => item.count != null && permitted(({ purchases: "payments.view", reports: "moderation.view", questions: "assessments.view", content: "content.view", notifications: "notifications.view", subscriptions: "subscriptions.view" })[item.to.split("/").at(-1)]));
  // Anything waiting rises to the top. An empty queue stays listed so the
  // operator can see it was checked, but it no longer competes for attention.
  const isWaiting = (item) => Number(item.count) > 0;
  const ordered = [...attention.filter(isWaiting), ...attention.filter((item) => !isWaiting(item))];
  const waiting = attention.filter(isWaiting).length;
  return <div className={`ov-layout${data.refreshing ? " is-refreshing" : ""}`}>
    <section className="ui-section ov-attention" aria-labelledby="ov-attention-title">
      <header className="ui-section-head"><h2 id="ov-attention-title">{tr("Needs your attention", "تحتاج تدخلك")}</h2><span className={`ui-badge ${waiting ? "tone-warning" : "tone-success"}`}>{waiting ? `${waiting} ${tr("waiting", "معلقة")}` : tr("All clear", "لا توجد مهام معلقة")}</span></header>
      <div className="ov-attention-list">{ordered.map((item) => <AttentionItem key={item.label} {...item} />)}</div>
    </section>
    {analytics && <section className="ui-section ov-glance" aria-labelledby="ov-glance-title">
      <header className="ui-section-head"><h2 id="ov-glance-title">{tr("At a glance", "أرقام المنصة")}</h2></header>
      <div className="ui-stat-row">
        {permitted("payments.view") && <GlanceStat label={tr("Net revenue", "صافي الإيرادات")} value={revenueAmount(analytics.revenue, "net_minor")} />}
        <GlanceStat label={tr("Active subscriptions", "اشتراكات فعّالة")} value={formatNumber(analytics.subscriptions.active)} detail={`${formatNumber(analytics.subscriptions.trial)} ${tr("on trial", "في التجربة")}`} />
        <GlanceStat label={tr("Students", "الطلبة")} value={formatNumber(analytics.users.total)} detail={`${formatNumber(analytics.users.new_week)} ${tr("new this week", "جدد هذا الأسبوع")}`} />
        <GlanceStat label={tr("Online now", "متصلون الآن")} value={formatNumber(analytics.users.online_now)} detail={`${formatNumber(analytics.users.seen_today)} ${tr("seen today", "نشطون اليوم")}`} />
        <GlanceStat label={tr("Study sessions today", "جلسات الدراسة اليوم")} value={formatNumber(analytics.learning.focus_sessions_today)} />
      </div>
    </section>}
    {health && <section className="ui-section ov-health" aria-labelledby="ov-health-title">
      <header className="ui-section-head"><h2 id="ov-health-title">{tr("Content health", "حالة المحتوى")}</h2><Link className="ui-section-link" to="/operations/admin/content">{tr("Open Content", "فتح المحتوى")}</Link></header>
      <div className="ui-stat-row">
        <GlanceStat label={tr("Published sheets", "شيتات منشورة")} value={formatNumber(health.published)} detail={`${health.subjects} ${tr("subjects", "مواد")}`} />
        <GlanceStat label={tr("Draft sheets", "شيتات مسودة")} value={formatNumber(health.drafts)} detail={tr("Not visible to students", "غير ظاهرة للطلبة")} />
        <GlanceStat label={tr("Subjects without sheets", "مواد بلا شيتات")} value={formatNumber(health.empty)} />
      </div>
      {health.subjectsWithDrafts.length > 0 && <ul className="ui-list ov-draft-list">{health.subjectsWithDrafts.slice(0, 4).map((subject) => <li key={subject.id}><Link className="ui-list-row is-link" to={`/operations/admin/content?subject=${encodeURIComponent(subject.id)}`}><div><strong>{subject.title}</strong><small>{subject.draft_count} {tr("draft sheets", "شيتات مسودة")}</small></div><Icon name="chevron-right" size={16} /></Link></li>)}</ul>}
    </section>}
    {analytics && <section className="ui-section ov-activity" aria-labelledby="ov-activity-title">
      <header className="ui-section-head"><div><h2 id="ov-activity-title">{tr("Study activity", "نشاط الدراسة")}</h2><small>{analytics.period.from} — {analytics.period.to} · UTC</small></div><RangePicker days={days} onChange={setDays} /></header>
      <ActivityChart points={analytics.learning.focus_activity || []} days={days} />
      <div className="creator-chart-summary"><span><b>{formatNumber(analytics.learning.focus_sessions)}</b> {tr("sessions","جلسات")}</span><span><b>{formatNumber(analytics.learning.active_learners)}</b> {tr("learners","طلبة")}</span><span><b>{Math.round(analytics.learning.focus_seconds / 3600)}</b> {tr("hours focused","ساعات تركيز")}</span></div>
    </section>}
    {audit && <section className="ui-section ov-recent" aria-labelledby="ov-recent-title">
      <header className="ui-section-head"><h2 id="ov-recent-title">{tr("Recent activity", "آخر العمليات")}</h2><Link className="ui-section-link" to="/operations/admin/audit">{tr("Open log", "فتح السجل")}</Link></header>
      {audit.results.length ? <ul className="ui-list">{audit.results.slice(0, 5).map((record) => <li className="ui-list-row" key={record.id}><div><strong>{humanize(record.action)}</strong><small>{record.actor_name || "System"} · {shortDate(record.occurred_at)}</small></div></li>)}</ul> : <EmptyState title={tr("No administrative activity yet", "لا يوجد نشاط إداري مسجل")} text={tr("Approvals, publishing and account changes will be listed here with who made them.", "تظهر هنا عمليات الاعتماد والنشر وتغييرات الحسابات ومن نفذها.")} />}
    </section>}
    {(canSeeJobs || canSeeHealth) && <section className="ui-section a3-service-section">
      <button type="button" className="btn btn-soft" aria-expanded={pulse} onClick={() => setPulse(!pulse)}>{tr("Automation and service status", "الأتمتة وحالة الخدمات")}</button>
      {pulse && <ServicePulse automation={canSeeJobs} health={canSeeHealth} tr={tr}/>}
    </section>}
  </div>;
}
