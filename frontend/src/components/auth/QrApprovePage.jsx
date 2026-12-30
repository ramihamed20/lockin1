import "../../styles/route-auth.css";
import "./auth.css";
import { useEffect } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Icon } from "../../lib/icons.jsx";
import { assetPath } from "../../lib/utils.js";
import { useI18n } from "../I18nProvider.jsx";
import { QrApprovalPanel } from "./QrApprovalPanel.jsx";

export default function QrApprovePage({ token, onClearToken }) {
  const { direction, locale, setLocale, t } = useI18n();
  const navigate = useNavigate();

  useEffect(() => {
    document.title = `${t("auth.qr.approveTitle")} — Lock-in`;
  }, [t]);

  function finish() {
    onClearToken?.();
    navigate("/", { replace: true });
  }

  return (
    <main className="auth-v2 auth-qr-approval-page" dir={direction}>
      <header className="auth-v2-topbar">
        <Link className="auth-v2-brand" to="/" aria-label="Lock-in">
          <img src={assetPath("/icons/lockin-logo.svg")} alt="" width="28" height="28" />
          <div><strong>Lock-in</strong></div>
        </Link>
        <label className="auth-v2-language">
          <Icon name="globe" size={16} aria-hidden="true" />
          <span className="auth-v2-language-label">{t("auth.language")}</span>
          <select value={locale} onChange={(event) => setLocale(event.target.value)} aria-label={t("auth.language")}>
            <option value="ar">{t("auth.languageArabic")}</option>
            <option value="en">{t("auth.languageEnglish")}</option>
          </select>
        </label>
      </header>

      <div className="auth-v2-stage">
        <section className="auth-v2-card" aria-label={t("auth.qr.approveTitle")}>
          <div className="auth-v2-card-inner">
            <QrApprovalPanel token={token} onCancel={finish} />
          </div>
        </section>

        <footer className="auth-v2-footer" aria-label={t("auth.aboutLockin")}>
          <a href={locale === "en" ? "/en/home/" : "/home/"}>{t("auth.exploreLockin")}</a>
          <span className="auth-v2-footer-sep" aria-hidden="true">·</span>
          <Link to="/support">{t("auth.support")}</Link>
          <span className="auth-v2-footer-sep" aria-hidden="true">·</span>
          <Link to="/terms">{t("auth.legal")}</Link>
        </footer>
      </div>
    </main>
  );
}
