import { useLayoutEffect, useState } from "react";

// Keep a displayed placeholder stable through fast reads and module handoffs.
// A ready view mounts without starting a timer.
export function useSkeletonVisibility(pending) {
  const [holding, setHolding] = useState(pending);
  useLayoutEffect(() => {
    if (pending) setHolding(true);
  }, [pending]);
  useLayoutEffect(() => {
    if (!holding) return;
    const timer = window.setTimeout(() => setHolding(false), 320);
    return () => window.clearTimeout(timer);
  }, [holding]);
  return pending || holding;
}
