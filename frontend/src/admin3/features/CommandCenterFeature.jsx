import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { adminControlApi } from "../../api/adminControl.js";
import { hasOperationalCapability } from "../../lib/authz.js";
import { Icon } from "../../lib/icons.jsx";
import { useAsyncData } from "../../hooks/useAsyncData.js";
import { EmptyState, ErrorPanel, LoadingPanel } from "../../components/ui/index.jsx";
import { formatNumber } from "../../lib/i18n.js";
import { useI18n } from "../../components/I18nProvider.jsx";
import { AdminAttentionRow, AdminBadge, AdminCard, AdminKpi } from "../components/AdminUi.jsx";
import { createAdmin3Translator } from "../lib/admin3I18n.js";
import { ActivityChart, RangePicker, dateWindow, humanize, money, shortDate } from "./shared.jsx";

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

export default function CommandCenterFeature({ operationsSession }) {
  const { locale } = useI18n();
  const tr = useMemo(() => createAdmin3Translator(locale), [locale]);
  const [days, setDays] = useState(30);
  const period = useMemo(() => dateWindow(days), [days]);
  const canSeeContent = hasOperationalCapability(operationsSession, "content.view");
  const canSeeHealth = hasOperationalCapability(operationsSession, "system_health.view");

  const data = useAsyncData(() => Promise.all([
    adminControlApi.overview(),
    adminControlApi.analytics(period),
    adminControlApi.audit({ page: 1, pageSize: 6 }).catch(() => ({ results: [] })),
    canSeeContent ? adminControlApi.contentSubjects().catch(() => null) : Promise.resolve(null),
    canSeeHealth ? adminControlApi.systemHealth().catch(() => null) : Promise.resolve(null)
  ]).then(([overview, analytics, audit, subjects, health]) => ({
    overview,
    analytics,
    audit,
    subjects: subjects?.results || subjects,
    systemHealth: health
  })), [period.from, period.to, canSeeContent, canSeeHealth], { keepPreviousData: true });

  if (data.loading) return <LoadingPanel variant="admin-overview" />;
  if (data.error) return <ErrorPanel message={data.errorDetails || data.error} onRetry={data.reload} />;

  const { analytics, overview, audit, subjects, systemHealth } = data.data;
  const queues = overview.queues || {};
  const health = subjects ? contentHealth(subjects) : null;

  const attention = [
    { label: locale === "ar" ? "مدفوعات بانتظار الاعتماد" : "Payments awaiting approval", count: queues.pending_payment_reviews ?? 0, hint: locale === "ar" ? "كروت شحن ليبيانا تحتاج مراجعة" : "Recharge cards to check and approve", to: "/operations/admin/purchases", icon: "coins", tone: "warning" },
    { label: locale === "ar" ? "بلاغات تحتاج مراجعة" : "Reports to review", count: queues.moderation ?? 0, hint: locale === "ar" ? "مرفوعة من الطلبة" : "Raised by students", to: "/operations/admin/reports", icon: "messages", tone: "warning" },
    { label: locale === "ar" ? "محتوى بانتظار المراجعة" : "Content awaiting review", count: analytics.creators.content_awaiting_review, hint: locale === "ar" ? "جاهز للمراجعة والنشر" : "Submitted for publishing", to: "/operations/admin/questions", icon: "file-question", tone: "info" },
    ...(health ? [{ label: locale === "ar" ? "مواد تحتوي مسودات غير منشورة" : "Subjects with draft sheets", count: health.subjectsWithDrafts.length, hint: `${plural(health.drafts, "sheet")} students cannot see yet`, to: "/operations/admin/content", icon: "file", tone: "info" }] : []),
    { label: locale === "ar" ? "مدفوعات فاشلة" : "Failed payments", count: queues.failed_payments ?? analytics.revenue.failed_payments, hint: locale === "ar" ? "تحقق من الدفع وتواصل مع الطالب" : "Check the payment and contact the student", to: "/operations/admin/purchases", icon: "alert-triangle", tone: "danger" },
    { label: locale === "ar" ? "إشعارات فاشلة" : "Failed notifications", count: queues.failed_notifications ?? analytics.operations.failed_notification_deliveries, hint: locale === "ar" ? "إرساليات لم تصل للطلبة" : "Deliveries that did not reach students", to: "/operations/admin/notifications", icon: "bell", tone: "danger" },
    { label: locale === "ar" ? "اشتراكات تنتهي خلال 14 يوماً" : "Subscriptions ending within 14 days", count: analytics.subscriptions.upcoming_expirations, hint: locale === "ar" ? "طلبة قد يحتاجون للتجديد" : "Students who may need to renew", to: "/operations/admin/subscriptions", icon: "layers", tone: "warning" }
  ];

  const isWaiting = (item) => Number(item.count) > 0;
  const ordered = [...attention.filter(isWaiting), ...attention.filter((item) => !isWaiting(item))];
  const waiting = attention.filter(isWaiting).length;

  return (
    <div className={`a3-stack${data.refreshing ? " is-refreshing" : ""}`}>
      {/* Primary KPI strip */}
      <section className="a3-grid a3-grid-4" aria-label="Platform telemetry">
        <AdminKpi
          label={locale === "ar" ? "الاشتراكات النشطة" : "Active subscriptions"}
          value={formatNumber(analytics.subscriptions.active)}
          hint={`${formatNumber(analytics.subscriptions.trial)} ${locale === "ar" ? "تجريبي" : "on trial"}`}
          icon="layers"
          tone="accent"
        />
        <AdminKpi
          label={locale === "ar" ? "الطلبة" : "Students"}
          value={formatNumber(analytics.users.total)}
          hint={`+${formatNumber(analytics.users.new_week)} ${locale === "ar" ? "هذا الأسبوع" : "this week"}`}
          icon="user"
          tone="info"
        />
        <AdminKpi
          label={locale === "ar" ? "المتصلون الآن" : "Online now"}
          value={formatNumber(analytics.users.online_now)}
          hint={`${formatNumber(analytics.users.seen_today)} ${locale === "ar" ? "اليوم" : "seen today"} · ${formatNumber(analytics.learning.focus_sessions_today)} ${locale === "ar" ? "جلسة دراسة" : "sessions"}`}
          icon="activity"
          tone="success"
        />
        <AdminKpi
          label={locale === "ar" ? "صافي الإيرادات" : "Net revenue"}
          value={money(analytics.revenue.net_minor)}
          hint={`${formatNumber(analytics.revenue.paying_users)} ${locale === "ar" ? "طالب مشترك" : "paying students"}`}
          icon="coins"
          tone="warning"
        />
      </section>

      {/* Attention Queue + Content Readiness & Service Health */}
      <div className="a3-grid a3-grid-asym">
        <AdminCard
          title={locale === "ar" ? "المهام التي تحتاج تدخلك" : "Needs your attention"}
          badge={<AdminBadge tone={waiting ? "warning" : "success"}>{waiting ? tr("waitingCount", { count: waiting }) : tr("allClear")}</AdminBadge>}
        >
          <div className="a3-attention-list">
            {ordered.map((item) => <AdminAttentionRow key={item.label} {...item} />)}
          </div>
        </AdminCard>

        <div className="a3-stack">
          {health && (
            <AdminCard
              title={locale === "ar" ? "جاهزية المحتوى" : "Content readiness"}
              action={
                <Link className="btn btn-soft compact" to="/operations/admin/intelligence">
                  {tr("secIntelligence")}
                </Link>
              }
            >
              <div className="a3-grid a3-grid-3">
                <div className="a3-funnel-step">
                  <span>{locale === "ar" ? "منشور" : "Published"}</span>
                  <strong>{formatNumber(health.published)}</strong>
                  <small>{plural(health.subjects, "subject")}</small>
                </div>
                <div className="a3-funnel-step">
                  <span>{locale === "ar" ? "مسودات" : "Drafts"}</span>
                  <strong>{formatNumber(health.drafts)}</strong>
                  <small>{locale === "ar" ? "مخفي عن الطالب" : "Hidden"}</small>
                </div>
                <div className="a3-funnel-step">
                  <span>{locale === "ar" ? "مواد فارغة" : "Empty subjects"}</span>
                  <strong>{formatNumber(health.empty)}</strong>
                  <small>{locale === "ar" ? "بلا شيتات" : "No sheets"}</small>
                </div>
              </div>
              {health.subjectsWithDrafts.length > 0 && (
                <ul className="ui-list ov-draft-list" style={{ marginTop: 10 }}>
                  {health.subjectsWithDrafts.slice(0, 3).map((subject) => (
                    <li key={subject.id}>
                      <Link className="ui-list-row is-link" to={`/operations/admin/content?subject=${encodeURIComponent(subject.id)}`}>
                        <div>
                          <strong>{subject.title}</strong>
                          <small>{plural(subject.draft_count, "draft sheet")}</small>
                        </div>
                        <Icon name="chevron-right" size={15} />
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </AdminCard>
          )}

          {systemHealth && (
            <AdminCard
              title={locale === "ar" ? "حالة الخدمات والأتمتة" : "Services & Automation"}
              badge={<AdminBadge tone={systemHealth.status === "ok" ? "success" : "warning"}>{humanize(systemHealth.status)}</AdminBadge>}
              action={<Link className="btn btn-soft compact" to="/operations/admin/system">{tr("open")}</Link>}
            >
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                {(systemHealth.components || []).map((comp) => (
                  <AdminBadge key={comp.code} tone={comp.status === "ok" || comp.status === "configured" ? "success" : comp.status === "unavailable" ? "danger" : "neutral"}>
                    {humanize(comp.code)}: {humanize(comp.status)}
                  </AdminBadge>
                ))}
              </div>
            </AdminCard>
          )}
        </div>
      </div>

      {/* Study Activity + Recent Audit */}
      <div className="a3-grid a3-grid-asym">
        <AdminCard
          title={locale === "ar" ? "نشاط الدراسة اليومي" : "Study activity"}
          subtitle={`${analytics.period.from} — ${analytics.period.to} · UTC`}
          action={<RangePicker days={days} onChange={setDays} />}
        >
          <ActivityChart points={analytics.learning.focus_activity || []} days={days} />
          <div className="creator-chart-summary">
            <span><b>{formatNumber(analytics.learning.focus_sessions)}</b> {locale === "ar" ? "جلسة" : "sessions"}</span>
            <span><b>{formatNumber(analytics.learning.active_learners)}</b> {locale === "ar" ? "متعلم نشط" : "learners"}</span>
            <span><b>{Math.round(analytics.learning.focus_seconds / 3600)}h</b> {locale === "ar" ? "تركيز" : "focused"}</span>
          </div>
        </AdminCard>

        <AdminCard
          title={locale === "ar" ? "آخر إجراءات الإدارة" : "Recent admin activity"}
          action={<Link className="btn btn-soft compact" to="/operations/admin/audit">{tr("viewAll")}</Link>}
        >
          {audit.results?.length ? (
            <ul className="ui-list">
              {audit.results.slice(0, 6).map((record) => (
                <li className="ui-list-row" key={record.id}>
                  <div>
                    <strong>{humanize(record.action)}</strong>
                    <small>{record.actor_name || "System"} · {shortDate(record.occurred_at)}</small>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState title="No administrative activity yet" text="Approvals, publishing and account changes will be listed here with who made them." />
          )}
        </AdminCard>
      </div>
    </div>
  );
}
