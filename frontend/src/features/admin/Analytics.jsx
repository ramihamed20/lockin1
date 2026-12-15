import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { adminControlApi } from "../../api/adminControl.js";
import { useAsyncData } from "../../hooks/useAsyncData.js";
import { EmptyState, ErrorPanel, LoadingPanel } from "../../components/ui/index.jsx";
import { formatNumber } from "../../lib/i18n.js";
import ScopeAnalytics from "../../pages/admin/ScopeAnalytics.jsx";
import { revenueAmount, dateWindow, RangePicker, ActivityChart, MetricCard } from "./shared.jsx";

export function Analytics() {
  const [days, setDays] = useState(30);
  const period = useMemo(() => dateWindow(days), [days]);
  const data = useAsyncData(() => adminControlApi.analytics(period), [period.from, period.to]);
  if (data.loading) return <LoadingPanel />;
  if (data.error) return <ErrorPanel message={data.errorDetails || data.error} onRetry={data.reload} />;
  const analytics = data.data;
  return <div className="creator-analytics">
    <ScopeAnalytics />
    <div className="creator-page-tools"><div><p>Stored aggregates</p><h2>Learning and business signals</h2><span>{analytics.period.from} — {analytics.period.to} · UTC</span></div><RangePicker days={days} onChange={setDays} /></div>
    <section className="creator-metrics creator-metrics-four">
      <MetricCard label="Active learners" value={formatNumber(analytics.learning.active_learners)} hint={`${formatNumber(analytics.learning.focus_sessions)} Focus sessions`} icon="user" />
      <MetricCard label="Completion rate" value={`${analytics.learning.completion_rate}%`} hint={`${formatNumber(analytics.learning.material_completions)} completions`} icon="check" tone="green" />
      <MetricCard label="Net revenue" value={revenueAmount(analytics.revenue, "net_minor")} hint={`${formatNumber(analytics.revenue.paying_users)} paying students`} icon="coins" tone="gold" />
      <MetricCard label="Subscription churn" value={analytics.subscriptions.churn_rate == null ? "—" : `${analytics.subscriptions.churn_rate}%`} hint={`${formatNumber(analytics.subscriptions.renewals)} renewals`} icon="layers" />
    </section>
    <section className="creator-overview-grid">
      <article className="creator-panel creator-panel-wide"><div className="creator-panel-heading"><div><p>Engagement</p><h2>Daily Focus sessions</h2></div><span>{formatNumber(analytics.learning.active_learners)} unique learners</span></div><ActivityChart points={analytics.learning.focus_activity || []} days={days} /></article>
      <article className="creator-panel"><div className="creator-panel-heading"><div><p>Assessment quality</p><h2>Outcomes</h2></div></div><div className="creator-fact-list"><div><span>Quiz attempts</span><b>{formatNumber(analytics.learning.quiz_attempts)}</b></div><div><span>Exam attempts</span><b>{formatNumber(analytics.learning.exam_attempts)}</b></div><div><span>Average score</span><b>{analytics.learning.average_score == null ? "—" : `${Math.round(analytics.learning.average_score)}%`}</b></div><div><span>Pass rate</span><b>{analytics.learning.pass_rate == null ? "—" : `${analytics.learning.pass_rate}%`}</b></div></div></article>
    </section>
    <section className="creator-lower-grid creator-lower-grid-two"><article className="creator-panel"><div className="creator-panel-heading"><div><p>Subjects</p><h2>Most active</h2></div></div>{analytics.learning.most_active_subjects?.length ? analytics.learning.most_active_subjects.slice(0, 5).map((subject, index) => <div className="creator-ranked-row" key={subject.learning_object__published_version__academic_node_id}><span>{index + 1}</span><div><strong>{subject.learning_object__published_version__academic_node__title}</strong><small>{formatNumber(subject.learners)} learners</small></div><b>{formatNumber(subject.uses)}</b></div>) : <EmptyState title="No subject activity" text="Activity appears after students open published learning material." />}</article>
      <article className="creator-panel"><div className="creator-panel-heading"><div><p>Content</p><h2>Most opened sheets</h2></div><Link to="/operations/admin/content">View library</Link></div>{analytics.learning.most_used_materials.length ? analytics.learning.most_used_materials.slice(0, 5).map((material, index) => <div className="creator-ranked-row" key={material.learning_object_id}><span>{index + 1}</span><div><strong>{material.learning_object__published_version__title || "Untitled sheet"}</strong><small>Stored learning progress</small></div><b>{formatNumber(material.uses)}</b></div>) : <EmptyState title="No sheet activity" text="Published sheet usage will appear here." />}</article>
      </section>
    <section className="creator-lower-grid creator-lower-grid-two">
      <article className="creator-panel"><div className="creator-panel-heading"><div><p>Subscriptions</p><h2>Lifecycle</h2></div></div><div className="creator-fact-list"><div><span>Active</span><b>{formatNumber(analytics.subscriptions.active)}</b></div><div><span>Trial</span><b>{formatNumber(analytics.subscriptions.trial)}</b></div><div><span>Expired</span><b>{formatNumber(analytics.subscriptions.expired)}</b></div><div><span>Cancelled</span><b>{formatNumber(analytics.subscriptions.cancelled)}</b></div></div></article>
      <article className="creator-panel"><div className="creator-panel-heading"><div><p>Revenue</p><h2>Payment health</h2></div></div><div className="creator-fact-list"><div><span>Gross</span><b>{revenueAmount(analytics.revenue, "gross_minor")}</b></div><div><span>Refunded</span><b>{revenueAmount(analytics.revenue, "refund_total_minor")}</b></div><div><span>Average order</span><b>{revenueAmount(analytics.revenue, "average_order_minor")}</b></div><div><span>Failed payments</span><b>{formatNumber(analytics.revenue.failed_payments)}</b></div></div></article>
    </section>
  </div>;
}
