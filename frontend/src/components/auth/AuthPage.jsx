import "../../styles/route-auth.css";
import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { Icon } from "../../lib/icons.jsx";
import { authApi } from "../../lib/api.js";
import { assetPath } from "../../lib/utils.js";
import { educationPathFor, isSelectableStudyPath, uniqueEducationOptions } from "../../lib/educationPath.js";
import { loadLocaleMessages, normalizeLocale } from "../../lib/i18n.js";
import { useI18n } from "../I18nProvider.jsx";
import { AccountFieldErrors, AccountFormAlert, fieldErrorAttributes } from "../account/AccountFormErrors.jsx";
import { fieldsForSignupStep, firstInvalidField, focusAuthField, MIN_PASSWORD_LENGTH, normalizeAuthError, signupStepForField, validateAuthForm } from "../../lib/authValidation.js";
import { authModeFromPath, getPasskeyCredential, isConditionalMediationAvailable, isPasskeySupported, normalizeOtpDigits, rememberPostAuthRoute, passkeysApi } from "../../lib/webauthn.js";
import { SuccessCheckStage } from "./SuccessCheckStage.jsx";
import "./auth.css";

const QrLoginModal = lazy(() => import("./QrLoginModal.jsx"));
const TelegramPendingSignupForm = lazy(() => import("./TelegramPendingSignupForm.jsx"));

const SIGNUP_STEP_COUNT = 2;
const STAGING_GOOGLE_PREVIEW = /^staging-[0-9a-f]{40}$/.test(import.meta.env.VITE_APP_VERSION || "");
// The study-path screen is its own history entry, so the browser's Back (and
// Android's back gesture) returns to the account screen instead of leaving the
// page with everything typed. Same path, different state: nothing that routes
// on the path -- titles, the shell, the error boundary -- sees a navigation.
const SIGNUP_STEP_STATE = "lockinSignupStep";
// Long enough that a normal request never shows it, short enough that a reader
// watching a slow one is told it is still working before they wonder.
const SLOW_REQUEST_MS = 3000;
// The policies open beside the form: following them in place unmounted the
// form and threw away everything typed, the password included.
const POLICY_LINK_PROPS = Object.freeze({ target: "_blank", rel: "noopener noreferrer" });

const EMPTY_LOGIN_FORM = Object.freeze({
  email: "",
  password: "",
  remember: true
});

const EMPTY_SIGNUP_FORM = Object.freeze({
  name: "",
  email: "",
  password: "",
  confirm: "",
  collegeId: "",
  specialtyId: "",
  cohortId: "",
  acceptPolicies: false
});

const EMPTY_FORGOT_FORM = Object.freeze({
  email: ""
});

const EMPTY_COMPLETE_FORM = Object.freeze({
  username: "",
  name: "",
  collegeId: "",
  specialtyId: "",
  cohortId: ""
});

/** Which error messages a change to each form field answers. */
const FORM_FIELD_ERRORS = Object.freeze({
  username: ["username"],
  name: ["full_name"],
  email: ["email"],
  password: ["password", "password_confirm"],
  confirm: ["password_confirm"],
  collegeId: ["college", "specialty", "cohort_id"],
  specialtyId: ["specialty", "cohort_id"],
  cohortId: ["cohort_id"],
  acceptPolicies: ["accept_policies"]
});

function GoogleIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" width="19" height="19">
      <path fill="#4285F4" d="M21.6 12.23c0-.71-.06-1.4-.18-2.07H12v3.92h5.38a4.6 4.6 0 0 1-2 3.02v2.54h3.24c1.9-1.75 2.98-4.33 2.98-7.41Z" />
      <path fill="#34A853" d="M12 22c2.7 0 4.97-.9 6.62-2.36l-3.24-2.54c-.9.6-2.05.96-3.38.96-2.6 0-4.81-1.76-5.6-4.12H3.05v2.62A10 10 0 0 0 12 22Z" />
      <path fill="#FBBC05" d="M6.4 13.94A6 6 0 0 1 6.08 12c0-.67.12-1.33.32-1.94V7.44H3.05A10 10 0 0 0 2 12c0 1.64.39 3.2 1.05 4.56l3.35-2.62Z" />
      <path fill="#EA4335" d="M12 5.94c1.47 0 2.79.5 3.82 1.5l2.87-2.87A9.62 9.62 0 0 0 12 2a10 10 0 0 0-8.95 5.44l3.35 2.62c.79-2.36 3-4.12 5.6-4.12Z" />
    </svg>
  );
}

function TelegramIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" width="19" height="19">
      <circle cx="12" cy="12" r="10" fill="#229ED9" />
      <path
        fill="#FFFFFF"
        d="M16.92 7.56c.15-.63-.21-.88-.73-.69L6.57 10.6c-.65.26-.64.63-.11.79l2.46.77 5.71-3.6c.27-.16.51-.07.31.11l-4.63 4.18-.18 2.52c.26 0 .38-.12.52-.26l1.25-1.22 2.6 1.92c.48.26.82.13.94-.44l1.48-7.01Z"
      />
    </svg>
  );
}

function PasskeyIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="8.5" cy="11.5" r="4" />
      <path d="M12.5 11.5h9" />
      <path d="M18.5 11.5v3" />
      <path d="M21 11.5v2" />
    </svg>
  );
}

function QrCodeIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="3" width="7" height="7" rx="1.2" />
      <rect x="14" y="3" width="7" height="7" rx="1.2" />
      <rect x="3" y="14" width="7" height="7" rx="1.2" />
      <path d="M14 14h3v3h-3z" />
      <path d="M20 14v3" />
      <path d="M14 20h3" />
      <path d="M20 20h1" />
    </svg>
  );
}

function PasswordField({ id, name = undefined, label, labelAction = null, value, onChange, autoComplete, placeholder, error, show, onToggle, t, hint = "", enterKeyHint = undefined, errorField = undefined }) {
  const field = errorField || (id === "auth-confirm" ? "password_confirm" : "password");
  const errorId = `${id}-error`;
  const hintId = hint ? `${id}-hint` : "";
  const inputName = name || (id === "auth-confirm" ? "password_confirm" : "password");
  return (
    <div className="auth-v2-field">
      {labelAction ? (
        <div className="auth-v2-label-row">
          <label htmlFor={id}>{label}</label>
          {labelAction}
        </div>
      ) : (
        <label htmlFor={id}>{label}</label>
      )}
      <div className="auth-v2-input-shell auth-v2-password-shell">
        <input id={id} name={inputName} type={show ? "text" : "password"} value={value} onChange={onChange} autoComplete={autoComplete} autoCapitalize="none" autoCorrect="off" spellCheck="false" enterKeyHint={enterKeyHint} placeholder={placeholder} {...fieldErrorAttributes(error, field, errorId, hintId)} />
        <button className="auth-v2-password-toggle" type="button" onClick={onToggle} aria-label={show ? t("auth.hidePassword") : t("auth.showPassword")} aria-pressed={show}>
          <Icon name={show ? "eye" : "eye-off"} size={18} />
        </button>
      </div>
      {hint && <p className="auth-v2-field-hint" id={hintId}>{hint}</p>}
      <AccountFieldErrors error={error} field={field} id={errorId} />
    </div>
  );
}

const VERIFICATION_CODE_LENGTH = 6;
// The server holds the same minute; see ACCOUNT_VERIFICATION_RESEND_COOLDOWN_SECONDS.
const RESEND_COOLDOWN_SECONDS = 60;

/**
 * Wall-clock resend timer that stays accurate when switching to Mail/Gmail on mobile.
 * @returns {[number, (seconds?: number) => void]}
 */
function useResendCooldown(initialSeconds = RESEND_COOLDOWN_SECONDS) {
  const deadlineRef = useRef(Date.now() + initialSeconds * 1000);
  const [wait, setWait] = useState(initialSeconds);

  const syncWait = useCallback(() => {
    const remaining = Math.max(0, Math.ceil((deadlineRef.current - Date.now()) / 1000));
    setWait(remaining);
  }, []);

  useEffect(() => {
    if (wait <= 0) return undefined;
    const timer = window.setInterval(syncWait, 500);
    const onVisible = () => {
      if (document.visibilityState === "visible") syncWait();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [syncWait, wait]);

  const restart = useCallback((seconds = RESEND_COOLDOWN_SECONDS) => {
    deadlineRef.current = Date.now() + seconds * 1000;
    setWait(seconds);
  }, []);

  return [wait, restart];
}

function OtpCodeInput({ checking, id, inputRef, label, value, onChange, error, errorId, hintId = "" }) {
  const [focused, setFocused] = useState(false);
  const activeIndex = Math.min(value.length, VERIFICATION_CODE_LENGTH - 1);
  const invalid = Boolean(error?.fields?.code?.length);

  return (
    <div className="auth-v2-field auth-v2-otp-field">
      <label className="auth-v2-code-label" htmlFor={id}>{label}</label>
      <div
        className={`auth-v2-otp-shell${focused ? " is-focused" : ""}${invalid ? " is-invalid" : ""}`}
        dir="ltr"
      >
        <div className="auth-v2-otp-slots" aria-hidden="true">
          {Array.from({ length: VERIFICATION_CODE_LENGTH }, (_, index) => {
            const digit = value[index] || "";
            const isActive = focused && index === activeIndex;
            return (
              <span
                key={index}
                className={`auth-v2-otp-slot${digit ? " is-filled" : ""}${isActive ? " is-active" : ""}`}
              >
                {digit}
              </span>
            );
          })}
        </div>
        <input
          ref={inputRef}
          id={id}
          name="one-time-code"
          readOnly={checking}
          aria-busy={checking}
          className="auth-v2-code-input auth-v2-otp-native"
          type="text"
          dir="ltr"
          value={value}
          onChange={(event) => onChange(event.target.value)}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          inputMode="numeric"
          autoComplete="one-time-code"
          autoCorrect="off"
          autoCapitalize="none"
          spellCheck="false"
          enterKeyHint="go"
          aria-label={label}
          {...fieldErrorAttributes(error, "code", errorId, hintId)}
        />
      </div>
    </div>
  );
}

/**
 * The six digits mailed to a new account, and nothing else on screen.
 *
 * One input, not six boxes: a single `autocomplete="one-time-code"` field is
 * what iOS and Android offer to fill from the message, what a paste lands in
 * whole, and what a screen reader announces once. Arabic-Indic numerals are
 * normalized to ASCII digits before validation.
 */
function VerificationCodeStep({ email, error, message, busy, loading, deliveryDelayed, t, onVerified, onFailed, onResend, onUseAnotherEmail }) {
  const [code, setCode] = useState("");
  const [checking, setChecking] = useState(false);
  const [wait, restartWait] = useResendCooldown(RESEND_COOLDOWN_SECONDS);
  const attempted = useRef("");
  const field = useRef(null);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    field.current?.focus();
    return () => { mounted.current = false; };
  }, []);

  const verify = useCallback(async (value) => {
    if (checking || attempted.current === value) return;
    attempted.current = value;
    setChecking(true);
    try {
      const result = await authApi.verifyEmailCode({ email, code: value });
      if (!mounted.current) return;
      if (result.user) onVerified(result.user);
      else onFailed({ kind: "key", key: "auth.codeVerifiedNoSession", code: "inactive_account" });
    } catch (nextError) {
      if (!mounted.current) return;
      onFailed({ kind: "server", mode: "verify", raw: nextError });
      setCode("");
      attempted.current = "";
      field.current?.focus();
    } finally {
      if (mounted.current) setChecking(false);
    }
  }, [checking, email, onFailed, onVerified]);

  function change(value) {
    const digits = normalizeOtpDigits(value, VERIFICATION_CODE_LENGTH);
    setCode(digits);
    if (digits.length < VERIFICATION_CODE_LENGTH) attempted.current = "";
    if (digits.length === VERIFICATION_CODE_LENGTH) verify(digits);
  }

  async function resend() {
    setCode("");
    attempted.current = "";
    restartWait(RESEND_COOLDOWN_SECONDS);
    await onResend();
    if (mounted.current) field.current?.focus();
  }

  const working = checking || loading;
  return (
    <div className="auth-v2-code">
      <h1 id="auth-v2-title" tabIndex={-1}>{t("auth.codeTitle")}</h1>
      <p>{t("auth.codeSubtitle")}</p>
      <p className="auth-v2-sent-address" dir="ltr">{email}</p>
      <p className="auth-v2-sent-note">{t("auth.codeExistingHint")}</p>
      {deliveryDelayed && <p className="form-alert warning auth-v2-delivery-note" role="status">{t("auth.emailDelayed")}</p>}

      <form
        className="auth-v2-code-form"
        onSubmit={(event) => { event.preventDefault(); if (code.length === VERIFICATION_CODE_LENGTH) verify(code); }}
        noValidate
      >
        <OtpCodeInput
          checking={checking}
          id="auth-code"
          inputRef={field}
          label={t("auth.codeLabel")}
          value={code}
          onChange={change}
          error={code ? null : error}
          errorId="auth-code-error"
          hintId="auth-code-hint"
        />
        <p id="auth-code-hint" className="auth-v2-field-hint">{t("auth.codeHint")}</p>
        <p className="auth-v2-field-hint auth-v2-code-spam">{t("auth.codeSpamHint")}</p>
        <AccountFieldErrors error={code ? null : error} field="code" id="auth-code-error" />
        <AccountFormAlert error={error?.fields?.code ? null : error} message={message} />
        <p className="auth-v2-code-status" role="status">{working && t("auth.codeChecking")}</p>
      </form>

      <div className="auth-v2-sent-actions">
        <button className="auth-v2-secondary" type="button" disabled={busy || checking || wait > 0} onClick={resend}>
          {wait > 0 ? t("auth.codeResendIn", { seconds: wait }) : t("auth.resendVerification")}
        </button>
        <button className="auth-v2-secondary" type="button" disabled={busy || checking} onClick={onUseAnotherEmail}>
          {t("auth.codeChangeEmail")}
        </button>
      </div>
    </div>
  );
}

function prefersReducedMotion() {
  return typeof window !== "undefined" && Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches);
}

/**
 * Step 2 of Password Recovery: standalone 6-digit OTP verification.
 * Verifies on the server, receives an HttpOnly single-use reset grant cookie,
 * plays a brief checkmark confirmation (850ms), then advances to Step 3.
 */
function PasswordResetCodeStep({ email, error, busy, loading, deliveryDelayed, t, onCodeVerified, onFailed, onResend, onUseAnotherEmail }) {
  const [code, setCode] = useState("");
  const [checking, setChecking] = useState(false);
  const [verified, setVerified] = useState(false);
  const [wait, restartWait] = useResendCooldown(RESEND_COOLDOWN_SECONDS);
  const attempted = useRef("");
  const codeField = useRef(null);
  const advanceTimer = useRef(null);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    codeField.current?.focus();
    return () => {
      mounted.current = false;
      if (advanceTimer.current) clearTimeout(advanceTimer.current);
    };
  }, []);

  const verifyCode = useCallback(async (value) => {
    if (checking || verified || attempted.current === value) return;
    attempted.current = value;
    setChecking(true);
    try {
      await passkeysApi.verifyPasswordResetCode({ email, code: value });
      if (!mounted.current) return;
      setVerified(true);
      const delay = prefersReducedMotion() ? 0 : 850;
      if (delay === 0) {
        onCodeVerified();
      } else {
        advanceTimer.current = setTimeout(() => {
          if (mounted.current) onCodeVerified();
        }, delay);
      }
    } catch (nextError) {
      if (!mounted.current) return;
      onFailed({ kind: "server", mode: "verify", raw: nextError });
      setCode("");
      attempted.current = "";
      codeField.current?.focus();
    } finally {
      if (mounted.current) setChecking(false);
    }
  }, [checking, email, onCodeVerified, onFailed, verified]);

  function handleCodeChange(value) {
    const digits = normalizeOtpDigits(value, VERIFICATION_CODE_LENGTH);
    setCode(digits);
    if (digits.length < VERIFICATION_CODE_LENGTH) attempted.current = "";
    if (digits.length === VERIFICATION_CODE_LENGTH) verifyCode(digits);
  }

  async function resend() {
    setCode("");
    attempted.current = "";
    restartWait(RESEND_COOLDOWN_SECONDS);
    await onResend();
    if (mounted.current) codeField.current?.focus();
  }

  if (verified) {
    return <SuccessCheckStage label={t("auth.codeVerified")} />;
  }

  const working = checking || loading;
  return (
    <div className="auth-v2-code">
      <h1 id="auth-v2-title" tabIndex={-1}>{t("auth.resetCodeTitle")}</h1>
      <p id="auth-reset-code-hint">{t("auth.resetCodeSubtitle")}</p>
      <p className="auth-v2-sent-address" dir="ltr">{email}</p>
      {deliveryDelayed && <p className="form-alert warning auth-v2-delivery-note" role="status">{t("auth.emailDelayed")}</p>}

      <form
        className="auth-v2-code-form"
        onSubmit={(event) => { event.preventDefault(); if (code.length === VERIFICATION_CODE_LENGTH) verifyCode(code); }}
        noValidate
      >
        <OtpCodeInput
          checking={checking}
          id="auth-reset-code"
          inputRef={codeField}
          label={t("auth.codeLabel")}
          value={code}
          onChange={handleCodeChange}
          error={code ? null : error}
          errorId="auth-reset-code-error"
          hintId="auth-reset-code-hint"
        />
        <AccountFieldErrors error={code ? null : error} field="code" id="auth-reset-code-error" />
        <AccountFormAlert error={error?.fields?.code ? null : error} message="" />
        <p className="auth-v2-code-status" role="status">{working && t("auth.codeChecking")}</p>
      </form>

      <div className="auth-v2-sent-actions">
        <button className="auth-v2-secondary" type="button" disabled={busy || checking || wait > 0} onClick={resend}>
          {wait > 0 ? t("auth.codeResendIn", { seconds: wait }) : t("auth.resetCodeResend")}
        </button>
        <button className="auth-v2-secondary" type="button" disabled={busy || checking} onClick={onUseAnotherEmail}>
          {t("auth.codeChangeEmail")}
        </button>
      </div>
    </div>
  );
}

/**
 * Step 3 of Password Recovery: New password + confirmation ONLY, authorized by
 * the server-side HttpOnly single-use reset grant cookie.
 */
function PasswordResetNewPasswordStep({ email, error, busy, t, onResetComplete, onFailed, onClearFieldError, onGrantExpired, onUseAnotherEmail }) {
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showNew, setShowNew] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [succeeded, setSucceeded] = useState(false);
  const advanceTimer = useRef(null);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (advanceTimer.current) clearTimeout(advanceTimer.current);
    };
  }, []);

  async function submitNewPassword(event) {
    event.preventDefault();
    if (submitting || succeeded) return;
    const fieldKeys = {};
    if (!newPassword) fieldKeys.new_password = "auth.errorRequired";
    else if (newPassword.length < MIN_PASSWORD_LENGTH) fieldKeys.new_password = "auth.errorPasswordShort";
    if (!confirmPassword) fieldKeys.new_password_confirm = "auth.errorRequired";
    else if (confirmPassword !== newPassword) fieldKeys.new_password_confirm = "auth.passwordMismatch";
    if (Object.keys(fieldKeys).length) {
      onFailed({ kind: "fieldKeys", fieldKeys });
      return;
    }
    setSubmitting(true);
    try {
      const result = await passkeysApi.confirmPasswordResetGrant({
        email,
        password: newPassword,
        passwordConfirm: confirmPassword
      });
      if (!mounted.current) return;
      setSucceeded(true);
      const delay = prefersReducedMotion() ? 0 : 850;
      if (delay === 0) {
        onResetComplete(result.user);
      } else {
        advanceTimer.current = setTimeout(() => {
          if (mounted.current) onResetComplete(result.user);
        }, delay);
      }
    } catch (nextError) {
      if (!mounted.current) return;
      const normalized = normalizeAuthError(nextError, { t, mode: "reset" });
      if (["reset_link_expired", "reset_link_used", "invalid_reset_token", "invalid_or_expired_token"].includes(normalized?.code)) {
        onGrantExpired({ kind: "server", mode: "reset", raw: nextError });
      } else {
        onFailed({ kind: "server", mode: "reset", raw: nextError });
      }
    } finally {
      if (mounted.current) setSubmitting(false);
    }
  }

  if (succeeded) {
    return <SuccessCheckStage label={t("token.resetSuccess")} />;
  }

  return (
    <div className="auth-v2-reset-stage">
      <div className="auth-v2-heading">
        <h1 id="auth-v2-title" tabIndex={-1}>{t("token.choosePassword")}</h1>
        {email && <p className="auth-v2-sent-address" dir="ltr">{email}</p>}
      </div>

      <form className="auth-v2-form auth-v2-reset-code-form" onSubmit={submitNewPassword} noValidate>
        {email && <input type="email" name="username" value={email} autoComplete="username" readOnly hidden aria-hidden="true" tabIndex={-1} />}
        <PasswordField
          id="auth-reset-password"
          name="new-password"
          errorField="new_password"
          label={t("token.newPassword")}
          value={newPassword}
          onChange={(event) => { setNewPassword(event.target.value); onClearFieldError?.("new_password", "new_password_confirm"); }}
          autoComplete="new-password"
          placeholder={t("auth.passwordPlaceholder")}
          error={error}
          show={showNew}
          onToggle={() => setShowNew((current) => !current)}
          t={t}
          hint={t("auth.passwordRule")}
          enterKeyHint="next"
        />
        <PasswordField
          id="auth-reset-confirm"
          name="new-password-confirm"
          errorField="new_password_confirm"
          label={t("token.confirmNewPassword")}
          value={confirmPassword}
          onChange={(event) => { setConfirmPassword(event.target.value); onClearFieldError?.("new_password_confirm"); }}
          autoComplete="new-password"
          placeholder={t("auth.confirmPasswordPlaceholder")}
          error={error}
          show={showConfirm}
          onToggle={() => setShowConfirm((current) => !current)}
          t={t}
          enterKeyHint="go"
        />

        <AccountFormAlert error={error} message="" />
        <button className="auth-v2-primary" type="submit" disabled={busy || submitting} aria-busy={submitting || undefined}>
          {submitting && <span className="auth-v2-spinner auth-v2-spinner-light" aria-hidden="true" />}
          <span>{submitting ? t("auth.working") : t("auth.resetCodeAction")}</span>
        </button>
      </form>

      <div className="auth-v2-sent-actions">
        <button className="auth-v2-secondary" type="button" disabled={busy || submitting} onClick={onUseAnotherEmail}>
          {t("auth.codeChangeEmail")}
        </button>
      </div>
    </div>
  );
}

function oauthMessageKey(outcome, code) {
  if (outcome === "cancelled") return "auth.oauthCancelled";
  const keys = {
    account_link_required: "auth.oauthAccountLink",
    configuration: "auth.oauthConfiguration",
    email_verification_required: "auth.oauthEmailVerificationRequired",
    flow_invalid: "auth.oauthFlow",
    google_managed_email_required: "auth.oauthGoogleManagedEmail",
    identity_already_linked: "auth.oauthIdentityAlreadyLinked",
    rate_limited: "auth.oauthRateLimited",
    registration_unavailable: "auth.oauthRegistration",
    signup_required: "auth.oauthSignupRequired",
    provider_error: "auth.oauthProviderError"
  };
  return keys[code] || "auth.oauthProviderError";
}

export function AuthPage({ onAuthed, completionUser = null, onSignOut = null, notice = "", onDismissNotice = null }) {
  const { locale, direction, setLocale, t } = useI18n();
  const location = useLocation();
  const navigate = useNavigate();
  const [mode, setMode] = useState(() => (completionUser ? "complete" : (authModeFromPath(location.pathname) || "login")));
  // Explicit per-flow form isolation: switching between Login, Registration,
  // Forgot Password, and Profile Completion can never leak typed values.
  const [loginForm, setLoginForm] = useState(() => ({ ...EMPTY_LOGIN_FORM }));
  const [signupFormState, setSignupFormState] = useState(() => ({ ...EMPTY_SIGNUP_FORM }));
  const [forgotForm, setForgotForm] = useState(() => ({ ...EMPTY_FORGOT_FORM }));
  const [completeForm, setCompleteForm] = useState(() => {
    const path = completionUser?.cohort ? educationPathFor(completionUser.cohort) : null;
    return {
      ...EMPTY_COMPLETE_FORM,
      username: completionUser?.username || "",
      name: completionUser?.name || "",
      collegeId: path?.collegeId || "",
      specialtyId: path?.specialtyId || "",
      cohortId: completionUser?.cohort?.id || ""
    };
  });
  const form = /** @type {Record<string, any>} */ (
    mode === "signup"
      ? signupFormState
      : mode === "forgot"
        ? forgotForm
        : mode === "complete"
          ? completeForm
          : loginForm
  );

  const setActiveForm = useCallback((updater) => {
    if (mode === "signup") setSignupFormState(updater);
    else if (mode === "forgot") setForgotForm(updater);
    else if (mode === "complete") setCompleteForm(updater);
    else setLoginForm(updater);
  }, [mode]);

  const [cohorts, setCohorts] = useState([]);
  const [cohortLoading, setCohortLoading] = useState(true);
  const [cohortError, setCohortError] = useState(false);
  const [cohortRetry, setCohortRetry] = useState(0);
  const [providers, setProviders] = useState({ google: null, apple: false, telegram: false, googleClientId: "", passkeys: true });
  const [demoEnabled, setDemoEnabled] = useState(false);
  const [demoLoading, setDemoLoading] = useState(false);
  const [telegramPending, setTelegramPending] = useState(null);
  const [errorState, setErrorState] = useState(null);
  const [messageState, setMessageState] = useState(null);
  const [verificationPending, setVerificationPending] = useState(false);
  const [verificationEmail, setVerificationEmail] = useState("");
  const [resetStage, setResetStage] = useState("email");
  const flowGenerationRef = useRef(0);

  useEffect(() => {
    if (completionUser || mode !== "forgot" || resetStage !== "email") return undefined;
    let active = true;
    const gen = flowGenerationRef.current;
    passkeysApi.getPasswordResetGrant().then((payload) => {
      if (!active || flowGenerationRef.current !== gen || !payload?.active) return;
      if (typeof payload.email === "string" && payload.email) {
        setForgotForm((current) => ({ ...current, email: payload.email }));
      }
      setResetStage("password");
    }).catch(() => undefined);
    return () => { active = false; };
  }, [completionUser, mode, resetStage]);

  const [loading, setLoading] = useState(false);
  const [socialLoading, setSocialLoading] = useState("");
  const [passkeyLoading, setPasskeyLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [slowRequest, setSlowRequest] = useState(false);
  const [deliveryState, setDeliveryState] = useState("");
  const [stepMotion, setStepMotion] = useState("");
  const pendingFocus = useRef("");
  const headingRef = useRef(null);
  const submitting = useRef(false);
  const socialRequest = useRef(null);
  const socialTimeout = useRef(null);
  const passkeyAvailable = isPasskeySupported() && providers.passkeys !== false;
  const requiresName = !completionUser || completionUser.requiredProfileFields.includes("full_name");
  const requiresCohort = !completionUser || completionUser.requiredProfileFields.includes("cohort");
  const requiresUsername = Boolean(completionUser?.usernameRequired);

  // Derive localized errors and messages from structured state so switching
  // Arabic <-> English immediately updates every visible validation or server error.
  const error = useMemo(() => {
    if (!errorState) return null;
    if (errorState.kind === "key") {
      return {
        message: t(errorState.key, errorState.vars),
        fields: {},
        code: errorState.code || ""
      };
    }
    if (errorState.kind === "fieldKeys") {
      const fields = {};
      for (const [field, key] of Object.entries(errorState.fieldKeys || {})) {
        fields[field] = [t(key)];
      }
      const messages = Object.values(fields).flat();
      if (!messages.length) return null;
      return { message: messages[0], fields, code: "client_validation" };
    }
    if (errorState.kind === "client") {
      const targetForm = errorState.mode === "signup"
        ? signupFormState
        : errorState.mode === "forgot"
          ? forgotForm
          : errorState.mode === "complete"
            ? completeForm
            : loginForm;
      const fresh = validateAuthForm({
        mode: errorState.mode,
        form: targetForm,
        t,
        requiresName,
        requiresCohort,
        requiresUsername
      });
      const fields = Object.fromEntries(
        (errorState.fields || []).filter((key) => fresh[key]).map((key) => [key, fresh[key]])
      );
      const messages = Object.values(fields).flat();
      if (!messages.length) return null;
      return { message: messages[0], fields, code: "client_validation" };
    }
    if (errorState.kind === "server") {
      const normalized = normalizeAuthError(errorState.raw, { t, mode: errorState.mode || mode });
      const cleared = new Set(errorState.clearedFields || []);
      if (!cleared.size) return normalized;
      const remainingFields = Object.fromEntries(
        Object.entries(normalized.fields || {}).filter(([key]) => !cleared.has(key))
      );
      const remainingMessages = Object.values(remainingFields).flat();
      const hadFields = Object.keys(normalized.fields || {}).length > 0;
      if (hadFields && !remainingMessages.length) {
        return normalized.code ? { ...normalized, fields: {}, message: "" } : null;
      }
      return {
        ...normalized,
        fields: remainingFields,
        message: remainingMessages.length ? remainingMessages[0] : normalized.message
      };
    }
    return null;
  }, [completeForm, errorState, forgotForm, loginForm, mode, requiresCohort, requiresName, requiresUsername, signupFormState, t]);

  const message = useMemo(
    () => (messageState ? t(messageState.key, messageState.vars) : ""),
    [messageState, t]
  );

  const lastRoutePathRef = useRef(location.pathname);
  useEffect(() => {
    if (completionUser) return;
    if (lastRoutePathRef.current === location.pathname) return;
    lastRoutePathRef.current = location.pathname;
    const routeMode = authModeFromPath(location.pathname);
    if (routeMode) {
      flowGenerationRef.current += 1;
      setMode(routeMode);
      setErrorState(null);
      setMessageState(null);
      setVerificationPending(false);
      setVerificationEmail("");
      setResetStage("email");
      setShowPassword(false);
      setShowConfirm(false);
      setLoading(false);
      submitting.current = false;
      setPasskeyLoading(false);
      socialRequest.current = null;
      setSocialLoading("");
    }
  }, [completionUser, location.pathname]);

  // Creating an account is two screens over one form: the account, then the
  // study path. Both stay mounted so nothing typed is lost moving between them;
  // only the second one sends anything. The screen shown follows the history
  // entry, but the second one is only ever shown over a complete first one --
  // a reload or a Forward press cannot land on it with the account half-typed.
  const historyStep = location.state?.[SIGNUP_STEP_STATE] === 2 ? 2 : 1;
  const accountStepComplete = mode === "signup"
    && Object.keys(fieldsForSignupStep(validateAuthForm({ mode: "signup", form: signupFormState, t }), 1)).length === 0;
  const signupStep = mode === "signup" && historyStep === 2 && accountStepComplete ? 2 : 1;
  // The direction of a change is known only by comparing with the last screen
  // shown, whichever way the change came (a button or the browser's Back).
  const [shownStep, setShownStep] = useState(signupStep);
  if (shownStep !== signupStep) {
    setShownStep(signupStep);
    setStepMotion(signupStep > shownStep ? "forward" : "back");
  }

  const [qrOpen, setQrOpen] = useState(false);

  const heading = useMemo(() => ({
    login: [t("auth.signInTitle"), t("auth.signInSubtitle")],
    // The code screen follows the second step but is about the account.
    signup: signupStep === 1 || verificationPending
      ? [t("auth.createTitle"), t("auth.createSubtitle")]
      : [t("auth.profileTitle"), t("auth.profileSubtitle")],
    forgot: [t("auth.forgotTitle"), t("auth.forgotSubtitle")],
    complete: requiresUsername
      ? [t("auth.usernameTitle"), t("auth.usernameSubtitle")]
      : [t("auth.completeTitle"), t("auth.completeSubtitle")]
  })[mode], [mode, requiresUsername, signupStep, verificationPending, t]);

  const selectableCohorts = useMemo(() => cohorts.filter(isSelectableStudyPath), [cohorts]);
  const colleges = useMemo(() => uniqueEducationOptions(selectableCohorts, "college", locale), [selectableCohorts, locale]);
  const specialties = useMemo(() => {
    const values = new Map();
    selectableCohorts.filter((cohort) => educationPathFor(cohort).collegeId === form.collegeId).forEach((cohort) => {
      const path = educationPathFor(cohort, locale);
      if (!values.has(path.specialtyId)) values.set(path.specialtyId, { id: path.specialtyId, label: path.specialtyLabel });
    });
    return [...values.values()];
  }, [selectableCohorts, form.collegeId, locale]);

  const availableCohorts = useMemo(
    () => selectableCohorts.filter((cohort) => {
      const path = educationPathFor(cohort);
      return path.collegeId === form.collegeId && path.specialtyId === form.specialtyId;
    }),
    [selectableCohorts, form.collegeId, form.specialtyId]
  );

  useEffect(() => {
    let active = true;
    setCohortLoading(true);
    setCohortError(false);
    authApi.listCohorts().then((items) => {
      if (!active) return;
      setCohorts(items);
    }).catch(() => {
      if (!active) return;
      setCohorts([]);
      setCohortError(true);
    }).finally(() => {
      if (active) setCohortLoading(false);
    });
    return () => { active = false; };
  }, [cohortRetry]);

  useEffect(() => {
    let active = true;
    authApi.oauthProviders().then((status) => { if (active) setProviders(status); }).catch(() => { if (active) setProviders({ google: false, apple: false, telegram: false, googleClientId: "", passkeys: true }); });
    authApi.demoStatus().then((status) => { if (active) setDemoEnabled(Boolean(status?.enabled)); }).catch(() => { if (active) setDemoEnabled(false); });
    return () => { active = false; };
  }, []);

  // Returning from a provider (via bfcache, Back button, or switching back
  // into a PWA after an external browser hand-off) must never leave the
  // provider button stuck in a spinner with every control disabled.
  useEffect(() => {
    function resetSocialHandOff() {
      if (socialTimeout.current) {
        window.clearTimeout(socialTimeout.current);
        socialTimeout.current = null;
      }
      if (!socialRequest.current) return;
      socialRequest.current = null;
      setSocialLoading("");
    }
    function onVisibilityChange() {
      if (document.visibilityState === "visible") resetSocialHandOff();
    }
    window.addEventListener("pageshow", resetSocialHandOff);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      if (socialTimeout.current) {
        window.clearTimeout(socialTimeout.current);
        socialTimeout.current = null;
      }
      window.removeEventListener("pageshow", resetSocialHandOff);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const outcome = params.get("oauth");
    if (!outcome) return;
    const provider = params.get("provider") || "";
    const code = params.get("oauth_error") || "";
    if (outcome === "signup_pending" && provider === "telegram" && !completionUser) {
      let active = true;
      authApi.getTelegramPendingSignup()
        .then((pending) => {
          if (!active) return;
          setTelegramPending(pending);
          setErrorState(null);
          setMessageState(null);
        })
        .catch(() => {
          if (!active) return;
          setErrorState({ kind: "key", key: "auth.telegramPendingExpired", code: "pending_signup_expired" });
        });
      window.history.replaceState(window.history.state, "", `${window.location.pathname}${window.location.hash}`);
      return () => { active = false; };
    }
    if (outcome === "cancelled") setMessageState({ key: oauthMessageKey(outcome, "") });
    if (outcome === "error") setErrorState({ kind: "key", key: oauthMessageKey(outcome, code), code: code || "provider_error" });
    // The provider button carries the policy acceptance, so this outcome now
    // means the acceptance never reached the backend at all (a stale client, a
    // hand-written request). The create-account screen is where the reader can
    // see the policies and state the acceptance in full, so send them there.
    if (outcome === "error" && code === "signup_required" && !completionUser) setMode("signup");
    window.history.replaceState(window.history.state, "", `${window.location.pathname}${window.location.hash}`);
    return undefined;
  }, [completionUser]);

  useEffect(() => { document.title = `${heading[0]} — Lock-in`; }, [heading]);

  // Runs after a step change has rendered, when the screen being moved to is
  // visible and can actually take focus. The heading is focused on a plain
  // move so a screen reader announces the new screen; a field is focused when
  // a message sent the reader back to change it.
  const focusedStep = useRef(signupStep);
  useEffect(() => {
    if (focusedStep.current === signupStep) return;
    focusedStep.current = signupStep;
    const target = pendingFocus.current || "heading";
    pendingFocus.current = "";
    if (target === "none") return;
    if (target === "heading") {
      headingRef.current?.focus({ preventScroll: true });
      window.scrollTo({ top: 0 });
    } else {
      focusAuthField(target);
    }
  }, [signupStep]);

  // A request that is taking its time says so, once, without moving anything.
  useEffect(() => {
    if (!loading) return undefined;
    const timer = setTimeout(() => setSlowRequest(true), SLOW_REQUEST_MS);
    return () => {
      clearTimeout(timer);
      setSlowRequest(false);
    };
  }, [loading]);

  const historyTarget = { pathname: location.pathname, search: location.search };
  function historyStateWithout() {
    const { [SIGNUP_STEP_STATE]: _removed, ...rest } = location.state || {};
    return Object.keys(rest).length ? rest : null;
  }

  /** Back to the account screen, by the same history step the browser would take. */
  function leaveStudyPathStep() {
    if (historyStep === 2) navigate(-1);
  }

  function goToSignupStep(nextStep, focusTarget = "heading") {
    setErrorState(null);
    setMessageState(null);
    pendingFocus.current = focusTarget;
    if (nextStep === 2) {
      // An entry left over from a reload is reused rather than stacked, so one
      // Back press always leads back to the account screen.
      navigate(historyTarget, { state: { ...(location.state || {}), [SIGNUP_STEP_STATE]: 2 }, replace: historyStep === 2 });
    } else {
      leaveStudyPathStep();
    }
  }

  function changeLanguage(value) {
    const nextLocale = normalizeLocale(value);
    setLocale(nextLocale);
    void loadLocaleMessages(nextLocale);
  }

  // Editing a box answers its own complaint. Clearing only that field's message
  // leaves every other one standing, so fixing one mistake never hides the next.
  const clearFieldError = useCallback((...fieldKeys) => {
    setErrorState((current) => {
      if (!current) return current;
      if (current.kind === "client") {
        const remaining = (current.fields || []).filter((key) => !fieldKeys.includes(key));
        return remaining.length ? { ...current, fields: remaining } : null;
      }
      if (current.kind === "fieldKeys") {
        const nextKeys = { ...(current.fieldKeys || {}) };
        let changed = false;
        for (const key of fieldKeys) if (key in nextKeys) { delete nextKeys[key]; changed = true; }
        if (!changed) return current;
        return Object.keys(nextKeys).length ? { ...current, fieldKeys: nextKeys } : null;
      }
      if (current.kind === "server") {
        const cleared = new Set([...(current.clearedFields || []), ...fieldKeys]);
        return { ...current, clearedFields: [...cleared] };
      }
      return current;
    });
  }, []);

  function updateForm(field, value) {
    setActiveForm((current) => ({ ...current, [field]: value }));
    clearFieldError(...(FORM_FIELD_ERRORS[field] || []));
  }

  // Arm WebAuthn Conditional UI on the login screen so tapping the email field
  // offers saved Face ID / Touch ID / Android Passkeys right above the keyboard.
  useEffect(() => {
    if (completionUser || mode !== "login" || verificationPending || !passkeyAvailable) return undefined;
    let disposed = false;
    const gen = flowGenerationRef.current;
    const controller = new AbortController();
    void (async () => {
      if (!(await isConditionalMediationAvailable()) || disposed) return;
      try {
        const challenge = await passkeysApi.passkeyLoginOptions({ remember: loginForm.remember });
        if (disposed || flowGenerationRef.current !== gen) return;
        const credential = await getPasskeyCredential(challenge.options, {
          mediation: "conditional",
          signal: controller.signal
        });
        if (disposed || flowGenerationRef.current !== gen) return;
        setPasskeyLoading(true);
        const result = await passkeysApi.passkeyLoginVerify({
          challengeId: challenge.challenge_id,
          credential
        });
        if (!disposed && flowGenerationRef.current === gen && result.user) {
          onAuthed(result.user, { newSession: true });
        }
      } catch {
        // Conditional UI is passive; cancellations or aborts stay silent.
      } finally {
        if (!disposed && flowGenerationRef.current === gen) setPasskeyLoading(false);
      }
    })();
    return () => {
      disposed = true;
      controller.abort();
    };
  }, [completionUser, loginForm.remember, mode, onAuthed, passkeyAvailable, verificationPending]);

  // Google One Tap / FedCM on desktop & Android Chrome when Google is enabled.
  // Skipped in iOS standalone PWAs where the standard OAuth redirect is safer.
  useEffect(() => {
    const clientId = providers.googleClientId;
    const win = /** @type {any} */ (typeof window !== "undefined" ? window : null);
    const isStandaloneIos = Boolean(win?.navigator?.standalone);
    if (completionUser || mode !== "login" || verificationPending || !providers.google || !clientId || isStandaloneIos) {
      return undefined;
    }
    let cancelled = false;
    const gen = flowGenerationRef.current;
    const initOneTap = () => {
      if (cancelled || !win?.google?.accounts?.id) return;
      try {
        win.google.accounts.id.initialize({
          client_id: clientId,
          use_fedcm_for_prompt: true,
          cancel_on_tap_outside: true,
          callback: async (response) => {
            if (cancelled || flowGenerationRef.current !== gen || !response?.credential) return;
            setSocialLoading("google");
            setErrorState(null);
            try {
              const result = await passkeysApi.googleOneTap({
                credential: response.credential,
                preferredLanguage: locale,
                remember: loginForm.remember,
                acceptPolicies: true
              });
              if (!cancelled && flowGenerationRef.current === gen && result.user) {
                onAuthed(result.user, { newSession: true });
              }
            } catch (nextError) {
              if (!cancelled && flowGenerationRef.current === gen) {
                setErrorState({ kind: "server", mode: "login", raw: nextError });
              }
            } finally {
              if (!cancelled && flowGenerationRef.current === gen) setSocialLoading("");
            }
          }
        });
        win.google.accounts.id.prompt();
      } catch {
        // Fall back quietly to the standard Google OAuth button.
      }
    };
    if (win?.google?.accounts?.id) {
      initOneTap();
      return () => {
        cancelled = true;
        try { win?.google?.accounts?.id?.cancel?.(); } catch { /* ignore */ }
      };
    }
    let script = /** @type {HTMLScriptElement | null} */ (document.querySelector('script[data-lockin-gsi="1"]'));
    if (!script) {
      script = document.createElement("script");
      script.src = "https://accounts.google.com/gsi/client";
      script.async = true;
      script.defer = true;
      script.dataset.lockinGsi = "1";
      document.head.appendChild(script);
    }
    script.addEventListener("load", initOneTap, { once: true });
    return () => {
      cancelled = true;
      script?.removeEventListener("load", initOneTap);
      try { win?.google?.accounts?.id?.cancel?.(); } catch { /* ignore */ }
    };
  }, [completionUser, locale, loginForm.remember, mode, onAuthed, providers.google, providers.googleClientId, verificationPending]);

  function changeMode(nextMode) {
    onDismissNotice?.();
    flowGenerationRef.current += 1;
    if (mode === "forgot" && nextMode !== "forgot" && resetStage === "password") {
      passkeysApi.clearPasswordResetGrant();
    }
    // Reset the target flow's transient state so values never leak across flows.
    if (nextMode === "signup") {
      setSignupFormState({ ...EMPTY_SIGNUP_FORM });
    } else if (nextMode === "forgot") {
      setForgotForm({ ...EMPTY_FORGOT_FORM });
    } else if (nextMode === "login") {
      setLoginForm((current) => ({ ...EMPTY_LOGIN_FORM, remember: current.remember }));
    }
    setMode(nextMode);
    setErrorState(null);
    setMessageState(null);
    setVerificationPending(false);
    setVerificationEmail("");
    setResetStage("email");
    setShowPassword(false);
    setShowConfirm(false);
    setDeliveryState("");
    if (historyStep === 2) navigate(historyTarget, { replace: true, state: historyStateWithout() });
    setStepMotion("");
    pendingFocus.current = "none";
    submitting.current = false;
    setLoading(false);
    if (socialTimeout.current) {
      window.clearTimeout(socialTimeout.current);
      socialTimeout.current = null;
    }
    socialRequest.current = null;
    setSocialLoading("");
    setPasskeyLoading(false);
    window.scrollTo({ top: 0 });
  }

  async function beginPasskeyLogin() {
    if (passkeyLoading || submitting.current || loading || socialRequest.current) return;
    const gen = flowGenerationRef.current;
    setPasskeyLoading(true);
    setErrorState(null);
    setMessageState(null);
    try {
      // Discoverable resident passkeys do not require or depend on the email
      // input, so any text currently in the email field never blocks Passkey login.
      const challenge = await passkeysApi.passkeyLoginOptions({
        remember: loginForm.remember
      });
      if (flowGenerationRef.current !== gen) return;
      const credential = await getPasskeyCredential(challenge.options, { mediation: "optional" });
      if (flowGenerationRef.current !== gen) return;
      const result = await passkeysApi.passkeyLoginVerify({
        challengeId: challenge.challenge_id,
        credential
      });
      if (flowGenerationRef.current !== gen) return;
      if (result.user) onAuthed(result.user, { newSession: true });
    } catch (nextError) {
      if (flowGenerationRef.current !== gen) return;
      if (nextError?.name !== "AbortError" && nextError?.name !== "NotAllowedError") {
        setErrorState({ kind: "server", mode: "login", raw: nextError });
      }
    } finally {
      if (flowGenerationRef.current === gen) setPasskeyLoading(false);
    }
  }

  async function beginSocial(provider) {
    if (provider === "google" && providers.google !== true) return;
    if (socialRequest.current || submitting.current || loading) return;
    if (passkeyLoading) return;
    const gen = flowGenerationRef.current;
    const request = Symbol("oauth-start");
    socialRequest.current = request;
    setErrorState(null);
    setMessageState(null);
    setSocialLoading(provider);
    try {
      const { isNativeApp } = await import("../../platform/mobile/bridge.js");
      if (isNativeApp() && provider === "google") {
        const { isNativeGoogleSignInAvailable, requestNativeGoogleIdToken } = await import("../../platform/mobile/nativeAuth.js");
        if (isNativeGoogleSignInAvailable() && providers.googleClientId) {
          const idToken = await requestNativeGoogleIdToken(providers.googleClientId);
          if (socialRequest.current !== request || flowGenerationRef.current !== gen) return;
          const { user: authedUser } = await authApi.mobileGoogleLogin({
            credential: idToken,
            preferredLanguage: locale,
            remember: loginForm.remember,
            acceptPolicies: true,
          });
          if (socialRequest.current !== request || flowGenerationRef.current !== gen) return;
          socialRequest.current = null;
          setSocialLoading("");
          onAuthed(authedUser);
          return;
        }
      }
      rememberPostAuthRoute(`${location.pathname}${location.search}`);
      const authorizationUrl = await authApi.startOAuth(provider, {
        intent: mode === "signup" ? "register" : "login",
        preferredLanguage: locale,
        remember: loginForm.remember,
        acceptPolicies: true
      });
      if (isNativeApp()) {
        if (socialRequest.current !== request || flowGenerationRef.current !== gen) return;
        const { openExternalInAppBrowser } = await import("../../platform/mobile/nativeAuth.js");
        await openExternalInAppBrowser(authorizationUrl);
        socialRequest.current = null;
        setSocialLoading("");
        return;
      }
      if (socialRequest.current !== request || flowGenerationRef.current !== gen) return;
      window.location.assign(authorizationUrl);
      socialTimeout.current = window.setTimeout(() => {
        socialTimeout.current = null;
        if (socialRequest.current !== request || flowGenerationRef.current !== gen) return;
        socialRequest.current = null;
        setSocialLoading("");
        setErrorState({ kind: "key", key: "auth.oauthStuck", code: "oauth_stuck" });
      }, 12_000);
    } catch (nextError) {
      if (socialRequest.current !== request || flowGenerationRef.current !== gen) return;
      socialRequest.current = null;
      setErrorState({ kind: "server", mode, raw: nextError });
      setSocialLoading("");
    }
  }

  async function resendVerification(emailOverride = "") {
    if (submitting.current || loading) return false;
    const targetEmail = (emailOverride || verificationEmail || form.email || "").trim();
    const gen = flowGenerationRef.current;
    submitting.current = true;
    setLoading(true);
    setErrorState(null);
    try {
      const result = await authApi.resendVerification(targetEmail);
      if (flowGenerationRef.current !== gen) return false;
      setDeliveryState(result?.email_delivery || "");
      setMessageState({ key: "auth.verificationSent" });
      return true;
    } catch (nextError) {
      if (flowGenerationRef.current !== gen) return false;
      setErrorState({ kind: "server", mode, raw: nextError });
      return false;
    } finally {
      if (flowGenerationRef.current === gen) {
        submitting.current = false;
        setLoading(false);
      }
    }
  }

  async function resendPasswordReset() {
    if (submitting.current || loading) return false;
    const gen = flowGenerationRef.current;
    submitting.current = true;
    setLoading(true);
    setErrorState(null);
    try {
      const result = await authApi.requestPasswordReset(forgotForm.email.trim());
      if (flowGenerationRef.current !== gen) return false;
      setDeliveryState(result?.email_delivery || "");
      setMessageState({ key: "auth.resetSent" });
      return true;
    } catch (nextError) {
      if (flowGenerationRef.current !== gen) return false;
      setErrorState({ kind: "server", mode: "forgot", raw: nextError });
      return false;
    } finally {
      if (flowGenerationRef.current === gen) {
        submitting.current = false;
        setLoading(false);
      }
    }
  }

  /** Send a fresh code and open the screen that asks for it. */
  async function startVerification() {
    const email = (form.email || "").trim();
    if (!email) {
      reportFieldErrors(
        { kind: "fieldKeys", fieldKeys: { email: "auth.errorRequired" } },
        { email: [t("auth.errorRequired")] }
      );
      return;
    }
    const sent = await resendVerification(email);
    if (sent) {
      setVerificationEmail(email);
      setVerificationPending(true);
    }
  }

  function reportFieldErrors(nextErrorState, resolvedFields) {
    setErrorState(nextErrorState);
    const target = firstInvalidField(resolvedFields, mode);
    if (target && mode === "signup" && signupStepForField(target) !== signupStep) {
      pendingFocus.current = target;
      leaveStudyPathStep();
      return;
    }
    if (target) focusAuthField(target);
  }

  async function handleSubmit(event) {
    event.preventDefault();
    if (submitting.current || loading || socialRequest.current || socialLoading) return;
    if (passkeyLoading) return;
    const gen = flowGenerationRef.current;
    const submitMode = mode;
    submitting.current = true;
    onDismissNotice?.();
    setErrorState(null);
    setMessageState(null);

    const allInvalid = validateAuthForm({ mode: submitMode, form, t, requiresName, requiresCohort, requiresUsername });
    const accountStep = mode === "signup" && signupStep === 1;
    const invalid = accountStep ? fieldsForSignupStep(allInvalid, 1) : allInvalid;
    if (Object.keys(invalid).length) {
      submitting.current = false;
      reportFieldErrors(
        { kind: "client", mode: submitMode, fields: Object.keys(invalid) },
        invalid
      );
      return;
    }
    if (accountStep) {
      submitting.current = false;
      goToSignupStep(2);
      return;
    }

    setLoading(true);
    try {
      if (submitMode === "forgot") {
        const result = await authApi.requestPasswordReset(forgotForm.email.trim());
        if (flowGenerationRef.current !== gen) return;
        setDeliveryState(result?.email_delivery || "");
        setMessageState({ key: "auth.resetSent" });
        setResetStage("code");
      } else if (submitMode === "signup") {
        const email = signupFormState.email.trim();
        const created = await authApi.register({
          fullName: signupFormState.name.trim(),
          email,
          password: signupFormState.password,
          passwordConfirm: signupFormState.confirm,
          preferredLanguage: locale,
          cohortId: signupFormState.cohortId,
          acceptPolicies: signupFormState.acceptPolicies
        });
        if (flowGenerationRef.current !== gen) return;
        setDeliveryState(created?.email_delivery || "");
        setMessageState(null);
        setVerificationEmail(email);
        setVerificationPending(true);
      } else if (submitMode === "complete") {
        const nextUser = await authApi.updateProfile({
          username: requiresUsername ? completeForm.username.trim() : undefined,
          fullName: !requiresUsername && requiresName ? completeForm.name.trim() : undefined,
          cohortId: !requiresUsername && requiresCohort ? completeForm.cohortId : undefined,
          preferredLanguage: locale
        });
        if (flowGenerationRef.current !== gen) return;
        onAuthed(nextUser, { newSession: false });
      } else {
        const result = await authApi.login({
          email: loginForm.email.trim(),
          password: loginForm.password,
          remember: loginForm.remember
        });
        if (flowGenerationRef.current !== gen) return;
        onAuthed(result.user, { newSession: true });
      }
    } catch (nextError) {
      if (flowGenerationRef.current !== gen) return;
      const normalized = normalizeAuthError(nextError, { t, mode: submitMode });
      reportFieldErrors({ kind: "server", mode: submitMode, raw: nextError }, normalized.fields);
    } finally {
      if (flowGenerationRef.current === gen) {
        submitting.current = false;
        setLoading(false);
      }
    }
  }

  const beginDemoLogin = useCallback(async () => {
    if (submitting.current || demoLoading) return;
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      setErrorState({
        kind: "server",
        mode: "login",
        raw: new Error(t("auth.demoOfflineError")),
        clearedFields: []
      });
      return;
    }
    setErrorState(null);
    setMessageState(null);
    setDemoLoading(true);
    try {
      const result = await authApi.demoLogin({ preferredLanguage: locale });
      if (result?.user) {
        onAuthed(result.user);
      }
    } catch (err) {
      setErrorState({ kind: "server", mode: "login", raw: err, clearedFields: [] });
    } finally {
      setDemoLoading(false);
    }
  }, [demoLoading, locale, onAuthed, t]);

  const busy = loading || Boolean(socialLoading) || passkeyLoading || demoLoading;
  const signedUp = verificationPending && (mode === "signup" || mode === "login");
  const resettingWithCode = mode === "forgot" && resetStage !== "email";
  // Only immutable staging builds preview the unconfigured Google button.
  const googleAvailable = providers.google === true;
  const showGoogle = googleAvailable || STAGING_GOOGLE_PREVIEW;
  const showTelegram = providers.telegram === true;
  const showSocialProvider = showGoogle || showTelegram;
  const showAltMethods = !signedUp && !resettingWithCode && !telegramPending && (
    mode === "login" || (mode === "signup" && signupStep === 1 && showSocialProvider)
  );
  const signupForm = mode === "signup" && !signedUp;
  const studyPathVisible = mode === "complete" && !requiresUsername && requiresCohort;

  const nameField = (
    <div className="auth-v2-field">
      <label htmlFor="auth-name">{t("auth.fullName")}</label>
      <input id="auth-name" name="name" type="text" value={form.name} onChange={(event) => updateForm("name", event.target.value)} autoComplete="name" autoCapitalize="words" enterKeyHint="next" placeholder={t("auth.fullNamePlaceholder")} {...fieldErrorAttributes(error, "full_name", "auth-name-error")} />
      <AccountFieldErrors error={error} field="full_name" id="auth-name-error" />
    </div>
  );

  const emailField = (
    <div className="auth-v2-field">
      <label htmlFor="auth-email">{t("auth.email")}</label>
      <input
        id="auth-email"
        name={mode === "login" ? "username" : "email"}
        className="auth-v2-email"
        type="email"
        dir="ltr"
        value={form.email}
        onChange={(event) => updateForm("email", event.target.value)}
        inputMode="email"
        autoComplete={mode === "login" ? "username webauthn" : mode === "signup" ? "username email" : "email"}
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck="false"
        enterKeyHint={mode === "forgot" ? "send" : "next"}
        placeholder={t("auth.emailPlaceholderLockin")}
        {...fieldErrorAttributes(error, "email", "auth-email-error")}
      />
      <AccountFieldErrors error={error} field="email" id="auth-email-error" />
    </div>
  );

  const studyPathFields = (
    <>
      <div className="auth-v2-field">
        <label htmlFor="auth-college">{t("auth.college")}</label>
        <select id="auth-college" value={form.collegeId} onChange={(event) => { setActiveForm((current) => ({ ...current, collegeId: event.target.value, specialtyId: "", cohortId: "" })); clearFieldError("college", "specialty", "cohort_id"); }} disabled={cohortLoading || !colleges.length || busy} aria-describedby={cohortLoading || cohortError ? "auth-cohort-status" : undefined} {...fieldErrorAttributes(error, "college", "auth-college-error")}>
          <option value="">{cohortLoading ? t("auth.loadingPrograms") : t("auth.chooseCollege")}</option>
          {colleges.map((college) => <option value={college.id} key={college.id}>{college.label}</option>)}
        </select>
        {cohortLoading && <p id="auth-cohort-status" className="auth-v2-cohort-status" role="status">{t("auth.loadingPrograms")}</p>}
        {cohortError && <div id="auth-cohort-status" className="auth-v2-cohort-status auth-v2-cohort-error" role="alert"><span>{t("auth.cohortsUnavailable")}</span><button type="button" onClick={() => setCohortRetry((current) => current + 1)}>{t("common.tryAgain")}</button></div>}
        <AccountFieldErrors error={error} field="college" id="auth-college-error" />
      </div>

      <div className="auth-v2-field">
        <label htmlFor="auth-specialty">{t("auth.specialty")}</label>
        <select id="auth-specialty" value={form.specialtyId} onChange={(event) => { setActiveForm((current) => ({ ...current, specialtyId: event.target.value, cohortId: "" })); clearFieldError("specialty", "cohort_id"); }} disabled={!form.collegeId || cohortLoading || !specialties.length || busy} {...fieldErrorAttributes(error, "specialty", "auth-specialty-error")}>
          <option value="">{form.collegeId ? t("auth.chooseSpecialty") : t("auth.chooseCollegeFirst")}</option>
          {specialties.map((specialty) => <option value={specialty.id} key={specialty.id}>{specialty.label}</option>)}
        </select>
        <AccountFieldErrors error={error} field="specialty" id="auth-specialty-error" />
      </div>

      <div className="auth-v2-field">
        <label htmlFor="auth-cohort">{t("auth.yearBatch")}</label>
        <select id="auth-cohort" value={form.cohortId} onChange={(event) => updateForm("cohortId", event.target.value)} disabled={!form.specialtyId || cohortLoading || !availableCohorts.length || busy} {...fieldErrorAttributes(error, "cohort_id", "auth-cohort-error")}>
          <option value="">{form.specialtyId ? t("auth.chooseYear") : t("auth.chooseSpecialtyFirst")}</option>
          {availableCohorts.map((cohort) => <option value={cohort.id} key={cohort.id}>{educationPathFor(cohort, locale).yearLabel}</option>)}
        </select>
        <AccountFieldErrors error={error} field="cohort_id" id="auth-cohort-error" />
      </div>
    </>
  );

  const submitLabel = loading
    ? (mode === "signup" && signupStep === 2 ? t("auth.creatingAccount") : t("auth.working"))
    : mode === "signup"
      ? (signupStep === 1 ? t("auth.continue") : t("auth.create"))
      : mode === "forgot" ? t("auth.sendReset") : mode === "complete" ? t("auth.continue") : t("auth.signInButton");
  const submitButton = (
    <button className="auth-v2-primary" type="submit" disabled={busy} aria-busy={loading || undefined}>
      {loading && <span className="auth-v2-spinner auth-v2-spinner-light" aria-hidden="true" />}<span>{submitLabel}</span>
    </button>
  );

  return (
    <main className="auth-v2" dir={direction} data-mode={mode} data-reset-stage={mode === "forgot" ? resetStage : undefined}>
      <header className="auth-v2-topbar">
        <a className="auth-v2-brand" href={locale === "en" ? "/en/home/" : "/home/"} aria-label={t("auth.aboutLockin")} {...POLICY_LINK_PROPS}>
          <img src={assetPath("/icons/lockin-logo.svg")} alt="" width="28" height="28" />
          <div><strong>Lock-in</strong><span>{t("auth.platform")}</span></div>
        </a>
        <label className="auth-v2-language">
          <Icon name="globe" size={16} aria-hidden="true" />
          <span className="auth-v2-language-label">{t("auth.language")}</span>
          <select value={locale} onChange={(event) => changeLanguage(event.target.value)} aria-label={t("auth.language")}>
            <option value="ar">{t("auth.languageArabic")}</option>
            <option value="en">{t("auth.languageEnglish")}</option>
          </select>
        </label>
      </header>

      <div className="auth-v2-stage">
        <section className="auth-v2-card" aria-labelledby="auth-v2-title">
          <div className="auth-v2-card-inner">
            {signupForm && (
              <div className="auth-v2-progress">
                <p className="auth-v2-progress-label" id="auth-step-status">
                  {t("auth.stepProgress", { current: signupStep, total: SIGNUP_STEP_COUNT })}
                  <span aria-hidden="true"> · </span>
                  <span>{signupStep === 1 ? t("auth.stepAccount") : t("auth.stepProfile")}</span>
                </p>
                <div className="auth-v2-progress-track" aria-hidden="true">
                  {Array.from({ length: SIGNUP_STEP_COUNT }, (_, index) => (
                    <span key={index} className={index < signupStep ? "is-reached" : undefined} />
                  ))}
                </div>
              </div>
            )}

            {!signedUp && !resettingWithCode && (
              <div className="auth-v2-heading" key={signupForm ? `signup-${signupStep}` : mode} data-motion={signupForm && stepMotion ? stepMotion : undefined}>
                <h1 id="auth-v2-title" ref={headingRef} tabIndex={-1} aria-describedby={signupForm ? "auth-step-status" : undefined}>{heading[0]}</h1>
                <p>{heading[1]}</p>
              </div>
            )}

            {notice && (
              <p className="form-alert error auth-v2-session-notice" role="status" dir="auto">{notice}</p>
            )}

            {signedUp && (
              <VerificationCodeStep
                email={verificationEmail || form.email.trim()}
                error={error}
                message={message}
                busy={busy}
                loading={loading}
                deliveryDelayed={deliveryState === "delayed"}
                t={t}
                onVerified={(user) => onAuthed(user, { newSession: true })}
                onFailed={(nextError) => setErrorState(nextError)}
                onResend={resendVerification}
                onUseAnotherEmail={() => {
                  flowGenerationRef.current += 1;
                  setVerificationPending(false);
                  setVerificationEmail("");
                  setErrorState(null);
                  setMessageState(null);
                  if (mode === "signup" && signupStep !== 1) {
                    pendingFocus.current = "email";
                    leaveStudyPathStep();
                  }
                }}
              />
            )}

            {mode === "forgot" && resetStage === "code" && (
              <PasswordResetCodeStep
                email={forgotForm.email.trim()}
                error={error}
                busy={busy}
                loading={loading}
                deliveryDelayed={deliveryState === "delayed"}
                t={t}
                onCodeVerified={() => {
                  flowGenerationRef.current += 1;
                  setErrorState(null);
                  setMessageState(null);
                  setResetStage("password");
                }}
                onFailed={(nextError) => setErrorState(nextError)}
                onResend={resendPasswordReset}
                onUseAnotherEmail={() => {
                  flowGenerationRef.current += 1;
                  passkeysApi.clearPasswordResetGrant();
                  setResetStage("email");
                  setErrorState(null);
                  setMessageState(null);
                }}
              />
            )}

            {mode === "forgot" && resetStage === "password" && (
              <PasswordResetNewPasswordStep
                email={forgotForm.email.trim()}
                error={error}
                busy={busy}
                t={t}
                onResetComplete={(user) => {
                  flowGenerationRef.current += 1;
                  setResetStage("email");
                  if (user) {
                    onAuthed(user, { newSession: true });
                  } else {
                    changeMode("login");
                    setMessageState({ key: "token.resetSuccess" });
                  }
                }}
                onFailed={(nextError) => setErrorState(nextError)}
                onClearFieldError={clearFieldError}
                onGrantExpired={(nextError) => {
                  flowGenerationRef.current += 1;
                  passkeysApi.clearPasswordResetGrant();
                  setResetStage("email");
                  setErrorState(nextError);
                  setMessageState(null);
                }}
                onUseAnotherEmail={() => {
                  flowGenerationRef.current += 1;
                  passkeysApi.clearPasswordResetGrant();
                  setResetStage("email");
                  setErrorState(null);
                  setMessageState(null);
                }}
              />
            )}

            {telegramPending && !signedUp && (
              <>
                <div className="auth-v2-header">
                  <h1 id="auth-v2-title" dir="auto">{t("auth.telegramSignupTitle")}</h1>
                  <p>{t("auth.telegramSignupSubtitle")}</p>
                </div>
                <Suspense fallback={null}>
                  <TelegramPendingSignupForm
                    pending={telegramPending}
                    cohorts={cohorts}
                    cohortLoading={cohortLoading}
                    cohortError={cohortError}
                    onRetryCohorts={() => setCohortRetry((current) => current + 1)}
                    locale={locale}
                    t={t}
                    onCompleted={(email, nextDelivery) => {
                      setTelegramPending(null);
                      setMode("signup");
                      setVerificationEmail(email);
                      setDeliveryState(nextDelivery);
                      setVerificationPending(true);
                      setMessageState({ key: "auth.accountCreated" });
                    }}
                    onCancel={() => {
                      setTelegramPending(null);
                      setErrorState(null);
                      setMessageState(null);
                    }}
                  />
                </Suspense>
              </>
            )}

            {!signedUp && !resettingWithCode && !telegramPending && (
            <form className="auth-v2-form" onSubmit={handleSubmit} noValidate>
              {mode === "complete" && requiresUsername && (
                <div className="auth-v2-field auth-v2-username-step">
                  <label htmlFor="auth-username">{t("auth.username")}</label>
                  <input
                    id="auth-username"
                    name="username"
                    type="text"
                    dir="ltr"
                    value={form.username}
                    onChange={(event) => updateForm("username", event.target.value.toLowerCase())}
                    autoComplete="username"
                    autoCapitalize="none"
                    spellCheck="false"
                    inputMode="text"
                    pattern="[a-z0-9][a-z0-9_]{2,29}"
                    minLength={3}
                    maxLength={30}
                    placeholder={t("auth.usernamePlaceholder")}
                    {...fieldErrorAttributes(error, "username", "auth-username-error", "auth-username-hint")}
                  />
                  <p id="auth-username-hint" className="auth-v2-cohort-status">{t("auth.usernameHint")}</p>
                  <AccountFieldErrors error={error} field="username" id="auth-username-error" />
                </div>
              )}

              {mode === "complete" && !requiresUsername && requiresName && nameField}
              {studyPathVisible && studyPathFields}

              {mode === "signup" && (
                <>
                  <div className="auth-v2-step" hidden={signupStep !== 1} data-motion={signupStep === 1 && stepMotion ? stepMotion : undefined}>
                    {nameField}
                    {emailField}
                    <PasswordField id="auth-password" name="new-password" label={t("auth.password")} value={form.password} onChange={(event) => updateForm("password", event.target.value)} autoComplete="new-password" placeholder={t("auth.passwordPlaceholder")} error={error} show={showPassword} onToggle={() => setShowPassword((current) => !current)} t={t} hint={t("auth.passwordRule")} enterKeyHint="next" />
                    <PasswordField id="auth-confirm" name="new-password-confirm" label={t("auth.confirmPassword")} value={form.confirm} onChange={(event) => updateForm("confirm", event.target.value)} autoComplete="new-password" placeholder={t("auth.confirmPasswordPlaceholder")} error={error} show={showConfirm} onToggle={() => setShowConfirm((current) => !current)} t={t} enterKeyHint="next" />
                  </div>
                  <div className="auth-v2-step" hidden={signupStep !== 2} data-motion={signupStep === 2 && stepMotion ? stepMotion : undefined}>
                    {studyPathFields}
                    <div>
                      <label className="auth-v2-check auth-v2-policy">
                        <input id="auth-policies" name="accept_policies" type="checkbox" disabled={busy} checked={form.acceptPolicies} onChange={(event) => updateForm("acceptPolicies", event.target.checked)} {...fieldErrorAttributes(error, "accept_policies", "auth-policies-error")} />
                        <span>{t("auth.termsPrefix")} <Link to="/terms" {...POLICY_LINK_PROPS}>{t("auth.terms")}</Link> {t("auth.and")} <Link to="/privacy" {...POLICY_LINK_PROPS}>{t("auth.privacy")}</Link></span>
                      </label>
                      <AccountFieldErrors error={error} field="accept_policies" id="auth-policies-error" />
                    </div>
                  </div>
                </>
              )}

              {(mode === "login" || mode === "forgot") && emailField}

              {mode === "login" && (
                <>
                  <PasswordField
                    id="auth-password"
                    name="password"
                    label={t("auth.password")}
                    value={form.password}
                    onChange={(event) => updateForm("password", event.target.value)}
                    autoComplete="current-password"
                    placeholder={t("auth.passwordPlaceholder")}
                    error={error}
                    show={showPassword}
                    onToggle={() => setShowPassword((current) => !current)}
                    t={t}
                    enterKeyHint="go"
                  />
                  <div className="auth-v2-login-options">
                    <label className="auth-v2-check">
                      <input
                        type="checkbox"
                        name="remember_me"
                        checked={loginForm.remember}
                        onChange={(event) => updateForm("remember", event.target.checked)}
                      />
                      <span>{t("auth.remember")}</span>
                    </label>
                    <button
                      type="button"
                      className="auth-v2-forgot-link"
                      onClick={() => changeMode("forgot")}
                    >
                      {t("auth.forgotPassword")}
                    </button>
                  </div>
                </>
              )}

              <AccountFormAlert error={error} message={verificationPending ? "" : message} />
              {mode === "forgot" && message && deliveryState === "delayed" && (
                <p className="form-alert warning auth-v2-delivery-note" role="status">{t("auth.emailDelayed")}</p>
              )}

              {mode === "login" && error?.code === "invalid_credentials" && (
                <p className="auth-v2-inline-hint">
                  {t("auth.loginVerifyHint")}{" "}
                  <button type="button" disabled={busy} onClick={startVerification}>{t("auth.codeSendNew")}</button>
                </p>
              )}

              {mode === "signup" && signupStep === 2 ? (
                <div className="auth-v2-actions">
                  <button className="auth-v2-secondary" type="button" disabled={busy} onClick={() => goToSignupStep(1)}>
                    <Icon name="chevron-left" size={18} aria-hidden="true" /><span>{t("auth.back")}</span>
                  </button>
                  {submitButton}
                </div>
              ) : submitButton}
              {loading && slowRequest && (
                <p className="auth-v2-slow-note" role="status">{t("auth.stillWorking")}</p>
              )}
            </form>
            )}

            {showAltMethods && (
              <>
                <div className="auth-v2-divider"><span>{t("auth.or")}</span></div>
                <div className="auth-v2-alt-methods" aria-label={t("auth.or")}>
                  {mode === "login" && demoEnabled && (
                    <button
                      type="button"
                      className="auth-v2-social-button auth-v2-demo-button"
                      onClick={() => void beginDemoLogin()}
                      disabled={busy}
                      aria-busy={demoLoading || undefined}
                      data-testid="use-demo-account-button"
                    >
                      {demoLoading
                        ? <span className="auth-v2-spinner" aria-hidden="true" />
                        : <Icon name="user" size={18} aria-hidden="true" />}
                      <span>{demoLoading ? t("auth.demoWorking") : t("auth.useDemoAccount")}</span>
                    </button>
                  )}
                  {showGoogle && (
                    <button
                      type="button"
                      className="auth-v2-social-button"
                      onClick={() => beginSocial("google")}
                      disabled={busy || !googleAvailable}
                      title={!googleAvailable ? t("auth.providerUnavailable") : undefined}
                      aria-busy={socialLoading === "google" || undefined}
                      aria-describedby="auth-social-consent"
                    >
                      <GoogleIcon />
                      <span>{socialLoading === "google" ? t("auth.working") : t("auth.continueGoogle")}</span>
                    </button>
                  )}
                  {showTelegram && (
                    <button
                      type="button"
                      className="auth-v2-social-button auth-v2-telegram-button"
                      onClick={() => beginSocial("telegram")}
                      disabled={busy}
                      aria-busy={socialLoading === "telegram" || undefined}
                      aria-describedby="auth-social-consent"
                    >
                      <TelegramIcon />
                      <span>{socialLoading === "telegram" ? t("auth.working") : t("auth.continueTelegram")}</span>
                    </button>
                  )}
                  {mode === "login" && (
                    <div className="auth-v2-alt-row">
                      {passkeyAvailable && (
                        <button
                          type="button"
                          className="auth-v2-social-button auth-v2-passkey-button"
                          onClick={() => void beginPasskeyLogin()}
                          disabled={busy}
                          aria-busy={passkeyLoading || undefined}
                        >
                          <PasskeyIcon />
                          <span>{passkeyLoading ? t("auth.passkeyWorking") : t("auth.passkeyShort")}</span>
                        </button>
                      )}
                      <button
                        type="button"
                        className="auth-v2-social-button auth-v2-qr-button"
                        onClick={() => setQrOpen(true)}
                        disabled={busy}
                      >
                        <QrCodeIcon />
                        <span>{t("auth.qrCodeShort")}</span>
                      </button>
                    </div>
                  )}
                  {showSocialProvider && (
                    <p className="auth-v2-social-consent" id="auth-social-consent">
                      {t(showTelegram ? "auth.socialConsentMultiPrefix" : "auth.socialConsentPrefix")} <Link to="/terms" {...POLICY_LINK_PROPS}>{t("auth.terms")}</Link> {t("auth.and")} <Link to="/privacy" {...POLICY_LINK_PROPS}>{t("auth.privacy")}</Link>{t("auth.socialConsentSuffix")}
                    </p>
                  )}
                </div>
              </>
            )}

            <div className="auth-v2-switch">
              {mode === "login" && (
                <p>
                  {t("auth.dontHaveAccount")}{" "}
                  <button type="button" onClick={() => changeMode("signup")}>{t("auth.signUpShort")}</button>
                </p>
              )}
              {mode === "signup" && (signupStep === 1 || signedUp) && (
                <p>
                  {t("auth.hasAccount")}{" "}
                  <button type="button" onClick={() => changeMode("login")}>{t("auth.signInButton")}</button>
                </p>
              )}
              {mode === "forgot" && resetStage === "email" && (
                <button className="auth-v2-secondary auth-v2-back-button" type="button" onClick={() => changeMode("login")}>
                  <Icon name="chevron-left" size={17} aria-hidden="true" />
                  <span>{t("auth.backToLogin")}</span>
                </button>
              )}
              {mode === "complete" && onSignOut && (
                <button type="button" onClick={onSignOut}>{t("auth.signOut")}</button>
              )}
            </div>
          </div>
        </section>

        <footer className="auth-v2-footer" aria-label={t("auth.aboutLockin")}>
          <a href={locale === "en" ? "/en/home/" : "/home/"}>{t("auth.exploreLockin")}</a>
          <span className="auth-v2-footer-sep" aria-hidden="true">·</span>
          <a href="/support" {...POLICY_LINK_PROPS}>{t("auth.support")}</a>
          <span className="auth-v2-footer-sep" aria-hidden="true">·</span>
          <a href="/terms" {...POLICY_LINK_PROPS}>{t("auth.legal")}</a>
        </footer>
      </div>

      {qrOpen && (
        <Suspense fallback={null}>
          <QrLoginModal
            open={qrOpen}
            remember={loginForm.remember}
            onClose={() => setQrOpen(false)}
            onAuthed={(user, options) => {
              setQrOpen(false);
              onAuthed(user, options);
            }}
          />
        </Suspense>
      )}
    </main>
  );
}
