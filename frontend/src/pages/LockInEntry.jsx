import "../styles/route-lockin.css";
import "./lock-in-017.css";
import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { focusApi } from "../api/focus.js";
import { useI18n } from "../components/I18nProvider.jsx";
import { LockInFocusArt } from "../components/focus/FocusArt.jsx";
import { ErrorPanel, LoadingPanel } from "../components/ui/index.jsx";
import { Icon } from "../lib/icons.jsx";
import LockInMode from "./LockInMode.jsx";

export default function LockInEntry({ user }) {
  const { t, locale } = useI18n();
  const isAr = locale === "ar";
  const { sessionId } = useParams();
  const [state, setState] = useState({ loading: true, enabled: false, error: "", activeSessionId: "" });
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let active = true;
    setState({ loading: true, enabled: false, error: "", activeSessionId: "" });
    focusApi.getLockInAvailability().then((result) => {
      if (active) {
        setState({
          loading: false,
          enabled: result.enabled === true,
          activeSessionId: typeof result.active_session_id === "string" ? result.active_session_id : "",
          error: ""
        });
      }
    }).catch((error) => {
      if (active) {
        setState({
          loading: false,
          enabled: false,
          activeSessionId: "",
          error: error.message || t("lockIn.openFailed")
        });
      }
    });
    return () => { active = false; };
  }, [user.id, retry, t]);

  if (state.loading) return <LoadingPanel routePending />;
  if (state.error) return <ErrorPanel message={state.error} onRetry={() => setRetry((value) => value + 1)} />;

  // Saved sessions remain recoverable during a rollout pause; otherwise show calm Coming Soon.
  if (!state.enabled && !sessionId) {
    return (
      <div className="lockin-017-wrap">
        <section className="feature-coming-soon lockin-coming-soon-card" data-feature-id="lock-in">
          <div className="lockin-cs-hero">
            <div className="lockin-cs-art" aria-hidden="true">
              <LockInFocusArt />
            </div>
            <span className="lockin-cs-pill">
              <Icon name="lock" size={14} />
              <span>{t("lockIn.comingSoon")}</span>
            </span>
            <h1>{isAr ? "وضع التركيز" : "Lock-in Mode"}</h1>
          </div>

          <div className="lockin-cs-actions">
            {state.activeSessionId ? (
              <Link className="lockin-017-btn lockin-017-btn-primary" to={`/lock-in/${state.activeSessionId}`}>
                <Icon name="play" size={17} />
                <span>{t("lockIn.resume")}</span>
              </Link>
            ) : (
              <Link className="lockin-017-btn lockin-017-btn-primary" to="/paper-workspace">
                <Icon name="file" size={17} />
                <span>{t("route.paperWorkspace")}</span>
              </Link>
            )}
            <Link className="lockin-017-btn lockin-017-btn-secondary" to="/dashboard">
              <Icon name="arrow-left" size={17} className="lockin-cs-back-icon" />
              <span>{t("features.returnDashboard")}</span>
            </Link>
          </div>
        </section>
      </div>
    );
  }

  return <LockInMode user={user} />;
}
