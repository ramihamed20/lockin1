import { createContext, Suspense, useEffect, useContext, useLayoutEffect, useRef, useState } from "react";
import { LoadingPanel } from "../ui/index.jsx";
import { useSkeletonVisibility } from "../../hooks/useSkeletonVisibility.js";

const PendingContext = createContext(null);

// Register before paint. Once this read settles, retries and pagination stay inline.
export function useSettingsLoading(loading) {
  const setPending = useContext(PendingContext);
  const settled = useRef(false);
  useLayoutEffect(() => {
    if (!loading) settled.current = true;
    if (!setPending || settled.current) return;
    setPending(count => count + 1);
    return () => setPending(count => count - 1);
  }, [loading, setPending]);
}

function PendingModule() {
  useSettingsLoading(true);
  return null;
}

export default function SettingsPanel({ children, section, anchor, navigationKey }) {
  const [pending, setPending] = useState(0);
  const loading = useSkeletonVisibility(pending > 0);
  const previousAnchor = useRef("");
  useEffect(() => {
    if (loading || !section) return;
    const isDialog = value => value === "settings-password" || value === "settings-email";
    const restoreTrigger = !anchor && isDialog(previousAnchor.current);
    previousAnchor.current = anchor;
    if (isDialog(anchor) || restoreTrigger) return;

    // Layout effects register initial reads before this frame. React cancels
    // the frame if any child is still waiting for its data.
    const frame = requestAnimationFrame(() => {
      const target = anchor && document.getElementById(anchor);
      const heading = document.getElementById((anchor || "settings-" + section) + "-heading")
        || target || document.getElementById("settings-" + section + "-heading");
      if (target) {
        target.scrollIntoView({ block: "start", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
      } else {
        document.getElementById("settings-v2-detail")?.scrollTo(0, 0);
      }
      if (!heading) return;
      if (!heading.matches("button, input, select, a[href], [tabindex]")) heading.tabIndex = -1;
      if (anchor && heading.matches('button[aria-expanded="false"]:enabled')) heading.click();
      heading.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [loading, section, anchor, navigationKey]);

  return <PendingContext.Provider value={setPending}>
    {loading && <LoadingPanel variant="settings" />}
    <div className="settings-panel-content" hidden={loading}>
      <Suspense fallback={<PendingModule />}>{children}</Suspense>
    </div>
  </PendingContext.Provider>;
}
