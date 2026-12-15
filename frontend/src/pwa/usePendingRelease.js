import { useEffect, useState } from "react";
import { assetPath } from "../lib/utils.js";

/** Undefined while checking, null if no announcement or policy is available. */
export function usePendingRelease(active) {
  const [release, setRelease] = useState(undefined);
  useEffect(() => {
    if (!active) {
      setRelease(undefined);
      return undefined;
    }
    let cancelled = false;
    void import("../lib/whatsNew.js")
      .then(({ fetchPendingRelease }) => fetchPendingRelease(assetPath("release-notes.json")))
      .then((next) => {
        if (!cancelled) setRelease(next);
      })
      .catch(() => {
        if (!cancelled) setRelease(null);
      });
    return () => { cancelled = true; };
  }, [active]);
  return active ? release : undefined;
}
