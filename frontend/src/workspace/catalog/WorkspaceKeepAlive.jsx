import "../../styles/route-workspace.css";
/* eslint-disable jsx-a11y/no-noninteractive-element-interactions, jsx-a11y/no-noninteractive-tabindex -- An ARIA grid pane may be selected by pointer; dividers accept arrows and pointer drag. */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { ownerStorageKey } from "../storage/workspaceSnapshot.js";
import { FocusVideoPlayer } from "./FocusVideoPlayer.jsx";
import { WorkspacePaneActiveContext, WorkspacePaneVisibleContext, WorkspaceSplitContext } from "./workspacePane.js";
import { personalTabId, sheetTabId, useWorkspaceTabs, whiteboardTabId, workspaceTabRoute } from "./workspaceTabs.js";
import { currentAppLocale } from "../../lib/i18n.js";
import { prefersReducedMotion } from "../../lib/motion.js";
import { clampSplitPercent, splitResizeKeyDelta } from "./splitSizing.js";
import { addSplitPane, mapSplitPanes, quickSplitPlacement, resizeSplitPane, splitGridGeometry, splitPaneIds } from "./splitLayout.js";
import { X } from "lucide-react";
import { isConstrainedAppleDevice } from "../../lib/legacyAppleCompat.js";
import "../../styles/study-flow.css";
import "./workspace-split.css";

export const KEPT_WORKSPACE_PANES = 4;
export const MAX_VISIBLE_WORKSPACE_SHEETS = 4;

function effectiveKeptWorkspacePanes() {
  if (isConstrainedAppleDevice()) return 2;
  const memory = Number(/** @type {any} */ (globalThis.navigator)?.deviceMemory);
  if (Number.isFinite(memory) && memory > 0) {
    if (memory <= 2) return 2;
    if (memory <= 4) return 3;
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

if (typeof window !== "undefined") {
  void import("./pdfJsAdapter.js").then(({ loadPdfLibrary }) => loadPdfLibrary()).catch(() => {});
}

/** Never remount another PDF when the student focuses its pane. */
export function WorkspaceKeepAlive({ user = null, Workspace }) {
  useEffect(() => {
    void import("./pdfJsAdapter.js").then(({ loadPdfLibrary }) => loadPdfLibrary()).catch(() => {});
    return () => {
      void import("./pdfJsAdapter.js").then(({ releaseSharedPdfWorker }) => releaseSharedPdfWorker()).catch(() => {});
    };
  }, []);
  const location = useLocation();
  const navigate = useNavigate();
  const ownerKey = useMemo(() => ownerStorageKey(user), [user]);
  const [tabs] = useWorkspaceTabs(ownerKey);
  const [split, setSplit] = useState(/** @type {import("./splitLayout.js").SplitPane | null} */ (null));
  const [lastDockedId, setLastDockedId] = useState("");
  const splitKey = useRef(0);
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
  const savedSlots = splitPaneIds(split);
  const replacePrimary = primaryId && !savedSlots.includes(primaryId) && savedSlots.includes(previousId);
  const resolvedSplit = mapSplitPanes(split, (id) => {
    const nextId = replacePrimary && id === previousId ? primaryId : id;
    return openIds.has(nextId) ? nextId : null;
  });
  const resolvedSlots = splitPaneIds(resolvedSplit);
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
    // Once the student scrolls a document, let its reader own its position.
    // Resizing the grid itself must not disable first-page alignment.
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
      if (studentInteracted) return;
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
    const queueAlign = (resized = false) => {
      if (studentInteracted || (!resized && Date.now() >= settleUntil)) return;
      if (!frame) frame = globalThis.requestAnimationFrame(alignTopEdges);
    };
    // Geometry changes, including keyboard resizing, can happen after the
    // initial PDF load window. Only align readers that have not been touched.
    const resizeObserver = new globalThis.ResizeObserver(() => queueAlign(true));
    mutationObserver = new globalThis.MutationObserver(() => queueAlign());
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
    const settleDisconnectTimer = globalThis.setTimeout(() => {
      stopObservingMutations();
    }, 6000);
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
    const oldId = workspaceTabIdForPath(previousPrimary.current);
    setSplit((previous) => {
      if (!primaryId || splitPaneIds(previous).includes(primaryId)) return previous;
      return mapSplitPanes(previous, (id) => id === oldId ? primaryId : id);
    });
    previousPrimary.current = location.pathname;
    setFocusedPath(location.pathname);
  }, [location.pathname, primaryId]);

  useEffect(() => {
    setSplit((previous) => {
      const remaining = mapSplitPanes(previous, (id) => tabs.tabs.some((tab) => tab.id === id) ? id : null);
      return typeof remaining === "string" ? null : remaining;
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

  function dockSheet(id, side, targetId) {
    if (!openIds.has(id) || tabs.tabs.length < 2 || !primaryId ||
        liveSlots.length >= MAX_VISIBLE_WORKSPACE_SHEETS || liveSlots.includes(id)) return;
    let base = isMulti ? resolvedSplit : primaryId;
    if (!base) return;

    // Dragging the only visible sheet pairs it with a neighboring open tab.
    const movePrimary = !isMulti && id === primaryId;
    const index = tabs.tabs.findIndex((tab) => tab.id === id);
    const anchor = movePrimary ? tabs.tabs[index + 1] || tabs.tabs[index - 1] : null;
    if (anchor) {
      base = anchor.id;
      targetId = anchor.id;
    }
    if (!side) {
      const rtl = window.getComputedStyle(layoutRef.current).direction === "rtl";
      const defaultSide = window.matchMedia("(max-width: 640px)").matches ? "bottom" : rtl ? "left" : "right";
      const placement = quickSplitPlacement(base, defaultSide);
      if (!placement) return;
      ({ side, targetId } = placement);
    }
    if (!splitPaneIds(base).includes(targetId)) return;
    splitKey.current += 1;
    setSplit(addSplitPane(base, targetId, id, side, splitKey.current));
    setLastDockedId(id);
    if (anchor) navigate(workspaceTabRoute(anchor), { state: { studyMode: anchor.mode || "normal" } });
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
    setSplit(mapSplitPanes(resolvedSplit, (leaf) => leaf === id ? null : leaf));
  }

  function closeSplit() {
    setSplit(null);
    setLastDockedId("");
    setFocusedPath(location.pathname);
  }

  // Resize the shared CSS ratio while held. Coalesce pointer moves to one write
  // per animation frame and mark the layout so PDF readers defer heavy refit
  // until release; React commits the final value once.
  const splitDragRef = useRef(null);
  // The old smooth split used real grid tracks. Compile the nested tree into
  // at most four rows/columns and update ONLY local layout properties per
  // frame. No inherited CSS custom property changes, frozen reader or clone.
  function finishPreview(drag, layout) {
    if (!drag) return;
    layout?.removeAttribute("data-split-resizing");
    window.dispatchEvent(new window.CustomEvent("workspace:splitresizeend", { detail: { layout } }));
  }
  useEffect(() => {
    const layout = layoutRef.current;
    return () => {
      const drag = splitDragRef.current;
      if (drag?.raf) globalThis.cancelAnimationFrame(drag.raf);
      splitDragRef.current = null;
      finishPreview(drag, layout);
    };
  }, []);
  function applySplitRatio(drag) {
    if (drag.applied === drag.value) return;
    const next = splitGridGeometry(resizeSplitPane(drag.tree, drag.key, drag.value));
    const apply = (element, style, prior) => {
      if (!element) return;
      for (const [name, value] of Object.entries(style)) {
        if (prior?.[name] !== value) element.style[name] = value;
      }
    };
    apply(drag.layout, next.layout, drag.geometry.layout);
    for (const [id, style] of next.panes) apply(drag.panes.get(id), style, drag.geometry.panes.get(id));
    for (const { node, style } of next.dividers) apply(drag.dividers.get(node.key), style,
      drag.geometry.dividers.find(entry => entry.node.key === node.key)?.style);
    const valueNow = String(Math.round(drag.value));
    if (drag.element.getAttribute("aria-valuenow") !== valueNow) drag.element.setAttribute("aria-valuenow", valueNow);
    drag.geometry = next;
    drag.applied = drag.value;
  }
  function beginSplitDrag(event, node) {
    if (event.button !== 0 || splitDragRef.current?.element.isConnected || !resolvedSplit) return;
    const layout = layoutRef.current;
    if (!layout) return;
    const panes = new Map([...layout.querySelectorAll("[data-split-slot]")].map(element =>
      [element.getAttribute("data-workspace-pane-id"), element]));
    const dividers = new Map([...layout.querySelectorAll(".workspace-split-divider[data-split-key]")].map(element =>
      [Number(element.getAttribute("data-split-key")), element]));
    const rects = splitPaneIds(node).map(id => panes.get(id)?.getBoundingClientRect()).filter(Boolean);
    if (rects.length < 2) return;
    const { rows, key, percent } = node;
    const start = Math.min(...rects.map(rect => rows ? rect.top : rect.left));
    const end = Math.max(...rects.map(rect => rows ? rect.bottom : rect.right));
    if (end <= start) return;
    event.preventDefault();
    splitDragRef.current = {
      key, pointerId: event.pointerId, element: event.currentTarget, rows, percent, value: percent, applied: percent,
      origin: rows ? event.clientY : event.clientX, lastPointer: rows ? event.clientY : event.clientX,
      size: end - start, raf: 0,
      tree: resolvedSplit, layout, panes, dividers, geometry: splitGridGeometry(resolvedSplit)
    };
    layout.setAttribute("data-split-resizing", rows ? "rows" : "cols");
    event.currentTarget.setPointerCapture(event.pointerId);
    // Keep the existing raster/visibility suspension, but allow the real
    // reader viewport to resize continuously as it did in the older grid.
    window.dispatchEvent(new window.CustomEvent("workspace:splitresizestart", { detail: { layout } }));
  }
  function resizeFromPointer(event, key, immediate = false) {
    const drag = splitDragRef.current;
    if (!drag || drag.key !== key || drag.pointerId !== event.pointerId) return;
    const current = drag.rows ? event.clientY : event.clientX;
    // Pointer-up can quantize the final coordinate differently from pointer-move.
    // Preserve the already displayed ratio for subpixel release jitter.
    if (!immediate || Math.abs(current - drag.lastPointer) > 1) {
      drag.lastPointer = current;
      drag.value = clampSplitPercent(drag.percent + (current - drag.origin) * 100 / drag.size);
    }
    if (immediate) {
      if (drag.raf) globalThis.cancelAnimationFrame(drag.raf);
      drag.raf = 0;
      applySplitRatio(drag);
    } else if (!drag.raf) {
      drag.raf = globalThis.requestAnimationFrame(() => {
        drag.raf = 0;
        if (splitDragRef.current === drag) applySplitRatio(drag);
      });
    }
  }
  function finishSplitDrag(event, key) {
    const drag = splitDragRef.current;
    if (!drag || drag.key !== key || drag.pointerId !== event.pointerId) return;
    if (drag.raf) globalThis.cancelAnimationFrame(drag.raf);
    applySplitRatio(drag);
    splitDragRef.current = null;
    // Commit the exact preview before readers receive resize-end and refit.
    // Otherwise their synchronous layout work can observe the previous tree.
    flushSync(() => setSplit(previous => resizeSplitPane(previous, key, drag.value)));
    finishPreview(drag, drag.layout);
  }

  const grid = isMulti && resolvedSplit ? splitGridGeometry(resolvedSplit) : null;
  const paneStyles = grid?.panes || new Map();
  const dividers = grid?.dividers || [];

  function splitDivider({ node, style }) {
    const { key, rows, percent } = node;
    const ar = currentAppLocale() === "ar";
    return <div key={key} role="separator"
      className="workspace-split-divider"
      data-split-key={key}
      style={style}
      aria-label={ar ? (rows ? "تغيير ارتفاع الشيتات" : "تغيير عرض الشيتات") : (rows ? "Resize sheet rows" : "Resize sheet columns")}
      aria-orientation={rows ? "horizontal" : "vertical"}
      aria-valuemin={20} aria-valuemax={80} aria-valuenow={Math.round(percent)}
      tabIndex={0}
      onPointerDown={(event) => beginSplitDrag(event, node)}
      onPointerMove={(event) => resizeFromPointer(event, key)}
      onPointerUp={(event) => {
        resizeFromPointer(event, key, true);
        finishSplitDrag(event, key);
        if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
      }}
      onPointerCancel={(event) => finishSplitDrag(event, key)}
      onLostPointerCapture={(event) => finishSplitDrag(event, key)}
      onKeyDown={(event) => {
        const arrows = rows ? ["ArrowUp", "ArrowDown"] : ["ArrowLeft", "ArrowRight"];
        if (!arrows.includes(event.key)) return;
        event.preventDefault();
        event.stopPropagation();
        const next = clampSplitPercent(percent + splitResizeKeyDelta(event.key));
        setSplit((previous) => resizeSplitPane(previous, key, next));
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
      data-workspace-pane-id={visible ? id : undefined}
      data-split-slot={visible && isMulti ? slot : undefined}
      data-docked={visible && isMulti && id === lastDockedId ? "" : undefined}
      style={paneStyles.get(id)}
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
  const dropSplitStable = useCallback((id, side, targetId) => actionsRef.current.dockSheet(id, side, targetId), []);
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

  const splitStyle = grid?.layout;
  const readers = <WorkspaceSplitContext.Provider value={splitContextValue}>
    <div ref={layoutRef} className={`workspace-split-layout${isMulti ? " is-split" : ""}`}
      data-pane-count={paneCount} style={splitStyle}>
      {paneNodes}
      {isMulti && <>
        <div className="workspace-split-shared-chrome workspace-v2">
          <div className="workspace-v2-body"><section className="workspace-v2-reader" ref={setToolbarHost} /></div>
        </div>
        {dividers.map(splitDivider)}
        <div className="workspace-split-overlay-host workspace-v2" ref={setOverlayHost} />
      </>}
    </div>
  </WorkspaceSplitContext.Provider>;
  return <>{readers}<FocusVideoPlayer /></>;
}
