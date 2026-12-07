import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Lock, X } from "lucide-react";
import { PdfRenderQueue, releasePdfPageResources } from "./pdfRenderQueue.js";
import "./PageThumbnails.css";

const CELL_WIDTH = 92;
const CELL_HEIGHT = 150;
const GAP = 8;
const OVERSCAN_ROWS = 1;
const CACHE_LIMIT = 80;
const SETTLE_MS = 140;
/** Pixel width of a thumbnail bitmap; small on purpose so it never rivals the reader's own render. */
const THUMB_PIXELS = 160;
const THUMB_MAX_HEIGHT = 240;

function releaseThumbnail(canvas) {
  if (!canvas) return;
  canvas.width = 0;
  canvas.height = 0;
}

/** Pure windowing maths, exported for tests. */
export function thumbnailWindow({ scrollTop, viewportHeight, columns, total, rowHeight = CELL_HEIGHT + GAP, overscan = OVERSCAN_ROWS }) {
  const cols = Math.max(1, columns);
  const rows = Math.ceil(total / cols);
  const firstRow = Math.max(0, Math.floor(scrollTop / rowHeight) - overscan);
  const lastRow = Math.min(rows - 1, Math.ceil((scrollTop + viewportHeight) / rowHeight) + overscan - 1);
  return { rows, firstRow, lastRow, first: firstRow * cols + 1, last: Math.min(total, (lastRow + 1) * cols) };
}

/**
 * Lazy page overview for the Focus reader. Only the rows in (and just around)
 * the viewport exist in the DOM, and their bitmaps come from a private
 * single-lane queue that waits for scrolling to settle, so the reader's own
 * render is never starved. Pages past `accessibleCount` are shown locked.
 */
export function PageThumbnails({ pdf, total, accessibleCount, currentPage, onJump, onClose, labels, containerAttrs = {} }) {
  const scrollerRef = useRef(null);
  const queueRef = useRef(null);
  // Isolate cached bitmaps and in-flight tokens by document immediately,
  // including the render before the old document's effects clean up.
  const { cache, requested } = useMemo(() => ({ pdf, cache: new Map(), requested: new Map() }), [pdf]);
  const [size, setSize] = useState({ width: 280, height: 320 });
  const [scrollTop, setScrollTop] = useState(0);
  const [, setVersion] = useState(0);
  const [settledWindow, setSettledWindow] = useState(null);
  const [focusPage, setFocusPage] = useState(() => Math.min(Math.max(1, currentPage), Math.max(1, accessibleCount)));
  const pendingFocusRef = useRef(false);

  const columns = Math.max(1, Math.floor((size.width + GAP) / (CELL_WIDTH + GAP)));
  const win = useMemo(
    () => thumbnailWindow({ scrollTop, viewportHeight: size.height, columns, total }),
    [scrollTop, size.height, columns, total]
  );

  useLayoutEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return undefined;
    const measure = () => setSize({ width: scroller.clientWidth, height: scroller.clientHeight });
    measure();
    const observer = typeof window.ResizeObserver === "function" ? new window.ResizeObserver(measure) : null;
    observer?.observe(scroller);
    return () => observer?.disconnect();
  }, []);

  // Start centred on the current page.
  useLayoutEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    const row = Math.floor((focusPage - 1) / columns);
    scroller.scrollTop = Math.max(0, row * (CELL_HEIGHT + GAP) - (scroller.clientHeight - CELL_HEIGHT) / 2);
    setScrollTop(scroller.scrollTop);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [columns]);

  useEffect(() => {
    const queue = new PdfRenderQueue({ concurrency: 1 });
    queueRef.current = queue;
    return () => {
      queue.destroy();
      queueRef.current = null;
      for (const canvas of cache.values()) releaseThumbnail(canvas);
      cache.clear();
      requested.clear();
    };
  }, [pdf, cache, requested]);

  // Wait for scrolling to settle before asking for bitmaps.
  useEffect(() => {
    const timer = window.setTimeout(() => setSettledWindow({ first: win.first, last: win.last }), SETTLE_MS);
    return () => window.clearTimeout(timer);
  }, [win.first, win.last]);

  useEffect(() => {
    const queue = queueRef.current;
    if (!queue || !pdf || !settledWindow) return;
    const centre = (settledWindow.first + settledWindow.last) / 2;
    const last = Math.min(settledWindow.last, accessibleCount, pdf.numPages);
    // Rapid scrolling must not leave a queue of expensive off-screen renders.
    for (const pageNumber of requested.keys()) {
      if (pageNumber < settledWindow.first || pageNumber > last) {
        requested.delete(pageNumber);
        queue.cancel(`thumb:${pageNumber}`);
      }
    }
    for (let pageNumber = settledWindow.first; pageNumber <= last; pageNumber += 1) {
      if (cache.has(pageNumber) || requested.has(pageNumber)) continue;
      const requestToken = {};
      requested.set(pageNumber, requestToken);
      queue.enqueue({
        key: `thumb:${pageNumber}`,
        priority: Math.abs(pageNumber - centre),
        run: async (controls) => {
          let renderTask = null;
          let canvas = null;
          let pdfPage = null;
          let retained = false;
          try {
            pdfPage = await pdf.getPage(pageNumber);
            if (controls.isCancelled()) return;
            const base = pdfPage.getViewport({ scale: 1 });
            const viewport = pdfPage.getViewport({ scale: Math.min(THUMB_PIXELS / base.width, THUMB_MAX_HEIGHT / base.height) });
            canvas = document.createElement("canvas");
            canvas.width = Math.ceil(viewport.width);
            canvas.height = Math.ceil(viewport.height);
            renderTask = pdfPage.render({ canvasContext: canvas.getContext("2d"), viewport, background: "#ffffff" });
            controls.registerCancel(() => renderTask?.cancel?.());
            await renderTask.promise;
            if (controls.isCancelled()) return;
            cache.set(pageNumber, canvas);
            retained = true;
            if (cache.size > CACHE_LIMIT) {
              const oldest = cache.keys().next().value;
              releaseThumbnail(cache.get(oldest));
              cache.delete(oldest);
            }
            setVersion((value) => value + 1);
          } catch (error) {
            if (error?.name !== "RenderingCancelledException") console.warn("Thumbnail render failed", pageNumber);
          } finally {
            releasePdfPageResources(pdfPage);
            if (!retained) releaseThumbnail(canvas);
            // An older cancelled render must not erase a replacement request.
            if (requested.get(pageNumber) === requestToken) requested.delete(pageNumber);
          }
        }
      });
    }
  }, [settledWindow, pdf, accessibleCount, cache, requested]);

  const syncScrollRow = useCallback((nextScrollTop) => {
    const quantized = Math.floor(Math.max(0, nextScrollTop) / (CELL_HEIGHT + GAP)) * (CELL_HEIGHT + GAP);
    setScrollTop((current) => (current === quantized ? current : quantized));
  }, []);

  const moveFocus = useCallback((next) => {
    const target = Math.min(total, Math.max(1, next));
    setFocusPage(target);
    const scroller = scrollerRef.current;
    if (scroller) {
      const top = Math.floor((target - 1) / columns) * (CELL_HEIGHT + GAP);
      if (top < scroller.scrollTop) scroller.scrollTop = top;
      else if (top + CELL_HEIGHT > scroller.scrollTop + scroller.clientHeight) scroller.scrollTop = top + CELL_HEIGHT - scroller.clientHeight;
      syncScrollRow(scroller.scrollTop);
    }
    pendingFocusRef.current = true;
  }, [columns, syncScrollRow, total]);

  useEffect(() => {
    if (!pendingFocusRef.current) return;
    pendingFocusRef.current = false;
    scrollerRef.current?.querySelector(`[data-thumb-page="${focusPage}"]`)?.focus({ preventScroll: true });
  });

  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    if (!scroller.contains(document.activeElement)) scroller.querySelector(`[data-thumb-page="${focusPage}"]`)?.focus({ preventScroll: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onKeyDown = (event) => {
    if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); onClose(); return; }
    const rtl = typeof window !== "undefined" && Boolean(scrollerRef.current)
      && window.getComputedStyle(scrollerRef.current).direction === "rtl";
    const horizontal = rtl ? -1 : 1;
    const moves = {
      ArrowRight: horizontal, ArrowLeft: -horizontal, ArrowDown: columns, ArrowUp: -columns,
      PageDown: columns * 3, PageUp: -columns * 3
    };
    if (event.key === "Home") { event.preventDefault(); event.stopPropagation(); moveFocus(1); return; }
    if (event.key === "End") { event.preventDefault(); event.stopPropagation(); moveFocus(total); return; }
    if (moves[event.key] !== undefined) { event.preventDefault(); event.stopPropagation(); moveFocus(focusPage + moves[event.key]); }
  };

  const handleActivate = useCallback((pageNumber, locked) => {
    if (!locked) onJump(pageNumber);
  }, [onJump]);

  const rows = [];
  for (let rowIndex = win.firstRow; rowIndex <= win.lastRow; rowIndex += 1) {
    const rowStart = rowIndex * columns + 1;
    const rowEnd = Math.min(total, rowStart + columns - 1);
    if (rowStart > win.last) break;
    const rowCells = [];
    for (let pageNumber = Math.max(win.first, rowStart); pageNumber <= Math.min(win.last, rowEnd); pageNumber += 1) {
      const locked = pageNumber > accessibleCount;
      rowCells.push(
        <Thumb
          key={pageNumber}
          pageNumber={pageNumber}
          colIndex={((pageNumber - 1) % columns) + 1}
          locked={locked}
          current={pageNumber === currentPage}
          tabbable={pageNumber === focusPage}
          bitmap={locked ? null : cache.get(pageNumber)}
          label={locked ? labels.locked(pageNumber) : labels.page(pageNumber)}
          onActivate={handleActivate}
          onFocus={setFocusPage}
        />
      );
    }
    if (rowCells.length) {
      rows.push(
        <div key={rowIndex} role="row" aria-rowindex={rowIndex + 1} style={{ display: "contents" }}>
          {rowCells}
        </div>
      );
    }
  }

  return (
    <section {...containerAttrs} id="workspace-page-thumbnails" className="workspace-page-thumbs" aria-label={labels.title} onPointerDown={(event) => event.stopPropagation()}>
      <header>
        <strong>{labels.title}</strong>
        <button type="button" className="workspace-page-thumbs-close" aria-label={labels.close} title={labels.close} onClick={onClose}><X size={16} aria-hidden="true" /></button>
      </header>
      <div
        ref={scrollerRef}
        className="workspace-page-thumbs-scroller"
        role="grid"
        tabIndex={-1}
        aria-label={labels.title}
        aria-rowcount={win.rows}
        aria-colcount={columns}
        data-thumb-columns={columns}
        onScroll={(event) => syncScrollRow(event.currentTarget.scrollTop)}
        onKeyDown={onKeyDown}
      >
        <div className="workspace-page-thumbs-space" style={{ height: win.rows * (CELL_HEIGHT + GAP) }}>
          <div className="workspace-page-thumbs-grid" style={{ transform: `translateY(${win.firstRow * (CELL_HEIGHT + GAP)}px)`, gridTemplateColumns: `repeat(${columns}, ${CELL_WIDTH}px)` }}>
            {rows}
          </div>
        </div>
      </div>
    </section>
  );
}

/**
 * @param {{
 *   pageNumber: number,
 *   colIndex: number,
 *   locked: boolean,
 *   current: boolean,
 *   tabbable: boolean,
 *   bitmap: HTMLCanvasElement | undefined,
 *   label: string,
 *   onActivate: (pageNumber: number, locked: boolean) => void,
 *   onFocus: (pageNumber: number) => void
 * }} props
 */
function ThumbImpl({ pageNumber, colIndex, locked, current, tabbable, bitmap, label, onActivate, onFocus }) {
  const canvasRef = useRef(null);
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !bitmap?.width || !bitmap?.height) return;
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    canvas.getContext("2d")?.drawImage(bitmap, 0, 0);
    return () => releaseThumbnail(canvas);
  }, [bitmap]);
  return (
    <button
      type="button"
      role="gridcell"
      aria-colindex={colIndex}
      className={`workspace-page-thumb${current ? " is-current" : ""}${locked ? " is-locked" : ""}`}
      data-thumb-page={pageNumber}
      data-thumb-state={locked ? "locked" : bitmap ? "ready" : "pending"}
      aria-label={label}
      aria-current={current ? "page" : undefined}
      aria-disabled={locked ? "true" : undefined}
      tabIndex={tabbable ? 0 : -1}
      onClick={() => onActivate(pageNumber, locked)}
      onFocus={() => onFocus(pageNumber)}
    >
      <span className="workspace-page-thumb-frame">
        {locked ? <Lock size={18} aria-hidden="true" /> : bitmap ? <canvas ref={canvasRef} aria-hidden="true" /> : null}
      </span>
      <span className="workspace-page-thumb-number" aria-hidden="true">{pageNumber}</span>
    </button>
  );
}

const Thumb = memo(ThumbImpl);
