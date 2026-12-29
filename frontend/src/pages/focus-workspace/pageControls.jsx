import { MAX_FOCUS_ZOOM } from "./constants.js";
import { ChevronLeft, ChevronRight, LayoutGrid, Lock, Unlock, Minus, MoveHorizontal, Plus, Trash2 } from "lucide-react";
import { usePresence } from "./usePresence.js";

export function ReadingIcon() {
  return <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" strokeLinecap="round">
    <path d="M12 6Q8 3 2 4.6v14Q7.5 17 12 20Z" fill="currentColor" fillOpacity=".14" />
    <path d="M12 6q4-3 10-1.4v14Q16.5 17 12 20Z" />
    <path d="M5.3 8.5q1.9-.2 3.7.5m-3.7 3q1.9-.2 3.7.5" strokeWidth="1.45" />
  </svg>;
}

// Frequent mouse actions stay visible. Presets live in the page menu.
export function ZoomBar({ zoomLocked = false, fitPdfWidth, minimumAllowedZoom, sheet, t, workspaceReady, zoom, zoomByStep }) {
  const zoomPercent = Number((zoom * 100).toFixed(1));
  return <>
    {sheet.pdfUrl && <div className="workspace-v2-zoom-bar" inert={workspaceReady ? undefined : ""} role="group" aria-label={t("focus.zoom")} onPointerDown={(event) => event.stopPropagation()}>
      <button type="button" aria-label={t("focus.zoomOut")} title={t("focus.zoomOut")} disabled={zoomLocked || zoom <= minimumAllowedZoom() + .001} onClick={() => zoomByStep(1 / 1.25)}><Minus size={16} /></button>
      <output aria-label={t("focus.currentZoom", { percent: zoomPercent })}>{zoomPercent}%</output>
      <button type="button" aria-label={t("focus.zoomIn")} title={t("focus.zoomIn")} disabled={zoomLocked || zoom >= MAX_FOCUS_ZOOM - .001} onClick={() => zoomByStep(1.25)}><Plus size={16} /></button>
      <span className="workspace-v2-zoom-bar-divider" aria-hidden="true" />
      <button type="button" className="workspace-v4-zoom-fit" aria-label={t("focus.fitWidth")} title={t("focus.resetZoomToFitThe")} disabled={zoomLocked} onClick={fitPdfWidth}><MoveHorizontal size={14} aria-hidden="true" /><span>{t("focus.fit")}</span></button>
    </div>}
  </>;
}

/**
 * Page and zoom navigation opened from the page indicator.
 */
export function PageNavigator({ toggleZoomLock, lockLabel, zoomLocked = false, accessiblePageCount, accessiblePageStart, activeVirtualPageId, addBlankPage, commitPageJump, deleteBlankPage, fitPdfWidth, jumpToPagePosition, minimumAllowedZoom, minimumPdfZoom, page, pageJumpDraft, pageNavigatorOpen, pageThumbsOpen, searchDocumentProxy, setPageJumpDraft, setPageThumbsOpen, sheet, t, whiteboard, zoom, zoomByStep, zoomToFitMultiple }) {
  const navPresence = usePresence(pageNavigatorOpen, 150);
  const zoomPercent = Number((zoom * 100).toFixed(1));
  return <>
    {navPresence.mounted && <div ref={navPresence.ref} data-motion6-overlay="popover-up" {...navPresence.attrs} id="workspace-page-navigator" className="workspace-v2-page-navigator" role="group" aria-label={t("focus.pageAndZoom")} onPointerDown={(event) => event.stopPropagation()}>
      <div className="workspace-v2-page-jump">
        <button type="button" aria-label={t("focus.previousPage")} title={t("focus.previousPage")} disabled={page <= accessiblePageStart} onClick={() => jumpToPagePosition(page - 1)}><ChevronLeft size={16} /></button>
        <label className="workspace-v2-page-input"><span className="workspace-v2-visually-hidden">{t("focus.goToPage")}</span><input type="number" inputMode="numeric" min={accessiblePageStart} max={accessiblePageCount} value={pageJumpDraft} onChange={(event) => setPageJumpDraft(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); commitPageJump(); } }} onBlur={commitPageJump} /></label>
        <span className="workspace-v2-page-total">/ {accessiblePageCount}</span>
        <button type="button" aria-label={t("focus.nextPage")} title={t("focus.nextPage")} disabled={page >= accessiblePageCount} onClick={() => jumpToPagePosition(page + 1)}><ChevronRight size={16} /></button>
      </div>
      {sheet.pdfUrl && !whiteboard && <button type="button" className="workspace-v2-page-thumbs-toggle" aria-expanded={pageThumbsOpen} aria-controls="workspace-page-thumbnails" disabled={!searchDocumentProxy} onClick={() => setPageThumbsOpen((open) => !open)}><LayoutGrid size={16} aria-hidden="true" />{t("focus.pageThumbnails")}</button>}
      {sheet.pdfUrl && <div className="desk-view-options">
        <button type="button" className="desk-touch-fit" disabled={zoomLocked} onClick={fitPdfWidth}>
          <MoveHorizontal size={18} aria-hidden="true" />{t("focus.fitWidth")}
        </button>
        <button type="button" data-zoom-lock-toggle="" aria-pressed={zoomLocked} onClick={toggleZoomLock}>
          {zoomLocked ? <Lock size={17} aria-hidden="true" /> : <Unlock size={17} aria-hidden="true" />}{lockLabel}
        </button>
      </div>}
      <div className="workspace-v2-page-jump is-page-actions" role="group" aria-label={t("focus.workspacePages")}>
        <button type="button" onClick={() => addBlankPage()}><Plus size={16} />{t("focus.addPage")}</button>
        {activeVirtualPageId !== null && <button type="button" onClick={() => deleteBlankPage()}><Trash2 size={16} />{t("focus.deleteBlankPage")}</button>}
      </div>
      <div className="workspace-v2-zoom-control" role="group" aria-label={t("focus.zoom")}>
        <button type="button" aria-label={t("focus.zoomOut")} title={t("focus.zoomOut")} disabled={zoomLocked || zoom <= minimumAllowedZoom() + .001} onClick={() => zoomByStep(1 / 1.25)}><Minus size={16} /></button>
        <output aria-label={t("focus.currentZoom", { percent: zoomPercent })}>{zoomPercent}%</output>
        <button type="button" aria-label={t("focus.zoomIn")} title={t("focus.zoomIn")} disabled={zoomLocked || zoom >= MAX_FOCUS_ZOOM - .001} onClick={() => zoomByStep(1.25)}><Plus size={16} /></button>
        {sheet.pdfUrl && <button type="button" className="workspace-v2-fit-width" aria-label={t("focus.fitWidth")} title={t("focus.fitWidth")} disabled={zoomLocked} onClick={fitPdfWidth}><MoveHorizontal size={16} /></button>}
      </div>
      {sheet.pdfUrl && <div className="workspace-v4-zoom-presets" role="group" aria-label={t("focus.quickZoomPresets")}>
        {[1, 1.25, 1.5, 2].map((multiple) => <button key={multiple} type="button" className={Math.abs(zoom / minimumPdfZoom() - multiple) < .04 ? "is-active" : ""} aria-label={multiple === 1 ? t("focus.setZoomFitPreset") : t("focus.zoomToMultiple", { multiple })} disabled={zoomLocked} onClick={() => zoomToFitMultiple(multiple)}>{multiple === 1 ? t("focus.fit") : `${multiple}×`}</button>)}
      </div>}
    </div>}
  </>;
}
