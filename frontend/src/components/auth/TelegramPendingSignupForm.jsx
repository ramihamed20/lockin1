import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { authApi } from "../../lib/api.js";
import { educationPathFor, isSelectableStudyPath, uniqueEducationOptions } from "../../lib/educationPath.js";
import { AccountFieldErrors, AccountFormAlert, fieldErrorAttributes } from "../account/AccountFormErrors.jsx";
import { normalizeAuthError } from "../../lib/authValidation.js";

const POLICY_LINK_PROPS = Object.freeze({ target: "_blank", rel: "noopener noreferrer" });

function sanitizeUsernameCandidate(raw) {
  if (!raw || typeof raw !== "string") return "";
  const cleaned = raw.trim().toLowerCase().replace(/[^a-z0-9_]/g, "");
  if (cleaned.length < 3 || !/^[a-z0-9]/.test(cleaned)) return "";
  return cleaned.slice(0, 30);
}

export default function TelegramPendingSignupForm({
  pending,
  cohorts,
  cohortLoading,
  cohortError,
  onRetryCohorts,
  locale,
  t,
  onCompleted,
  onCancel
}) {
  const [email, setEmail] = useState("");
  const [fullName, setFullName] = useState(() => pending?.display_name || "");
  const [username, setUsername] = useState(() => sanitizeUsernameCandidate(pending?.username || ""));
  const [collegeId, setCollegeId] = useState("");
  const [specialtyId, setSpecialtyId] = useState("");
  const [cohortId, setCohortId] = useState("");
  const [acceptPolicies, setAcceptPolicies] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorState, setErrorState] = useState(null);

  const error = useMemo(() => {
    if (!errorState) return null;
    if (errorState.kind === "server") {
      return normalizeAuthError(errorState.raw, { mode: "signup", t });
    }
    return {
      title: "",
      message: t(errorState.key),
      fieldErrors: errorState.fieldErrors || {},
      code: errorState.code || ""
    };
  }, [errorState, t]);

  const selectableCohorts = useMemo(
    () => cohorts.filter((cohort) => isSelectableStudyPath(cohort)),
    [cohorts]
  );
  const colleges = useMemo(
    () => uniqueEducationOptions(selectableCohorts, "college", locale),
    [selectableCohorts, locale]
  );
  const specialties = useMemo(
    () => (collegeId
      ? uniqueEducationOptions(
          selectableCohorts.filter((cohort) => educationPathFor(cohort, locale).collegeId === collegeId),
          "specialty",
          locale
        )
      : []),
    [selectableCohorts, collegeId, locale]
  );
  const availableCohorts = useMemo(
    () => (specialtyId
      ? selectableCohorts.filter((cohort) => {
          const path = educationPathFor(cohort, locale);
          return path.collegeId === collegeId && path.specialtyId === specialtyId;
        })
      : []),
    [selectableCohorts, collegeId, specialtyId, locale]
  );

  async function handleSubmit(event) {
    event.preventDefault();
    if (submitting) return;
    const trimmedEmail = email.trim();
    const trimmedName = fullName.trim();
    const trimmedUsername = username.trim().toLowerCase();
    const fieldErrors = {};
    if (!trimmedEmail) fieldErrors.email = [t("auth.emailPlaceholder")];
    if (trimmedName.length < 2) fieldErrors.full_name = [t("auth.fullNamePlaceholder")];
    if (!/^[a-z0-9][a-z0-9_]{2,29}$/.test(trimmedUsername)) {
      fieldErrors.username = [t("auth.usernameHint")];
    }
    if (!cohortId) fieldErrors.cohort_id = [t("auth.chooseYear")];
    if (!acceptPolicies) fieldErrors.accept_policies = [t("auth.acceptRequired")];
    if (Object.keys(fieldErrors).length) {
      setErrorState({ kind: "validation", key: "auth.acceptRequired", fieldErrors });
      return;
    }

    setSubmitting(true);
    setErrorState(null);
    try {
      const result = await authApi.completeTelegramSignup({
        email: trimmedEmail,
        fullName: trimmedName,
        username: trimmedUsername,
        cohortId,
        preferredLanguage: locale,
        acceptPolicies: true
      });
      onCompleted(result?.email || trimmedEmail, result?.email_delivery || "");
    } catch (nextError) {
      setErrorState({ kind: "server", raw: nextError });
    } finally {
      setSubmitting(false);
    }
  }

  const identityLabel = pending?.username
    ? `@${pending.username}`
    : (pending?.display_name || "");

  return (
    <form className="auth-v2-form" onSubmit={handleSubmit} noValidate>
      <div className="auth-v2-telegram-badge" role="status">
        <span>{t("auth.telegramVerifiedBadge")}</span>
        {identityLabel && <strong dir="ltr">{identityLabel}</strong>}
        {pending?.has_verified_phone && pending?.phone_masked && (
          <small dir="ltr">{pending.phone_masked}</small>
        )}
      </div>

      {error && <AccountFormAlert error={error} />}

      <div className="auth-v2-field">
        <label htmlFor="tg-email">{t("auth.email")}</label>
        <input
          id="tg-email"
          name="email"
          className="auth-v2-email"
          type="email"
          dir="ltr"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          autoComplete="email"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck="false"
          placeholder={t("auth.emailPlaceholder")}
          disabled={submitting}
          {...fieldErrorAttributes(error, "email", "tg-email-error")}
        />
        <AccountFieldErrors error={error} field="email" id="tg-email-error" />
      </div>

      <div className="auth-v2-field">
        <label htmlFor="tg-name">{t("auth.fullName")}</label>
        <input
          id="tg-name"
          name="name"
          type="text"
          value={fullName}
          onChange={(e) => setFullName(e.target.value)}
          autoComplete="name"
          placeholder={t("auth.fullNamePlaceholder")}
          disabled={submitting}
          {...fieldErrorAttributes(error, "full_name", "tg-name-error")}
        />
        <AccountFieldErrors error={error} field="full_name" id="tg-name-error" />
      </div>

      <div className="auth-v2-field">
        <label htmlFor="tg-username">{t("auth.username")}</label>
        <input
          id="tg-username"
          name="username"
          type="text"
          dir="ltr"
          value={username}
          onChange={(e) => setUsername(e.target.value.toLowerCase())}
          autoComplete="username"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck="false"
          placeholder={t("auth.usernamePlaceholder")}
          aria-describedby="tg-username-hint"
          disabled={submitting}
          {...fieldErrorAttributes(error, "username", "tg-username-error")}
        />
        <p id="tg-username-hint" className="auth-v2-hint">{t("auth.usernameHint")}</p>
        <AccountFieldErrors error={error} field="username" id="tg-username-error" />
      </div>

      <div className="auth-v2-field">
        <label htmlFor="tg-college">{t("auth.college")}</label>
        <select
          id="tg-college"
          value={collegeId}
          onChange={(e) => { setCollegeId(e.target.value); setSpecialtyId(""); setCohortId(""); }}
          disabled={cohortLoading || !colleges.length || submitting}
        >
          <option value="">{cohortLoading ? t("auth.loadingPrograms") : t("auth.chooseCollege")}</option>
          {colleges.map((college) => <option value={college.id} key={college.id}>{college.label}</option>)}
        </select>
        {cohortError && (
          <div className="auth-v2-cohort-status auth-v2-cohort-error" role="alert">
            <span>{t("auth.cohortsUnavailable")}</span>
            <button type="button" onClick={onRetryCohorts}>{t("common.tryAgain")}</button>
          </div>
        )}
      </div>

      <div className="auth-v2-field">
        <label htmlFor="tg-specialty">{t("auth.specialty")}</label>
        <select
          id="tg-specialty"
          value={specialtyId}
          onChange={(e) => { setSpecialtyId(e.target.value); setCohortId(""); }}
          disabled={!collegeId || cohortLoading || !specialties.length || submitting}
        >
          <option value="">{collegeId ? t("auth.chooseSpecialty") : t("auth.chooseCollegeFirst")}</option>
          {specialties.map((specialty) => <option value={specialty.id} key={specialty.id}>{specialty.label}</option>)}
        </select>
      </div>

      <div className="auth-v2-field">
        <label htmlFor="tg-cohort">{t("auth.yearBatch")}</label>
        <select
          id="tg-cohort"
          value={cohortId}
          onChange={(e) => setCohortId(e.target.value)}
          disabled={!specialtyId || cohortLoading || !availableCohorts.length || submitting}
          {...fieldErrorAttributes(error, "cohort_id", "tg-cohort-error")}
        >
          <option value="">{specialtyId ? t("auth.chooseYear") : t("auth.chooseSpecialtyFirst")}</option>
          {availableCohorts.map((cohort) => (
            <option value={cohort.id} key={cohort.id}>{educationPathFor(cohort, locale).yearLabel}</option>
          ))}
        </select>
        <AccountFieldErrors error={error} field="cohort_id" id="tg-cohort-error" />
      </div>

      <div className="auth-v2-field">
        <label className="auth-v2-check">
          <input
            type="checkbox"
            checked={acceptPolicies}
            onChange={(e) => setAcceptPolicies(e.target.checked)}
            disabled={submitting}
          />
          <span>
            {t("auth.termsPrefix")}{" "}
            <Link to="/terms" {...POLICY_LINK_PROPS}>{t("auth.terms")}</Link>{" "}
            {t("auth.and")}{" "}
            <Link to="/privacy" {...POLICY_LINK_PROPS}>{t("auth.privacy")}</Link>
          </span>
        </label>
        <AccountFieldErrors error={error} field="accept_policies" id="tg-policies-error" />
      </div>

      <div className="auth-v2-step-actions">
        <button type="button" className="auth-v2-secondary" onClick={onCancel} disabled={submitting}>
          {t("auth.back")}
        </button>
        <button className="auth-v2-primary" type="submit" disabled={submitting} aria-busy={submitting || undefined}>
          {submitting && <span className="auth-v2-spinner auth-v2-spinner-light" aria-hidden="true" />}
          <span>{submitting ? t("auth.creatingAccount") : t("auth.telegramSignupAction")}</span>
        </button>
      </div>
    </form>
  );
}
