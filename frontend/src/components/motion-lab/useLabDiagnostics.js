import { useEffect, useRef, useState } from "react";

function percentile(sorted, fraction) {
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * fraction))] ?? 0;
}

export function useLabDiagnostics() {
  const [report, setReport] = useState(null);
  const [recording, setRecording] = useState(false);
  const stop = useRef(null);
  useEffect(() => () => stop.current?.(false), []);

  function start(label) {
    stop.current?.(false);
    const gaps = [];
    const input = [];
    let shifts = 0;
    let longFrames = 0;
    const observers = [];
    const supported = window.PerformanceObserver?.supportedEntryTypes ?? [];
    function observe(type, record, options = {}) {
      if (!supported.includes(type)) return;
      try {
        const observer = new window.PerformanceObserver(list => list.getEntries().forEach(record));
        observer.observe({ type, ...options });
        observers.push({ observer, record });
      } catch { /* Older browsers expose a subset of observer types. */ }
    }
    observe("long-animation-frame", () => { longFrames += 1; });
    observe("layout-shift", entry => { if (!entry.hadRecentInput) shifts += entry.value; });
    observe("event", entry => { input.push(entry.processingStart - entry.startTime); }, { durationThreshold: 16 });

    let frame;
    let timeout;
    let previous = 0;
    function tick(now) {
      if (previous) gaps.push(now - previous);
      previous = now;
      frame = window.requestAnimationFrame(tick);
    }
    function end(publish) {
      window.clearTimeout(timeout);
      window.cancelAnimationFrame(frame);
      observers.forEach(({ observer, record }) => {
        observer.takeRecords().forEach(record);
        observer.disconnect();
      });
      document.removeEventListener("visibilitychange", visibility);
      stop.current = null;
      if (!publish) return;
      const sorted = gaps.sort((a, b) => a - b);
      const refresh = Math.max(4, percentile(sorted, 0.2));
      setRecording(false);
      setReport({
        label, frames: sorted.length,
        p95: percentile(sorted, 0.95).toFixed(1),
        missed: sorted.reduce((sum, gap) => sum + Math.max(0, Math.round(gap / refresh) - 1), 0),
        longFrames: supported.includes("long-animation-frame") ? longFrames : null,
        shifts: supported.includes("layout-shift") ? shifts.toFixed(3) : null,
        input: input.length ? percentile(input.sort((a, b) => a - b), 0.95).toFixed(1) : null,
        heap: window.performance.memory?.usedJSHeapSize ? (window.performance.memory.usedJSHeapSize / 1048576).toFixed(1) : null
      });
    }
    function visibility() {
      if (document.hidden) end(true);
    }
    setReport(null);
    setRecording(true);
    stop.current = end;
    frame = window.requestAnimationFrame(tick);
    timeout = window.setTimeout(() => end(true), 12000);
    document.addEventListener("visibilitychange", visibility);
  }

  return { start, finish: () => stop.current?.(true), report, recording };
}
