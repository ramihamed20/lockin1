/* global __LOCKIN_MOTION6_STAGING__, __LOCKIN_MOTION6_PRODUCTION__ */
export const STAGING_MOTION6 = typeof __LOCKIN_MOTION6_STAGING__ !== "undefined" && __LOCKIN_MOTION6_STAGING__;
const ROLLBACK_KEY = "lockin.staging.motion-version";

function rollbackRequested() {
  try { return window.localStorage.getItem(ROLLBACK_KEY) === "5.2"; }
  catch { return false; }
}

// Production uses the approved motion profile without exposing staging-only controls.
const PRODUCTION_MOTION6 = typeof __LOCKIN_MOTION6_PRODUCTION__ !== "undefined" && __LOCKIN_MOTION6_PRODUCTION__;
export const EXPRESSIVE_MOTION = PRODUCTION_MOTION6 || (STAGING_MOTION6 && !rollbackRequested());

export function setStagingMotionVersion(version) {
  if (!STAGING_MOTION6 || !["5.2", "6.0"].includes(version)) return false;
  try {
    if (version === "5.2") window.localStorage.setItem(ROLLBACK_KEY, version);
    else window.localStorage.removeItem(ROLLBACK_KEY);
    return true;
  } catch { return false; }
}
