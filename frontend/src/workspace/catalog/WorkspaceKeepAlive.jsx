import "../../styles/route-workspace.css";
/* eslint-disable jsx-a11y/no-noninteractive-element-interactions, jsx-a11y/no-noninteractive-tabindex -- An ARIA grid pane may be selected by pointer; dividers accept arrows and pointer drag. */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { ownerStorageKey } from "../storage/workspaceSnapshot.js";
import { FocusVideoPlayer } from "./FocusVideoPlayer.jsx";
import { WorkspacePaneActiveContext, WorkspacePaneVisibleContext, WorkspaceSplitContext } from "./workspacePane.js";
import { personalTabId, sheetTabId, useWorkspaceTabs, whiteboardTabId, workspaceTabRoute } from "./workspaceTabs.js";
import { currentAppLocale } from "../../lib/i18n.js";
import { prefersReducedMotion } from "../../lib/motion.js";
import { snapSplitPercent, splitPercentFromPointer, splitResizeKeyDelta } from "./splitSizing.js";
import { X } from "lucide-react";
import "../../styles/study-flow.css";
import "./workspace-split.css";

import { getAdaptivePolicy } from "../../lib/adaptivePerformance.js";

export const KEPT_WORKSPACE_PANES = 4;
export const MAX_VISIBLE_WORKSPACE_SHEETS = 4;

function effectiveKeptWorkspacePanes() {
  const adaptiveLimit = getAdaptivePolicy().keptWorkspacePanes;
  if (Number.isFinite(adaptiveLimit) && adaptiveLimit > 0) {
    return Math.min(KEPT_WORKSPACE_PANES, adaptiveLimit);
  }
  return KEPT_WORKSPACE_PANES;
}
/** @type {{pattern:RegExp, toId:(parts:string[])=>string}[]} */
const PATTERNS = [
  { pattern: /^\/whiteboards\/([^/]+)\/workspace$/, toId: ([boardId]) => whiteboardTabId(boardId) },
  { pattern: /^\/materials\/catalog\/([^/]+)\/mine\/([^/]+)\/workspace$/, toId: ([, sheetId]) => personalTabId(sheetId) },
  { pattern: /^\/materials\/catalog\/([^/]+)\/sheets\/([^/]+)\/workspace$/, toId: ([materialSlug, sheetSlug]) => sheetTabId(materialSlug, sheetSlug) }
];

/** The selected tab id for a reader route, or "" outside a reader. */
export function workspaceTabIdForPath(pathname) {
  for (const { pattern, toId } of PATTERNS) {
    const match = pattern.exec(pathname);
    if (match) {
      try { return toId(match.slice(1).map(decodeURIComponent)); }
      catch { return ""; }
    }
  }
  return "";
}

/** Each array position is a grid slot (left, top-right, bottom-right, bottom-left). */
export function nextSplitSlots(slots, primaryId, addedId, side = "end") {
  if (!primaryId || !addedId) return slots;
  const old = slots.length ? slots : [primaryId];
  if (old.includes(addedId) || old.length >= MAX_VISIBLE_WORKSPACE_SHEETS) return old;
  if (old.length === 1 && side === "start") return [addedId, old[0]];
  if (old.length > 1 && side === "start") return [addedId, ...old];
  return [...old, addedId];
}

if (typeof window !== "undefined" && getAdaptivePolicy().parallelReaderWarmup) {
  void import("./pdfJsAdapter.js").then(({ loadPdfLibrary }) => loadPdfLibrary()).catch(() => {});
}

/** Never remount another PDF when the student focuses its pane. */
export function WorkspaceKeepAlive({ user = null, Workspace }) {
  useEffect(() => {
    void import("./pdfJsAdapter.js").then(({ loadPdfLibrary }) => loadPdfLibrary()).catch(() => {});
  }, []);
  const location = useLocation();
  const navigate = useNavigate();
  const ownerKey = useMemo(() => ownerStorageKey(user), [user]);
  const [tabs] = useWorkspaceTabs(ownerKey);
  const [slots, setSlots] = useState(/** @type {string[]} */ ([]));
  const [splitPercent, setSplitPercent] = useState(50);
  const [splitRowsPercent, setSplitRowsPercent] = useState(50);
  const [focusedPath, setFocusedPath] = useState(location.pathname);
  const [toolbarHost, setToolbarHost] = useState(/** @type {Element|null} */ (null));
  const [overlayHost, setOverlayHost] = useState(/** @type {HTMLElement|null} */ (null));
  const previousPrimary = useRef(location.pathname);
  const layoutRef = useRef(null);
  const previousPaneCount = useRef(1);
  /** @type {import("react").MutableRefObject<Map<string, {location: any, seen: number}>>} */
  const panesRef = useRef(new Map());
  const clockRef = useRef(0);

  const primaryId = workspaceTabIdForPath(location.pathname);
  const openIds = new Set(tabs.tabs.map((tab) => tab.id));
  // A route selected from the shared toolbar replaces the old main slot if
  // that route wasn't visible yet. Selecting a displayed sheet preserves slots.
  const previousId = workspaceTabIdForPath(previousPrimary.current);
  const resolvedSlots = slots.length > 1 && primaryId
    ? slots.map((id) => !slots.includes(primaryId) && id === previousId ? primaryId : id)
      .filter((id, index, all) => openIds.has(id) && all.indexOf(id) === index).slice(0, MAX_VISIBLE_WORKSPACE_SHEETS)
    : [];
  const liveSlots = resolvedSlots.length > 1 && resolvedSlots.includes(primaryId) ? resolvedSlots : [];
  const paneCount = Math.max(1, liveSlots.length);
  const isMulti = paneCount > 1;
  const selectedPaths = liveSlots.map((id) => workspaceTabRoute(tabs.tabs.find((tab) => tab.id === id))).filter(Boolean);
  const visiblePaths = new Set([location.pathname, ...selectedPaths]);

  useLayoutEffect(() => {
    const previous = previousPaneCount.current;
    previousPaneCount.current = paneCount;
    if (paneCount >= previous || prefersReducedMotion()) return undefined;

    // Let the surviving reader settle visually after the grid has resized.
    // Its hit testing and PDF geometry always use the new size immediately.
    const reader = layoutRef.current?.querySelector(":scope > .workspace-pane.is-active .workspace-v2-document-stage");
    const animation = reader?.animate?.([{ opacity: .74 }, { opacity: 1 }], {
      duration: 200,
      easing: "cubic-bezier(.22, 1, .36, 1)"
    });
    return () => animation?.cancel();
  }, [paneCount]);

  // Each PDF reader restores its own scroll position after loading/fit.
  // A restored first page can land at a different vertical inset in a narrow
  // pane. Reconcile *after* both readers have settled, including late PDF.js
  // geometry, so the white page edges line up at the same top edge.
  // Never reposition a page the student has deliberately scrolled upwards.
  const slotIdentity = liveSlots.join("|");
  useEffect(() => {
    if (!isMulti) return undefined;
    const host = layoutRef.current;
    if (!host) return undefined;
    let frame = 0;
    let studentInteracted = false;
    // PDF.js may restore a saved scroll position after the initial 700ms settle.
    // Watch late scroll restoration for a bounded window, without overriding
    // intentional reader gestures or continuing to adjust during study.
    const settleUntil = Date.now() + 6000;
    const observedStages = [];
    // A restored reader can be scrolled 30-100px *past* its first page after
    // the grid changes shape. Align those small offsets at split setup, but
    // never override a scroll the student initiated in a visible pane.
    // Resizing a grid divider or dragging a tab is not a reader scroll.
    // Keep aligning near-top pages while the split layout settles; only actual
    // gestures inside a document stage stop automatic alignment.
    let mutationObserver = null;
    const stopObservingMutations = () => {
      if (mutationObserver) {
        mutationObserver.disconnect();
        mutationObserver = null;
      }
    };
    const markInteraction = (event) => {
      if (event.target instanceof globalThis.Element &&
          event.target.closest(".workspace-v2-document-stage")) {
        studentInteracted = true;
        stopObservingMutations();
      }
    };
    host.addEventListener("wheel", markInteraction, { passive: true, capture: true });
    host.addEventListener("touchstart", markInteraction, { passive: true, capture: true });
    host.addEventListener("pointerdown", markInteraction, true);
    host.addEventListener("keydown", markInteraction, true);
    const alignTopEdges = () => {
      frame = 0;
      if (studentInteracted || host.dataset.splitResizing === "true") return;
      for (const pane of host.querySelectorAll(".workspace-pane[data-split-slot]")) {
        const stage = pane.querySelector(".workspace-v2-document-stage");
        const firstPage = pane.querySelector(".workspace-v2-a4-page");
        if (!stage || !firstPage) continue;
        const viewport = stage.getBoundingClientRect();
        const pageTop = firstPage.getBoundingClientRect().top;
        const extra = pageTop - viewport.top;
        const threshold = Math.max(120, viewport.height * .2);
        const nearFirstPage = stage.scrollTop <= threshold + 1;
        if (viewport.height > 0 && nearFirstPage && Math.abs(extra) > 1 &&
            extra >= -threshold && extra < threshold) {
          stage.scrollTop = Math.max(0, stage.scrollTop + extra);
        }
      }
    };
    const queueAlign = () => {
      if (studentInteracted || host.dataset.splitResizing === "true") return;
      if (!frame) frame = globalThis.requestAnimationFrame(alignTopEdges);
    };
    const resizeObserver = new globalThis.ResizeObserver(queueAlign);
    mutationObserver = new globalThis.MutationObserver(queueAlign);
    for (const pane of host.querySelectorAll(".workspace-pane[data-split-slot]")) {
      resizeObserver.observe(pane);
      const stage = pane.querySelector(".workspace-v2-document-stage");
      if (stage) {
        resizeObserver.observe(stage);
        const onScroll = () => {
          if (!studentInteracted && Date.now() < settleUntil) queueAlign();
        };
        stage.addEventListener("scroll", onScroll, { passive: true });
        observedStages.push([stage, onScroll]);
      }
      mutationObserver.observe(pane, { childList: true, subtree: true });
    }
    queueAlign();
    const settling = [120, 360, 700].map((ms) => globalThis.setTimeout(queueAlign, ms));
    const settleDisconnectTimer = globalThis.setTimeout(stopObservingMutations, 6000);
    return () => {
      resizeObserver.disconnect();
      stopObservingMutations();
      for (const [stage, onScroll] of observedStages) stage.removeEventListener("scroll", onScroll);
      settling.forEach(globalThis.clearTimeout);
      globalThis.clearTimeout(settleDisconnectTimer);
      if (frame) globalThis.cancelAnimationFrame(frame);
      host.removeEventListener("wheel", markInteraction, true);
      host.removeEventListener("touchstart", markInteraction, true);
      host.removeEventListener("pointerdown", markInteraction, true);
      host.removeEventListener("keydown", markInteraction, true);
    };
  }, [isMulti, slotIdentity]);


  useEffect(() => {
    // Only an actual route change should change focus. Tab metadata updates
    // (for example a study mode selection) must NOT steal focus from a cell.
    setSlots((previous) => {
      if (previous.length < 2) return previous;
      const currentId = workspaceTabIdForPath(location.pathname);
      const oldId = workspaceTabIdForPath(previousPrimary.current);
      if (previous.includes(currentId) || !previous.includes(oldId)) return previous;
      return previous.map((id) => id === oldId ? currentId : id);
    });
    previousPrimary.current = location.pathname;
    setFocusedPath(location.pathname);
  }, [location.pathname]);

  useEffect(() => {
    setSlots((previous) => {
      if (!previous.length) return previous;
      const remaining = previous.filter((id) => tabs.tabs.some((tab) => tab.id === id));
      return remaining.length === previous.length ? previous : (remaining.length > 1 ? remaining : []);
    });
  }, [tabs.tabs]);

  const panes = panesRef.current;
  clockRef.current += 1;
  panes.set(location.pathname, { location, seen: clockRef.current });
  for (const id of liveSlots) {
    const tab = tabs.tabs.find((item) => item.id === id);
    if (!tab) continue;
    const path = workspaceTabRoute(tab);
    if (!panes.has(path)) panes.set(path, {
      location: { ...location, pathname: path, search: "", state: { studyMode: tab.mode || "normal" }, key: `split-${id}` },
      seen: clockRef.current
    });
  }
  for (const [path] of panes) if (!visiblePaths.has(path) && !openIds.has(workspaceTabIdForPath(path))) panes.delete(path);
  const kept = [...panes.entries()].filter(([path]) => !visiblePaths.has(path)).sort((a,b) => b[1].seen - a[1].seen);
  kept.slice(effectiveKeptWorkspacePanes()).forEach(([path]) => panes.delete(path));

  function dockSheet(id, side = "end") {
    if (!openIds.has(id) || tabs.tabs.length < 2 || !primaryId) return;
    if (id === primaryId && !isMulti) {
      const index = tabs.tabs.findIndex((tab) => tab.id === id);
      const anchor = tabs.tabs[index + 1] || tabs.tabs[index - 1];
      if (!anchor) return;
      // Keep the selected sheet as one of two grid slots.
      setSlots(side === "start" ? [id, anchor.id] : [anchor.id, id]);
      navigate(workspaceTabRoute(anchor), { state: { studyMode: anchor.mode || "normal" } });
    } else {
      setSlots((old) => nextSplitSlots(old, primaryId, id, side));
    }
    if (!isMulti) { setSplitPercent(50); setSplitRowsPercent(50); }
  }

  // Removing the URL-owning pane must promote a remaining sheet to the main
  // route. Otherwise the grid disappears because its primary id is no longer
  // among the displayed slots.
  function removeSplitSheet(id) {
    const remaining = liveSlots.filter((item) => item !== id);
    if (remaining.length < 2) {
      closeSplit();
      // Removing the primary of a two-way view should leave the other
      // document on screen, never redisplay the sheet that was removed.
      if (id === primaryId && remaining.length === 1) {
        const nextTab = tabs.tabs.find((item) => item.id === remaining[0]);
        if (nextTab) navigate(workspaceTabRoute(nextTab), { state: { studyMode: nextTab.mode || "normal" } });
      }
      return;
    }
    if (id === primaryId) {
      const nextId = remaining.includes(workspaceTabIdForPath(focusedPath))
        ? workspaceTabIdForPath(focusedPath) : remaining[0];
      const nextTab = tabs.tabs.find((item) => item.id === nextId);
      if (nextTab) {
        setFocusedPath(workspaceTabRoute(nextTab));
        navigate(workspaceTabRoute(nextTab), { state: { studyMode: nextTab.mode || "normal" } });
      }
    } else if (workspaceTabIdForPath(focusedPath) === id) {
      setFocusedPath(location.pathname);
    }
    setSlots(remaining);
  }

  function closeSplit() { setSlots([]); setFocusedPath(location.pathname); }
  function splitAxisIsRows(axis) {
    const stacked = window.matchMedia("(max-width: 640px)").matches;
    return axis === "primary" ? (stacked && liveSlots.length !== 4) : (!stacked || liveSlots.length === 4);
  }
  function splitIsRtlColumns(rows) {
    // Grid track 1 grows from the right in RTL, but from the left in LTR.
    // Read the actual layout direction, not only the selected language.
    return Boolean(!rows && layoutRef.current
      && window.getComputedStyle(layoutRef.current).direction === "rtl");
  }
  // A resize only changes CSS tracks on animation frames while the pointer is
  // down, deferring expensive React/PDF re-renders until release.
  const splitDragRef = useRef(null);
  function beginSplitDrag(event, axis, value) {
    if (event.button !== 0 || splitDragRef.current) return;
    const host = layoutRef.current;
    const rects = [...(host?.querySelectorAll(".workspace-pane[data-split-slot]") || [])]
      .map((node) => node.getBoundingClientRect());
    if (rects.length < 2) return;
    const rows = splitAxisIsRows(axis);
    event.preventDefault();
    if (host) host.dataset.splitResizing = "true";
    document.documentElement.dataset.splitResizing = "true";
    event.currentTarget.dataset.dragging = "true";
    splitDragRef.current = {
      axis, pointerId: event.pointerId, rows, value,
      rtl: splitIsRtlColumns(rows),
      start: Math.min(...rects.map((rect) => rows ? rect.top : rect.left)),
      end: Math.max(...rects.map((rect) => rows ? rect.bottom : rect.right)),
      rafId: null,
      target: event.currentTarget
    };
    try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* ignore */ }
  }
  function resizeFromPointer(event, axis) {
    const drag = splitDragRef.current;
    if (!drag || drag.axis !== axis || drag.pointerId !== event.pointerId) return;
    const current = drag.rows ? event.clientY : event.clientX;
    const next = splitPercentFromPointer(drag.start, drag.end, current, drag.rtl);
    if (next === null) return;
    drag.value = next;
    if (drag.rafId !== null) return;
    const cssVariable = axis === "primary" ? "--workspace-split-primary" : "--workspace-split-secondary";
    drag.rafId = globalThis.requestAnimationFrame(() => {
      drag.rafId = null;
      if (splitDragRef.current !== drag) return;
      layoutRef.current?.style.setProperty(cssVariable, `${drag.value}%`);
      drag.target?.setAttribute("aria-valuenow", String(Math.round(drag.value)));
    });
  }
  function finishSplitDrag(event, axis) {
    const drag = splitDragRef.current;
    if (!drag || drag.axis !== axis || drag.pointerId !== event.pointerId) return;
    if (drag.rafId !== null) globalThis.cancelAnimationFrame(drag.rafId);
    splitDragRef.current = null;
    if (layoutRef.current) delete layoutRef.current.dataset.splitResizing;
    delete document.documentElement.dataset.splitResizing;
    if (drag.target) delete drag.target.dataset.dragging;
    const snapped = snapSplitPercent(drag.value);
    const cssVariable = axis === "primary" ? "--workspace-split-primary" : "--workspace-split-secondary";
    layoutRef.current?.style.setProperty(cssVariable, `${snapped}%`);
    (axis === "primary" ? setSplitPercent : setSplitRowsPercent)(snapped);
    event.currentTarget.setAttribute("aria-valuenow", String(snapped));
    window.dispatchEvent(new window.CustomEvent("lockin:split-resize-end"));
  }
  useEffect(() => () => {
    const drag = splitDragRef.current;
    if (drag?.rafId != null) globalThis.cancelAnimationFrame(drag.rafId);
    splitDragRef.current = null;
    delete document.documentElement.dataset.splitResizing;
  }, []);
  function splitDivider(axis) {
    const primary = axis === "primary";
    const percent = primary ? splitPercent : splitRowsPercent;
    const set = primary ? setSplitPercent : setSplitRowsPercent;
    const ar = currentAppLocale() === "ar";
    const rows = splitAxisIsRows(axis);
    return <div key={axis} role="separator"
      className="workspace-split-divider"
      data-axis={axis}
      aria-label={ar ? (primary ? "تغيير حجم تقسيم الشيتات" : "تغيير ارتفاع الشيتات") : (primary ? "Resize sheet columns" : "Resize sheet rows")}
      aria-orientation={rows ? "horizontal" : "vertical"}
      aria-valuemin={20} aria-valuemax={80} aria-valuenow={Math.round(percent)}
      tabIndex={0}
      onPointerDown={(event) => beginSplitDrag(event, axis, percent)}
      onPointerMove={(event) => { if (event.currentTarget.hasPointerCapture(event.pointerId)) resizeFromPointer(event, axis); }}
      onPointerUp={(event) => {
        finishSplitDrag(event, axis);
        if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
      }}
      onPointerCancel={(event) => finishSplitDrag(event, axis)}
      onLostPointerCapture={(event) => finishSplitDrag(event, axis)}
      onKeyDown={(event) => {
        const delta = splitResizeKeyDelta(event.key, splitIsRtlColumns(rows));
        if (!delta) return;
        event.preventDefault();
        // The reader also listens for arrow keys on window to turn pages.
        event.stopPropagation();
        set((value) => snapSplitPercent(value + delta));
      }}
    >
      <span className="workspace-split-grip" aria-hidden="true" />
    </div>;
  }

  const entries = [...panes.entries()].sort(([a],[b]) => {
    const order = (path) => visiblePaths.has(path) ? selectedPaths.indexOf(path) : 100;
    return order(a) - order(b);
  });
  const paneNodes = entries.map(([path, pane]) => {
    const primary = path === location.pathname;
    const visible = visiblePaths.has(path);
    const focused = visible && (focusedPath === path || (!visiblePaths.has(focusedPath) && primary));
    const slot = isMulti ? selectedPaths.indexOf(path) : -1;
    const id = workspaceTabIdForPath(path);
    const tab = tabs.tabs.find((item) => item.id === id);
    const ar = currentAppLocale() === "ar";
    return <div key={path}
      className={primary ? "workspace-pane is-active" : visible ? "workspace-pane is-secondary" : "workspace-pane is-kept"}
      data-split-slot={visible && isMulti ? slot : undefined}
      data-focused={focused ? "true" : undefined}
      role={visible && isMulti ? "region" : undefined}
      aria-hidden={visible ? undefined : "true"}
      aria-label={visible && isMulti ? (tab?.title || (ar ? "شيت" : "Sheet")) : undefined}
      inert={visible ? undefined : ""}
      onPointerDownCapture={(event) => { if (event.target instanceof globalThis.Element && event.target.closest(".workspace-split-pane-remove")) return; if (visible && !focused) setFocusedPath(path); }}
    >
      <WorkspacePaneVisibleContext.Provider value={visible}>
        <WorkspacePaneActiveContext.Provider value={focused}>
          <Routes location={primary ? location : pane.location}>
            <Route path="/materials/catalog/:materialSlug/mine/:sheetId/workspace" element={<Workspace user={user} variant="personal" />} />
            <Route path="/materials/catalog/:materialSlug/sheets/:sheetSlug/summary" element={<Workspace user={user} variant="summary" />} />
            <Route path="/materials/catalog/:materialSlug/sheets/:sheetSlug/workspace" element={<Workspace user={user} />} />
            <Route path="/whiteboards/:boardId/workspace" element={<Workspace user={user} variant="whiteboard" />} />
          </Routes>
        </WorkspacePaneActiveContext.Provider>
      </WorkspacePaneVisibleContext.Provider>
      {isMulti && visible && <button type="button" className="workspace-split-pane-remove"
        onClick={() => removeSplitSheet(id)}
        aria-label={ar ? `إزالة ${tab?.title || "الشيت"} من التقسيم` : `Remove ${tab?.title || "sheet"} from split`}
        title={ar ? "إزالة من التقسيم" : "Remove from split"}><X size={15} strokeWidth={1.9} aria-hidden="true" /></button>}
    </div>;
  });

  const actionsRef = useRef({ dockSheet, closeSplit, tabs: tabs.tabs });
  actionsRef.current = { dockSheet, closeSplit, tabs: tabs.tabs };
  const dropSplitStable = useCallback((id, side) => actionsRef.current.dockSheet(id, side), []);
  const closeSplitStable = useCallback(() => actionsRef.current.closeSplit(), []);
  const focusSheetStable = useCallback((id) => {
    const tab = actionsRef.current.tabs.find((item) => item.id === id);
    if (tab) setFocusedPath(workspaceTabRoute(tab));
  }, []);
  const stableSplitIds = useMemo(() => liveSlots, [slotIdentity]); // eslint-disable-line react-hooks/exhaustive-deps
  const splitContextValue = useMemo(() => ({
    splitId: isMulti ? stableSplitIds[1] : "",
    splitIds: stableSplitIds,
    isMulti,
    toolbarHost,
    overlayHost,
    dropSplit: dropSplitStable,
    closeSplit: closeSplitStable,
    focusSheet: focusSheetStable
  }), [closeSplitStable, dropSplitStable, focusSheetStable, isMulti, overlayHost, stableSplitIds, toolbarHost]);

  const splitStyle = isMulti ? /** @type {import("react").CSSProperties} */ ({ "--workspace-split-primary": `${splitPercent}%`, "--workspace-split-secondary": `${splitRowsPercent}%` }) : undefined;
  const readers = <WorkspaceSplitContext.Provider value={splitContextValue}>
    <div ref={layoutRef} className={`workspace-split-layout${isMulti ? " is-split" : ""}`}
      data-pane-count={paneCount} style={splitStyle}>
      {paneNodes}
      {isMulti && <>
        <div className="workspace-split-shared-chrome workspace-v2">
          <div className="workspace-v2-body"><section className="workspace-v2-reader" ref={setToolbarHost} /></div>
        </div>
        {splitDivider("primary")}
        {liveSlots.length >= 3 && splitDivider("secondary")}
        <div className="workspace-split-overlay-host workspace-v2" ref={setOverlayHost} />
      </>}
    </div>
  </WorkspaceSplitContext.Provider>;
  return <>{readers}<FocusVideoPlayer /></>;
}
