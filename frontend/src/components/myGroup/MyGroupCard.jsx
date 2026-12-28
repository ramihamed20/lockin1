import { Link } from "react-router-dom";
import { useI18n } from "../I18nProvider.jsx";
import { Icon } from "../../lib/icons.jsx";
import { useAsyncData } from "../../hooks/useAsyncData.js";
import { myGroupApi } from "../../api/myGroup.js";
import { GroupBadge } from "./MyGroupControls.jsx";
import { SubjectCardArt } from "../learning/SubjectCardArt.jsx";

/**
 * The compact dashboard entry to the personal timetable. It loads on its own so
 * a slow or failed schedule request never holds back the rest of the Dashboard.
 */
export function MyGroupCard() {
  const { t } = useI18n();
  const remote = useAsyncData((signal) => myGroupApi.get(signal), [], { cacheKey: "my-group", freshMs: 60_000 });
  const data = remote.data;

  if (remote.loading && !data) {
    // The card's own shape, so nothing moves when the groups arrive.
    return (
      <article className="panel mg-card mg-card--loading skeleton-dash-group" aria-busy="true" aria-label={t("myGroup.title")}>
        <div className="skeleton-dash-group-head" aria-hidden="true">
          <span className="skeleton skeleton-dash-group-icon" />
          <div className="skeleton-dash-group-text">
            <span className="skeleton skeleton-dash-card-title" />
            <span className="skeleton skeleton-dash-card-sub" />
          </div>
        </div>
        <div className="skeleton-dash-group-pills" aria-hidden="true">
          <span className="skeleton skeleton-dash-pill" />
          <span className="skeleton skeleton-dash-pill" />
        </div>
        <span className="skeleton skeleton-dash-cta is-sm" aria-hidden="true" />
        <span className="skeleton skeleton-dash-art" aria-hidden="true" />
      </article>
    );
  }
  if (remote.error && !data) {
    return (
      <article className="panel mg-card mg-card--error">
        <span className="mg-card-icon is-quiet" aria-hidden="true"><Icon name="calendar" size={18} /></span>
        <span className="mg-card-text">
          <h2 className="mg-title">{t("myGroup.title")}</h2>
          <p className="mg-muted">{t("myGroup.loadError")}</p>
        </span>
        <button type="button" className="btn btn-soft compact" onClick={remote.reload}>{t("common.tryAgain")}</button>
      </article>
    );
  }
  // No timetable exists for this student's cohort: the Dashboard stays as it was.
  if (!data?.available) return null;
  if (!data.configured) {
    // Never a forced interruption: an invitation, and the flow on My Group.
    return (
      <article className="panel mg-card mg-card--invite mg-card--colorful">
        <span className="mg-card-icon" aria-hidden="true"><Icon name="calendar" size={18} /></span>
        <span className="mg-card-text">
          <h2 className="mg-title">{t("myGroup.title")}</h2>
          <p className="mg-muted">{t("myGroup.setupCardText")}</p>
        </span>
        <Link className="btn btn-primary compact mg-customize" to="/my-group">{t("myGroup.setUp")}</Link>
        <SubjectCardArt artKey="my-group" className="mg-card-art" />
      </article>
    );
  }

  const { theory_group: theoryGroup, default_practical_group: practicalGroup } = data.preferences;
  return (
    <article className="panel mg-card mg-card--colorful">
      <Link className="mg-card-main" to="/my-group" aria-label={`${t("myGroup.title")} — ${t("myGroup.openTimetable")}`}>
        <span className="mg-card-icon" aria-hidden="true"><Icon name="calendar" size={18} /></span>
        <span className="mg-card-text">
          <h2 className="mg-title">{t("myGroup.title")}</h2>
          <span className="mg-card-sub">{t("myGroup.personalSchedule")}</span>
        </span>
        <span className="mg-badges">
          <GroupBadge labelKey="myGroup.theory" code={theoryGroup} />
          <GroupBadge labelKey="myGroup.practical" code={practicalGroup} />
        </span>
      </Link>
      {data.options?.per_subject_overrides
        ? <Link className="btn btn-soft compact mg-customize" to="/my-group?customize=1">{t("myGroup.customize")}</Link>
        : <Link className="btn btn-soft compact mg-customize" to="/my-group?change=1">{t("myGroup.changeGroup")}</Link>}
      <SubjectCardArt artKey="my-group" className="mg-card-art" />
    </article>
  );
}
