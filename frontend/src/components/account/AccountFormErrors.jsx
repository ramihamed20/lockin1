import { normalizeUserError } from "../../lib/errors.js";
import { currentAppLocale } from "../../lib/i18n.js";
import { errorCopy } from "../../lib/userErrors.js";
export function fieldMessages(error, field) {
  if (!error || !error.fields || !Array.isArray(error.fields[field])) return [];
  return error.fields[field].filter((message) => typeof message === "string" && message).map(message => normalizeUserError(message, errorCopy("invalid", currentAppLocale())));
}

export function fieldErrorAttributes(error, field, errorId, describedBy = "") {
  const invalid = fieldMessages(error, field).length > 0;
  const ids = [describedBy, invalid ? errorId : ""].filter(Boolean).join(" ");
  return {
    "aria-invalid": invalid || undefined,
    "aria-describedby": ids || undefined
  };
}

export function AccountFieldErrors({ error, field = "", id = undefined }) {
  const messages = fieldMessages(error, field);
  if (!messages.length) return null;
  return (
    <p className="form-hint danger" id={id} role="alert">
      {messages.join(" ")}
    </p>
  );
}

export function AccountFormAlert({ error = null, message = "" }) {
  if (error) {
    // Fixing every field clears the field messages but can keep the error's
    // code, which left an empty red box above the submit button.
    if (!error.message) return null;
    const fieldValues = Object.values(error.fields || {}).flat().filter((value) => typeof value === "string");
    if (!fieldValues.includes(error.message)) return <p className="form-alert error" role="alert">{normalizeUserError(error.message, errorCopy("unknown", currentAppLocale()))}</p>;
    return null;
  }
  return message ? <p className="form-alert success" role="status">{message}</p> : null;
}
