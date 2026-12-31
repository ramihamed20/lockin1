import { Link } from "react-router-dom";
import { LockinIcon } from "../lib/lockinIcons.jsx";
import { Icon } from "../lib/icons.jsx";
import { Page } from "./ui/index.jsx";
import { useI18n } from "./I18nProvider.jsx";
import { getFeature, isFeatureComingSoon } from "../lib/featureAvailability.js";
import { LockInFocusArt } from "./focus/FocusArt.jsx";
import "../pages/lock-in-017.css";

/** A route-safe destination for product features scheduled for a later release. */
export function FeatureComingSoon({ featureId }) {
  const { t, locale } = useI18n();
  const isAr = locale === "ar";
  const feature = getFeature(featureId);

  if (!feature || !isFeatureComingSoon(feature)) return null;

  const label = t(feature.labelKey);

  if (feature.id === "lock-in") {
    return (
      <Page title={label} headingHandled>
        <div className="lockin-017-wrap">
          <section
            className="feature-coming-soon lockin-coming-soon-card"
            data-feature-id={feature.id}
            data-feature-status={feature.status}
            aria-labelledby="feature-coming-soon-title"
          >
            <div className="lockin-cs-hero">
              <div className="lockin-cs-art" aria-hidden="true">
                <LockInFocusArt />
              </div>
              <span className="lockin-cs-pill">
                <Icon name="lock" size={14} />
                <span>{t("features.comingSoon")}</span>
              </span>
              <h1 id="feature-coming-soon-title" dir="auto">
                {isAr ? "وضع التركيز" : "Lock-in Mode"}
              </h1>
            </div>
            <div className="lockin-cs-actions">
              <Link className="lockin-017-btn lockin-017-btn-primary" to="/paper-workspace">
                <Icon name="file" size={17} />
                <span>{t("route.paperWorkspace")}</span>
              </Link>
              <Link className="lockin-017-btn lockin-017-btn-secondary" to="/dashboard">
                <Icon name="arrow-left" size={17} className="lockin-cs-back-icon" />
                <span>{t("features.returnDashboard")}</span>
              </Link>
            </div>
          </section>
        </div>
      </Page>
    );
  }

  return (
    <Page title={label} headingHandled>
      <section className="feature-coming-soon" data-feature-id={feature.id} data-feature-status={feature.status} aria-labelledby="feature-coming-soon-title">
        <div className="feature-coming-soon-icon" aria-hidden="true"><LockinIcon name="coming-soon" size={34} /></div>
        <div className="feature-coming-soon-copy">
          <p className="feature-coming-soon-kicker"><LockinIcon name="locked" size={18} />{t("features.comingSoon")}</p>
          <h1 id="feature-coming-soon-title" dir="auto">{t("features.comingSoonTitle", { feature: label })}</h1>
          <p dir="auto">{t("features.comingSoonBody", { feature: label })}</p>
          <Link className="btn btn-soft" to="/dashboard"><Icon name="arrow-left" size={17} />{t("features.returnDashboard")}</Link>
        </div>
      </section>
    </Page>
  );
}
