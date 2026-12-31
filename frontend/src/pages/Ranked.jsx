import "./ranked.css";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { motivationApi } from "../api/motivation.js";
import { Icon } from "../lib/icons.jsx";
import { prefersReducedMotion } from "../lib/motion.js";
import { useAsyncData } from "../hooks/useAsyncData.js";
import { RankedMedalArt, RankedTrophyArt } from "../components/ranked/RankedArt.jsx";
import { EmptyState, ErrorPanel, LoadingPanel, Page, RadioGroup, RadioOption, Switch, Tab, TabList } from "../components/ui/index.jsx";
import { formatDateTime, formatNumber } from "../lib/i18n.js";
import { useI18n } from "../components/I18nProvider.jsx";

const PERIODS = ["weekly", "monthly", "all_time"];
const DISPLAY_MODES = [["full_name", "fullName"], ["initials", "initials"], ["anonymous", "anonymous"]];

function reveal(element) {
  if (!element) return;
  element.scrollIntoView({ block: "center", behavior: prefersReducedMotion() ? "instant" : "smooth" });
  element.focus({ preventScroll: true });
}

export default function Ranked() {
  const { locale, t } = useI18n();
  const isAr = locale === "ar";
  const [period, setPeriod] = useState("weekly");
  const ranking = useAsyncData(signal => motivationApi.liveRanking(period, { signal }), [period], { cacheKey: `ranking:live:${period}` });
  const profile = useAsyncData(signal => motivationApi.rankingProfile({ signal }), [], { cacheKey: "ranking:profile", freshMs: 0, maxAge: 15_000 });
  const [draft, setDraft] = useState(null);
  const draftEdited = useRef(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [saved, setSaved] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState("privacy");
  const ownRowRef = useRef(null);

  useEffect(() => {
    if (profile.data && !draftEdited.current) setDraft(profile.data);
  }, [profile.data]);

  useEffect(() => {
    if (!settingsOpen) return;
    const onKeyDown = (event) => {
      if (event.key === "Escape" && !saving) setSettingsOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [settingsOpen, saving]);

  async function saveProfile(event) {
    event.preventDefault();
    if (!draft || saving) return;
    setSaving(true);
    setSaved(false);
    setSaveError("");
    try {
      const updated = await motivationApi.updateRankingProfile({
        included: draft.included === true,
        displayMode: draft.display_mode
      });
      draftEdited.current = false;
      setDraft(updated);
      setSaved(true);
      profile.reload();
      ranking.reload();
    } catch (error) {
      setSaveError(error.message || t("ranked.saveError"));
    } finally {
      setSaving(false);
    }
  }

  function changeDraft(change) {
    draftEdited.current = true;
    setSaved(false);
    setSaveError("");
    setDraft((current) => ({ ...current, ...change }));
  }

  function openSettings(initialTab = "privacy") {
    setSettingsTab(initialTab);
    setSettingsOpen(true);
  }

  const data = ranking.data;
  const own = data?.own_entry;
  const entries = Array.isArray(data?.entries) ? data.entries : [];
  const excluded = profile.data?.included === false;

  const podiumEntries = entries.filter((entry) => entry.position >= 1 && entry.position <= 3).slice(0, 3);
  const podiumKeys = new Set(podiumEntries.map((entry) => entry.entry_key));
  const listEntries = entries.filter((entry) => !podiumKeys.has(entry.entry_key));

  return (
    <Page title={t("rankMode.title")} headingHandled>
      <div className="rank-mode rank-v2">
        <header className="rank-mode-heading">
          <div className="rank-heading-copy">
            <h1>{t("rankMode.title")}</h1>
            {data?.cohort_name && <p dir="auto">{data.cohort_name}</p>}
          </div>
          <button
            type="button"
            className="rank-v2-btn rank-v2-btn-surface rank-v2-settings-btn"
            aria-label={t("ranked.privacy")}
            onClick={() => openSettings("privacy")}
            data-testid="ranked-settings-btn"
          >
            <Icon name="settings" size={17} />
            <span>{isAr ? "الإعدادات" : "Settings"}</span>
          </button>
        </header>

        <div className="rank-mode-toolbar">
          <TabList className="rank-mode-periods" value={period} onChange={setPeriod} label={t("rankMode.period")}>
            {PERIODS.map((value) => (
              <Tab key={value} value={value}>{t(`rankMode.${value}`)}</Tab>
            ))}
          </TabList>
          <button
            type="button"
            className="rank-v2-btn rank-v2-btn-surface rank-v2-refresh-btn"
            aria-label={t("rankMode.refresh")}
            onClick={ranking.reload}
            disabled={ranking.loading || ranking.refreshing}
            aria-busy={ranking.refreshing}
          >
            <Icon name="rotate-forward" size={17} />
          </button>
        </div>

        {ranking.loading ? (
          <RankSkeleton />
        ) : ranking.error ? (
          <ErrorPanel message={ranking.errorDetails || ranking.error} onRetry={ranking.reload} />
        ) : data && (
          <div className="rank-mode-content" aria-busy={ranking.refreshing}>
            {!data.cohort_required && (
              <StandingSummary
                data={data}
                excluded={excluded}
                onPrivacy={() => openSettings("privacy")}
              />
            )}

            {data.cohort_required ? (
              <section className="rank-mode-unassigned">
                <EmptyState title={t("rankMode.chooseCohort")} text={t("rankMode.chooseCohortBody")} />
                <Link className="rank-v2-btn rank-v2-btn-primary" to="/profile">{t("rankMode.editProfile")}</Link>
              </section>
            ) : (
              <section className="rank-mode-board" aria-labelledby="rank-mode-board-title">
                <header className="rank-board-header">
                  <h2 id="rank-mode-board-title">{t("rankMode.boardTitle")}</h2>
                  {own && (
                    <button
                      type="button"
                      className="rank-v2-btn rank-v2-btn-soft rank-find-me-btn"
                      onClick={() => reveal(ownRowRef.current)}
                    >
                      <Icon name="target" size={15} />
                      <span>{t("rankMode.findMe")}</span>
                    </button>
                  )}
                </header>

                {entries.length ? (
                  <>
                    {/* Top 3 Podium Showcase with 3D Medals */}
                    {podiumEntries.length > 0 && (
                      <ol
                        className={`rank-podium-grid rank-podium-grid--count-${podiumEntries.length}`}
                        data-testid="ranked-podium"
                        aria-label={isAr ? "المراكز الثلاثة الأولى" : "Top 3"}
                      >
                        {podiumEntries.map((entry) => (
                          <PodiumCard key={entry.entry_key} entry={entry} ownRef={ownRowRef} />
                        ))}
                      </ol>
                    )}

                    {/* Remaining Ranks List */}
                    {listEntries.length > 0 && (
                      <div className="rank-list-section">
                        <div className="rank-mode-column-labels" aria-hidden="true">
                          <span>{t("rankMode.rankLabel")}</span>
                          <span>XP</span>
                        </div>
                        <ol className="rank-mode-list" data-testid="ranked-list">
                          {listEntries.map((entry) => (
                            <RankRow key={entry.entry_key} entry={entry} ownRef={ownRowRef} />
                          ))}
                        </ol>
                      </div>
                    )}
                  </>
                ) : (
                  <EmptyState title={t("rankMode.empty")} text={t("rankMode.emptyBody")} />
                )}

                {own && !entries.some((entry) => entry.is_me) && (
                  <div className="rank-mode-own">
                    <p>{t("rankMode.yourPosition")}</p>
                    <ol className="rank-mode-list">
                      <RankRow entry={own} ownRef={ownRowRef} />
                    </ol>
                  </div>
                )}
              </section>
            )}
          </div>
        )}

        {/* Settings Modal: Privacy + Ranking Rules */}
        {settingsOpen && (
          <div
            className="rank-modal-backdrop"
            role="dialog"
            aria-modal="true"
            aria-labelledby="rank-settings-title"
            data-testid="ranked-settings-modal"
          >
            <button
              type="button"
              aria-label={isAr ? "إغلاق النافذة" : "Dismiss dialog"}
              disabled={saving}
              style={{ position: "absolute", inset: 0, zIndex: -1, background: "transparent", border: 0 }}
              onClick={() => setSettingsOpen(false)}
            />
            <div className="rank-modal">
              <div className="rank-modal-head">
                <h2 id="rank-settings-title">{isAr ? "إعدادات الترتيب" : "Ranking settings"}</h2>
                <button
                  type="button"
                  className="rank-v2-btn rank-v2-btn-surface rank-modal-close"
                  aria-label={isAr ? "إغلاق" : "Close"}
                  onClick={() => setSettingsOpen(false)}
                  disabled={saving}
                >
                  <Icon name="x" size={17} />
                </button>
              </div>

              <div className="rank-modal-tabs" role="tablist" aria-label={isAr ? "أقسام الإعدادات" : "Settings sections"}>
                <button
                  type="button"
                  role="tab"
                  aria-selected={settingsTab === "privacy"}
                  className={`rank-modal-tab ${settingsTab === "privacy" ? "is-active" : ""}`}
                  onClick={() => setSettingsTab("privacy")}
                >
                  <Icon name="eye" size={16} />
                  <span>{t("rankMode.privacyTitle")}</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={settingsTab === "rules"}
                  className={`rank-modal-tab ${settingsTab === "rules" ? "is-active" : ""}`}
                  onClick={() => setSettingsTab("rules")}
                >
                  <Icon name="help" size={16} />
                  <span>{t("rankMode.rulesTitle")}</span>
                </button>
              </div>

              {settingsTab === "privacy" ? (
                <div className="rank-modal-body" data-testid="ranked-privacy-section">
                  <p className="rank-modal-desc">{t("rankMode.privacyBody")}</p>
                  {profile.loading ? (
                    <LoadingPanel />
                  ) : profile.error ? (
                    <ErrorPanel message={profile.errorDetails || profile.error} onRetry={profile.reload} />
                  ) : draft && (
                    <form onSubmit={saveProfile} className="rank-privacy-form">
                      <fieldset disabled={saving || profile.refreshing}>
                        <div className="rank-mode-inclusion">
                          <label htmlFor="rank-mode-included">{t("ranked.includeScore")}</label>
                          <Switch
                            id="rank-mode-included"
                            label={t("ranked.includeScore")}
                            checked={draft.included === true}
                            onCheckedChange={(included) => changeDraft({ included })}
                          />
                        </div>

                        <span className="rank-mode-choice-label">{t("ranked.howOthersSee")}</span>
                        <RadioGroup
                          className="rank-mode-display-options"
                          value={draft.display_mode || "initials"}
                          onChange={(display_mode) => changeDraft({ display_mode })}
                          label={t("ranked.howOthersSee")}
                          orientation="vertical"
                        >
                          {DISPLAY_MODES.map(([value, key]) => (
                            <RadioOption
                              className="rank-mode-display-option"
                              key={value}
                              value={value}
                              disabled={saving || profile.refreshing}
                            >
                              <span>{t(`ranked.${key}`)}</span>
                              <span className="rank-mode-check" aria-hidden="true">
                                {draft.display_mode === value && <Icon name="check" size={18} />}
                              </span>
                            </RadioOption>
                          ))}
                        </RadioGroup>

                        <button className="rank-v2-btn rank-v2-btn-primary rank-save-btn" type="submit">
                          {t(saving ? "profile.saving" : "ranked.saveVisibility")}
                        </button>
                      </fieldset>
                      {saveError && <p className="rank-mode-save-error" role="alert">{saveError}</p>}
                      {saved && (
                        <p className="rank-mode-save-success" role="status">
                          <Icon name="check" size={16} />
                          <span>{t("rankMode.saved")}</span>
                        </p>
                      )}
                    </form>
                  )}
                </div>
              ) : (
                <div className="rank-modal-body" data-testid="ranked-rules-section">
                  <ul className="rank-rules-list">
                    {["ruleXP", "ruleScope", "ruleTies", "ruleTime", "ruleOffline"].map((key) => (
                      <li key={key}>{t(`rankMode.${key}`)}</li>
                    ))}
                  </ul>
                  {data && (
                    <div className="rank-mode-timing">
                      <small>{t("rankMode.updated", { date: formatDateTime(data.generated_at, { timeZone: "Africa/Tripoli" }) })}</small>
                      {data.period_end && (
                        <span>{t("rankMode.resets", { date: formatDateTime(data.period_end, { timeZone: "Africa/Tripoli" }) })}</span>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </Page>
  );
}

function StandingSummary({ data, excluded, onPrivacy }) {
  const { t } = useI18n();
  const own = data.own_entry;
  const hasGoal = !excluded && own && data.points_to_next_rank > 0;
  const goal = hasGoal ? own.score + data.points_to_next_rank : 0;
  const title = excluded
    ? t("rankMode.hidden")
    : own?.position === 1
      ? t("rankMode.leadingShort")
      : hasGoal
        ? t("rankMode.gap", { count: formatNumber(data.points_to_next_rank) })
        : "";

  return (
    <section className="rank-mode-standing" aria-label={t("rankMode.overview")}>
      <div className="rank-mode-standing-top">
        <div className="rank-standing-metrics">
          <div className="rank-mode-position">
            <span>{t("ranked.yourRank")}</span>
            <strong dir="ltr" data-compact={own?.position >= 100 ? "true" : undefined}>
              {own ? `#${formatNumber(own.position)}` : "—"}
            </strong>
          </div>
          <div className="rank-mode-standing-info">
            <p>{t("rankMode.yourXP")}</p>
            <strong>
              {excluded ? "—" : formatNumber(own?.score || 0)} <small>XP</small>
            </strong>
            <p className="rank-mode-participant-count">
              <span>{t("rankMode.participants")}</span>
              <b>{formatNumber(data.participant_count || 0)}</b>
            </p>
          </div>
        </div>
        <div className="rank-standing-art" aria-hidden="true">
          <RankedTrophyArt />
        </div>
      </div>

      <div className="rank-mode-next">
        <div className="rank-next-progress-col">
          {title && <strong className="rank-mode-next-title">{title}</strong>}
          {hasGoal && (
            <div className="rank-mode-goal">
              <progress value={own.score} max={goal} aria-label={t("rankMode.goalLabel")} />
            </div>
          )}
        </div>
        {excluded ? (
          <button className="rank-v2-btn rank-v2-btn-hero" type="button" onClick={onPrivacy}>
            <span>{t("rankMode.managePrivacy")}</span>
            <Icon name="chevron-right" size={16} />
          </button>
        ) : (
          <Link className="rank-v2-btn rank-v2-btn-hero rank-mode-study" to="/materials">
            <Icon name="book-open" size={17} />
            <span>{t("rankMode.study")}</span>
            <Icon className="rank-mode-forward" name="chevron-right" size={16} />
          </Link>
        )}
      </div>
    </section>
  );
}

function StudentAvatar({ entry, size = "md" }) {
  const initial = entry.display_name?.trim().charAt(0) || "·";
  if (entry.avatar_url) {
    return (
      <span className={`rank-mode-avatar rank-mode-avatar--${size}`} aria-hidden="true">
        <img src={entry.avatar_url} alt="" loading="lazy" />
      </span>
    );
  }
  return (
    <span className={`rank-mode-avatar rank-mode-avatar--${size}`} aria-hidden="true">
      {entry.is_me ? <Icon name="user" size={size === "lg" ? 21 : 18} /> : initial}
    </span>
  );
}

function PodiumCard({ entry, ownRef }) {
  const { t } = useI18n();
  const rank = entry.position;

  return (
    <li
      ref={entry.is_me ? ownRef : undefined}
      tabIndex={-1}
      className={`rank-mode-row rank-podium-card rank-podium-card--${rank}${entry.is_me ? " is-me" : ""}`}
      data-podium={rank}
      aria-current={entry.is_me ? "true" : undefined}
    >
      <div className="rank-podium-medal">
        <RankedMedalArt rank={rank} />
      </div>
      <StudentAvatar entry={entry} size="lg" />
      <div className="rank-podium-person">
        <strong dir="auto">{entry.display_name}</strong>
        {entry.is_me && <span className="rank-me-pill">{t("ranked.you")}</span>}
      </div>
      <strong className="rank-podium-score" dir="ltr">
        {formatNumber(entry.score)} <span>XP</span>
      </strong>
    </li>
  );
}

function RankRow({ entry, ownRef }) {
  const { t } = useI18n();
  return (
    <li
      ref={entry.is_me ? ownRef : undefined}
      tabIndex={-1}
      className={`rank-mode-row rank-list-row${entry.is_me ? " is-me" : ""}`}
      aria-current={entry.is_me ? "true" : undefined}
    >
      <span className="rank-mode-place" data-podium={entry.position <= 3 ? entry.position : undefined}>
        {formatNumber(entry.position)}
      </span>
      <StudentAvatar entry={entry} size="md" />
      <div className="rank-mode-person">
        <strong dir="auto">{entry.display_name}</strong>
        {entry.is_me && <span className="rank-me-pill">{t("ranked.you")}</span>}
      </div>
      <strong className="rank-mode-score" dir="ltr">
        {formatNumber(entry.score)} <span>XP</span>
      </strong>
    </li>
  );
}

function RankSkeleton() {
  const { t } = useI18n();
  return (
    <div className="rank-mode-skeleton" role="status" aria-busy="true">
      <span className="visually-hidden">{t("common.loading")}</span>
      <div className="rank-mode-skeleton-standing" aria-hidden="true" />
      <div className="rank-skeleton-podium" aria-hidden="true">
        <div />
        <div />
        <div />
      </div>
      {[0, 1, 2].map((key) => (
        <div className="rank-mode-skeleton-row" aria-hidden="true" key={key}>
          <i />
          <span />
          <b />
        </div>
      ))}
    </div>
  );
}
