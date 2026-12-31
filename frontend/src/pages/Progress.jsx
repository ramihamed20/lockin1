import "../styles/route-community.css";
import { useState } from "react";
import { Link } from "react-router-dom";
import { ContextualIntelligenceStrip } from "../components/intelligence/ContextualIntelligenceStrip.jsx";
import { motivationApi } from "../api/motivation.js";
import { Icon } from "../lib/icons.jsx";
import { useAsyncData } from "../hooks/useAsyncData.js";
import { ErrorPanel, LoadingPanel, Page, Tab, TabList } from "../components/ui/index.jsx";
import { PaginationControls } from "../components/learning/PaginationControls.jsx";
import { ProgressHeroArt } from "../components/learning/ProgressArt.jsx";
import { formatDate, formatDateTime, formatNumber } from "../lib/i18n.js";
import { useI18n } from "../components/I18nProvider.jsx";

import { activityCalendar } from "../lib/progressCalendar.js";
import "./progress-overview.css";

function dateLabel(value, t) {
  if (!value) return t("progress.awardNone");
  const formatted = formatDateTime(value, { dateStyle: undefined, timeStyle: undefined, month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
  return formatted === "—" ? t("progress.awardRecorded") : formatted;
}

function ProgressCalendarGrid({ activity, today, selectedDay, onSelect }) {
  const { t } = useI18n();
  const days = activity.cells.flatMap((week) => week.days);
  const activeIndex = Math.max(0, days.findIndex((day) => day.key === selectedDay?.key));

  function select(index) {
    const bounded = Math.min(Math.max(0, index), days.length - 1);
    onSelect(days[bounded].key);
  }

  function handleKeyDown(event) {
    const rtl = document.documentElement.dir === "rtl";
    const horizontal = event.key === "ArrowRight" ? (rtl ? -1 : 1) : event.key === "ArrowLeft" ? (rtl ? 1 : -1) : 0;
    const vertical = event.key === "ArrowDown" ? 7 : event.key === "ArrowUp" ? -7 : 0;
    const next = event.key === "Home" ? 0 : event.key === "End" ? days.length - 1 : activeIndex + horizontal + vertical;
    if (!horizontal && !vertical && !["Home", "End", "Enter", " "].includes(event.key)) return;
    event.preventDefault();
    select(["Enter", " "].includes(event.key) ? activeIndex : next);
  }

  function handleClick(event) {
    const cell = event.target.closest?.("[data-calendar-index]");
    if (cell) select(Number(cell.dataset.calendarIndex));
  }

  let index = 0;
  return (
    <div
      className="progress-calendar-table"
      role="grid"
      tabIndex={0}
      aria-label={t("progress.calendarLabel")}
      aria-activedescendant={days[activeIndex] ? `progress-day-${days[activeIndex].key}` : undefined}
      onKeyDown={handleKeyDown}
      onClick={handleClick}
    >
      <div className="progress-calendar-weekdays" aria-hidden="true"><i />{activity.cells[0].days.map(({ key, day }) => (
        <span key={key} title={day}>{formatDate(key, { weekday: "narrow", timeZone: "UTC" })}</span>
      ))}</div>
      {activity.cells.map((week) => <div className="progress-calendar-week" role="row" key={week.label}><small role="rowheader">{week.label}</small>{week.days.map((cell) => {
        const cellIndex = index++;
        const stateLabel = t(cell.state === "active" || cell.state === "qualified" ? "progress.stateActivity" : cell.state === "future" ? "progress.stateFuture" : "progress.stateNone");
        return (
          <span
            id={`progress-day-${cell.key}`}
            role="gridcell"
            data-calendar-index={cellIndex}
            className={`progress-calendar-cell progress-calendar-cell--${cell.state}`}
            key={cell.key}
            aria-label={t("progress.cellLabel", { day: cell.day, date: cell.key, state: stateLabel })}
            aria-current={cell.key === today ? "date" : undefined}
            aria-selected={activeIndex === cellIndex}
          >
            <span aria-hidden="true">{formatDate(cell.key, { day: "numeric", timeZone: "UTC" })}</span>
            <i aria-hidden="true" />
          </span>
        );
      })}</div>)}
    </div>
  );
}

function ledgerIcon(category) {
  if (category === "focus") return "target";
  if (category === "assessment") return "award";
  if (category === "learning") return "book-open";
  return "award";
}

export default function Progress({ user = null }) {
  const { t } = useI18n();
  const [page, setPage] = useState(1);
  const [range, setRange] = useState("week");
  const [selectedDate, setSelectedDate] = useState(null);
  const [progressSection, setProgressSection] = useState("summary");
  const xpState = useAsyncData(signal => motivationApi.xpSummary({ signal }), [user?.id], { cacheKey: "progress:xp" });
  const streakState = useAsyncData(signal => motivationApi.streakSummary({ signal }), [user?.id], { cacheKey: "progress:streak" });
  const zone = streakState.data?.calendar?.timezone || "UTC";
  const ledgerState = useAsyncData(signal => streakState.loading ? Promise.resolve(null) : motivationApi.xpLedger({ page, pageSize: 5, period: range, timezone: zone, signal }), [user?.id, page, range, zone, streakState.loading], { cacheKey: streakState.loading ? "" : `progress:ledger:${page}:${range}:${zone}` });
  const xp = xpState.data;
  const streak = streakState.data;
  const ledger = ledgerState.loading ? null : ledgerState.data;
  const levelProgress = xp?.level_target > 0 ? Math.min(100, Math.round(xp.level_progress * 100 / xp.level_target)) : 0;
  const currentDays = streak?.current_days ?? 0;
  const longestDays = streak?.longest_days ?? 0;
  const activity = activityCalendar(streak?.calendar, streak?.last_qualified_on, t, formatDate);
  const today = streak?.calendar?.today;
  const calendarDays = activity?.cells.flatMap((week) => week.days) ?? [];
  const selectedDay = calendarDays.find((day) => day.key === selectedDate)
    ?? calendarDays.find((day) => day.key === today);
  const ledgerPreview = ledger?.results || [];
  const consistencyRate = activity?.consistencyRate ?? 0;
  const policyTitle = !streak?.policy?.title || streak.policy.title === "Meaningful learning days"
    ? t(streak?.policy?.title ? "progress.meaningfulDays" : "progress.learningDays")
    : streak.policy.title;

  return (
    <Page width="reading" title={t("progress.title")} showHeading={false} headingHandled>
      <div className="progress-v2">
        <h1 className="visually-hidden">{t("progress.title")}</h1>

        <TabList className="progress-mobile-nav" label={t("progress.sections")} value={progressSection} onChange={setProgressSection}>
          {[["summary", "progress.summary"], ["history", "progress.history"], ["calendar", "progress.calendar"]].map(([id, labelKey]) => (
            <Tab key={id} value={id}>{t(labelKey)}</Tab>
          ))}
        </TabList>

        {xpState.loading && <LoadingPanel variant="progress" routePending={streakState.loading} />}
        {xpState.error && <ErrorPanel message={xpState.errorDetails || xpState.error} onRetry={xpState.reload} />}

        <div className={`progress-summary-stack progress-mobile-section ${progressSection === "summary" ? "is-active" : ""}`}>
          {xp && (
            <section className="progress-level-hero-v2" aria-label={t("progress.levelLabel", { level: xp.level ?? 1 })}>
              <div className="progress-level-copy-v2">
                <p className="progress-hero-kicker">{t("progress.yourStudyProgress")}</p>
                <h2 dir="auto">{t("progress.levelLabel", { level: formatNumber(xp.level ?? 1) })}</h2>
                <p className="progress-hero-rank" dir="auto">{xp.rank_title || t("progress.rankExplorer")}</p>
                <div
                  className="progress-level-bar-v2"
                  role="progressbar"
                  aria-label={t("progress.xpProgress")}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={levelProgress}
                >
                  <i style={{ width: `${levelProgress}%` }} />
                </div>
                <small dir="auto">
                  {t("progress.xpToNext", {
                    current: formatNumber(xp.level_progress || 0),
                    target: formatNumber(xp.level_target || 0),
                    next: formatNumber(Number(xp.level ?? 1) + 1)
                  })}
                </small>
              </div>
              <div className="progress-hero-art-wrap" aria-hidden="true">
                <ProgressHeroArt variant="trophy" className="progress-hero-trophy" />
              </div>
            </section>
          )}

          {(xp || streak) && (
            <section className="progress-stat-grid-v2" aria-label={t("progress.summary")}>
              {xp && (
                <article className="progress-stat-card-v2 progress-stat-card-v2--xp">
                  <div className="progress-stat-card-v2__head">
                    <span className="progress-stat-card-v2__label">{t("progress.totalXp")}</span>
                    <span className="progress-stat-card-v2__icon progress-stat-card-v2__icon--xp" aria-hidden="true">
                      <Icon name="award" size={20} />
                    </span>
                  </div>
                  <strong className="progress-stat-card-v2__value" dir="auto">
                    {formatNumber(xp.total_points || 0)} <em>{t("progress.xp")}</em>
                  </strong>
                  <p className="progress-stat-card-v2__meta" dir="auto">
                    {t("progress.fromAwards", { count: formatNumber(xp.transaction_count ?? 0) })}
                  </p>
                </article>
              )}
              {streak && (
                <article className="progress-stat-card-v2 progress-stat-card-v2--streak">
                  <div className="progress-stat-card-v2__head">
                    <span className="progress-stat-card-v2__label">{t("progress.currentStreak")}</span>
                    <span className="progress-stat-card-v2__icon progress-stat-card-v2__icon--streak" aria-hidden="true">
                      <Icon name="flame" size={20} />
                    </span>
                  </div>
                  <strong className="progress-stat-card-v2__value" dir="auto">
                    {formatNumber(currentDays)} <em>{t("progress.dayCount", { count: currentDays })}</em>
                  </strong>
                  <p className="progress-stat-card-v2__meta" dir="auto">
                    {t("progress.personalBest", { count: longestDays })}
                  </p>
                </article>
              )}
            </section>
          )}

          {streak && (
            <div className="progress-policy-strip" role="note">
              <span className="progress-policy-strip__icon" aria-hidden="true">
                <Icon name="calendar" size={18} />
              </span>
              <strong dir="auto">{policyTitle}</strong>
              <span className="progress-policy-strip__meta" dir="auto">
                {t("progress.graceDays", { count: streak?.policy?.grace_days ?? 0 })}
              </span>
            </div>
          )}

          <Link to="/memory" className="progress-memory-card" data-testid="progress-memory-link">
            <span className="progress-memory-card__art" aria-hidden="true">
              <ProgressHeroArt variant="memory" />
            </span>
            <span className="progress-memory-card__copy">
              <strong>{t("progress.memoryCardTitle")}</strong>
              <small>{t("progress.memoryCardSubtitle")}</small>
            </span>
            <Icon name="chevron-right" size={19} className="progress-memory-card__arrow" aria-hidden="true" />
          </Link>

          <ContextualIntelligenceStrip surface="progress" limit={1} compact />
        </div>

        <section className="progress-detail-grid progress-detail-grid-v2">
          <article className={`progress-ledger-panel progress-mobile-section ${progressSection === "history" ? "is-active" : ""}`}>
            <header>
              <h2>{t("progress.awardHistory")}</h2>
              <label className="progress-range-control">
                <Icon name="calendar" size={16} />
                <select value={range} onChange={(event) => { setRange(event.target.value); setPage(1); }} aria-label={t("progress.period")}>
                  <option value="week">{t("progress.weekThis")}</option>
                  <option value="month">{t("progress.rangeMonth")}</option>
                  <option value="all">{t("progress.rangeAll")}</option>
                </select>
              </label>
            </header>
            {ledgerState.loading && <LoadingPanel variant="list" />}
            {ledgerState.error && <ErrorPanel message={ledgerState.errorDetails || ledgerState.error} onRetry={ledgerState.reload} />}
            {ledger && (
              <div className="progress-ledger-list">
                {ledgerPreview.length ? ledgerPreview.map((entry) => (
                  <article className="progress-ledger-row" key={entry.id}>
                    <span className={"progress-ledger-icon progress-ledger-icon--" + (entry.category || "default")} aria-hidden="true">
                      <Icon name={ledgerIcon(entry.category)} size={18} />
                    </span>
                    <div>
                      <strong dir="auto">{/^(Easy|Medium|Hard) question answered$/.test(entry.reason) ? t("review.correctAnswer") : entry.reason || t("progress.xpAward")}</strong>
                      <small dir="auto">{dateLabel(entry.occurred_at, t)}</small>
                    </div>
                    <b><bdi dir="ltr">{Number(entry.points || 0) >= 0 ? "+" : ""}{formatNumber(entry.points ?? 0)}</bdi> {t("progress.xp")}</b>
                  </article>
                )) : <p className="progress-empty-ledger">{t("progress.noAwards")}</p>}
              </div>
            )}
            <PaginationControls page={page} pageData={ledger} onPageChange={setPage} label={t("progress.ledgerPages")} />
          </article>

          <article className={`progress-calendar-panel progress-mobile-section ${progressSection === "calendar" ? "is-active" : ""}`}>
            <header>
              <h2>{t("progress.meaningfulDays")}</h2>
              {activity && (
                <span className="progress-calendar-period" dir="auto">
                  {formatDate(streak.calendar.start, { month: "short", day: "numeric", timeZone: "UTC" })}
                  {" – "}
                  {formatDate(today, { month: "short", day: "numeric", timeZone: "UTC" })}
                </span>
              )}
            </header>
            {streakState.loading && <LoadingPanel variant="list" />}
            {streakState.error && <ErrorPanel message={streakState.errorDetails || streakState.error} onRetry={streakState.reload} />}
            {streak && !activity && <p role="status">{t("progress.calendarUnavailable")}</p>}
            {activity && (
              <>
                <ProgressCalendarGrid activity={activity} today={today} selectedDay={selectedDay} onSelect={setSelectedDate} />
                {selectedDay && (
                  <p className="activity-cell-detail" role="status">
                    <strong dir="auto">
                      {selectedDay.key === today && `${t("studyPlan.today")} · `}
                      {formatDate(selectedDay.key, { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" })}
                    </strong>
                    <span>{t(selectedDay.state === "active" || selectedDay.state === "qualified" ? "progress.dayActivity" : selectedDay.state === "future" ? "progress.dayFuture" : "progress.dayNone")}</span>
                  </p>
                )}
                <div className="progress-calendar-legend">
                  <span><i className="active" /> {t("progress.legendActivity")}</span>
                  <span><i className="qualified" /> {t("progress.legendQualified")}</span>
                  <span><i className="empty" /> {t("progress.legendNone")}</span>
                </div>
                <div className="progress-calendar-metrics">
                  <div>
                    <strong>{formatNumber(activity.activeDays)}</strong>
                    <span>{t("progress.activeDays")}</span>
                  </div>
                  <div>
                    <strong>{formatNumber(streak?.policy?.grace_days ?? 0)}</strong>
                    <span>{t("progress.graceAllowance")}</span>
                  </div>
                  <div>
                    <strong>{formatNumber(consistencyRate)}%</strong>
                    <span>{t("progress.consistencyRate")}</span>
                  </div>
                </div>
              </>
            )}
          </article>
        </section>
      </div>
    </Page>
  );
}
