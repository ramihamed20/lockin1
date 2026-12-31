import { motivationApi } from "../api/motivation.js";
import { Icon } from "../lib/icons.jsx";
import { useAsyncData } from "../hooks/useAsyncData.js";
import { EmptyState, ErrorPanel, LoadingPanel, Page } from "../components/ui/index.jsx";
import { AchievementBadgeArt, ProgressHeroArt, resolveAchievementArtKeys } from "../components/learning/ProgressArt.jsx";
import { formatDate, formatNumber } from "../lib/i18n.js";
import { useI18n } from "../components/I18nProvider.jsx";
import "./achievements.css";

function earnedLabel(value, t) {
  if (!value) return t("achievements.inProgress");
  const formatted = formatDate(value);
  return formatted === "—" ? t("achievements.earned") : t("achievements.earnedOn", { date: formatted });
}

export default function Achievements() {
  const { t } = useI18n();
  const achievements = useAsyncData(() => motivationApi.achievements(), [], { cacheKey: "achievements" });
  if (achievements.loading) return <Page width="reading" title="Achievements" showHeading={false}><div className="achievements-v2"><LoadingPanel variant="list" routePending /></div></Page>;
  if (achievements.error) return <Page width="reading" title="Achievements" showHeading={false}><div className="achievements-v2"><ErrorPanel message={achievements.errorDetails || achievements.error} onRetry={achievements.reload} /></div></Page>;

  const items = Array.isArray(achievements.data) ? achievements.data : [];
  const unlocked = items.filter((achievement) => Boolean(achievement.earned_at));
  const totalCount = items.length;
  const heroPct = totalCount > 0 ? Math.round((unlocked.length / totalCount) * 100) : 0;
  const artKeys = resolveAchievementArtKeys(items);

  return (
    <Page width="reading" title="Achievements" showHeading={false}>
      <div className="achievements-v2" data-testid="achievements-page">
        {!items.length ? (
          <EmptyState icon="achievement" title={t("achievements.emptyTitle")} text={t("achievements.emptyText")} />
        ) : (
          <>
            <section className="achievements-hero" aria-label={t("achievements.yourAchievements")}>
              <div className="achievements-hero__copy">
                <p className="achievements-hero__kicker">{t("achievements.yourAchievements")}</p>
                <strong className="achievements-hero__count" dir="ltr">
                  {formatNumber(unlocked.length)} / {formatNumber(totalCount)}
                </strong>
                <p className="achievements-hero__label">{t("achievements.badgesUnlocked")}</p>
                <div
                  className="achievements-hero__bar"
                  role="progressbar"
                  aria-label={t("achievements.unlockedOf", { unlocked: unlocked.length, total: totalCount })}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={heroPct}
                >
                  <i style={{ width: `${heroPct}%` }} />
                </div>
              </div>
              <div className="achievements-hero__art" aria-hidden="true">
                <ProgressHeroArt variant="trophy" />
              </div>
            </section>

            <ul className="achievements-grid" aria-label={t("nav.achievements")}>
              {items.map((achievement, index) => {
                const current = Number(achievement.current_value) || 0;
                const target = Number(achievement.target_value) || 0;
                const isUnlocked = Boolean(achievement.earned_at);
                const progress = isUnlocked ? 100 : (target > 0 ? Math.min(100, Math.round((current / target) * 100)) : 0);
                const artKey = artKeys[index];

                return (
                  <li className="achievements-grid__item" key={achievement.code}>
                    <article className={`achievement-card ${isUnlocked ? "is-unlocked" : "is-locked"}`}>
                      <span
                        className={`achievement-card__status ${isUnlocked ? "is-unlocked" : "is-locked"}`}
                        aria-label={isUnlocked ? t("achievements.earned") : t("achievements.locked")}
                      >
                        <Icon name={isUnlocked ? "check" : "lock"} size={16} aria-hidden="true" />
                      </span>

                      <div className="achievement-card__stage" aria-hidden="true">
                        <AchievementBadgeArt artKey={artKey} unlocked={isUnlocked} />
                      </div>

                      <div className="achievement-card__copy">
                        <h2 dir="auto">{achievement.title}</h2>
                        <p dir="auto">{achievement.description}</p>
                      </div>

                      <div className="achievement-card__footer">
                        <div
                          className={`achievement-card__bar ${isUnlocked ? "is-unlocked" : "is-locked"}`}
                          role="progressbar"
                          aria-label={isUnlocked ? t("achievements.earned") : `${progress}%`}
                          aria-valuemin={0}
                          aria-valuemax={100}
                          aria-valuenow={progress}
                        >
                          <i style={{ width: `${progress}%` }} />
                        </div>
                        <span className={`achievement-card__meta ${isUnlocked ? "is-unlocked" : "is-locked"}`} dir="auto">
                          {isUnlocked ? earnedLabel(achievement.earned_at, t) : `${formatNumber(current)}/${formatNumber(target)}`}
                        </span>
                      </div>
                    </article>
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </div>
    </Page>
  );
}
