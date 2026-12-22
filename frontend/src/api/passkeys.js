import { clearCsrfToken, request, setSessionMarker } from "./client.js";
import { toAppUser, userFromPayload } from "./accounts.js";

// Passkey, One Tap and OTP-reset endpoints live in their own lazy chunk so the app shell stays within its entry budget.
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
