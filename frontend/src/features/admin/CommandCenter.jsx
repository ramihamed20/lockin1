import { Fragment, useMemo, useState } from "react";
import { jsx, jsxs } from "react/jsx-runtime";
import { Link } from "react-router-dom";
import { adminControlApi } from "../../api/adminControl.js";
import { useI18n } from "../../components/I18nProvider.jsx";
import { LoadingPanel } from "../../components/ui/index.jsx";
import { useAsyncData } from "../../hooks/useAsyncData.js";
import { hasOperationalCapability } from "../../lib/authz.js";
import { formatNumber } from "../../lib/i18n.js";
import { Icon } from "../../lib/icons.jsx";
import { canOpenStudioArea } from "../../lib/studioAreas.js";
import { ActivityChart, dateWindow, humanize, RangePicker, revenueAmount, shortDate } from "./shared.jsx";
import "./command-center.css";

const path = (area) => `/operations/admin/${area}`;
const safeCount = (value) => value != null && Number.isFinite(Number(value)) ? formatNumber(value) : '—';
const percentage = (value) => value != null && Number.isFinite(Number(value)) ? `${formatNumber(value)}%` : '—';
const numeric = (value) => Math.max(0, Number(value) || 0);
const rowsOf = (value) => Array.isArray(value) ? value : Array.isArray(value?.results) ? value.results : [];

function symbol(name, size = 18) {
  return jsx(Icon, { name, size, 'aria-hidden': true });
}

function forward() {
  return jsx(Icon, { name: 'chevron-right', size: 16, className: 'a3-direction-icon', 'aria-hidden': true });
}

function textLink(to, label) {
  return jsxs(Link, { className: 'a3-section-link', to, children: [label, forward()] });
}

function Panel({ title, icon, action, className = '', children }) {
  return jsxs('section', { className: `a3-overview-panel ${className}`, 'aria-label': title, children: [
    jsxs('header', { className: 'a3-section-head', children: [
      jsxs('div', { className: 'a3-section-title', children: [jsx('span', { children: symbol(icon) }), jsx('h2', { children: title })] }),
      action,
    ] }),
    children,
  ] });
}

function LoadIssue({ state, label, retry }) {
  if (!state.error) return null;
  return jsxs('div', { className: 'a3-load-issue', role: 'status', children: [
    jsx('span', { children: label }),
    jsx('button', { type: 'button', onClick: state.reload, children: retry }),
  ] });
}

function Empty({ children }) {
  return jsx('p', { className: 'a3-empty', children });
}

function Facts({ items, stacked = false }) {
  return jsx('dl', { className: stacked ? 'a3-facts is-stacked' : 'a3-facts', children: items.map(([label, value]) =>
    jsxs('div', { children: [jsx('dt', { children: label }), jsx('dd', { children: value })] }, label)) });
}

function Metric({ label, value, detail, icon, tone, to }) {
  const children = [
    jsxs('div', { className: 'a3-metric-top', children: [jsx('span', { className: 'a3-metric-icon', children: symbol(icon, 19) }), to && forward()] }),
    jsx('span', { className: 'a3-metric-label', children: label }),
    jsx('strong', { children: value }),
    detail && jsx('small', { children: detail }),
  ];
  return to
    ? jsxs(Link, { className: 'a3-metric is-linked', 'data-tone': tone, to, children })
    : jsxs('article', { className: 'a3-metric', 'data-tone': tone, children });
}

function getQueues({ tr, can, overview, analytics, subjects, jobs }) {
  const queue = overview?.queues ?? {};
  const pending = [
    ['purchases', 'payments.view', queue.pending_payment_reviews, tr('Payments awaiting approval', 'مدفوعات تنتظر الاعتماد'), 'coins', 'gold'],
    ['reports', 'moderation.view', queue.moderation, tr('Student reports', 'بلاغات الطلبة'), 'messages', 'purple'],
    ['questions', 'assessments.view', analytics?.creators?.content_awaiting_review, tr('Content awaiting review', 'محتوى بانتظار المراجعة'), 'file-question', 'blue'],
    ['automation', 'content.view', jobs?.status_counts?.needs_review, tr('Automation jobs to review', 'مهام أتمتة تحتاج مراجعة'), 'sparkles', 'purple'],
    ['content', 'content.view', subjects?.draftRows.length, tr('Subjects with draft sheets', 'مواد فيها شيتات مسودة'), 'file', 'blue'],
    ['purchases', 'payments.view', queue.failed_payments ?? analytics?.revenue?.failed_payments, tr('Failed payments', 'مدفوعات فشلت'), 'alert-triangle', 'red'],
    ['notifications', 'notifications.view', queue.failed_notifications ?? analytics?.operations?.failed_notification_deliveries, tr('Undelivered notifications', 'إشعارات تعذّر تسليمها'), 'bell', 'red'],
    ['subscriptions', 'subscriptions.view', analytics?.subscriptions?.upcoming_expirations, tr('Subscriptions ending in 14 days', 'اشتراكات تنتهي خلال 14 يومًا'), 'layers', 'gold'],
  ];
  return pending.filter(([area, permission, count]) => count != null && can(area, permission))
    .map(([area, , count, label, icon, tone]) => ({ area, count: numeric(count), label, icon, tone }));
}

function Hero({ tr, queues, refreshed, refreshing, reload, canAnalytics }) {
  const next = queues.find(({ count }) => count > 0);
  const active = queues.filter(({ count }) => count > 0).length;
  const summary = queues.length
    ? active ? tr(`${safeCount(active)} queues need attention`, `${safeCount(active)} قوائم تحتاج متابعة`) : tr('No open queues shown', 'لا توجد مهام معلّقة في القوائم المعروضة')
    : tr('Review platform activity', 'تابع نشاط المنصة');
  return jsxs('section', { className: 'a3-hero', 'aria-label': tr('Operations summary', 'ملخص الإدارة'), children: [
    jsxs('div', { className: 'a3-hero-copy', children: [
      jsxs('div', { className: 'a3-hero-brand', children: [jsx('span', { className: 'a3-hero-mark', children: jsx('img', { src: '/icons/lockin-logo-transparent.svg', alt: '', width: 32, height: 32 }) }), jsx('span', { dir: 'ltr', translate: 'no', children: 'Lock-in Admin 3.0' })] }),
      jsx('h2', { children: tr('Operations dashboard', 'لوحة متابعة المنصة') }),
      jsx('p', { children: tr('Track study activity and pick up the work waiting for you.', 'تابع نشاط الدراسة وابدأ بالمهام التي تحتاج إجراءً.') }),
      jsxs('div', { className: 'a3-hero-actions', children: [
        next && jsxs(Link, { className: 'a3-hero-primary', to: path(next.area), children: [next.label, forward()] }),
        jsxs('button', { className: 'a3-hero-refresh', type: 'button', onClick: reload, disabled: refreshing, children: [symbol('reset', 16), refreshing ? tr('Refreshing…', 'جارٍ التحديث…') : tr('Refresh data', 'تحديث البيانات')] }),
      ] }),
    ] }),
    jsxs('div', { className: 'a3-hero-summary', children: [
      jsxs('div', { className: 'a3-hero-summary-head', children: [jsx('span', { className: 'a3-hero-live', 'data-active': active > 0 }), tr('Follow-up', 'المتابعة')] }),
      jsx('strong', { children: summary }),
      refreshed && jsxs('time', { dateTime: refreshed, children: [tr('Updated', 'آخر تحديث'), ' ', shortDate(refreshed)] }),
      !next && canAnalytics && textLink(path('analytics'), tr('Open analytics', 'فتح التحليلات')),
    ] }),
  ] });
}

function WorkQueue({ tr, queues }) {
  const [showAll, setShowAll] = useState(false);
  const active = queues.filter(({ count }) => count > 0);
  const visible = showAll ? [...active, ...queues.filter(({ count }) => count === 0)] : active;
  return jsx(Panel, { title: tr('Needs attention', 'تحتاج متابعة'), icon: 'alert-triangle', className: 'a3-task-panel',
    action: jsx('button', { className: 'a3-subtle-button', type: 'button', 'aria-pressed': showAll, onClick: () => setShowAll((value) => !value), children: showAll ? tr('Open only', 'المعلّقة فقط') : tr('Show all', 'عرض الكل') }),
    children: visible.length ? jsx('ul', { className: 'a3-task-list', children: visible.map(({ area, label, count, icon, tone }) =>
      jsx('li', { children: jsxs(Link, { className: 'a3-task', to: path(area), 'data-tone': count ? tone : 'neutral', children: [
        jsx('span', { className: 'a3-task-icon', children: symbol(icon, 17) }),
        jsx('strong', { className: 'a3-task-name', children: label }),
        jsx('b', { className: 'a3-task-count', children: safeCount(count) }), forward(),
      ] }) }, label)) }) : jsx(Empty, { children: tr('You have no open items in these queues.', 'لا توجد عناصر معلّقة في هذه القوائم.') }),
  });
}

function StudyActivity({ tr, analytics, days, onChange, updating, canAnalytics }) {
  const learning = analytics?.learning;
  return jsx(Panel, { title: tr('Study activity', 'نشاط الدراسة'), icon: 'activity', className: 'a3-activity-panel',
    action: jsx(RangePicker, { days, onChange }),
    children: jsxs(Fragment, { children: [
      updating && jsx('p', { className: 'a3-inline-status', role: 'status', children: tr('Updating the period…', 'جارٍ تحديث الفترة…') }),
      learning && jsxs(Fragment, { children: [
        jsxs('div', { className: 'a3-chart-value', children: [jsx('strong', { children: safeCount(learning.focus_sessions) }), jsx('span', { children: tr('Focus sessions', 'جلسات تركيز') })] }),
        numeric(learning.focus_sessions) > 0
          ? jsx(ActivityChart, { points: learning.focus_activity ?? [], days: analytics.days })
          : jsx(Empty, { children: tr('No sessions recorded in this period.', 'لا توجد جلسات مسجّلة في هذه الفترة.') }),
        jsx(Facts, { items: [
          [tr('Active learners', 'الطلبة النشطون'), safeCount(learning.active_learners)],
          [tr('Focus hours', 'ساعات التركيز'), learning.focus_seconds == null ? '—' : safeCount(Math.round(numeric(learning.focus_seconds) / 3600))],
          [tr('Completed materials', 'مواد أُكملت'), safeCount(learning.material_completions)],
        ] }),
      ] }),
      canAnalytics && jsx('div', { className: 'a3-panel-footer', children: textLink(path('analytics'), tr('View analytics', 'عرض التحليلات')) }),
    ] }),
  });
}

function summarizeSubjects(records) {
  const sorted = [...records].sort((left, right) => numeric(right.draft_count) - numeric(left.draft_count));
  return {
    published: records.reduce((total, row) => total + numeric(row.published_count), 0),
    drafts: records.reduce((total, row) => total + numeric(row.draft_count), 0),
    empty: records.filter((row) => !numeric(row.sheet_count)).length,
    total: records.length,
    draftRows: sorted.filter((row) => numeric(row.draft_count)),
  };
}

function Content({ tr, subjects }) {
  return jsx(Panel, { title: tr('Content status', 'حالة المحتوى'), icon: 'book-open', action: textLink(path('content'), tr('Open content', 'فتح المحتوى')), children: jsxs(Fragment, { children: [
    jsx(Facts, { items: [
      [tr('Published sheets', 'شيتات منشورة'), safeCount(subjects.published)],
      [tr('Draft sheets', 'شيتات مسودة'), safeCount(subjects.drafts)],
      [tr('Subjects without sheets', 'مواد بلا شيتات'), safeCount(subjects.empty)],
    ] }),
    subjects.draftRows.length ? jsxs(Fragment, { children: [
      jsx('h3', { className: 'a3-subhead', children: tr('Subjects with the most drafts', 'المواد الأكثر مسودات') }),
      jsx('ul', { className: 'a3-task-list', children: subjects.draftRows.slice(0, 4).map((row) => jsx('li', { children:
        jsxs(Link, { className: 'a3-record a3-record-link', to: `${path('content')}?subject=${encodeURIComponent(row.id)}`, children: [
          jsx('span', { className: 'a3-task-icon', 'data-tone': 'blue', children: symbol('file', 16) }),
          jsxs('span', { className: 'a3-task-copy', children: [jsx('strong', { children: row.title }), jsx('small', { children: [row.college_title, row.academic_year_title].filter(Boolean).join(' · ') })] }),
          jsx('b', { className: 'a3-task-count', 'data-tone': 'blue', children: safeCount(row.draft_count) }), forward(),
        ] }) }, row.id)) }),
    ] }) : jsx(Empty, { children: subjects.total ? tr('No subjects have draft sheets.', 'لا توجد مواد فيها شيتات مسودة.') : tr('No subjects are available.', 'لا توجد مواد متاحة.') }),
  ] }) });
}

function Assessments({ tr, learning, can }) {
  return jsx(Panel, { title: tr('Assessment results', 'نتائج التقييم'), icon: 'file-question', action: textLink(path('questions'), tr('Open assessments', 'فتح التقييمات')), children: jsxs(Fragment, { children: [
    jsx(Facts, { stacked: true, items: [
      [tr('Quiz attempts', 'محاولات الاختبارات'), safeCount(learning.quiz_attempts)],
      [tr('Submitted attempts', 'المحاولات المسلّمة'), safeCount(learning.exam_attempts)],
      [tr('Average score', 'متوسط الدرجات'), percentage(learning.average_score == null ? null : Math.round(learning.average_score))],
      [tr('Pass rate', 'نسبة الاجتياز'), numeric(learning.exam_attempts) ? percentage(learning.pass_rate) : '—'],
    ] }),
    can('written', 'assessments.view') && jsx('div', { className: 'a3-panel-footer', children: textLink(path('written'), tr('Written questions', 'الأسئلة الكتابية')) }),
  ] }) });
}

function Subscriptions({ tr, analytics, snapshot }) {
  const sub = analytics ?? snapshot;
  const statuses = [['active', tr('Active', 'فعّالة'), 'green'], ['trial', tr('Trial', 'تجريبية'), 'purple'], ['expired', tr('Expired', 'منتهية'), 'gold'], ['cancelled', tr('Cancelled', 'ملغاة'), 'neutral']]
    .filter(([key]) => sub[key] != null);
  const total = statuses.reduce((sum, [key]) => sum + numeric(sub[key]), 0);
  return jsx(Panel, { title: tr('Subscriptions', 'الاشتراكات'), icon: 'layers', action: textLink(path('subscriptions'), tr('Manage subscriptions', 'إدارة الاشتراكات')), children: jsxs(Fragment, { children: [
    total > 0 && jsx('div', { className: 'a3-segments', 'aria-hidden': true, children: statuses.map(([key, , tone]) => jsx('span', { 'data-tone': tone, style: { flexGrow: numeric(sub[key]) }, hidden: !numeric(sub[key]) }, key)) }),
    statuses.length ? jsx('dl', { className: 'a3-status-list', children: statuses.map(([key, label, tone]) => jsxs('div', { 'data-tone': tone, children: [jsx('dt', { children: label }), jsx('dd', { children: safeCount(sub[key]) })] }, key)) })
      : jsx(Empty, { children: tr('No subscription status is available.', 'لا تتوفر حالات الاشتراكات حاليًا.') }),
    analytics?.renewals != null && jsx(Facts, { items: [
      [tr('New subscriptions', 'اشتراكات جديدة'), safeCount(analytics.new)],
      [tr('Renewals', 'تجديدات'), safeCount(analytics.renewals)],
      [tr('Ending in 14 days', 'تنتهي خلال 14 يومًا'), safeCount(analytics.upcoming_expirations)],
    ] }),
  ] }) });
}

function Finance({ tr, revenue }) {
  return jsx(Panel, { title: tr('Payments and revenue', 'المدفوعات والإيرادات'), icon: 'coins', action: textLink(path('purchases'), tr('Open payments', 'فتح المدفوعات')), children: jsxs(Fragment, { children: [
    jsxs('div', { className: 'a3-finance-total', children: [jsx('span', { children: tr('Net revenue for period', 'صافي الإيرادات خلال الفترة') }), jsx('strong', { children: revenueAmount(revenue, 'net_minor') })] }),
    jsx(Facts, { stacked: true, items: [
      [tr('Gross revenue', 'إجمالي الإيرادات'), revenueAmount(revenue, 'gross_minor')],
      [tr('Refunds', 'المبالغ المستردّة'), revenueAmount(revenue, 'refund_total_minor')],
      [tr('Paying students', 'طلبة دفعوا'), safeCount(revenue.paying_users)],
      [tr('Failed payments in period', 'المدفوعات الفاشلة خلال الفترة'), safeCount(revenue.failed_payments)],
    ] }),
  ] }) });
}

function Services({ tr, jobs, health }) {
  const statuses = jobs?.data?.status_counts;
  const retry = tr('Retry', 'إعادة المحاولة');
  return jsx(Panel, { title: tr('Automation and services', 'الأتمتة والخدمات'), icon: 'activity', children: jsxs(Fragment, { children: [
    jobs && jsxs('div', { className: 'a3-service-part', children: [
      jsxs('div', { className: 'a3-service-label', children: [jsx('h3', { children: tr('Automation jobs', 'مهام الأتمتة') }), textLink(path('automation'), tr('Open jobs', 'فتح المهام'))] }),
      jobs.loading && jsx(LoadingPanel, {}),
      jsx(LoadIssue, { state: jobs, retry, label: tr('Could not load jobs.', 'تعذّر تحميل مهام الأتمتة.') }),
      statuses && jsx(Facts, { items: [
        [tr('Queued', 'في الانتظار'), safeCount(statuses.queued)],
        [tr('Needs review', 'تحتاج مراجعة'), safeCount(statuses.needs_review)],
        [tr('Failed', 'فشلت'), safeCount(statuses.failed)],
      ] }),
    ] }),
    health && jsxs('div', { className: 'a3-service-part', children: [
      jsxs('div', { className: 'a3-service-label', children: [jsx('h3', { children: tr('Service health', 'حالة الخدمات') }), textLink(path('system'), tr('Service details', 'تفاصيل الخدمات'))] }),
      health.loading && jsx(LoadingPanel, {}),
      jsx(LoadIssue, { state: health, retry, label: tr('Could not load service status.', 'تعذّر تحميل حالة الخدمات.') }),
      health.data && jsx('div', { className: 'a3-health', 'data-tone': health.data.status === 'ok' ? 'green' : 'gold', children: health.data.status === 'ok' ? tr('Core services operational', 'الخدمات الأساسية تعمل') : tr('Check service status', 'راجع حالة الخدمات') }),
    ] }),
  ] }) });
}

function Audit({ tr, records }) {
  return jsx(Panel, { title: tr('Recent operations', 'آخر العمليات'), icon: 'clock', action: textLink(path('audit'), tr('Open audit log', 'فتح سجل التدقيق')),
    children: records.length ? jsx('ul', { className: 'a3-task-list', children: records.slice(0, 6).map((row) => jsxs('li', { className: 'a3-record', children: [
      jsx('span', { className: 'a3-task-icon', 'data-tone': 'purple', children: symbol('activity', 16) }),
      jsxs('span', { className: 'a3-task-copy', children: [jsx('strong', { children: humanize(row.action) }), jsx('small', { children: row.actor_name || tr('System', 'النظام') })] }),
      row.occurred_at && jsx('time', { dateTime: row.occurred_at, children: shortDate(row.occurred_at) }),
    ] }, row.id)) }) : jsx(Empty, { children: tr('No administrative activity recorded.', 'لا يوجد نشاط إداري مسجّل.') }),
  });
}

function Shortcuts({ tr, can }) {
  const shortcuts = [
    ['users', 'users.view', 'user', 'blue', tr('Find a student', 'البحث عن طالب')],
    ['content', 'content.view', 'book-open', 'green', tr('Browse sheets', 'تصفّح الشيتات')],
    ['quality', 'content.view', 'list-checks', 'purple', tr('Check content readiness', 'مراجعة جاهزية المحتوى')],
    ['purchases', 'payments.view', 'coins', 'gold', tr('Review payments', 'مراجعة المدفوعات')],
    ['notifications', 'notifications.view', 'bell', 'blue', tr('Open campaigns', 'فتح الحملات')],
    ['exports', 'reports.export', 'file', 'purple', tr('Export reports', 'تصدير التقارير')],
  ].filter(([area, permission]) => can(area, permission));
  if (!shortcuts.length) return null;
  return jsx(Panel, { title: tr('Quick access', 'وصول سريع'), icon: 'layers', className: 'a3-shortcuts-panel', children: jsx('nav', {
    className: 'a3-shortcuts', 'aria-label': tr('Quick access', 'وصول سريع'), children: shortcuts.map(([area, , icon, tone, name]) =>
      jsxs(Link, { className: 'a3-shortcut', to: path(area), 'data-tone': tone, children: [jsx('span', { className: 'a3-task-icon', children: symbol(icon, 17) }), jsx('strong', { children: name }), forward()] }, area)),
  }) });
}

export function Overview({ operationsSession }) {
  const arabic = useI18n().locale === 'ar';
  const tr = (en, ar) => arabic ? ar : en;
  const [days, setDays] = useState(30);
  const range = useMemo(() => dateWindow(days), [days]);
  const can = (area, permission) => canOpenStudioArea(operationsSession, area, permission);
  const analyticsAllowed = hasOperationalCapability(operationsSession, 'analytics.view');
  const subjectsAllowed = can('content', 'content.view');
  const auditAllowed = can('audit', 'audit.view');
  const jobsAllowed = can('automation', 'content.view');
  const healthAllowed = can('system', 'system_health.view');
  const overview = useAsyncData(() => adminControlApi.overview(), []);
  const analytics = useAsyncData(async () => analyticsAllowed ? { ...await adminControlApi.analytics(range), days } : null, [analyticsAllowed, range.from, range.to], { keepPreviousData: true });
  const catalog = useAsyncData((signal) => subjectsAllowed ? adminControlApi.contentSubjects({ signal }) : null, [subjectsAllowed]);
  const audit = useAsyncData(() => auditAllowed ? adminControlApi.audit({ page: 1, pageSize: 6 }) : null, [auditAllowed]);
  const jobs = useAsyncData((signal) => jobsAllowed ? adminControlApi.automationJobs({ page_size: 1 }, signal) : null, [jobsAllowed]);
  const health = useAsyncData(() => healthAllowed ? adminControlApi.systemHealth() : null, [healthAllowed]);
  const subjects = useMemo(() => catalog.data == null ? null : summarizeSubjects(rowsOf(catalog.data)), [catalog.data]);
  const overviewData = overview.data;
  const analyticsData = analyticsAllowed ? analytics.data : null;
  const learning = analyticsData?.learning;
  const users = analyticsData?.users;
  const revenue = analyticsData?.revenue;
  const subscriptions = analyticsData?.subscriptions;
  const subscriptionSnapshot = overviewData?.subscriptions;
  const canAnalytics = can('analytics', 'analytics.view');
  const canPayments = can('purchases', 'payments.view');
  const canSubscriptions = can('subscriptions', 'subscriptions.view');
  const canUsers = can('users', 'users.view');
  const canAssessments = can('questions', 'assessments.view');
  const queues = getQueues({ tr, can, overview: overviewData, analytics: analyticsData, subjects, jobs: jobs.data });
  const sources = [overview, analyticsAllowed && analytics, subjectsAllowed && catalog, auditAllowed && audit, jobsAllowed && jobs, healthAllowed && health].filter(Boolean);
  const refreshing = sources.some((state) => state.refreshing || state.loading);
  const retry = tr('Retry', 'إعادة المحاولة');
  const activity = analyticsAllowed && (!!learning || analytics.loading || analytics.refreshing);
  const metrics = [
    users && { label: tr('Students', 'الطلبة'), value: safeCount(users.total), detail: users.new_week == null ? null : tr(`${safeCount(users.new_week)} new this week`, `${safeCount(users.new_week)} جدد هذا الأسبوع`), icon: 'user', tone: 'blue', to: canUsers ? path('users') : null },
    canSubscriptions && (subscriptions || subscriptionSnapshot) && { label: tr('Active subscriptions', 'الاشتراكات الفعّالة'), value: safeCount((subscriptions ?? subscriptionSnapshot).active), detail: tr('Current subscriptions', 'الاشتراكات الحالية'), icon: 'layers', tone: 'purple', to: path('subscriptions') },
    canPayments && revenue && { label: tr('Net revenue', 'صافي الإيرادات'), value: revenueAmount(revenue, 'net_minor'), detail: tr(`Last ${safeCount(analyticsData.days)} days`, `آخر ${safeCount(analyticsData.days)} يومًا`), icon: 'coins', tone: 'gold', to: path('purchases') },
    users && { label: tr('Online now', 'متصلون الآن'), value: safeCount(users.online_now), detail: users.seen_today == null ? null : tr(`${safeCount(users.seen_today)} active today`, `${safeCount(users.seen_today)} نشطون اليوم`), icon: 'activity', tone: 'green' },
    learning && { label: tr('Study sessions today', 'جلسات الدراسة اليوم'), value: safeCount(learning.focus_sessions_today), detail: tr('Focus sessions', 'جلسات التركيز'), icon: 'clock', tone: 'blue', to: canAnalytics ? path('analytics') : null },
  ].filter(Boolean);
  const panels = [
    subjectsAllowed && subjects && jsx(Content, { tr, subjects }, 'content'),
    canAssessments && learning && jsx(Assessments, { tr, learning, can }, 'assessment'),
    canSubscriptions && (subscriptions || subscriptionSnapshot) && jsx(Subscriptions, { tr, analytics: subscriptions, snapshot: subscriptionSnapshot }, 'subscriptions'),
    canPayments && revenue && jsx(Finance, { tr, revenue }, 'finance'),
    (jobsAllowed || healthAllowed) && jsx(Services, { tr, jobs: jobsAllowed && jobs, health: healthAllowed && health }, 'services'),
    auditAllowed && audit.data && jsx(Audit, { tr, records: rowsOf(audit.data) }, 'audit'),
  ].filter(Boolean);

  return jsxs('div', { className: 'a3-overview', children: [
    jsx(Hero, { tr, queues, refreshed: overviewData?.generated_at, refreshing, reload: () => sources.forEach((state) => state.reload()), canAnalytics }),
    jsx(LoadIssue, { state: overview, retry, label: tr('Could not load the operations summary.', 'تعذّر تحميل ملخص الإدارة.') }),
    analyticsAllowed && jsx(LoadIssue, { state: analytics, retry, label: tr('Could not load analytics.', 'تعذّر تحميل التحليلات.') }),
    subjectsAllowed && jsx(LoadIssue, { state: catalog, retry, label: tr('Could not load the content catalog.', 'تعذّر تحميل قائمة المحتوى.') }),
    auditAllowed && jsx(LoadIssue, { state: audit, retry, label: tr('Could not load the audit log.', 'تعذّر تحميل سجل التدقيق.') }),
    overview.loading && !overviewData && !analyticsData && jsx(LoadingPanel, { variant: 'admin-overview' }),
    metrics.length > 0 && jsx('section', { className: 'a3-kpis', 'aria-label': tr('Platform metrics', 'مؤشرات المنصة'), children: metrics.map((metric) => jsx(Metric, metric, metric.label)) }),
    (activity || queues.length > 0) && jsxs('div', { className: `a3-overview-grid a3-primary-grid${!activity || !queues.length ? ' is-single' : ''}`, children: [
      activity && jsx(StudyActivity, { tr, analytics: analyticsData, days, onChange: setDays, updating: analytics.loading || analytics.refreshing || analyticsData?.days !== days, canAnalytics }),
      queues.length > 0 && jsx(WorkQueue, { tr, queues }),
    ] }),
    jsx(Shortcuts, { tr, can }),
    panels.length > 0 && jsx('div', { className: 'a3-overview-grid a3-detail-grid', children: panels }),
  ] });
}
