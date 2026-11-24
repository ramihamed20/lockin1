import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { adminControlApi } from "../../api/adminControl.js";
import { useAsyncData } from "../../hooks/useAsyncData.js";
import { useI18n } from "../../components/I18nProvider.jsx";
import { EmptyState, ErrorPanel, LoadingPanel } from "../../components/ui/index.jsx";
import { formatNumber } from "../../lib/i18n.js";
import ScopeAnalytics from "../../pages/admin/ScopeAnalytics.jsx";
import { AdminCard, AdminKpi } from "../components/AdminUi.jsx";
import { ActivityChart, RangePicker, dateWindow, money } from "./shared.jsx";

export default function AnalyticsFeature() {
  const { locale } = useI18n();
  const ar = locale === "ar";
  const [days, setDays] = useState(30);
  const period = useMemo(() => dateWindow(days), [days]);
  const data = useAsyncData(() => adminControlApi.analytics(period), [period.from, period.to]);

  if (data.loading) return <LoadingPanel />;
  if (data.error) return <ErrorPanel message={data.errorDetails || data.error} onRetry={data.reload} />;

  const analytics = data.data;

  return (
    <div className="a3-stack">
      <ScopeAnalytics />

      <div className="a3-card" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
        <div>
          <h2 style={{ margin: 0, fontSize: 15 }}>{ar ? "مؤشرات التعليم والأعمال المخزّنة" : "Learning and business signals"}</h2>
          <small style={{ color: "var(--a3-text-muted)" }}>{analytics.period.from} — {analytics.period.to} · UTC</small>
        </div>
        <RangePicker days={days} onChange={setDays} />
      </div>

      <section className="a3-grid a3-grid-4">
        <AdminKpi label={ar ? "المتعلمون النشطون" : "Active learners"} value={formatNumber(analytics.learning.active_learners)} hint={`${formatNumber(analytics.learning.focus_sessions)} Focus sessions`} icon="user" tone="accent" />
        <AdminKpi label={ar ? "معدل الإكمال" : "Completion rate"} value={`${analytics.learning.completion_rate}%`} hint={`${formatNumber(analytics.learning.material_completions)} completions`} icon="check" tone="success" />
        <AdminKpi label={ar ? "صافي الإيرادات" : "Net revenue"} value={money(analytics.revenue.net_minor)} hint={`${formatNumber(analytics.revenue.paying_users)} paying students`} icon="coins" tone="warning" />
        <AdminKpi label={ar ? "معدل التوقف (Churn)" : "Subscription churn"} value={analytics.subscriptions.churn_rate == null ? "—" : `${analytics.subscriptions.churn_rate}%`} hint={`${formatNumber(analytics.subscriptions.renewals)} renewals`} icon="layers" tone="info" />
      </section>

      <div className="a3-grid a3-grid-asym">
        <AdminCard title={ar ? "جلسات التركيز اليومية" : "Daily Focus sessions"} subtitle={`${formatNumber(analytics.learning.active_learners)} unique learners`}>
          <ActivityChart points={analytics.learning.focus_activity || []} days={days} />
        </AdminCard>
        <AdminCard title={ar ? "نتائج التقييمات" : "Assessment outcomes"}>
          <div className="creator-fact-list">
            <div><span>Quiz attempts</span><b>{formatNumber(analytics.learning.quiz_attempts)}</b></div>
            <div><span>Exam attempts</span><b>{formatNumber(analytics.learning.exam_attempts)}</b></div>
            <div><span>Average score</span><b>{analytics.learning.average_score == null ? "—" : `${Math.round(analytics.learning.average_score)}%`}</b></div>
            <div><span>Pass rate</span><b>{analytics.learning.pass_rate == null ? "—" : `${analytics.learning.pass_rate}%`}</b></div>
          </div>
        </AdminCard>
      </div>

      <div className="a3-grid a3-grid-2">
        <AdminCard title={ar ? "أكثر المواد نشاطاً" : "Most active subjects"}>
          {analytics.learning.most_active_subjects?.length ? analytics.learning.most_active_subjects.slice(0, 6).map((subject, index) => (
            <div className="creator-ranked-row" key={subject.learning_object__published_version__academic_node_id}>
              <span>{index + 1}</span>
              <div><strong>{subject.learning_object__published_version__academic_node__title}</strong><small>{formatNumber(subject.learners)} learners</small></div>
              <b>{formatNumber(subject.uses)}</b>
            </div>
          )) : <EmptyState title="No subject activity" text="Activity appears after students open published learning material." />}
        </AdminCard>

        <AdminCard title={ar ? "أكثر الشيتات فتحاً" : "Most opened sheets"} action={<Link className="btn btn-soft compact" to="/operations/admin/content">{ar ? "المكتبة" : "Library"}</Link>}>
          {analytics.learning.most_used_materials?.length ? analytics.learning.most_used_materials.slice(0, 6).map((material, index) => (
            <div className="creator-ranked-row" key={material.learning_object_id}>
              <span>{index + 1}</span>
              <div><strong>{material.learning_object__published_version__title || "Untitled sheet"}</strong><small>Stored learning progress</small></div>
              <b>{formatNumber(material.uses)}</b>
            </div>
          )) : <EmptyState title="No sheet activity" text="Published sheet usage will appear here." />}
        </AdminCard>
      </div>

      <div className="a3-grid a3-grid-2">
        <AdminCard title={ar ? "دورة حياة الاشتراكات" : "Subscription lifecycle"}>
          <div className="creator-fact-list">
            <div><span>Active</span><b>{formatNumber(analytics.subscriptions.active)}</b></div>
            <div><span>Trial</span><b>{formatNumber(analytics.subscriptions.trial)}</b></div>
            <div><span>Expired</span><b>{formatNumber(analytics.subscriptions.expired)}</b></div>
            <div><span>Cancelled</span><b>{formatNumber(analytics.subscriptions.cancelled)}</b></div>
          </div>
        </AdminCard>
        <AdminCard title={ar ? "صحة الإيرادات والمدفوعات" : "Payment health"}>
          <div className="creator-fact-list">
            <div><span>Gross</span><b>{money(analytics.revenue.gross_minor)}</b></div>
            <div><span>Refunded</span><b>{money(analytics.revenue.refund_total_minor)}</b></div>
            <div><span>Average order</span><b>{money(analytics.revenue.average_order_minor)}</b></div>
            <div><span>Failed payments</span><b>{formatNumber(analytics.revenue.failed_payments)}</b></div>
          </div>
        </AdminCard>
      </div>
    </div>
  );
}
