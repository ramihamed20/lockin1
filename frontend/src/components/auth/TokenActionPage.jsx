import "../../styles/route-auth.css";
import "./auth.css";
import { useEffect, useMemo, useState } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { Icon } from "../../lib/icons.jsx";
import { authApi } from "../../lib/api.js";
import { assetPath } from "../../lib/utils.js";
import { AccountFieldErrors, AccountFormAlert, fieldErrorAttributes } from "../account/AccountFormErrors.jsx";
import { useI18n } from "../I18nProvider.jsx";
import { MIN_PASSWORD_LENGTH, normalizeAuthError } from "../../lib/authValidation.js";

// Email verification left this page when it became a code typed in the app.
// What remains are the two flows that are still links.
const FLOW = {
  "confirm-email": {
    titleKey: "token.confirmEmailTitle",
    subtitleKey: "token.confirmEmailSubtitle",
    actionKey: "token.confirmEmailAction",
    run: (token) => authApi.confirmEmailChange(token),
    successKey: "token.confirmEmailSuccess"
  }
};

export function TokenActionPage({ type, onAccountChanged }) {
  const { direction, locale, setLocale, t } = useI18n();
  const location = useLocation();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  // Capture only the current route token. It is never persisted, logged, or
  // copied into application state beyond the one-time action request.
  const [token] = useState(() => searchParams.get("token") || "");
  const [password, setPassword] = useState("");
  const [passwordConfirm, setPasswordConfirm] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [errorState, setErrorState] = useState(null);
  // Preserve only a non-sensitive completion message key if replacing the URL
  // remounts this route. The token itself is never placed in navigation state.
  const [messageKey, setMessageKey] = useState(() => location.state?.accountActionMessageKey || "");
  const [fallbackMessage] = useState(() => location.state?.accountActionMessage || "");
  const [loading, setLoading] = useState(false);
  const isReset = type === "reset-password";
  const flow = FLOW[type];
  const pageTitle = isReset ? t("token.resetPageTitle") : t(flow.titleKey);
  const routePath = location.pathname;

  useEffect(() => {
    if (!token || !searchParams.has("token")) return;
    navigate(routePath, { replace: true });
  }, [navigate, routePath, searchParams, token]);

  useEffect(() => {
    document.title = `${pageTitle} — Lock-in`;
  }, [pageTitle]);

  const error = useMemo(() => {
    if (!errorState) return null;
    if (errorState.kind === "key") {
      return { message: t(errorState.key), fields: {}, code: errorState.code || "" };
    }
    if (errorState.kind === "client") {
      const fields = {};
      for (const [field, key] of Object.entries(errorState.fieldKeys || {})) {
        fields[field] = [t(key)];
      }
      const messages = Object.values(fields).flat();
      if (!messages.length) return null;
      return { message: messages[0], fields, code: "client_validation" };
    }
    if (errorState.kind === "server") {
      return normalizeAuthError(errorState.raw, { t, mode: isReset ? "reset" : type });
    }
    return null;
  }, [errorState, isReset, t, type]);

  const message = messageKey ? t(messageKey) : fallbackMessage;

  function clearFieldError(field) {
    setErrorState((current) => {
      if (!current || current.kind !== "client" || !current.fieldKeys?.[field]) return current;
      const nextKeys = { ...current.fieldKeys };
      delete nextKeys[field];
      return Object.keys(nextKeys).length ? { ...current, fieldKeys: nextKeys } : null;
    });
  }

  async function submit(event) {
    event.preventDefault();
    setErrorState(null);
    setMessageKey("");
    if (!token) {
      setErrorState({ kind: "key", key: "token.missingToken", code: "invalid_reset_token" });
      return;
    }
    if (isReset) {
      const fieldKeys = {};
      if (!password) fieldKeys.new_password = "auth.errorRequired";
      else if (password.length < MIN_PASSWORD_LENGTH) fieldKeys.new_password = "auth.errorPasswordShort";
      if (!passwordConfirm) fieldKeys.new_password_confirm = "auth.errorRequired";
      else if (password !== passwordConfirm) fieldKeys.new_password_confirm = "auth.passwordMismatch";
      if (Object.keys(fieldKeys).length) {
        setErrorState({ kind: "client", fieldKeys });
        return;
      }
    }
    setLoading(true);
    try {
      let authenticated = false;
      let nextMessageKey = isReset ? "token.resetSuccess" : flow.successKey;
      if (isReset) {
        await authApi.confirmPasswordReset(token, password, passwordConfirm);
        setMessageKey("token.resetSuccess");
      } else {
        const result = await flow.run(token);
        authenticated = Boolean(result?.user);
        nextMessageKey = authenticated ? (flow.successAuthenticatedKey || flow.successKey) : flow.successKey;
        setMessageKey(nextMessageKey);
      }
      let refreshedUser = null;
      try {
        refreshedUser = (await onAccountChanged?.()) || null;
      } catch {
        // The account action already completed on the server.
      }
      if (authenticated && refreshedUser) {
        navigate("/", { replace: true });
        return;
      }
      navigate(routePath, {
        replace: true,
        state: { accountActionMessageKey: nextMessageKey }
      });
    } catch (requestError) {
      setErrorState({ kind: "server", raw: requestError });
    } finally {
      setLoading(false);
    }
  }

  const title = isReset ? t("token.choosePassword") : t(flow.titleKey);
  const subtitle = isReset ? t("token.resetSubtitle") : t(flow.subtitleKey);
  const action = isReset ? t("token.resetAction") : t(flow.actionKey);

  return (
    <main className="auth-v2 auth-v2-token" dir={direction} data-mode={isReset ? "reset" : type}>
      <header className="auth-v2-topbar">
        <div className="auth-v2-brand" aria-label="Lock-in">
          <img src={assetPath("/icons/lockin-logo.svg")} alt={t("token.logoAlt")} width="28" height="28" />
          <div><strong>Lock-in</strong><span>{t("token.accountSecurity")}</span></div>
        </div>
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
        <section className="auth-v2-card" aria-label={t("token.accountConfirmation")}>
          <div className="auth-v2-card-inner">
            <div className="auth-v2-heading"><h1>{title}</h1><p>{subtitle}</p></div>
            <form className="auth-v2-form" onSubmit={submit} noValidate>
              {isReset && !message && <>
                <div className="auth-v2-field">
                  <label htmlFor="reset-password">{t("token.newPassword")}</label>
                  <div className="auth-v2-input-shell auth-v2-password-shell">
                    <input
                      id="reset-password"
                      name="new-password"
                      type={showPassword ? "text" : "password"}
                      autoComplete="new-password"
                      autoCapitalize="none"
                      autoCorrect="off"
                      spellCheck="false"
                      enterKeyHint="next"
                      placeholder={t("auth.passwordPlaceholder")}
                      value={password}
                      onChange={(event) => { setPassword(event.target.value); clearFieldError("new_password"); }}
                      required
                      {...fieldErrorAttributes(error, "new_password", "reset-password-error", "reset-password-hint")}
                    />
                    <button className="auth-v2-password-toggle" type="button" onClick={() => setShowPassword((v) => !v)} aria-label={showPassword ? t("auth.hidePassword") : t("auth.showPassword")} aria-pressed={showPassword}>
                      <Icon name={showPassword ? "eye" : "eye-off"} size={18} />
                    </button>
                  </div>
                  <p id="reset-password-hint" className="auth-v2-field-hint">{t("auth.passwordRule")}</p>
                  <AccountFieldErrors error={error} field="new_password" id="reset-password-error" />
                </div>
                <div className="auth-v2-field">
                  <label htmlFor="reset-password-confirm">{t("token.confirmNewPassword")}</label>
                  <div className="auth-v2-input-shell auth-v2-password-shell">
                    <input
                      id="reset-password-confirm"
                      name="new-password-confirm"
                      type={showConfirm ? "text" : "password"}
                      autoComplete="new-password"
                      autoCapitalize="none"
                      autoCorrect="off"
                      spellCheck="false"
                      enterKeyHint="go"
                      placeholder={t("auth.confirmPasswordPlaceholder")}
                      value={passwordConfirm}
                      onChange={(event) => { setPasswordConfirm(event.target.value); clearFieldError("new_password_confirm"); }}
                      required
                      {...fieldErrorAttributes(error, "new_password_confirm", "reset-password-confirm-error")}
                    />
                    <button className="auth-v2-password-toggle" type="button" onClick={() => setShowConfirm((v) => !v)} aria-label={showConfirm ? t("auth.hidePassword") : t("auth.showPassword")} aria-pressed={showConfirm}>
                      <Icon name={showConfirm ? "eye" : "eye-off"} size={18} />
                    </button>
                  </div>
                  <AccountFieldErrors error={error} field="new_password_confirm" id="reset-password-confirm-error" />
                </div>
              </>}
              <AccountFormAlert error={error} message={message} />
              {!message && <button className="auth-v2-primary" type="submit" disabled={loading} aria-busy={loading || undefined}>{loading && <span className="auth-v2-spinner auth-v2-spinner-light" aria-hidden="true" />}<span>{loading ? t("auth.working") : action}</span></button>}
              {message && <button className="auth-v2-primary" type="button" onClick={() => navigate("/")}><span>{t("token.continueSignIn")}</span></button>}
            </form>
            {!message && (
              <div className="auth-v2-switch auth-v2-switch-button-wrap">
                <Link className="auth-v2-secondary auth-v2-back-button" to="/">
                  <Icon name="chevron-left" size={17} aria-hidden="true" />
                  <span>{t("token.backSignIn")}</span>
                </Link>
              </div>
            )}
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
