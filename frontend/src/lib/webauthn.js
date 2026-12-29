import { clearCsrfToken, request, setSessionMarker } from "../api/client.js";
import { toAppUser, userFromPayload } from "../api/accounts.js";

/**
 * Zero-dependency WebAuthn (Passkeys) & OTP numeral normalization utilities.
 *
 * Uses standard browser `PublicKeyCredential` APIs with tiny base64url
 * encoders/decoders so Lock-in gains Passkeys & Conditional UI with 0 bytes of
 * third-party bundle overhead.
 */

const ARABIC_DIGITS = "٠١٢٣٤٥٦٧٨٩";
const EXTENDED_ARABIC_DIGITS = "۰۱۲۳۴۵۶۷۸۹";

/**
 * Convert Arabic-Indic and Extended Arabic-Indic numerals to ASCII digits
 * before stripping non-digits. Keeps paste of "١٢٣ ٤٥٦" working seamlessly.
 * @param {string} value
 * @param {number} [maxLength]
 */
export function normalizeOtpDigits(value, maxLength = 6) {
  let out = "";
  for (const ch of String(value || "")) {
    const ar = ARABIC_DIGITS.indexOf(ch);
    if (ar !== -1) {
      out += String(ar);
      continue;
    }
    const ext = EXTENDED_ARABIC_DIGITS.indexOf(ch);
    if (ext !== -1) {
      out += String(ext);
      continue;
    }
    if (ch >= "0" && ch <= "9") out += ch;
  }
  return maxLength > 0 ? out.slice(0, maxLength) : out;
}

export function isPasskeySupported() {
  return (
    typeof window !== "undefined"
    && typeof window.PublicKeyCredential === "function"
    && Boolean(navigator.credentials?.get)
    && Boolean(navigator.credentials?.create)
  );
}

export async function isConditionalMediationAvailable() {
  if (!isPasskeySupported()) return false;
  if (typeof window.PublicKeyCredential.isConditionalMediationAvailable !== "function") {
    return false;
  }
  try {
    return await window.PublicKeyCredential.isConditionalMediationAvailable();
  } catch {
    return false;
  }
}

function base64urlToBuffer(value) {
  const padded = String(value).replace(/-/g, "+").replace(/_/g, "/")
    + "=".repeat((4 - (String(value).length % 4)) % 4);
  const binary = window.atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

function bufferToBase64url(buffer) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
  return window.btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function parseCreationOptions(options) {
  if (typeof window.PublicKeyCredential.parseCreationOptionsFromJSON === "function") {
    return window.PublicKeyCredential.parseCreationOptionsFromJSON(options);
  }
  return {
    ...options,
    challenge: base64urlToBuffer(options.challenge),
    user: {
      ...options.user,
      id: base64urlToBuffer(options.user.id)
    },
    excludeCredentials: (options.excludeCredentials || []).map((item) => ({
      ...item,
      id: base64urlToBuffer(item.id)
    }))
  };
}

function parseRequestOptions(options) {
  if (typeof window.PublicKeyCredential.parseRequestOptionsFromJSON === "function") {
    return window.PublicKeyCredential.parseRequestOptionsFromJSON(options);
  }
  return {
    ...options,
    challenge: base64urlToBuffer(options.challenge),
    allowCredentials: (options.allowCredentials || []).map((item) => ({
      ...item,
      id: base64urlToBuffer(item.id)
    }))
  };
}

function serializeRegistrationCredential(credential) {
  if (typeof credential.toJSON === "function") return credential.toJSON();
  const response = credential.response;
  return {
    id: credential.id,
    rawId: bufferToBase64url(credential.rawId),
    type: credential.type,
    authenticatorAttachment: credential.authenticatorAttachment || undefined,
    response: {
      clientDataJSON: bufferToBase64url(response.clientDataJSON),
      attestationObject: bufferToBase64url(response.attestationObject),
      transports: typeof response.getTransports === "function" ? response.getTransports() : []
    }
  };
}

function serializeAuthenticationCredential(credential) {
  if (typeof credential.toJSON === "function") return credential.toJSON();
  const response = credential.response;
  return {
    id: credential.id,
    rawId: bufferToBase64url(credential.rawId),
    type: credential.type,
    authenticatorAttachment: credential.authenticatorAttachment || undefined,
    response: {
      clientDataJSON: bufferToBase64url(response.clientDataJSON),
      authenticatorData: bufferToBase64url(response.authenticatorData),
      signature: bufferToBase64url(response.signature),
      userHandle: response.userHandle ? bufferToBase64url(response.userHandle) : null
    }
  };
}

export async function createPasskeyCredential(options) {
  const publicKey = parseCreationOptions(options);
  const credential = await navigator.credentials.create({ publicKey });
  if (!credential) throw new Error("Passkey creation was cancelled.");
  return serializeRegistrationCredential(credential);
}

/**
 * @param {any} options
 * @param {{ mediation?: CredentialMediationRequirement, signal?: AbortSignal }} [opts]
 */
export async function getPasskeyCredential(options, { mediation = "optional", signal = undefined } = {}) {
  const publicKey = parseRequestOptions(options);
  const credential = await navigator.credentials.get({
    publicKey,
    mediation,
    ...(signal ? { signal } : {})
  });
  if (!credential) throw new Error("Passkey sign-in was cancelled.");
  return serializeAuthenticationCredential(credential);
}

// Lightweight pre-login route helpers kept out of the WebAuthn chunk so the app shell stays small.
const POST_AUTH_ROUTE_KEY = "lockin.postAuthRoute";
const AUTH_MODES_BY_PATH = Object.freeze({
  "/login": "login",
  "/signup": "signup",
  "/register": "signup",
  "/forgot-password": "forgot"
});

export function authModeFromPath(pathname) {
  return AUTH_MODES_BY_PATH[String(pathname || "").toLowerCase()] || "";
}

export function isSafePostAuthRoute(route) {
  if (typeof route !== "string" || !route.startsWith("/") || route.startsWith("//")) return false;
  if (/^\/(login|signup|register|forgot-password|reset-password|confirm-email|terms|privacy|refunds|support)(?:\/|\?|$)/i.test(route)) {
    return false;
  }
  return route !== "/";
}

export function rememberPostAuthRoute(route) {
  if (!isSafePostAuthRoute(route)) return;
  try {
    window.sessionStorage.setItem(POST_AUTH_ROUTE_KEY, route);
  } catch { /* ignore storage errors */ }
}

export function consumePostAuthRoute() {
  try {
    const saved = window.sessionStorage.getItem(POST_AUTH_ROUTE_KEY) || "";
    window.sessionStorage.removeItem(POST_AUTH_ROUTE_KEY);
    return isSafePostAuthRoute(saved) ? saved : "";
  } catch {
    return "";
  }
}

export const passkeysApi = {
  async googleOneTap({ credential, preferredLanguage, remember, acceptPolicies }) {
    const payload = await request("/auth/oauth/google/onetap", {
      method: "POST",
      body: {
        credential,
        preferred_language: preferredLanguage,
        remember_me: Boolean(remember),
        accept_policies: Boolean(acceptPolicies)
      }
    });
    const user = userFromPayload(payload, "Google sign-in could not be completed.");
    clearCsrfToken();
    setSessionMarker(true);
    return { user };
  },

  verifyPasswordResetCode: ({ email, code }) =>
    request("/auth/password-reset/verify-code", {
      method: "POST",
      body: { email, code }
    }),
  getPasswordResetGrant: () => request("/auth/password-reset/grant"),
  clearPasswordResetGrant: () =>
    request("/auth/password-reset/grant", { method: "DELETE" }).catch(() => undefined),
  async confirmPasswordResetGrant({ email = "", password, passwordConfirm }) {
    const body = { new_password: password, new_password_confirm: passwordConfirm };
    if (email) body.email = email;
    const payload = await request("/auth/password-reset/confirm", {
      method: "POST",
      body
    });
    const source = payload && typeof payload === "object" ? payload : null;
    const user = toAppUser(source && "user" in source ? source.user : null);
    if (user) {
      clearCsrfToken();
      setSessionMarker(true);
    }
    return { status: source?.status || "password_reset", user };
  },
  async confirmPasswordResetCode({ email, code, password, passwordConfirm }) {
    const payload = await request("/auth/password-reset/confirm", {
      method: "POST",
      body: { email, code, new_password: password, new_password_confirm: passwordConfirm }
    });
    const source = payload && typeof payload === "object" ? payload : null;
    const user = toAppUser(source && "user" in source ? source.user : null);
    if (user) {
      clearCsrfToken();
      setSessionMarker(true);
    }
    return { status: source?.status || "password_reset", user };
  },

  async listPasskeys() {
    const payload = await request("/account/passkeys");
    return Array.isArray(payload?.passkeys) ? payload.passkeys : [];
  },
  deletePasskey: (passkeyId) => request(`/account/passkeys/${passkeyId}`, { method: "DELETE" }),
  passkeyRegisterOptions: () =>
    request("/account/passkeys/register/options", { method: "POST", body: {} }),
  passkeyRegisterVerify: ({ challengeId, credential, deviceLabel = "" }) =>
    request("/account/passkeys/register/verify", {
      method: "POST",
      body: { challenge_id: challengeId, credential, device_label: deviceLabel }
    }),
  passkeyLoginOptions: ({ email = "", remember = true } = {}) =>
    request("/auth/passkeys/login/options", {
      method: "POST",
      body: { email, remember_me: Boolean(remember) }
    }),
  async passkeyLoginVerify({ challengeId, credential }) {
    const payload = await request("/auth/passkeys/login/verify", {
      method: "POST",
      body: { challenge_id: challengeId, credential }
    });
    const user = userFromPayload(payload, "Passkey sign-in could not be completed.");
    clearCsrfToken();
    setSessionMarker(true);
    return { user };
  }
};
