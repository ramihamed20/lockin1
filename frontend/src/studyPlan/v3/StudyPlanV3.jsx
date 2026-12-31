import { Icon } from "../../lib/icons.jsx";
import "../../styles/student-cards.css";
import { PRODUCT_ROLES } from "../../api/contracts.js";
import { hasProductRole } from "../../lib/authz.js";
import { Suspense, startTransition, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { studyPlanV3Api } from "../../api/studyPlanV3.js";
import { STUDY_TRACKING_FEEDBACK_EVENT } from "../../offline/studyTracking.js";
import { ContextualIntelligenceStrip } from "../../components/intelligence/ContextualIntelligenceStrip.jsx";
import { LoadingPanel, Page } from "../../components/ui/index.jsx";
import { ConfirmDialog } from "../../components/shared/ConfirmDialog.jsx";
import { useI18n } from "../../components/I18nProvider.jsx";
import { useCatalogMaterials } from "../../hooks/useCatalogMaterials.js";
import { lazyWithRecovery } from "../../lib/lazyWithRecovery.js";
import { formatDate } from "../../lib/i18n.js";
import { useGlide } from "../../lib/motionGlide.js";
import { sp3Text } from "./studyPlanV3Copy.js";
import { StudyPlanArt } from "./StudyPlanArt.jsx";
import StudyPlanSettings, { availabilityDraft, availabilityInput, OutsideStudyFields } from "./StudyPlanSettings.jsx";
import "./study-plan-v3.css";

const starmoAvatar = new URL("../../assets/study-companion/boy.webp", import.meta.url).href;

// Heavy sub-views split into separate chunks so opening Today stays lean.
const PlanWizardModal = lazyWithRecovery(() => import("./PlanWizardModal.jsx"));
const AnalyticsPanel = lazyWithRecovery(() => import("./AnalyticsPanel.jsx"));
const AssistantDrawer = lazyWithRecovery(() => import("./AssistantDrawer.jsx"));

function CatalogPlanMaterials({ user, onClose, children }) {
  const { materials, loading, error, reload } = useCatalogMaterials(user);
  const selected = useMemo(() => materials.filter((material) => (
    hasProductRole(user, PRODUCT_ROLES.ADMINISTRATOR) || material.added || (
      user?.cohort?.code &&
      user?.cohort?.program?.code &&
      material.cohort?.cohort_code === user.cohort.code &&
      material.cohort?.program_code === user.cohort.program.code
    )
  )), [materials, user]);
  if (!selected.length && (loading || error)) {
    return <div className="sp3-overlay" role="dialog" aria-modal="true" aria-label="Study plan">
      <div className="sp3-card">
        {loading ? <LoadingPanel variant="list" /> : <button type="button" className="btn btn-soft" onClick={reload}>Retry / إعادة المحاولة</button>}
        <button type="button" className="btn btn-soft" onClick={onClose}>Close / إغلاق</button>
      </div>
    </div>;
  }
  return children(selected);
}

const TABS = ["today", "plan", "analytics", "settings"];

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

function taskArtVariant(activity) {
  if (activity === "questions" || activity === "written" || activity === "comprehensive_exam" || activity === "review") {
    return "sheets";
  }
  return "book";
}

function tasksLeftLabel(remaining, tr) {
  if (remaining <= 0) return tr("tasksAllDone");
  if (remaining === 1) return tr("tasksLeftOne");
  if (remaining === 2) return tr("tasksLeftTwo");
  if (remaining <= 10) return tr("tasksLeftMany", { count: remaining });
  return tr("tasksLeftFew", { count: remaining });
}

function closeMenu(event) {
  const details = event.currentTarget.closest("details");
  if (details) details.open = false;
}

/**
 * Study Plan 3.0 Student Workspace.
 * Four core sections (Today, Plan, Analytics, Settings) plus
 * lazy-loaded Creation Wizard and Assistant Drawer.
 */
export default function StudyPlanV3({
  user,
  initialToday,
  examPeriods = [],
  examNotice = null,
  onRetryExams = null,
}) {
  const { locale } = useI18n();
  const tr = useCallback((key, params) => sp3Text(locale, key, params), [locale]);
  const [searchParams, setSearchParams] = useSearchParams();
  const canSelectSubjects = hasProductRole(user, PRODUCT_ROLES.ADMINISTRATOR);

  const rawTab = searchParams.get("tab") || "today";
  const activeTab = TABS.includes(rawTab) ? rawTab : "today";
  const tabsRef = useRef(null);

  function selectTab(tab) {
    if (tab === activeTab) return;
    const next = new URLSearchParams(searchParams);
    next.set("tab", tab);
    startTransition(() => setSearchParams(next, { replace: true }));
  }

  const [todayData, setTodayData] = useState(initialToday);
  const [busyKey, setBusyKey] = useState("");
  const busyRef = useRef(false);
  const lastFocusRefreshRef = useRef(0);
  const [banner, setBanner] = useState(null); // { tone, text }
  const [conflict, setConflict] = useState(false);

  // Lazy overlays
  const [wizardOpen, setWizardOpen] = useState(false);
  const [outsidePlan, setOutsidePlan] = useState(null);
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

  // Plan tab: calendar
  const [calStart, setCalStart] = useState(() => initialToday?.today || new Date().toISOString().slice(0, 10));
  const [calData, setCalData] = useState(null);
  const [calLoading, setCalLoading] = useState(false);
  const calendarRequest = useRef(null);
  const calendarFresh = useRef({ key: "", at: 0 });

  // Optional recovery controls, not a student-facing task pool.
  const [recoveryOpen, setRecoveryOpen] = useState(false);
  const [poolState, setPoolState] = useState("dismissed");
  const [poolData, setPoolData] = useState({ total: 0, results: [], offset: 0, limit: 50 });
  const [poolLoading, setPoolLoading] = useState(false);
  const poolRequest = useRef(null);
  const poolFresh = useRef({ key: "", at: 0 });
  useEffect(() => () => { calendarRequest.current?.abort(); poolRequest.current?.abort(); }, []);

  // Settings tab: shared availability form
  const [availDraft, setAvailDraft] = useState(() => availabilityDraft(initialToday?.availability));

  const refreshToday = useCallback(async () => {
    try {
      const fresh = await studyPlanV3Api.getToday({ user });
      setTodayData(fresh);
      return fresh;
    } catch (err) {
      setBanner({ tone: "error", text: err?.message || "Refresh failed." });
      return null;
    }
  }, [user]);

  useEffect(() => {
    const onTracked = () => {
      void refreshToday();
    };
    window.addEventListener(STUDY_TRACKING_FEEDBACK_EVENT, onTracked);
    return () => window.removeEventListener(STUDY_TRACKING_FEEDBACK_EVENT, onTracked);
  }, [refreshToday]);

  const loadCalendar = useCallback(async () => {
    calendarRequest.current?.abort();
    const controller = new AbortController();
    calendarRequest.current = controller;
    const { signal } = controller;
    setCalLoading(true);
    try {
      const cal = await studyPlanV3Api.getCalendar({ from: calStart, to: shiftIsoDate(calStart, 13), user, signal });
      if (signal.aborted) return;
      calendarFresh.current = { key: calStart, at: Date.now() };
      setCalData(cal);
    } catch (err) {
      if (!signal.aborted) setBanner({ tone: "error", text: err?.message || "Could not load schedule." });
    } finally {
      if (!signal.aborted) setCalLoading(false);
    }
  }, [calStart, user]);

  useEffect(() => {
    if (activeTab !== "plan") return undefined;
    if (calendarFresh.current.key !== calStart || Date.now() - calendarFresh.current.at > 15000) void loadCalendar();
    else setCalLoading(false);
    return () => calendarRequest.current?.abort();
  }, [activeTab, calStart, loadCalendar]);

  const loadPool = useCallback(async (offset = 0, append = false) => {
    poolRequest.current?.abort();
    const controller = new AbortController();
    poolRequest.current = controller;
    const { signal } = controller;
    setPoolLoading(true);
    try {
      const res = await studyPlanV3Api.getPool({
        state: poolState,
        limit: 25,
        offset,
        user,
        signal
      });
      if (signal.aborted) return;
      poolFresh.current = { key: poolState, at: Date.now() };
      setPoolData((prev) => ({
        ...res,
        results: append ? [...prev.results, ...(res.results || [])] : (res.results || [])
      }));
    } catch (err) {
      if (!signal.aborted) setBanner({ tone: "error", text: err?.message || "Could not load task pool." });
    } finally {
      if (!signal.aborted) setPoolLoading(false);
    }
  }, [poolState, user]);

  useEffect(() => {
    if (activeTab !== "plan" || !recoveryOpen) return undefined;
    if (poolFresh.current.key !== poolState || Date.now() - poolFresh.current.at > 15000) void loadPool(0, false);
    else setPoolLoading(false);
    return () => poolRequest.current?.abort();
  }, [activeTab, recoveryOpen, poolState, loadPool]);

  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === "hidden" || busyRef.current || busyKey || wizardOpen || outsidePlan) return;
      const now = Date.now();
      if (now - lastFocusRefreshRef.current < 10_000) return;
      lastFocusRefreshRef.current = now;
      void refreshToday();
      if (activeTab === "plan") void loadCalendar();
      if (activeTab === "plan" && recoveryOpen) void loadPool(0, false);
    };
    const timer = window.setInterval(refresh, 60_000);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [activeTab, busyKey, loadCalendar, loadPool, outsidePlan, recoveryOpen, refreshToday, wizardOpen]);

  async function runAction(key, fn, { reloadPlan = false, reloadPool = false } = {}) {
    if (busyRef.current || busyKey) return;
    busyRef.current = true;
    setBusyKey(key);
    setBanner(null);
    setConflict(false);
    try {
      await fn();
      calendarFresh.current.at = 0;
      poolFresh.current.at = 0;
      await refreshToday();
      if (reloadPlan || activeTab === "plan") await loadCalendar();
      if (activeTab === "plan" && recoveryOpen && reloadPool) await loadPool(0, false);
    } catch (err) {
      if (err?.status === 409) {
        const fresh = await refreshToday();
        if (fresh?.availability && key === "save-avail") {
          setAvailDraft((previous) => ({ ...previous, revision: fresh.availability.revision }));
        }
        if (key === "save-outside") setOutsidePlan(null);
        setConflict(true);
      } else {
        setBanner({ tone: "error", text: err?.message || "Action failed." });
      }
    } finally {
      busyRef.current = false;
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
    await runAction("save-avail", async () => {
      const saved = await studyPlanV3Api.saveAvailability(availabilityInput(availDraft));
      setAvailDraft(availabilityDraft(saved));
      setBanner({ tone: "success", text: tr("settingsSaved") });
    });
  }

  function saveOutsideStudy(event) {
    event.preventDefault();
    void runAction("save-outside", async () => {
      await studyPlanV3Api.updatePlan(outsidePlan.plan.id, {
        expected_revision: outsidePlan.plan.revision,
        exclusions: [
          ...(outsidePlan.plan.exclusions || []).filter((item) => item.reason !== "studied_externally")
            .map(({ sheet_id, reason }) => ({ sheet_id, reason })),
          ...outsidePlan.selected.map((sheet_id) => ({ sheet_id, reason: "studied_externally" }))
        ]
      });
      setOutsidePlan(null);
    }, { reloadPlan: true });
  }

  function renderTaskCard(task, { compact = false } = {}) {
    const done = task.status === "completed";
    const activityLabel = tr(`activity_${task.activity}`);
    const hasStart = Boolean(task.start_url);
    const metaParts = [task.subject, `${task.duration_minutes} ${tr("minutesUnit")}`].filter(Boolean);

    if (compact) {
      return (
        <article
          key={task.id}
          className={`sp3-task sp3-task--compact ${done ? "completed" : ""} ${task.pinned ? "pinned" : ""}`}
        >
          <div className="sp3-task-compact-row">
            <div className="sp3-task-description">
              <h3 className="sp3-task-title" dir="auto">{task.title}</h3>
              <div className="sp3-meta-row">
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
              </div>
              {(task.evidence_source === "self_reported" || task.evidence_source === "objective") && (
                <div className="sp3-meta-badges">
                  {task.evidence_source === "self_reported" && (
                    <span className="sp3-pill sp3-pill--muted">{tr("selfReportedBadge")}</span>
                  )}
                  {task.evidence_source === "objective" && (
                    <span className="sp3-pill ok">{tr("objectiveBadge")}</span>
                  )}
                </div>
              )}
            </div>

            {!done && (
              <div className="sp3-task-end">
                {hasStart && (
                  <Link className="btn btn-primary compact sp3-task-cta" to={task.start_url}>
                    {task.status === "in_progress" ? tr("continueActivity") : tr("startActivity")}
                  </Link>
                )}
              </div>
            )}
          </div>

          {!done && (
            <div className="sp3-task-compact-foot">
              <details className="sp3-task-more sp3-menu">
                <summary aria-label={tr("taskActionsLabel")} title={tr("taskActionsLabel")}>
                  <span className="sp3-dots" aria-hidden="true">⋯</span>
                </summary>
                <div className="sp3-task-more-body sp3-menu-panel">
                  <button
                    type="button"
                    className="sp3-menu-item"
                    disabled={Boolean(busyKey)}
                    onClick={(e) => {
                      closeMenu(e);
                      void runAction(`pin-${task.id}`, () =>
                        studyPlanV3Api.updateTask(task.id, {
                          expected_revision: task.revision,
                          pinned: !task.pinned
                        })
                      );
                    }}
                  >
                    {task.pinned ? tr("unpinTask") : tr("pinTask")}
                  </button>
                  <button
                    type="button"
                    className="sp3-menu-item"
                    disabled={Boolean(busyKey)}
                    onClick={(e) => { closeMenu(e); openDeferModal(task); }}
                  >
                    {tr("deferTask")}
                  </button>
                  <button
                    type="button"
                    className="sp3-menu-item sp3-menu-item--danger"
                    disabled={Boolean(busyKey)}
                    onClick={(e) => { closeMenu(e); setDismissTarget(task); }}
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

    return (
      <article
        key={task.id}
        className={`sp3-task ${done ? "completed" : ""} ${task.pinned ? "pinned" : ""}`}
      >
        <div className="sp3-task-row-main">
          <span className={`sp3-task-visual ${done ? "is-done" : ""}`} aria-hidden="true">
            {done ? (
              <span className="sp3-task-check-circle">
                <Icon name="check" size={18} />
              </span>
            ) : (
              <StudyPlanArt variant={taskArtVariant(task.activity)} className="sp3-task-art" />
            )}
          </span>

          <div className="sp3-task-description">
            <h3 className="sp3-task-title" dir="auto">{task.title}</h3>
            <div className="sp3-meta-row">
              <strong className="sp3-meta-activity">{activityLabel}</strong>
              {metaParts.map((part, idx) => (
                <span key={idx} className="sp3-meta-sep">· {part}</span>
              ))}
              {task.question_source === "exam" && (
                <span className="sp3-pill warn">{tr("pastYearsBadge")}</span>
              )}
              {task.pinned && <span className="sp3-pill accent">{tr("pinnedBadge")}</span>}
              {task.evidence_source === "self_reported" && (
                <span className="sp3-pill sp3-pill--muted">{tr("selfReportedBadge")}</span>
              )}
              {task.evidence_source === "objective" && (
                <span className="sp3-pill ok">{tr("objectiveBadge")}</span>
              )}
            </div>
          </div>

          {!done && (
            <div className="sp3-task-end">
              {hasStart && (
                <Link className="btn btn-primary compact sp3-task-cta" to={task.start_url}>
                  {task.status === "in_progress" ? tr("continueActivity") : tr("startActivity")}
                </Link>
              )}
              <details className="sp3-task-more sp3-menu">
                <summary aria-label={tr("taskActionsLabel")} title={tr("taskActionsLabel")}>
                  <span className="sp3-dots" aria-hidden="true">⋯</span>
                </summary>
                <div className="sp3-task-more-body sp3-menu-panel">
                  <button
                    type="button"
                    className="sp3-menu-item"
                    disabled={Boolean(busyKey)}
                    onClick={(e) => { closeMenu(e); openProgressModal(task); }}
                  >
                    {tr("recordProgress")}
                  </button>
                  <button
                    type="button"
                    className="sp3-menu-item"
                    disabled={Boolean(busyKey)}
                    onClick={(e) => {
                      closeMenu(e);
                      void runAction(`manual-${task.id}`, () => studyPlanV3Api.completeManualTask(task.id));
                    }}
                  >
                    {tr("markDoneManual")}
                  </button>
                  <button
                    type="button"
                    className="sp3-menu-item"
                    disabled={Boolean(busyKey)}
                    onClick={(e) => {
                      closeMenu(e);
                      void runAction(`pin-${task.id}`, () =>
                        studyPlanV3Api.updateTask(task.id, {
                          expected_revision: task.revision,
                          pinned: !task.pinned
                        })
                      );
                    }}
                  >
                    {task.pinned ? tr("unpinTask") : tr("pinTask")}
                  </button>
                  <button
                    type="button"
                    className="sp3-menu-item"
                    disabled={Boolean(busyKey)}
                    onClick={(e) => { closeMenu(e); openDeferModal(task); }}
                  >
                    {tr("deferTask")}
                  </button>
                  <button
                    type="button"
                    className="sp3-menu-item"
                    disabled={Boolean(busyKey)}
                    onClick={(e) => {
                      closeMenu(e);
                      void runAction(`replace-${task.id}`, () => studyPlanV3Api.replaceTask(task.id));
                    }}
                  >
                    {tr("replaceTask")}
                  </button>
                  <button
                    type="button"
                    className="sp3-menu-item sp3-menu-item--danger"
                    disabled={Boolean(busyKey)}
                    onClick={(e) => { closeMenu(e); setDismissTarget(task); }}
                  >
                    {tr("dismissTask")}
                  </button>
                </div>
              </details>
            </div>
          )}
        </div>
      </article>
    );
  }

  const plans = Array.isArray(todayData?.plans) ? todayData.plans : [];
  const todayTasks = Array.isArray(todayData?.today_tasks) ? todayData.today_tasks : [];
  const summary = todayData?.summary || {};
  const rollout = todayData?.rollout || {};
  const emptyWorkspace = plans.length === 0 && todayTasks.length === 0;
  const dayTotal = Number(summary.total_tasks) || 0;
  const dayCompleted = Number(summary.completed_tasks) || 0;
  const dayPercent = dayTotal > 0 ? Math.min(100, Math.max(0, Math.round(dayCompleted / dayTotal * 100))) : 0;
  const todayIso = todayData?.today || initialToday?.today || new Date().toISOString().slice(0, 10);
  const weekDates = Array.from({ length: 7 }, (_, i) => shiftIsoDate(todayIso, i));
  const filteredTasks = todayTasks.filter((task) => taskFilter === "all" || (taskFilter === "done" ? task.status === "completed" : task.status !== "completed"));

  useEffect(() => {
    const closeOpenMenus = (event) => {
      if (event.type === "keydown" && event.key !== "Escape") return;
      document.querySelectorAll("details.sp3-menu[open]").forEach((node) => {
        if (event.type === "pointerdown" && node.contains(event.target)) return;
        node.removeAttribute("open");
      });
    };
    document.addEventListener("pointerdown", closeOpenMenus);
    document.addEventListener("keydown", closeOpenMenus);
    return () => {
      document.removeEventListener("pointerdown", closeOpenMenus);
      document.removeEventListener("keydown", closeOpenMenus);
    };
  }, []);

  return (
    <Page title={tr("title")} headingHandled>
      <div className="sp3-shell">
        <header className="sp3-header">
          <div className="sp3-header-title">
            <div className="sp3-header-title-row">
              <h1>{tr("workspaceTitle")}</h1>

            </div>
            {rollout.shadow_mode && <span className="sp3-pill warn">{tr("shadowBadge")}</span>}
          </div>
          <div className="sp3-header-actions">
              <button type="button" className="sp3-starmo-trigger"
                aria-label={tr("assistantBtn")} aria-haspopup="dialog" aria-expanded={assistantOpen}
                onClick={() => setAssistantOpen(true)}>
                <img src={starmoAvatar} alt="" loading="lazy" decoding="async" />
                <span>{tr("assistantBtn")}</span>
              </button>
            <button type="button" className="btn btn-primary" onClick={() => setWizardOpen(true)}>
              + {tr("newPlanBtn")}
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
              {Number(summary.schedule_health?.unscheduled_required_minutes) > 0 && (
                <p className="sp3-reason">
                  {locale === "ar" ? "مهام أساسية لم تُجدول بعد:" : "Required work not yet scheduled:"}
                  {" "}{new Intl.NumberFormat(locale).format(summary.schedule_health.unscheduled_required_minutes)}
                  {" "}{locale === "ar" ? "دقيقة" : "min"}
                </p>
              )}
            </div>
            <button type="button" className="btn btn-soft compact" onClick={() => selectTab("settings")}>
              {tr("rescueAdjustBtn")}
            </button>
          </div>
        )}

        {examNotice === "plan.examAccessError" && (
          <div className="sp3-banner sp3-banner--warn" role="alert" data-testid="sp3-exam-error-banner">
            <span>
              {locale === "ar"
                ? "تعذّر تحميل جدول الامتحانات الرسمية الآن. يمكنك إعادة المحاولة أو إنشاء خطة بتاريخ مخصّص."
                : "Could not load published exam dates right now. You can retry or create a custom-date plan."}
            </span>
            {typeof onRetryExams === "function" && (
              <button
                type="button"
                className="btn btn-soft compact"
                data-testid="sp3-exam-retry-btn"
                onClick={() => onRetryExams()}
              >
                {locale === "ar" ? "إعادة المحاولة" : "Retry"}
              </button>
            )}
          </div>
        )}

        {/* 4 Core Sections */}
        <div ref={tabsRef} className="sp3-tabs" role="tablist" aria-label={tr("title")}>
          {[
            ["today", tr("tabToday")],
            ["plan", tr("tabPlan")],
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
                  const rtl = window.getComputedStyle(event.currentTarget).direction === "rtl";
                const direction = event.key === "ArrowRight" ? (rtl ? -1 : 1) : event.key === "ArrowLeft" ? (rtl ? 1 : -1) : 0;
                if (!direction && event.key !== "Home" && event.key !== "End") return;
                event.preventDefault();
                const index = event.key === "Home" ? 0 : event.key === "End" ? TABS.length - 1 : (TABS.indexOf(key) + direction + TABS.length) % TABS.length;
                selectTab(TABS[index]);
                tabsRef.current?.querySelectorAll('[role="tab"]')[index]?.focus();
              }}
              onClick={() => selectTab(key)}
            >
              <Icon className="sp3-tab-icon" name={{ today: "sun", plan: "calendar", analytics: "analytics", settings: "settings" }[key]} />
              <span>{label}</span>
            </button>
          ))}
        </div>

        {/* TAB 1: TODAY */}
        {activeTab === "today" && (
          <section className="sp3-today sp3-view-enter" aria-label={tr("tabToday")}>
            {emptyWorkspace ? (
              <div className="sp3-welcome">
                <StudyPlanArt variant="calendar" className="sp3-welcome-art" />
                <div className="sp3-welcome-copy">
                  <span className="sp3-eyebrow">{formatIsoDay(todayData?.today || calStart)}</span>
                  <h2>{tr("workspaceWelcome")}</h2>
                  <p>{tr("noPlansBody")}</p>
                </div>
              </div>
            ) : (
              <div className="sp3-day-hero">
                <div className="sp3-day-hero-top">
                  <div className="sp3-day-hero-copy">
                    <span className="sp3-eyebrow">{formatIsoDay(todayData?.today || calStart)}</span>
                    <h2>{tasksLeftLabel(Math.max(0, dayTotal - dayCompleted), tr)}</h2>
                    <p>{tr("tasksCompletedOf", { completed: dayCompleted, total: dayTotal })}</p>
                  </div>
                  <StudyPlanArt variant="calendar" className="sp3-hero-art" />
                </div>
                <div
                  className="sp3-hero-progress"
                  role="progressbar"
                  aria-label={tr("workspaceTodayProgress")}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={dayPercent}
                >
                  <span className="sp3-hero-progress-fill" style={{ width: `${dayPercent}%` }} />
                </div>
              </div>
            )}

            <div className="sp3-kpis sp3-today-kpis">
              <div className="sp3-kpi">
                <small><Icon name="calendar" size={16} />{tr("summaryPlanned")}</small>
                <strong>{summary.planned_minutes ?? 0} {tr("minutesUnit")}</strong>
              </div>
              <div className="sp3-kpi" data-testid="sp3-actual-study-kpi">
                <small><Icon name="clock" size={16} />{tr("summaryActualStudy")}</small>
                <strong>{summary.actual_study_minutes ?? 0} {tr("minutesUnit")}</strong>
              </div>
              {((summary.additional_pages_count ?? 0) > 0 || (summary.additional_study_minutes ?? 0) > 0) ? (
                <div className="sp3-kpi" data-testid="sp3-additional-study-kpi">
                  <small><Icon name="plus" size={16} />{tr("summaryAdditionalStudy")}</small>
                  <strong>
                    {(summary.additional_pages_count ?? 0) > 0
                      ? `+${summary.additional_pages_count} ${tr("pagesUnit")}`
                      : `${summary.additional_study_minutes ?? 0} ${tr("minutesUnit")}`}
                  </strong>
                </div>
              ) : (
                <Link to="/review/daily" className="sp3-kpi sp3-kpi--link">
                  <small><Icon name="list-checks" size={16} />{tr("summaryReviews")}</small>
                  <strong>{todayData?.due_reviews_count ?? 0}</strong>
                </Link>
              )}
            </div>

            {Array.isArray(todayData?.additional_study) && todayData.additional_study.length > 0 && (
              <div className="sp3-card sp3-additional-study" data-testid="sp3-additional-study-card">
                <div className="sp3-section-head">
                  <strong>{tr("additionalStudyHeading")}</strong>
                  <span className="sp3-muted">
                    {summary.additional_pages_count > 0 ? `+${summary.additional_pages_count} ${tr("pagesUnit")} · ` : ""}
                    {summary.additional_study_minutes ?? 0} {tr("minutesUnit")}
                  </span>
                </div>
                <div className="sp3-task-list">
                  {todayData.additional_study.slice(0, 4).map((entry) => (
                    <div key={entry.id} className="sp3-task-row is-done">
                      <div className="sp3-task-main">
                        <strong>{entry.sheet_title || entry.subject_name || entry.activity}</strong>
                        <span className="sp3-muted">
                          {entry.pages_count > 0 ? `${entry.pages_count} ${tr("pagesUnit")} · ` : ""}
                          {entry.minutes} {tr("minutesUnit")}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {!emptyWorkspace && (
              <div className="sp3-week" aria-label={tr("workspaceWeek")}>
                {weekDates.map((date, index) => (
                  <button
                    key={date}
                    type="button"
                    className="sp3-week-day"
                    aria-current={index === 0 ? "date" : undefined}
                    aria-label={formatIsoDay(date)}
                    onClick={() => { setCalStart(date); selectTab("plan"); }}
                  >
                    <small>{formatDate(new Date(date + "T12:00:00Z"), { weekday: "short" })}</small>
                    <strong>{Number(date.slice(-2))}</strong>
                  </button>
                ))}
              </div>
            )}

            {emptyWorkspace ? null : todayTasks.length === 0 ? (
              <div className="sp3-card sp3-empty-card">
                <h2>{tr("noTodayTasksTitle")}</h2>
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
                      <button
                        key={value}
                        type="button"
                        aria-pressed={taskFilter === value}
                        onClick={() => setTaskFilter(value)}
                      >
                        {tr("workspaceFilter_" + value)}
                      </button>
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
                    className="btn btn-soft sp3-pull-next-btn"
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

        {/* TAB 2: PLAN & CALENDAR */}
        {activeTab === "plan" && (
          <section className="sp3-plan-tab sp3-view-enter" aria-label={tr("tabPlan")}>
            <div className="sp3-card sp3-plans-card">
              <div className="sp3-section-bar">
                <h2>{tr("settingsPlansTitle")}</h2>
              </div>
              {plans.length === 0 ? (
                <p className="sp3-reason">{tr("noPlansBody")}</p>
              ) : (
                <div className="sp3-plan-list">
                  {plans.map((p) => (
                    <div key={p.id} className="sp3-plan-item">
                      <StudyPlanArt variant="calendar" className="sp3-plan-art" />
                      <div className="sp3-plan-info">
                        <h3 className="sp3-task-title" dir="auto">{p.title}</h3>
                        <div className="sp3-meta-row">
                          <span className={`sp3-pill ${p.status === "rescue_active" ? "warn" : p.status === "paused" ? "" : "ok"}`}>
                            {tr(`planStatus_${p.status}`)}
                          </span>
                          <span>{formatIsoDay(p.target_date)}</span>
                        </div>
                      </div>
                      <details className="sp3-plan-more sp3-menu">
                        <summary aria-label={tr("planActionsLabel")} title={tr("planActionsLabel")}>
                          <span className="sp3-dots" aria-hidden="true">⋯</span>
                        </summary>
                        <div className="sp3-menu-panel">
                          <button
                            type="button"
                            className="sp3-menu-item"
                            disabled={Boolean(busyKey)}
                            onClick={(e) => {
                              closeMenu(e);
                              setOutsidePlan({
                                plan: p,
                                selected: (p.exclusions || []).filter((item) => item.reason === "studied_externally").map((item) => item.sheet_id)
                              });
                            }}
                          >
                            {tr("wizardExternalExclude")}
                          </button>
                          {p.status === "paused" ? (
                            <button
                              type="button"
                              className="sp3-menu-item"
                              disabled={Boolean(busyKey)}
                              onClick={(e) => {
                                closeMenu(e);
                                void runAction(`resume-${p.id}`, () => studyPlanV3Api.resumePlan(p.id), { reloadPlan: true });
                              }}
                            >
                              {tr("resumePlan")}
                            </button>
                          ) : p.status !== "completed" && p.status !== "archived" ? (
                            <button
                              type="button"
                              className="sp3-menu-item"
                              disabled={Boolean(busyKey)}
                              onClick={(e) => {
                                closeMenu(e);
                                void runAction(`pause-${p.id}`, () => studyPlanV3Api.pausePlan(p.id), { reloadPlan: true });
                              }}
                            >
                              {tr("pausePlan")}
                            </button>
                          ) : null}
                          <button
                            type="button"
                            className="sp3-menu-item sp3-menu-item--danger"
                            disabled={Boolean(busyKey) || Boolean(todayData?.offline)}
                            onClick={(e) => { closeMenu(e); setDeletePlanTarget(p); }}
                          >
                            {tr("deletePlan")}
                          </button>
                        </div>
                      </details>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="sp3-card sp3-schedule-card">
              <div className="sp3-section-bar">
                <h2>{tr("calendarWindow")}</h2>
                <div className="sp3-schedule-nav">
                  <button
                    type="button"
                    className="btn btn-soft compact"
                    onClick={() => { calendarRequest.current?.abort(); calendarFresh.current.at = 0; setCalData(null); setCalStart((d) => shiftIsoDate(d, -14)); }}
                  >
                    {tr("prevWindow")}
                  </button>
                  <button
                    type="button"
                    className="btn btn-soft compact"
                    onClick={() => { calendarRequest.current?.abort(); calendarFresh.current.at = 0; setCalData(null); setCalStart((d) => shiftIsoDate(d, 14)); }}
                  >
                    {tr("nextWindow")}
                  </button>
                </div>
              </div>
              {calLoading && (!calData || calendarFresh.current.key !== calStart) ? (
                <LoadingPanel variant="list" />
              ) : (calData?.days || []).length === 0 ? (
                <p className="sp3-reason">{tr("noCalendarItems")}</p>
              ) : (
                <div className="sp3-calendar-grid">
                  {(calData?.days || []).map((day) => (
                    <div key={day.date} className="sp3-day-col">
                      <strong className="sp3-day-col-date">{formatIsoDay(day.date)}</strong>
                      <div className="sp3-day-col-items">
                        {(day.items || []).map((item) => renderTaskCard(item, { compact: true }))}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="sp3-card sp3-recovery-card">
              <button
                type="button"
                className="btn btn-soft compact"
                aria-expanded={recoveryOpen}
                aria-controls="sp3-task-recovery"
                onClick={() => {
                  if (recoveryOpen) poolRequest.current?.abort();
                  else poolFresh.current.at = 0;
                  setRecoveryOpen(!recoveryOpen);
                }}
              >
                {tr("recoverTasksTitle")}
              </button>
              {recoveryOpen && (
                <div id="sp3-task-recovery" className="sp3-task-list" style={{ marginTop: 12 }}>
                  <div className="sp3-field">
                    <label htmlFor="sp3-recovery-state">{tr("poolFilterState")}</label>
                    <select
                      id="sp3-recovery-state"
                      value={poolState}
                      onChange={(e) => {
                        poolRequest.current?.abort();
                        poolFresh.current.at = 0;
                        setPoolData({ total: 0, results: [], offset: 0, limit: 25 });
                        setPoolState(e.target.value);
                      }}
                    >
                      <option value="dismissed">{tr("state_dismissed")}</option>
                      <option value="deferred">{tr("state_deferred")}</option>
                    </select>
                  </div>
                  {poolLoading && poolData.results.length === 0 ? <LoadingPanel variant="list" /> :
                    poolData.results.length === 0 ? <p className="sp3-reason">{tr("recoverTasksEmpty")}</p> :
                    poolData.results.map((item) => (
                      <article key={item.id} className="sp3-task">
                        <div className="sp3-task-head">
                          <h3 className="sp3-task-title" dir="auto">{item.title}</h3>
                          <button
                            type="button"
                            className="btn btn-primary compact"
                            disabled={Boolean(busyKey) || Boolean(todayData?.offline)}
                            onClick={() => runAction(`restore-${item.id}`, () => studyPlanV3Api.restoreTask(item.id), { reloadPool: true })}
                          >
                            {tr("restoreTask")}
                          </button>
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
                      {tr("poolLoadMore")}
                    </button>
                  )}
                </div>
              )}
            </div>
          </section>
        )}

        {/* TAB 3: ANALYTICS (lazy-loaded) */}
        {activeTab === "analytics" && (
          <Suspense fallback={<LoadingPanel variant="list" />}>
            <AnalyticsPanel />
          </Suspense>
        )}

        {/* TAB 4: SETTINGS */}
        {activeTab === "settings" && (
          <StudyPlanSettings
            locale={locale}
            tr={tr}
            draft={availDraft}
            setDraft={setAvailDraft}
            busyKey={busyKey}
            onSave={handleSaveAvailability}
            onReset={() => runAction("reset-profile", async () => {
              await studyPlanV3Api.resetLearningProfile();
              setBanner({ tone: "success", text: tr("settingsResetDone") });
            })}
          />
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

        {outsidePlan && (
          <CatalogPlanMaterials user={user} onClose={() => setOutsidePlan(null)}>
          {(authorizedMaterials) => (
          <div className="sp3-overlay">
            <form className="sp3-modal" role="dialog" aria-modal="true" aria-labelledby="sp3-outside-heading" onSubmit={saveOutsideStudy}>
              <h2 id="sp3-outside-heading">{tr("wizardExternalExclude")}</h2>
              <OutsideStudyFields materials={authorizedMaterials.filter((material) =>
                outsidePlan.plan.scopes?.some((scope) => scope.catalog_subject_id === material.id))}
                selected={outsidePlan.selected} onChange={(selected) => setOutsidePlan((current) => ({ ...current, selected }))} tr={tr} />
              <div className="sp3-task-actions">
                <button type="button" className="btn btn-soft" disabled={Boolean(busyKey)} onClick={() => setOutsidePlan(null)}>{tr("cancelBtn")}</button>
                <button type="submit" className="btn btn-primary" disabled={Boolean(busyKey)}>{tr("settingsSaveBtn")}</button>
              </div>
            </form>
          </div>
          )}
          </CatalogPlanMaterials>
        )}

        {/* Lazy-loaded Plan Creation Wizard */}
        {wizardOpen && (
          <Suspense fallback={<LoadingPanel variant="list" />}>
            <CatalogPlanMaterials user={user} onClose={() => setWizardOpen(false)}>
            {(authorizedMaterials) => (
            <PlanWizardModal
              materials={authorizedMaterials}
              examPeriods={examPeriods}
              availability={todayData?.availability}
              canSelectSubjects={canSelectSubjects}
              onClose={() => setWizardOpen(false)}
              onCreated={(plan) => {
                setWizardOpen(false);
                calendarFresh.current.at = 0;
                poolFresh.current.at = 0;
                const status = plan?.generation?.status;
                if (status === "no_work" || status === "awaiting_capacity") {
                  setBanner({ tone: "warning", text: tr(status === "no_work"
                    ? "wizardNoWork"
                    : "wizardAwaitingCapacity") });
                }
                void refreshToday().then((fresh) => {
                  if (fresh?.availability) setAvailDraft(availabilityDraft(fresh.availability));
                });
                if (activeTab === "plan") void loadCalendar();
                if (activeTab === "plan" && recoveryOpen) void loadPool(0, false);
              }}
            />
            )}
            </CatalogPlanMaterials>
          </Suspense>
        )}

        {/* Lazy-loaded Assistant Drawer */}
        {assistantOpen && (
          <Suspense fallback={null}>
            <AssistantDrawer
              key={user?.id}
              assistantEnabled={rollout.assistant_enabled !== false}
              onClose={() => setAssistantOpen(false)}
              onPlanMutated={() => {
                calendarFresh.current.at = 0;
                poolFresh.current.at = 0;
                void refreshToday();
                if (activeTab === "plan") void loadCalendar();
                if (activeTab === "plan" && recoveryOpen) void loadPool(0, false);
              }}
            />
          </Suspense>
        )}
      </div>
    </Page>
  );
}
