import { StudentStateArt } from "./ui/StudentStateArt.jsx";
import { Component } from "react";
import { isStaleClientError, reloadForUpdate } from "../lib/lazyWithRecovery.js";
import { currentAppLocale, translate } from "../lib/i18n.js";

export class ErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }

  componentDidCatch(error, errorInfo) {
    // React keeps errors it catches away from window.onerror, so the global
    // reporter never saw a crashed page. Report the type and route only.
    if (!isStaleClientError(error)) {
      const { hash, pathname } = window.location;
      void import("../lib/clientErrorReporting.js")
        .then(({ reportClientError }) => reportClientError("error", error, { hash, pathname }))
        .catch(() => {});
    }
    this.props.onError?.({ error, errorInfo });
  }

  componentDidUpdate(previousProps) {
    // Navigating away from a page that crashed must show the next page, not
    // the same error: the sidebar otherwise looks broken until "Try again".
    if (this.state.hasError && previousProps.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false, error: null });
    }
  }

  render() {
    if (this.state.hasError) {
      const t = (key) => translate(this.props.locale || currentAppLocale(), key);
      const staleClient = isStaleClientError(this.state.error);
      return (
        <section className="panel error-panel app-recovery-panel student-state" data-root-recovery={this.props.rootRecovery ? "" : undefined} role="alert">
          <StudentStateArt kind={staleClient ? "update" : "error"} />
          <h2>{t(staleClient ? "errors.boundary.updateTitle" : "errors.boundary.title")}</h2>
          <p>
            {staleClient
              ? t("errors.boundary.updateBody")
              : t("errors.boundary.body")}
          </p>
          <div className="error-actions">
            {staleClient && <button className="btn btn-primary" type="button" onClick={() => { void reloadForUpdate(); }}>{t("errors.boundary.update")}</button>}
            {this.props.rootRecovery && !staleClient && <button className="btn btn-soft" type="button" onClick={() => window.location.reload()}>{currentAppLocale() === "ar" ? "إعادة فتح التطبيق" : "Reload Lock-in"}</button>}
            {!staleClient && <button className="btn btn-primary" type="button" onClick={() => this.setState({ hasError: false, error: null })}>{t("common.tryAgain")}</button>}
          </div>
        </section>
      );
    }

    return this.props.children;
  }
}
