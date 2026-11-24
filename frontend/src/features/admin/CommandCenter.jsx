import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { adminControlApi } from "../../api/adminControl.js";
import { hasOperationalCapability } from "../../lib/authz.js";
import { Icon } from "../../lib/icons.jsx";
import { useAsyncData } from "../../hooks/useAsyncData.js";
import { EmptyState, ErrorPanel, LoadingPanel } from "../../components/ui/index.jsx";
import { formatNumber } from "../../lib/i18n.js";
import { humanize, dateWindow, shortDate, RangePicker, ActivityChart } from "./shared.jsx";

function AttentionItem({ label, count, hint, to, icon, tone = "accent", priority = false }) {
  const waiting = Number(count) > 0;
  return <Link className={`ov-attention-item${waiting ? ` is-waiting tone-${tone}` : ""}${priority ? " is-primary" : ""}`} to={to}>
    <span className="ov-attention-icon"><Icon name={icon} size={17} /></span>
    <span className="ov-attention-copy"><strong>{label}</strong><small>{waiting ? hint : "Nothing waiting"}</small></span>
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

const plural = (count, word) => `${formatNumber(count)} ${word}${Number(count) === 1 ? "" : "s"}`;

export function Overview({ operationsSession }) {
  const [days, setDays] = useState(30);
  const period = useMemo(() => dateWindow(days), [days]);
  const canSeeContent = hasOperationalCapability(operationsSession, "content.view");
  const permitted = code => hasOperationalCapability(operationsSession, code);
  const canSeeAnalytics = permitted("analytics.view");
  const canSeeAudit = permitted("audit.view");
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
    { label: "Payments awaiting approval", count: queues.pending_payment_reviews, hint: "Recharge cards to check and approve", to: "/operations/admin/purchases", icon: "coins", tone: "warning", priority: true },
    { label: "Reports to review", count: queues.moderation, hint: "Raised by students", to: "/operations/admin/reports", icon: "messages", tone: "warning" },
    { label: "Content awaiting review", count: analytics?.creators.content_awaiting_review, hint: "Submitted for publishing", to: "/operations/admin/questions", icon: "file-question" },
    ...(health ? [{ label: "Subjects with draft sheets", count: health.subjectsWithDrafts.length, hint: `${plural(health.drafts, "sheet")} students cannot see yet`, to: "/operations/admin/content", icon: "file" }] : []),
    { label: "Failed payments", count: queues.failed_payments ?? analytics?.revenue.failed_payments, hint: "Check the payment and contact the student", to: "/operations/admin/purchases", icon: "alert-triangle", tone: "danger" },
    { label: "Failed notifications", count: queues.failed_notifications ?? analytics?.operations.failed_notification_deliveries, hint: "Deliveries that did not reach students", to: "/operations/admin/notifications", icon: "bell", tone: "danger" },
    { label: "Subscriptions ending within 14 days", count: analytics?.subscriptions.upcoming_expirations, hint: "Students who may need to renew", to: "/operations/admin/subscriptions", icon: "layers" }
  ].filter(item => item.count != null && permitted(({ purchases: "payments.view", reports: "moderation.view", questions: "assessments.view", content: "content.view", notifications: "notifications.view", subscriptions: "subscriptions.view" })[item.to.split("/").at(-1)]));
  // Anything waiting rises to the top. An empty queue stays listed so the
  // operator can see it was checked, but it no longer competes for attention.
  const isWaiting = (item) => Number(item.count) > 0;
  const ordered = [...attention.filter(isWaiting), ...attention.filter((item) => !isWaiting(item))];
  const waiting = attention.filter(isWaiting).length;
  return <div className={`ov-layout${data.refreshing ? " is-refreshing" : ""}`}>
    <section className="ui-section ov-attention" aria-labelledby="ov-attention-title">
      <header className="ui-section-head"><h2 id="ov-attention-title">Needs your attention</h2><span className={`ui-badge ${waiting ? "tone-warning" : "tone-success"}`}>{waiting ? `${waiting} waiting` : "All clear"}</span></header>
      <div className="ov-attention-list">{ordered.map((item) => <AttentionItem key={item.label} {...item} />)}</div>
    </section>
    {analytics && <section className="ui-section ov-glance" aria-labelledby="ov-glance-title">
      <header className="ui-section-head"><h2 id="ov-glance-title">At a glance</h2></header>
      <div className="ui-stat-row">
        <GlanceStat label="Active subscriptions" value={formatNumber(analytics.subscriptions.active)} detail={`${formatNumber(analytics.subscriptions.trial)} on trial`} />
        <GlanceStat label="Students" value={formatNumber(analytics.users.total)} detail={`${formatNumber(analytics.users.new_week)} new this week`} />
        <GlanceStat label="Online now" value={formatNumber(analytics.users.online_now)} detail={`${formatNumber(analytics.users.seen_today)} seen today`} />
        <GlanceStat label="Study sessions today" value={formatNumber(analytics.learning.focus_sessions_today)} />
      </div>
    </section>}
    {health && <section className="ui-section ov-health" aria-labelledby="ov-health-title">
      <header className="ui-section-head"><h2 id="ov-health-title">Content health</h2><Link className="ui-section-link" to="/operations/admin/content">Open Content</Link></header>
      <div className="ui-stat-row">
        <GlanceStat label="Published sheets" value={formatNumber(health.published)} detail={`in ${plural(health.subjects, "subject")}`} />
        <GlanceStat label="Draft sheets" value={formatNumber(health.drafts)} detail="Not visible to students" />
        <GlanceStat label="Subjects without sheets" value={formatNumber(health.empty)} />
      </div>
      {health.subjectsWithDrafts.length > 0 && <ul className="ui-list ov-draft-list">{health.subjectsWithDrafts.slice(0, 4).map((subject) => <li key={subject.id}><Link className="ui-list-row is-link" to={`/operations/admin/content?subject=${encodeURIComponent(subject.id)}`}><div><strong>{subject.title}</strong><small>{plural(subject.draft_count, "draft sheet")}</small></div><Icon name="chevron-right" size={16} /></Link></li>)}</ul>}
    </section>}
    {analytics && <section className="ui-section ov-activity" aria-labelledby="ov-activity-title">
      <header className="ui-section-head"><div><h2 id="ov-activity-title">Study activity</h2><small>{analytics.period.from} — {analytics.period.to} · UTC</small></div><RangePicker days={days} onChange={setDays} /></header>
      <ActivityChart points={analytics.learning.focus_activity || []} days={days} />
      <div className="creator-chart-summary"><span><b>{formatNumber(analytics.learning.focus_sessions)}</b> sessions</span><span><b>{formatNumber(analytics.learning.active_learners)}</b> learners</span><span><b>{Math.round(analytics.learning.focus_seconds / 3600)}h</b> focused</span></div>
    </section>}
    {audit && <section className="ui-section ov-recent" aria-labelledby="ov-recent-title">
      <header className="ui-section-head"><h2 id="ov-recent-title">Recent activity</h2><Link className="ui-section-link" to="/operations/admin/audit">Open log</Link></header>
      {audit.results.length ? <ul className="ui-list">{audit.results.slice(0, 5).map((record) => <li className="ui-list-row" key={record.id}><div><strong>{humanize(record.action)}</strong><small>{record.actor_name || "System"} · {shortDate(record.occurred_at)}</small></div></li>)}</ul> : <EmptyState title="No administrative activity yet" text="Approvals, publishing and account changes will be listed here with who made them." />}
    </section>}
  </div>;
}
