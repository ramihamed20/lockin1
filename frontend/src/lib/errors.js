const HTML_PATTERN = /<!doctype\s+html|<html[\s>]|<body[\s>]|<head[\s>]|<script[\s>]|<style[\s>]/i;
// Runtime error names and stack frames reach `message` whenever a proxy, a
// gateway, or an unhandled server exception answers a request. None of it is
// useful to a reader, and it can name internal hosts and code paths.
const TECHNICAL_PATTERN = /(?:ErrorDetail\s*\(|DOMException|QuotaExceededError|SecurityError|traceback|stack trace|django debug|webpack|vite\/client|\b(?:type|reference|syntax|range|eval|uri|internal|aggregate)error\b|\bat\s+\S+:\d+:\d+)/i;

// Reject protocol/status codes, machine identifiers and structured diagnostic
// text in addition to runtime traces. Do not discard ordinary values like
// password lengths, verification code instructions or upload size limits.
const DIAGNOSTIC_PATTERN = /(?:\b(?:HTTP(?:\/\d(?:\.\d)?)?\s*[45]\d{2}|(?:request|fetch|error|status)\s*:?\s*(?:failed\s*)?\(?[45]\d{2}\)?|[45]\d{2}\s+(?:bad gateway|not found|forbidden|internal server error|service unavailable|gateway timeout|unauthorized)|cloudflare ray id|(?:request|trace|correlation)[ _-]?id|error code|SQLSTATE|IntegrityError|OperationalError|ProgrammingError|Unexpected token|Cannot read properties|Failed to fetch|NetworkError|ChunkLoadError|NS_ERROR_[A-Z_]+|ERR_[A-Z_]+|[a-z]+(?:_[a-z0-9]+){2,})\b|\/(?:app|usr|home|var|srv)\/[^\s]+|\b(?:[a-z0-9-]+\.)*(?:internal|localhost)\b|(?:https?:\/\/[^\s]+)?\/api\/v\d+\/|(?:رمز\s+|كود\s+)?(?:الخطأ|خطأ|الحالة|حالة)\s*[:：]?\s*[45]\d{2}|\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b)/i;

export function isHtmlErrorMessage(value) {
  return typeof value === "string" && HTML_PATTERN.test(value);
}

export function normalizeUserError(error, fallback = "Something went wrong. Please try again.") {
  const candidate = typeof error === "string"
    ? error
    : typeof error?.message === "string"
      ? error.message
      : "";
  const message = candidate.trim();
  if (!message || isHtmlErrorMessage(message) || TECHNICAL_PATTERN.test(message) || DIAGNOSTIC_PATTERN.test(message) || /^[45]\d{2}$/.test(message) || /^[a-z][a-z0-9]*(?:_[a-z0-9]+)+[.!]?$/.test(message) || /^[{\[]/.test(message)) return fallback;
  return message.length > 600 ? fallback : message;
}
