import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import starmoAvatar from "../../assets/study-companion/boy.png";
import { studyPlanV3Api } from "../../api/studyPlanV3.js";
import { ContextualIntelligenceStrip } from "../../components/intelligence/ContextualIntelligenceStrip.jsx";
import { LoadingPanel, Page } from "../../components/ui/index.jsx";
import { ConfirmDialog } from "../../components/shared/ConfirmDialog.jsx";
import { useI18n } from "../../components/I18nProvider.jsx";
import { useCatalogMaterials } from "../../hooks/useCatalogMaterials.js";
import { lazyWithRecovery } from "../../lib/lazyWithRecovery.js";
import { formatDate, formatDateTime } from "../../lib/i18n.js";
import { useGlide } from "../../lib/motionGlide.js";
import { sp3Text } from "./studyPlanV3Copy.js";
import "./study-plan-v3.css";

// Heavy sub-views split into separate chunks so opening Today stays lean.
const PlanWizardModal = lazyWithRecovery(() => import("./PlanWizardModal.jsx"));
const AnalyticsPanel = lazyWithRecovery(() => import("./AnalyticsPanel.jsx"));
const AssistantDrawer = lazyWithRecovery(() => import("./AssistantDrawer.jsx"));

const TABS = ["today", "plan", "pool", "analytics", "settings"];
const TIERS = ["urgent", "core", "remedial", "review", "optional"];
const POOL_STATES = [
  "pool_ready",
  "curriculum_backlog",
  "scheduled",
  "in_progress",
  "completed",
  "deferred",
  "dismissed",
  "remediation_capped"
];

function shiftIsoDate(iso, deltaDays) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + deltaDays);
  return d.toISOString().slice(0, 10);
}

function formatIsoDay(iso) {
  if (!iso) return "—";
  try {
    return formatDate(new Date(`${iso}T12:00:00Z`), { weekday: "short", month: "short", day: "numeric" });
  } catch {
    return iso;
  }
}

/**
 * Study Plan 3.0 Student Workspace.
 * Five core sections (Today, Plan, Task Pool, Analytics, Settings) plus
 * lazy-loaded Creation Wizard and Assistant Drawer.
 */
export default function StudyPlanV3({ user, initialToday, examPeriods = [] }) {
  const { locale } = useI18n();
  const tr = useCallback((key, params) => sp3Text(locale, key, params), [locale]);
  const [searchParams, setSearchParams] = useSearchParams();
  const { materials } = useCatalogMaterials(user);

  const rawTab = searchParams.get("tab") || "today";
  const activeTab = TABS.includes(rawTab) ? rawTab : "today";
  const tabsRef = useRef(null);
  useGlide(tabsRef, "[aria-selected='true']", activeTab);

  function selectTab(tab) {
    const next = new URLSearchParams(searchParams);
    next.set("tab", tab);
    setSearchParams(next, { replace: true });
  }

  const [todayData, setTodayData] = useState(initialToday);
  const [busyKey, setBusyKey] = useState("");
  const [banner, setBanner] = useState(null); // { tone, text }
  const [conflict, setConflict] = useState(false);

  // Lazy overlays
  const [wizardOpen, setWizardOpen] = useState(false);
  const [taskFilter, setTaskFilter] = useState("all");
  const filterRef = useRef(null);
  useGlide(filterRef, "[aria-pressed='true']", taskFilter);
  const [assistantOpen, setAssistantOpen] = useState(false);

  // Task action modals
  const [progressTarget, setProgressTarget] = useState(null);
  const [progressPageEnd, setProgressPageEnd] = useState("");
  const [progressMinutes, setProgressMinutes] = useState("20");
  const [progressMarkDone, setProgressMarkDone] = useState(false);

  const [deferTarget, setDeferTarget] = useState(null);
  const [deferDate, setDeferDate] = useState("");

  const [deletePlanTarget, setDeletePlanTarget] = useState(null);
  const [dismissTarget, setDismissTarget] = useState(null);
  const [dismissReason, setDismissReason] = useState("");

  // Plan tab: calendar + revisions
  const [calStart, setCalStart] = useState(() => initialToday?.today || new Date().toISOString().slice(0, 10));
  const [calData, setCalData] = useState(null);
  const [calLoading, setCalLoading] = useState(false);
  const calendarRequest = useRef(null);
  const [revisions, setRevisions] = useState([]);

  // Pool tab
  const [poolTier, setPoolTier] = useState("");
  const [poolState, setPoolState] = useState("");
  const [poolData, setPoolData] = useState({ total: 0, results: [], offset: 0, limit: 50 });
  const [poolLoading, setPoolLoading] = useState(false);
  const poolRequest = useRef(null);
  useEffect(() => () => { calendarRequest.current?.abort(); poolRequest.current?.abort(); }, []);

  // Settings tab: shared availability form
  const [availDraft, setAvailDraft] = useState(() => ({
    daily_minutes: initialToday?.availability?.daily_minutes ?? 120,
    session_minutes: initialToday?.availability?.session_minutes ?? 45,
    mode: initialToday?.availability?.mode ?? "normal",
    study_rhythm: initialToday?.availability?.study_rhythm ?? "mixed",
    timezone: initialToday?.availability?.timezone ?? "Africa/Tripoli",
    post_exam_study_enabled: initialToday?.availability?.post_exam_study_enabled ?? true,
    post_exam_capacity_pct: initialToday?.availability?.post_exam_capacity_pct ?? 40,
    daily_review_share_pct: initialToday?.availability?.daily_review_share_pct ?? 20,
    acknowledge_over_8h: Boolean(initialToday?.availability?.high_hours_acknowledged_at),
    revision: initialToday?.availability?.revision ?? 0
  }));

  const refreshToday = useCallback(async () => {
    try {
      const fresh = await studyPlanV3Api.getToday({ user });
      setTodayData(fresh);
      setConflict(false);
      if (fresh.availability) {
        setAvailDraft((prev) => ({
          ...prev,
          daily_minutes: fresh.availability.daily_minutes,
          session_minutes: fresh.availability.session_minutes,
          mode: fresh.availability.mode,
          study_rhythm: fresh.availability.study_rhythm,
          timezone: fresh.availability.timezone,
          post_exam_study_enabled: fresh.availability.post_exam_study_enabled,
          post_exam_capacity_pct: fresh.availability.post_exam_capacity_pct,
          daily_review_share_pct: fresh.availability.daily_review_share_pct,
          acknowledge_over_8h: Boolean(fresh.availability.high_hours_acknowledged_at),
          revision: fresh.availability.revision
        }));
      }
      return fresh;
    } catch (err) {
      setBanner({ tone: "error", text: err?.message || "Refresh failed." });
      return null;
    }
  }, [user]);

  // Refresh silently when returning to tab (immediate reflection after completing PDF/Quiz activity)
  useEffect(() => {
    const onFocus = () => {
      if (document.visibilityState !== "hidden" && !busyKey) {
        void refreshToday();
      }
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    return () => {
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
    };
  }, [busyKey, refreshToday]);

  const loadCalendarAndRevisions = useCallback(async () => {
    calendarRequest.current?.abort();
    const controller = new AbortController();
    calendarRequest.current = controller;
    const { signal } = controller;
    setCalLoading(true);
    try {
      const [cal, revs] = await Promise.all([
        studyPlanV3Api.getCalendar({ from: calStart, to: shiftIsoDate(calStart, 13), user, signal }),
        studyPlanV3Api.getRevisions({ signal }).catch(() => ({ results: [] }))
      ]);
      if (signal.aborted) return;
      setCalData(cal);
      setRevisions(Array.isArray(revs?.results) ? revs.results : []);
    } catch (err) {
      if (!signal.aborted) setBanner({ tone: "error", text: err?.message || "Could not load schedule." });
    } finally {
      if (!signal.aborted) setCalLoading(false);
    }
  }, [calStart, user]);

  useEffect(() => {
    if (activeTab === "plan") void loadCalendarAndRevisions();
  }, [activeTab, loadCalendarAndRevisions]);

  const loadPool = useCallback(async (offset = 0, append = false) => {
    poolRequest.current?.abort();
    const controller = new AbortController();
    poolRequest.current = controller;
    const { signal } = controller;
    setPoolLoading(true);
    try {
      const res = await studyPlanV3Api.getPool({
        tier: poolTier,
        state: poolState,
        limit: 50,
        offset,
        user,
        signal
      });
      if (signal.aborted) return;
      setPoolData((prev) => ({
        ...res,
        results: append ? [...prev.results, ...(res.results || [])] : (res.results || [])
      }));
    } catch (err) {
      if (!signal.aborted) setBanner({ tone: "error", text: err?.message || "Could not load task pool." });
    } finally {
      if (!signal.aborted) setPoolLoading(false);
    }
  }, [poolTier, poolState, user]);

  useEffect(() => {
    if (activeTab === "pool") void loadPool(0, false);
  }, [activeTab, loadPool]);

  async function runAction(key, fn, { reloadPlan = false, reloadPool = false } = {}) {
    if (busyKey) return;
    setBusyKey(key);
    setBanner(null);
    try {
      await fn();
      await refreshToday();
      if (reloadPlan || activeTab === "plan") await loadCalendarAndRevisions();
      if (reloadPool || activeTab === "pool") await loadPool(0, false);
    } catch (err) {
      if (err?.status === 409) {
        setConflict(true);
      } else {
        setBanner({ tone: "error", text: err?.message || "Action failed." });
      }
    } finally {
      setBusyKey("");
    }
  }

  function openProgressModal(task) {
    setProgressTarget(task);
    setProgressPageEnd(task.completed_page_end || task.page_start || "");
    setProgressMinutes(String(Math.min(60, task.duration_minutes || 20)));
    setProgressMarkDone(false);
  }

  async function handleSubmitProgress(e) {
    e.preventDefault();
    if (!progressTarget) return;
    const body = {
      minutes: Math.max(0, Number(progressMinutes) || 0),
      mark_completed: Boolean(progressMarkDone)
    };
    if (progressPageEnd !== "" && Number.isInteger(Number(progressPageEnd))) {
      body.completed_page_end = Number(progressPageEnd);
    }
    const taskId = progressTarget.id;
    setProgressTarget(null);
    await runAction(`progress-${taskId}`, async () => {
      const res = await studyPlanV3Api.recordTaskProgress(user?.id, taskId, body);
      if (res?.pending) {
        setBanner({ tone: "offline", text: tr("offlineBanner") });
      }
    });
  }

  function openDeferModal(task) {
    setDeferTarget(task);
    setDeferDate(shiftIsoDate(todayData?.today || new Date().toISOString().slice(0, 10), 1));
  }

  async function handleConfirmDefer(e) {
    e.preventDefault();
    if (!deferTarget || !deferDate) return;
    const targetId = deferTarget.id;
    setDeferTarget(null);
    await runAction(`defer-${targetId}`, () => studyPlanV3Api.deferTask(targetId, deferDate));
  }

  async function handleConfirmDismiss(e) {
    e.preventDefault();
    if (!dismissTarget) return;
    const targetId = dismissTarget.id;
    const reason = dismissReason;
    setDismissTarget(null);
    setDismissReason("");
    await runAction(`dismiss-${targetId}`, () => studyPlanV3Api.dismissTask(targetId, { reason }), { reloadPool: true });
  }

  async function handleDeletePlan() {
    if (!deletePlanTarget || busyKey) return;
    const plan = deletePlanTarget;
    await runAction(`delete-plan-${plan.id}`, async () => {
      await studyPlanV3Api.updatePlan(plan.id, {
        expected_revision: plan.revision,
        status: "archived"
      });
      setDeletePlanTarget(null);
      setBanner({ tone: "success", text: locale === "ar" ? "تم حذف الخطة الدراسية." : "Study plan deleted." });
    }, { reloadPlan: true, reloadPool: true });
  }

  async function handleSaveAvailability(e) {
    e.preventDefault();
    const dailyM = Number(availDraft.daily_minutes);
    await runAction("save-avail", async () => {
      await studyPlanV3Api.saveAvailability({
        expected_revision: availDraft.revision,
        daily_minutes: dailyM,
        session_minutes: Number(availDraft.session_minutes),
        mode: availDraft.mode,
        study_rhythm: availDraft.study_rhythm,
        timezone: availDraft.timezone,
        post_exam_study_enabled: Boolean(availDraft.post_exam_study_enabled),
        post_exam_capacity_pct: Number(availDraft.post_exam_capacity_pct),
        daily_review_share_pct: Number(availDraft.daily_review_share_pct),
        acknowledge_over_8h: dailyM > 480 ? Boolean(availDraft.acknowledge_over_8h) : false
      });
      setBanner({ tone: "success", text: tr("settingsSaved") });
    });
  }

  function renderTaskCard(task, { compact = false } = {}) {
    const done = task.status === "completed";
    const activityLabel = tr(`activity_${task.activity}`);
    const hasStart = Boolean(task.start_url);
    const reasons = Array.isArray(task.priority_reasons) ? task.priority_reasons.filter(Boolean) : [];
    return (
      <article
        key={task.id}
        className={`sp3-task ${done ? "completed" : ""} ${task.pinned ? "pinned" : ""}`}
      >
        <div className="sp3-task-head">
          <span className="sp3-task-symbol" aria-hidden="true">{done ? "✓" : "◷"}</span>
          <div className="sp3-task-description" style={{ minWidth: 0 }}>
            <h3 className="sp3-task-title">{task.title}</h3>
            <div className="sp3-meta-row" style={{ marginTop: 4 }}>
              <span className="sp3-pill accent">{activityLabel}</span>
              {task.subject && <span>{task.subject}</span>}
              <span>{task.duration_minutes} {tr("minutesUnit")}</span>
              {task.page_start && task.page_end && (
                <span>{tr("pagesRange", { start: task.page_start, end: task.page_end })}</span>
              )}
              {task.question_count > 0 && (
                <span>{tr("questionsCount", { count: task.question_count })}</span>
              )}
              {task.question_source === "exam" && (
                <span className="sp3-pill warn">{tr("pastYearsBadge")}</span>
              )}
              {task.pinned && <span className="sp3-pill accent">{tr("pinnedBadge")}</span>}
              {task.evidence_source === "self_reported" && (
                <span className="sp3-pill">{tr("selfReportedBadge")}</span>
              )}
              {task.evidence_source === "objective" && (
                <span className="sp3-pill ok">{tr("objectiveBadge")}</span>
              )}
            </div>
          </div>
          {hasStart && !done && (
            <Link className="btn btn-primary compact" to={task.start_url}>
              {task.status === "in_progress" ? tr("continueActivity") : tr("startActivity")}
            </Link>
          )}
        </div>

        {reasons.length > 0 && !compact && (
          <p className="sp3-reason">
            <strong>{tr("reasonPrefix")}</strong> {reasons.join(" · ")}
          </p>
        )}

        {!done && (
          <div className="sp3-task-actions">
            {!compact && (
              <>
                <button
                  type="button"
                  className="btn btn-soft compact"
                  disabled={Boolean(busyKey)}
                  onClick={() => openProgressModal(task)}
                >
                  {tr("recordProgress")}
                </button>
                <button
                  type="button"
                  className="btn btn-soft compact"
                  disabled={Boolean(busyKey)}
                  onClick={() => runAction(`manual-${task.id}`, () => studyPlanV3Api.completeManualTask(task.id))}
                >
                  {tr("markDoneManual")}
                </button>
              </>
            )}
            <details className="sp3-task-more">
              <summary>{tr("workspaceMoreActions")} <span aria-hidden="true">⋯</span></summary>
              <div className="sp3-task-more-body">
            <button
              type="button"
              className="btn btn-soft compact"
              disabled={Boolean(busyKey)}
              onClick={() => runAction(`pin-${task.id}`, () =>
                studyPlanV3Api.updateTask(task.id, {
                  expected_revision: task.revision,
                  pinned: !task.pinned
                })
              )}
            >
              {task.pinned ? tr("unpinTask") : tr("pinTask")}
            </button>
            <button
              type="button"
              className="btn btn-soft compact"
              disabled={Boolean(busyKey)}
              onClick={() => openDeferModal(task)}
            >
              {tr("deferTask")}
            </button>
            {!compact && (
              <button
                type="button"
                className="btn btn-soft compact"
                disabled={Boolean(busyKey)}
                onClick={() => runAction(`replace-${task.id}`, () => studyPlanV3Api.replaceTask(task.id))}
              >
                {tr("replaceTask")}
              </button>
            )}
            <button
              type="button"
              className="btn btn-soft compact"
              disabled={Boolean(busyKey)}
              onClick={() => setDismissTarget(task)}
            >
              {tr("dismissTask")}
            </button>
              </div>
            </details>
          </div>
        )}
      </article>
    );
  }

  const plans = Array.isArray(todayData?.plans) ? todayData.plans : [];
  const todayTasks = Array.isArray(todayData?.today_tasks) ? todayData.today_tasks : [];
  const summary = todayData?.summary || {};
  const rollout = todayData?.rollout || {};
  const over8h = Number(availDraft.daily_minutes) > 480;
  const emptyWorkspace = plans.length === 0 && todayTasks.length === 0;
  const dayTotal = Number(summary.total_tasks) || 0;
  const dayCompleted = Number(summary.completed_tasks) || 0;
  const dayPercent = dayTotal > 0 ? Math.min(100, Math.max(0, Math.round(dayCompleted / dayTotal * 100))) : 0;
  const activePlan = plans.find((p) => p.status === "active" || p.status === "rescue_active");
  const todayIso = todayData?.today || initialToday?.today || new Date().toISOString().slice(0, 10);
  const weekDates = Array.from({ length: 7 }, (_, i) => shiftIsoDate(todayIso, i));
  const filteredTasks = todayTasks.filter((task) => taskFilter === "all" || (taskFilter === "done" ? task.status === "completed" : task.status !== "completed"));

  return (
    <Page title={tr("title")} headingHandled>
      <div className="sp3-shell">
        <header className="sp3-header">
          <div className="sp3-header-title">
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <h1>{tr("workspaceTitle")}</h1>
              {rollout.shadow_mode && <span className="sp3-pill warn">{tr("shadowBadge")}</span>}
            </div>
            <p>{tr("subtitle")}</p>
            {plans.some((plan) => (plan.status === "active" || plan.status === "rescue_active") && plan.auto_replan_enabled !== false) && (
              <p className="sp3-reason">{tr("autoReplanNotice")}</p>
            )}
          </div>
          <div className="sp3-header-actions">
            <button type="button" className="btn btn-primary" onClick={() => setWizardOpen(true)}>
              + {tr("newPlanBtn")}
            </button>
            <button
              type="button"
              className="btn btn-soft sp3-starmo-trigger"
              onClick={() => setAssistantOpen(true)}
            >
              <img src={starmoAvatar} alt="" /> <span>{tr("assistantBtn")}</span>
            </button>
          </div>
        </header>

        <ContextualIntelligenceStrip surface="study_plan" limit={1} compact />

        {/* Banners */}
        {todayData?.offline && (
          <div className="sp3-banner offline" role="status">
            <span>{tr("offlineBanner")}</span>
          </div>
        )}
        {conflict && (
          <div className="sp3-banner conflict" role="alert">
            <span>{tr("conflictBanner")}</span>
            <button type="button" className="btn btn-soft compact" onClick={refreshToday}>
              {tr("refreshBtn")}
            </button>
          </div>
        )}
        {banner && (
          <div className={`sp3-banner ${banner.tone}`} role={banner.tone === "error" ? "alert" : "status"}>
            <span>{banner.text}</span>
          </div>
        )}
        {summary.rescue_active && (
          <div className="sp3-banner rescue" role="status">
            <div>
              <strong>{tr("rescueTitle")}</strong>
              <p className="sp3-reason" style={{ marginTop: 4 }}>{tr("rescueBody")}</p>
            </div>
            <button type="button" className="btn btn-soft compact" onClick={() => selectTab("settings")}>
              {tr("rescueAdjustBtn")}
            </button>
          </div>
        )}

        {/* 5 Core Sections */}
        <div ref={tabsRef} className="sp3-tabs" role="tablist" aria-label={tr("title")}>
          {[
            ["today", tr("tabToday")],
            ["plan", tr("tabPlan")],
            ["pool", tr("tabPool")],
            ["analytics", tr("tabAnalytics")],
            ["settings", tr("tabSettings")]
          ].map(([key, label]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={activeTab === key}
              tabIndex={activeTab === key ? 0 : -1}
              className="sp3-tab"
              onKeyDown={(event) => {
                const rtl = getComputedStyle(event.currentTarget).direction === "rtl";
                const direction = event.key === "ArrowRight" ? (rtl ? -1 : 1) : event.key === "ArrowLeft" ? (rtl ? 1 : -1) : 0;
                if (!direction && event.key !== "Home" && event.key !== "End") return;
                event.preventDefault();
                const index = event.key === "Home" ? 0 : event.key === "End" ? TABS.length - 1 : (TABS.indexOf(key) + direction + TABS.length) % TABS.length;
                selectTab(TABS[index]);
                tabsRef.current?.querySelectorAll('[role="tab"]')[index]?.focus();
              }}
              onClick={() => selectTab(key)}
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" className="sp3-tab-icon">
                {key === "today" ? <><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/></> :
                  key === "plan" ? <><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7 3v4m10-4v4M3 10h18m-12 5h2m3 0h2"/></> :
                  key === "pool" ? <><path d="m3 6 2 2 3-4m3 3h10M3 13l2 2 3-4m3 3h10m-18 6h5m3 0h10"/></> :
                  key === "analytics" ? <><path d="M4 20V4m0 16h16M9 16v-5m5 5V7m5 9V4"/></> :
                  <><circle cx="12" cy="12" r="3"/><path d="M12 2v3m0 14v3M2 12h3m14 0h3M5 5l2 2m10 10 2 2M5 19l2-2M17 7l2-2"/><circle cx="12" cy="12" r="8"/></>}
              </svg>
              <span>{label}</span>
            </button>
          ))}
        </div>

        {/* TAB 1: TODAY */}
        {activeTab === "today" && (
          <section className="sp3-today" aria-label={tr("tabToday")}>
            {emptyWorkspace ? (
              <div className="sp3-welcome">
                <svg className="sp3-welcome-art" viewBox="0 0 160 128" aria-hidden="true" focusable="false">
                  <circle cx="80" cy="64" r="57" fill="currentColor" opacity=".1" />
                  <g transform="translate(34 20) rotate(-8 46 43)">
                    <rect width="92" height="86" rx="13" fill="var(--surface)" stroke="currentColor" strokeOpacity=".25" strokeWidth="2" />
                    <path d="M0 13Q0 0 13 0H79Q92 0 92 13V26H0Z" fill="currentColor" />
                    <path d="M23 -4V11M69 -4V11" stroke="var(--text)" strokeWidth="5" strokeLinecap="round" />
                    {[0,1,2].map((row) => [0,1,2,3].map((col) => (
                      <rect key={row * 4 + col} x={12 + col * 19} y={35 + row * 16} width="12" height="10" rx="3" fill="currentColor" opacity={row === 1 && col === 2 ? 1 : .16} />
                    )))}
                  </g>
                  <circle cx="126" cy="96" r="20" fill="currentColor" stroke="var(--surface)" strokeWidth="3" />
                  <path d="m116 96 7 7 13-15" fill="none" stroke="white" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
                <div className="sp3-welcome-copy">
                  <span className="sp3-eyebrow">{formatIsoDay(todayData?.today || calStart)}</span>
                  <h2>{tr("workspaceWelcome")}</h2>
                  <p>{tr("noPlansBody")}</p>
                  <button type="button" className="btn btn-primary" onClick={() => setWizardOpen(true)}>{tr("workspaceFirstPlan")}</button>
                </div>
              </div>
            ) : (
              <div className="sp3-day-hero">
                <div className="sp3-day-hero-copy">
                  <span className="sp3-eyebrow">{formatIsoDay(todayData?.today || calStart)}</span>
                  <h2>{activePlan?.title || tr("workspaceToday")}</h2>
                  <p>{tr("workspaceTodayProgress")} · {dayCompleted} / {dayTotal}</p>
                  {activePlan?.target_date && <p>{tr("wizardTargetDate")} · {formatIsoDay(activePlan.target_date)}</p>}
                  <button type="button" className="btn btn-soft compact" onClick={() => { setCalStart(todayIso); selectTab("plan"); }}>{tr("tabPlan")}</button>
                </div>
                <div className="sp3-progress-ring" role="progressbar" aria-label={tr("workspaceTodayProgress")} aria-valuemin={0} aria-valuemax={100} aria-valuenow={dayPercent}>
                  <svg viewBox="0 0 100 100" aria-hidden="true" focusable="false">
                    <circle className="sp3-ring-track" cx="50" cy="50" r="42" />
                    <circle className="sp3-ring-fill" cx="50" cy="50" r="42" pathLength="100" strokeDasharray="100" strokeDashoffset={100 - dayPercent} transform="rotate(-90 50 50)" />
                  </svg>
                  <span>{dayPercent}%</span>
                </div>
              </div>
            )}
            <div className="sp3-kpis sp3-today-kpis">
              <div className="sp3-kpi">
                <small>{tr("summaryPlanned")}</small>
                <strong>{summary.planned_minutes ?? 0} {tr("minutesUnit")}</strong>
              </div>
              <div className="sp3-kpi">
                <small>{tr("summaryCompleted")}</small>
                <strong>
                  {summary.completed_tasks ?? 0} / {summary.total_tasks ?? 0}
                </strong>
              </div>
              <Link to="/review/daily" className="sp3-kpi" style={{ textDecoration: "none", color: "inherit" }}>
                <small>{tr("summaryReviews")}</small>
                <strong>{todayData?.due_reviews_count ?? 0}</strong>
              </Link>
              <div className="sp3-kpi">
                <small>{tr("summaryActivePlans")}</small>
                <strong>{plans.filter((p) => p.status === "active" || p.status === "rescue_active").length}</strong>
              </div>
            </div>

            {!emptyWorkspace && (
              <div className="sp3-week" aria-label={tr("workspaceWeek")}>
                {weekDates.map((date, index) => (
                  <button key={date} type="button" className="sp3-week-day" aria-current={index === 0 ? "date" : undefined}
                    aria-label={formatIsoDay(date)} onClick={() => { setCalStart(date); selectTab("plan"); }}>
                    <small>{formatDate(new Date(date + "T12:00:00Z"), { weekday: "short" })}</small>
                    <strong>{Number(date.slice(-2))}</strong>
                  </button>
                ))}
              </div>
            )}

            {emptyWorkspace ? null : todayTasks.length === 0 ? (
              <div className="sp3-card" style={{ textAlign: "center", padding: 24 }}>
                <h2 style={{ margin: 0 }}>{tr("noTodayTasksTitle")}</h2>
                <p className="sp3-reason">{tr("noTodayTasksBody")}</p>
                <div className="sp3-task-actions" style={{ justifyContent: "center" }}>
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={Boolean(busyKey) || todayData?.offline}
                    onClick={() => runAction("pull-next", () => studyPlanV3Api.pullNextTask())}
                  >
                    {busyKey === "pull-next" ? tr("pullingNext") : tr("pullNextBtn")}
                  </button>
                </div>
              </div>
            ) : (
              <>
                <div className="sp3-today-heading">
                  <h2 className="sp3-section-title">{tr("workspaceToday")}</h2>
                  <div ref={filterRef} className="sp3-task-filters" role="group" aria-label={tr("workspaceFilter")}>
                    {["all", "pending", "done"].map((value) => (
                      <button key={value} type="button" aria-pressed={taskFilter === value} onClick={() => setTaskFilter(value)}>{tr("workspaceFilter_" + value)}</button>
                    ))}
                  </div>
                </div>
                <div className="sp3-task-list">
                  {filteredTasks.map((task) => renderTaskCard(task))}
                  {!filteredTasks.length && <p className="sp3-reason sp3-card">{tr("workspaceNoFilteredTasks")}</p>}
                </div>
                <div className="sp3-task-actions">
                  <button
                    type="button"
                    className="btn btn-soft"
                    disabled={Boolean(busyKey) || todayData?.offline}
                    onClick={() => runAction("pull-next", () => studyPlanV3Api.pullNextTask())}
                  >
                    {busyKey === "pull-next" ? tr("pullingNext") : tr("pullNextBtn")}
                  </button>
                </div>
              </>
            )}
          </section>
        )}

        {/* TAB 2: PLAN & CALENDAR & REVISIONS */}
        {activeTab === "plan" && (
          <section style={{ display: "grid", gap: 18 }} aria-label={tr("tabPlan")}>
            <div className="sp3-card">
              <div className="sp3-task-head">
                <h2 style={{ margin: 0 }}>{tr("settingsPlansTitle")}</h2>
                <button type="button" className="btn btn-primary compact" onClick={() => setWizardOpen(true)}>
                  + {tr("newPlanBtn")}
                </button>
              </div>
              {plans.length === 0 ? (
                <p className="sp3-reason">{tr("noPlansBody")}</p>
              ) : (
                <div className="sp3-task-list">
                  {plans.map((p) => (
                    <div key={p.id} className="sp3-task">
                      <div className="sp3-task-head">
                        <div>
                          <h3 className="sp3-task-title">{p.title}</h3>
                          <div className="sp3-meta-row" style={{ marginTop: 4 }}>
                            <span className={`sp3-pill ${p.status === "rescue_active" ? "warn" : p.status === "paused" ? "" : "ok"}`}>
                              {tr(`planStatus_${p.status}`)}
                            </span>
                            <span className="sp3-pill">{tr(`mode_${p.mode}`)}</span>
                            <span className="sp3-pill">{tr(`intensity_${p.intensity}`)}</span>
                            <span>{formatIsoDay(p.target_date)}</span>
                          </div>
                        </div>
                        <div className="sp3-task-actions">
                          {p.status === "paused" ? (
                            <button
                              type="button"
                              className="btn btn-primary compact"
                              disabled={Boolean(busyKey)}
                              onClick={() => runAction(`resume-${p.id}`, () => studyPlanV3Api.resumePlan(p.id), { reloadPlan: true })}
                            >
                              {tr("resumePlan")}
                            </button>
                          ) : (
                            <button
                              type="button"
                              className="btn btn-soft compact"
                              disabled={Boolean(busyKey)}
                              onClick={() => runAction(`pause-${p.id}`, () => studyPlanV3Api.pausePlan(p.id), { reloadPlan: true })}
                            >
                              {tr("pausePlan")}
                            </button>
                          )}
                          <button
                            type="button"
                            className="btn btn-danger compact"
                            disabled={Boolean(busyKey) || Boolean(todayData?.offline)}
                            onClick={() => setDeletePlanTarget(p)}
                          >
                            {locale === "ar" ? "حذف الخطة" : "Delete plan"}
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="sp3-card">
              <div className="sp3-task-head">
                <h2 style={{ margin: 0 }}>{tr("calendarWindow")}</h2>
                <div className="sp3-task-actions">
                  <button type="button" className="btn btn-soft compact" onClick={() => setCalStart((d) => shiftIsoDate(d, -14))}>
                    {tr("prevWindow")}
                  </button>
                  <button type="button" className="btn btn-soft compact" onClick={() => setCalStart((d) => shiftIsoDate(d, 14))}>
                    {tr("nextWindow")}
                  </button>
                </div>
              </div>
              {calLoading ? (
                <LoadingPanel />
              ) : (calData?.days || []).length === 0 ? (
                <p className="sp3-reason">{tr("noCalendarItems")}</p>
              ) : (
                <div className="sp3-calendar-grid">
                  {(calData?.days || []).map((day) => (
                    <div key={day.date} className="sp3-day-col">
                      <strong>{formatIsoDay(day.date)}</strong>
                      {(day.items || []).map((item) => renderTaskCard(item, { compact: true }))}
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="sp3-card">
              <div>
                <h2 style={{ margin: 0 }}>{tr("revisionsTitle")}</h2>
                <p className="sp3-reason" style={{ marginTop: 4 }}>{tr("revisionsDesc")}</p>
              </div>
              {revisions.length > 0 && (
                <div className="sp3-task-list">
                  {revisions.slice(0, 10).map((rev) => (
                    <div key={rev.id} className="sp3-task">
                      <div className="sp3-task-head">
                        <div>
                          <strong>{rev.trigger}</strong>
                          <div className="sp3-meta-row" style={{ marginTop: 4 }}>
                            <span>{formatDateTime(rev.created_at)}</span>
                            <span>+{rev.diff_summary?.created_count ?? 0} / -{rev.diff_summary?.superseded_count ?? 0}</span>
                            {rev.algorithm_version && <span className="sp3-pill">{rev.algorithm_version}</span>}
                          </div>
                        </div>
                        <button
                          type="button"
                          className="btn btn-soft compact"
                          disabled={Boolean(busyKey)}
                          onClick={() => runAction(`rb-${rev.id}`, () => studyPlanV3Api.rollbackRevision(rev.id), { reloadPlan: true })}
                        >
                          {busyKey === `rb-${rev.id}` ? tr("rollingBack") : tr("rollbackBtn")}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>
        )}

        {/* TAB 3: TASK POOL */}
        {activeTab === "pool" && (
          <section style={{ display: "grid", gap: 14 }} aria-label={tr("tabPool")}>
            <div className="sp3-filters">
              <div className="sp3-field">
                <label htmlFor="sp3-pool-tier">{tr("poolFilterTier")}</label>
                <select id="sp3-pool-tier" value={poolTier} onChange={(e) => setPoolTier(e.target.value)}>
                  <option value="">{tr("poolAllTiers")}</option>
                  {TIERS.map((tier) => (
                    <option key={tier} value={tier}>{tr(`tier_${tier}`)}</option>
                  ))}
                </select>
              </div>
              <div className="sp3-field">
                <label htmlFor="sp3-pool-state">{tr("poolFilterState")}</label>
                <select id="sp3-pool-state" value={poolState} onChange={(e) => setPoolState(e.target.value)}>
                  <option value="">{tr("state_all")}</option>
                  {POOL_STATES.map((st) => (
                    <option key={st} value={st}>{tr(`state_${st}`)}</option>
                  ))}
                </select>
              </div>
            </div>

            {poolLoading && poolData.results.length === 0 ? (
              <LoadingPanel />
            ) : poolData.results.length === 0 ? (
              <div className="sp3-card">
                <p className="sp3-reason">{tr("poolEmpty")}</p>
              </div>
            ) : (
              <div className="sp3-task-list">
                {poolData.results.map((item) => (
                  <article key={item.id} className="sp3-task">
                    <div className="sp3-task-head">
                      <div>
                        <h3 className="sp3-task-title">{item.title}</h3>
                        <div className="sp3-meta-row" style={{ marginTop: 4 }}>
                          <span className="sp3-pill accent">{tr(`tier_${item.tier}`)}</span>
                          <span className="sp3-pill">{tr(`activity_${item.activity}`)}</span>
                          <span className="sp3-pill">{tr(`state_${item.state}`)}</span>
                          <span>{item.remaining_minutes} / {item.estimated_minutes} {tr("minutesUnit")}</span>
                          {item.is_past_years && <span className="sp3-pill warn">{tr("pastYearsBadge")}</span>}
                          {item.effective_deadline && <span>{formatIsoDay(item.effective_deadline)}</span>}
                        </div>
                      </div>
                      <div className="sp3-task-actions">
                        {(item.state === "dismissed" || item.state === "deferred") && (
                          <button
                            type="button"
                            className="btn btn-primary compact"
                            disabled={Boolean(busyKey)}
                            onClick={() => runAction(`restore-${item.id}`, () => studyPlanV3Api.restoreTask(item.id), { reloadPool: true })}
                          >
                            {tr("restoreTask")}
                          </button>
                        )}
                        {(item.state === "pool_ready" || item.state === "scheduled") && (
                          <button
                            type="button"
                            className="btn btn-soft compact"
                            disabled={Boolean(busyKey)}
                            onClick={() => setDismissTarget(item)}
                          >
                            {tr("dismissTask")}
                          </button>
                        )}
                      </div>
                    </div>
                  </article>
                ))}
                {poolData.results.length < poolData.total && (
                  <button
                    type="button"
                    className="btn btn-soft"
                    disabled={poolLoading}
                    onClick={() => loadPool(poolData.results.length, true)}
                  >
                    {tr("poolLoadMore")} ({poolData.results.length} / {poolData.total})
                  </button>
                )}
              </div>
            )}
          </section>
        )}

        {/* TAB 4: ANALYTICS (lazy-loaded) */}
        {activeTab === "analytics" && (
          <Suspense fallback={<LoadingPanel />}>
            <AnalyticsPanel />
          </Suspense>
        )}

        {/* TAB 5: SETTINGS */}
        {activeTab === "settings" && (
          <section style={{ display: "grid", gap: 18 }} aria-label={tr("tabSettings")}>
            <form className="sp3-card" onSubmit={handleSaveAvailability}>
              <div>
                <h2 style={{ margin: 0 }}>{tr("settingsAvailTitle")}</h2>
                <p className="sp3-reason" style={{ marginTop: 4 }}>{tr("settingsAvailHint")}</p>
              </div>

              <div className="sp3-form-grid">
                <div className="sp3-field">
                  <label htmlFor="sp3-daily-min">{tr("settingsDailyMinutes")}</label>
                  <input
                    id="sp3-daily-min"
                    type="number"
                    min={10}
                    max={960}
                    step={5}
                    value={availDraft.daily_minutes}
                    onChange={(e) => setAvailDraft((d) => ({ ...d, daily_minutes: Number(e.target.value) }))}
                  />
                </div>
                <div className="sp3-field">
                  <label htmlFor="sp3-session-min">{tr("settingsSessionMinutes")}</label>
                  <input
                    id="sp3-session-min"
                    type="number"
                    min={10}
                    max={120}
                    step={5}
                    value={availDraft.session_minutes}
                    onChange={(e) => setAvailDraft((d) => ({ ...d, session_minutes: Number(e.target.value) }))}
                  />
                </div>
                <div className="sp3-field">
                  <label htmlFor="sp3-mode">{tr("wizardMode")}</label>
                  <select
                    id="sp3-mode"
                    value={availDraft.mode}
                    onChange={(e) => setAvailDraft((d) => ({ ...d, mode: e.target.value }))}
                  >
                    <option value="beginning">{tr("mode_beginning")}</option>
                    <option value="normal">{tr("mode_normal")}</option>
                    <option value="custom">{tr("mode_custom")}</option>
                  </select>
                </div>
                <div className="sp3-field">
                  <label htmlFor="sp3-rhythm">{tr("settingsRhythm")}</label>
                  <select
                    id="sp3-rhythm"
                    value={availDraft.study_rhythm}
                    onChange={(e) => setAvailDraft((d) => ({ ...d, study_rhythm: e.target.value }))}
                  >
                    <option value="mixed">{tr("rhythm_mixed")}</option>
                    <option value="fragmented">{tr("rhythm_fragmented")}</option>
                    <option value="continuous">{tr("rhythm_continuous")}</option>
                  </select>
                </div>
                <div className="sp3-field">
                  <label htmlFor="sp3-tz">{tr("settingsTimezone")}</label>
                  <input
                    id="sp3-tz"
                    type="text"
                    value={availDraft.timezone}
                    onChange={(e) => setAvailDraft((d) => ({ ...d, timezone: e.target.value }))}
                  />
                </div>
                <div className="sp3-field">
                  <label htmlFor="sp3-review-share">{tr("settingsReviewShare")}</label>
                  <input
                    id="sp3-review-share"
                    type="number"
                    min={5}
                    max={50}
                    value={availDraft.daily_review_share_pct}
                    onChange={(e) => setAvailDraft((d) => ({ ...d, daily_review_share_pct: Number(e.target.value) }))}
                  />
                </div>
              </div>

              <label className="sp3-checkbox-row">
                <input
                  type="checkbox"
                  checked={availDraft.post_exam_study_enabled}
                  onChange={(e) => setAvailDraft((d) => ({ ...d, post_exam_study_enabled: e.target.checked }))}
                />
                <span>{tr("settingsPostExam")}</span>
              </label>

              {availDraft.post_exam_study_enabled && (
                <div className="sp3-field" style={{ maxWidth: 240 }}>
                  <label htmlFor="sp3-post-exam-pct">{tr("settingsPostExamPct")}</label>
                  <input
                    id="sp3-post-exam-pct"
                    type="number"
                    min={0}
                    max={100}
                    value={availDraft.post_exam_capacity_pct}
                    onChange={(e) => setAvailDraft((d) => ({ ...d, post_exam_capacity_pct: Number(e.target.value) }))}
                  />
                </div>
              )}

              {over8h && (
                <div className="sp3-banner rescue" role="alert">
                  <div style={{ display: "grid", gap: 8 }}>
                    <strong>{tr("settingsOver8hWarning")}</strong>
                    <label className="sp3-checkbox-row" style={{ minHeight: 36 }}>
                      <input
                        type="checkbox"
                        checked={availDraft.acknowledge_over_8h}
                        onChange={(e) => setAvailDraft((d) => ({ ...d, acknowledge_over_8h: e.target.checked }))}
                      />
                      <span>{tr("settingsOver8hAck")}</span>
                    </label>
                  </div>
                </div>
              )}

              <div>
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={busyKey === "save-avail" || (over8h && !availDraft.acknowledge_over_8h)}
                >
                  {busyKey === "save-avail" ? tr("settingsSaving") : tr("settingsSaveBtn")}
                </button>
              </div>
            </form>

            <div className="sp3-card">
              <h2 style={{ margin: 0 }}>{tr("settingsPrivacyTitle")}</h2>
              <p className="sp3-reason">{tr("settingsPrivacyDesc")}</p>
              <div>
                <button
                  type="button"
                  className="btn btn-soft"
                  disabled={Boolean(busyKey)}
                  onClick={() => runAction("reset-profile", async () => {
                    await studyPlanV3Api.resetLearningProfile();
                    setBanner({ tone: "success", text: tr("settingsResetDone") });
                  })}
                >
                  {tr("settingsResetProfileBtn")}
                </button>
              </div>
            </div>
          </section>
        )}

        {/* Partial Progress Modal */}
        {progressTarget && (
          <div className="sp3-overlay" role="dialog" aria-modal="true" aria-labelledby="sp3-prog-title">
            <form className="sp3-modal" onSubmit={handleSubmitProgress}>
              <h2 id="sp3-prog-title" style={{ margin: 0 }}>{tr("progressModalTitle")}</h2>
              <p className="sp3-reason">{progressTarget.title}</p>
              {progressTarget.page_start && progressTarget.page_end && (
                <div className="sp3-field">
                  <label htmlFor="sp3-prog-page">
                    {tr("progressPageEndLabel")} ({progressTarget.page_start}–{progressTarget.page_end})
                  </label>
                  <input
                    id="sp3-prog-page"
                    type="number"
                    min={progressTarget.page_start}
                    max={progressTarget.page_end}
                    value={progressPageEnd}
                    onChange={(e) => setProgressPageEnd(e.target.value)}
                  />
                </div>
              )}
              <div className="sp3-field">
                <label htmlFor="sp3-prog-min">{tr("progressMinutesLabel")}</label>
                <input
                  id="sp3-prog-min"
                  type="number"
                  min={0}
                  max={480}
                  value={progressMinutes}
                  onChange={(e) => setProgressMinutes(e.target.value)}
                />
              </div>
              <label className="sp3-checkbox-row">
                <input
                  type="checkbox"
                  checked={progressMarkDone}
                  onChange={(e) => setProgressMarkDone(e.target.checked)}
                />
                <span>{tr("progressCompleteCheck")}</span>
              </label>
              <div className="sp3-task-actions" style={{ justifyContent: "flex-end" }}>
                <button type="button" className="btn btn-soft" onClick={() => setProgressTarget(null)}>
                  {tr("cancelBtn")}
                </button>
                <button type="submit" className="btn btn-primary">{tr("saveProgressBtn")}</button>
              </div>
            </form>
          </div>
        )}

        {/* Defer Modal */}
        {deferTarget && (
          <div className="sp3-overlay" role="dialog" aria-modal="true" aria-labelledby="sp3-defer-title">
            <form className="sp3-modal" onSubmit={handleConfirmDefer}>
              <h2 id="sp3-defer-title" style={{ margin: 0 }}>{tr("deferModalTitle")}</h2>
              <p className="sp3-reason">{deferTarget.title}</p>
              <div className="sp3-field">
                <label htmlFor="sp3-defer-date">{tr("deferDateLabel")}</label>
                <input
                  id="sp3-defer-date"
                  type="date"
                  min={todayData?.today || new Date().toISOString().slice(0, 10)}
                  value={deferDate}
                  onChange={(e) => setDeferDate(e.target.value)}
                  required
                />
              </div>
              <div className="sp3-task-actions" style={{ justifyContent: "flex-end" }}>
                <button type="button" className="btn btn-soft" onClick={() => setDeferTarget(null)}>
                  {tr("cancelBtn")}
                </button>
                <button type="submit" className="btn btn-primary">{tr("confirmDeferBtn")}</button>
              </div>
            </form>
          </div>
        )}

        {/* Dismiss Tombstone Modal */}
        {dismissTarget && (
          <div className="sp3-overlay" role="dialog" aria-modal="true" aria-labelledby="sp3-dismiss-title">
            <form className="sp3-modal" onSubmit={handleConfirmDismiss}>
              <h2 id="sp3-dismiss-title" style={{ margin: 0 }}>{tr("dismissConfirmTitle")}</h2>
              <p className="sp3-reason">{tr("dismissConfirmBody")}</p>
              <div className="sp3-field">
                <input
                  type="text"
                  maxLength={120}
                  value={dismissReason}
                  onChange={(e) => setDismissReason(e.target.value)}
                  placeholder={tr("dismissReasonPlaceholder")}
                />
              </div>
              <div className="sp3-task-actions" style={{ justifyContent: "flex-end" }}>
                <button type="button" className="btn btn-soft" onClick={() => setDismissTarget(null)}>
                  {tr("cancelBtn")}
                </button>
                <button type="submit" className="btn btn-primary">{tr("confirmDismissBtn")}</button>
              </div>
            </form>
          </div>
        )}

        <ConfirmDialog
          open={Boolean(deletePlanTarget)}
          busy={Boolean(busyKey)}
          title={locale === "ar" ? "حذف الخطة الدراسية؟" : "Delete study plan?"}
          message={locale === "ar"
            ? `سيتم حذف «${deletePlanTarget?.title || ""}» من خططك وإيقاف مهامها التلقائية غير المثبتة. سيبقى تقدمك الدراسي والمهام المشتركة والمثبتة محفوظًا.`
            : `“${deletePlanTarget?.title || ""}” will be removed from your plans and its unpinned automatic tasks withdrawn. Study progress, pinned tasks and shared work will be preserved.`}
          confirmLabel={locale === "ar" ? "حذف الخطة" : "Delete plan"}
          cancelLabel={tr("cancelBtn")}
          onCancel={() => setDeletePlanTarget(null)}
          onConfirm={() => void handleDeletePlan()}
        />

        {/* Lazy-loaded Plan Creation Wizard */}
        {wizardOpen && (
          <Suspense fallback={<LoadingPanel />}>
            <PlanWizardModal
              materials={materials.filter((material) => (
                material.added || (
                  user?.cohort?.code &&
                  user?.cohort?.program?.code &&
                  material.cohort?.cohort_code === user.cohort.code &&
                  material.cohort?.program_code === user.cohort.program.code
                )
              ))}
              examPeriods={examPeriods}
              dailyMinutes={todayData?.availability?.daily_minutes ?? 120}
              onClose={() => setWizardOpen(false)}
              onCreated={(plan) => {
                setWizardOpen(false);
                const status = plan?.generation?.status;
                if (status === "no_work" || status === "awaiting_capacity") {
                  setBanner({ tone: "warning", text: tr(status === "no_work"
                    ? "wizardNoWork"
                    : "wizardAwaitingCapacity") });
                }
                void refreshToday();
                if (activeTab === "plan") void loadCalendarAndRevisions();
              }}
            />
          </Suspense>
        )}

        {/* Lazy-loaded Assistant Drawer */}
        {assistantOpen && (
          <Suspense fallback={null}>
            <AssistantDrawer
              assistantEnabled={rollout.assistant_enabled !== false}
              onClose={() => setAssistantOpen(false)}
              onPlanMutated={() => {
                void refreshToday();
                if (activeTab === "plan") void loadCalendarAndRevisions();
              }}
            />
          </Suspense>
        )}
      </div>
    </Page>
  );
}
