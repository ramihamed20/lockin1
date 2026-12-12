/** @param {Headers} headers */
export function allowsSharedAsset(headers) {
  const vary = (headers.get("Vary") || "").split(",").map(name => name.trim().toLowerCase());
  return !vary.some(name => ["*", "authorization", "cookie"].includes(name))
    && !/(?:^|,)\s*(?:private|no-store|no-cache)(?=\s*(?:[,=]|$))/i.test(headers.get("Cache-Control") || "");
}

/** Apply the same policy to older runtime cache entries and network responses.
 * @param {Response} response
 */
export function allowsRuntimeResponse(response) {
  return response.status === 200 && response.type === "basic" && !response.redirected
    && allowsSharedAsset(response.headers);
}
