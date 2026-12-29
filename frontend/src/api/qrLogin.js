import { ApiError, clearCsrfToken, request, setSessionMarker } from "./client.js";
import { userFromPayload } from "./accounts.js";

/**
 * Extract a Lock-in QR login challenge token from either a scanned HTTPS/relative
 * `/qr-login#t=...` (or `?t=...`) URL or a pasted raw token.
 * Rejects unrelated origins and prevents open redirects.
 *
 * @param {string} raw
 * @returns {string}
 */
export function extractQrTokenFromInput(raw) {
  const value = String(raw || "").trim();
  if (!value) return "";

  // Direct token (URL-safe base64, >= 16 chars, no whitespace or slashes)
  if (/^[A-Za-z0-9_-]{16,256}$/.test(value)) {
    return value;
  }

  try {
    const base = typeof window !== "undefined" ? window.location.origin : "https://lockin.ly";
    const parsed = new URL(value, base);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return "";
    // Only accept `/qr-login` path (with optional trailing slash)
    if (!/^\/qr-login\/?$/i.test(parsed.pathname)) return "";

    // Prefer fragment `#t=...` (never leaked to logs or Referer)
    if (parsed.hash) {
      const hashParams = new URLSearchParams(parsed.hash.replace(/^#/, ""));
      const hashToken = (hashParams.get("t") || hashParams.get("token") || "").trim();
      if (/^[A-Za-z0-9_-]{16,256}$/.test(hashToken)) return hashToken;
    }

    // Fallback to `?t=...`
    const queryToken = (parsed.searchParams.get("t") || parsed.searchParams.get("token") || "").trim();
    if (/^[A-Za-z0-9_-]{16,256}$/.test(queryToken)) return queryToken;
  } catch {
    return "";
  }
  return "";
}

export const qrLoginApi = {
  /**
   * Request a fresh single-use QR login challenge from the server.
   * The backend binds the private requester secret to an HttpOnly cookie.
   * @param {{ remember?: boolean, signal?: AbortSignal }} [options]
   */
  async start({ remember = true, signal = undefined } = {}) {
    const payload = await request("/auth/qr/start", {
      method: "POST",
      body: { remember_me: Boolean(remember) },
      signal
    });
    if (!payload || typeof payload !== "object" || !payload.challenge_id || !payload.qr_url) {
      throw new ApiError(500, payload, "The QR challenge response was incomplete.", "invalid_response");
    }
    return {
      challengeId: String(payload.challenge_id),
      qrUrl: String(payload.qr_url),
      status: String(payload.status || "pending"),
      expiresAt: String(payload.expires_at || ""),
      expiresIn: Number(payload.expires_in || 120),
      pollIntervalMs: Number(payload.poll_interval_ms || 2500)
    };
  },

  /**
   * Poll challenge status from the originating requesting device.
   * @param {string} challengeId
   * @param {{ signal?: AbortSignal }} [options]
   */
  async status(challengeId, { signal = undefined } = {}) {
    const payload = await request("/auth/qr/status", {
      method: "POST",
      body: { challenge_id: challengeId },
      signal
    });
    return {
      challengeId: String(payload?.challenge_id || challengeId),
      status: String(payload?.status || "pending"),
      expiresAt: String(payload?.expires_at || ""),
      expiresIn: Number(payload?.expires_in ?? 0),
      pollIntervalMs: Number(payload?.poll_interval_ms || 2500)
    };
  },

  /**
   * Inspect a scanned QR token on an authenticated device (marks pending -> scanned).
   * @param {string} token
   * @param {{ signal?: AbortSignal }} [options]
   */
  async inspect(token, { signal = undefined } = {}) {
    return request("/auth/qr/inspect", {
      method: "POST",
      body: { token },
      signal
    });
  },

  /**
   * Explicitly approve a scanned QR login request from an authenticated device.
   * @param {string} token
   */
  async approve(token) {
    return request("/auth/qr/approve", {
      method: "POST",
      body: { token }
    });
  },

  /**
   * Explicitly deny a scanned QR login request from an authenticated device.
   * @param {string} token
   */
  async deny(token) {
    return request("/auth/qr/deny", {
      method: "POST",
      body: { token }
    });
  },

  /**
   * Complete an approved QR challenge on the originating device and rotate CSRF state.
   * @param {string} challengeId
   * @param {{ signal?: AbortSignal }} [options]
   */
  async complete(challengeId, { signal = undefined } = {}) {
    const payload = await request("/auth/qr/complete", {
      method: "POST",
      body: { challenge_id: challengeId },
      signal
    });
    const user = userFromPayload(payload, "The QR sign-in response was incomplete.");
    clearCsrfToken();
    setSessionMarker(true);
    return { user };
  },

  /**
   * Cancel an active QR challenge from its originating device.
   * @param {string} challengeId
   */
  async cancel(challengeId) {
    return request("/auth/qr/cancel", {
      method: "POST",
      body: { challenge_id: challengeId }
    });
  }
};
