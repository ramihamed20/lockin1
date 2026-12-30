import { Suspense, lazy } from "react";
import { DocumentSearchPanel } from "../../workspace/catalog/DocumentSearchPanel.jsx";
import { MY_SUMMARY_RELEASED } from "../../workspace/summary/useSheetSummaries.js";
import { AlignCenter, AlignLeft, AlignRight, Languages, Bookmark, Brain, Download, Eye, EyeOff, FileText, Hand, Image as ImageIcon, Info, MessageSquare, Minus, NotebookPen, Plus, Search, TextSelect, Settings, Shapes, Share2, Sparkles, Trash2, Type, Users, X, Youtube, ZoomIn } from "lucide-react";
import { requestFocusVideo } from "../../workspace/catalog/focusVideo.js";
import { requestSheetPicker } from "../../workspace/catalog/WorkspaceTabBar.jsx";
import { NOTE_CARD_KINDS, NOTE_CARD_STYLES } from "../../workspace/catalog/noteCardLayout.js";
import { COLORS, PAGE_BACKGROUND_CHOICES } from "./constants.js";
import { readCompanionPreferences, saveCompanionPreferences } from "../../lib/studyAssistance.js";

const StudyStickers = lazy(() => import("./StudyStickers.jsx").then((module) => ({ default: module.StudyStickers })));

/**
 * Search in the document.
 */
export function SearchMenu({ closeSurfaceAndRestoreFocus, coveredMatchIds, documentSearch, hideSearchMatches, openSurface, popover, showSearchMatch, t, workspaceReady }) {
  return <>
    {workspaceReady && popover("search").shown && <section {...popover("search").props} id="workspace-search-popover" className="workspace-v2-action-popover is-more is-search" role="dialog" aria-label={t("focus.searchDocument")} onPointerDown={(event) => event.stopPropagation()}>
      <DocumentSearchPanel search={documentSearch} coveredIds={coveredMatchIds} open={openSurface === "search"} onShowMatch={showSearchMatch} onHideMatches={hideSearchMatches} onClose={() => closeSurfaceAndRestoreFocus('[data-workspace-surface="more"]')} />
    </section>}
  </>;
}

/**
 * Export (or Share): the original PDF, every page with marks, this page, a range, or an image.
 */
export function ExportMenu({ canExport = true, accessiblePageCount, exportBusy, exportForShare, exportRangeEnd, exportRangeStart, exportStudyDocument, popover, setExportRangeEnd, setExportRangeStart, setOpenSurface, studyMode, t, workspaceReady }) {
  return <>
    {workspaceReady && canExport && popover("export").shown && <section {...popover("export").props} className="workspace-v2-action-popover is-more" role="dialog" aria-label={t("focus.exportWorkspace")} onPointerDown={(event) => event.stopPropagation()}>
      <header><strong>{exportForShare ? t("focus.share") : t("focus.export")}</strong><button type="button" aria-label={t("focus.closeExportMenu")} onClick={() => setOpenSurface("more")}><X size={17} /></button></header>
      <div className="workspace-v3-menu-list">
        <button type="button" onClick={() => exportStudyDocument("original", { share: exportForShare })} disabled={exportBusy || studyMode === "active"}><Download size={18} /><span><strong>{t("focus.originalPDF")}</strong></span></button>
        <button type="button" onClick={() => exportStudyDocument("annotated", { share: exportForShare })} disabled={exportBusy}><FileText size={18} /><span><strong>{t("focus.pdfWithAnnotations")}</strong></span></button>
        <button type="button" onClick={() => exportStudyDocument("current", { share: exportForShare })} disabled={exportBusy}><FileText size={18} /><span><strong>{t("focus.currentPage")}</strong></span></button>
        <div className="workspace-v6-export-range"><label>{t("focus.from")} <input type="number" min="1" max={accessiblePageCount} value={exportRangeStart} onChange={(event) => setExportRangeStart(Number(event.target.value) || 1)} /></label><label>{t("focus.to")} <input type="number" min={exportRangeStart} max={accessiblePageCount} value={exportRangeEnd} onChange={(event) => setExportRangeEnd(Number(event.target.value) || 1)} /></label><button type="button" onClick={() => exportStudyDocument("range", { share: exportForShare })} disabled={exportBusy || exportRangeEnd < exportRangeStart || exportRangeStart < 1 || exportRangeEnd > accessiblePageCount}>{t("focus.exportPageRange")}</button></div>
        <button type="button" onClick={() => exportStudyDocument("png", { share: exportForShare })} disabled={exportBusy}><ImageIcon size={18} /><span><strong>{t("focus.imagePNG")}</strong></span></button>
      </div>
    </section>}
  </>;
}

/**
 * The More menu: the sheet, study, notes, new tabs, search, sharing, bookmarks and settings.
 */
export function MoreMenu({ canBookmark = true, canExport = true, openTranslation, openZoomWindow, activeVirtualPageId, allCoversRevealed, annotationsHidden, bookmarkBusy, bookmarked, chooseWritingTool, closeSurfaceAndRestoreFocus, coverIds, deleteBlankPage, documentSearch, exportBusy, openNewWhiteboard, page, personal, popover, searchDocumentProxy, selectTool, setActiveTool, setAnnotationsHidden, setExportForShare, setExportRangeEnd, setExportRangeStart, setMarksOpen, setOpenSurface, setSelectedIds, shareDocumentId, sheet, sheetEdition, singleTab, studyInProgress, studyRangeLabel, summaryMode, t, toggleAllCovers, toggleBookmark, whiteboard, workspaceReady }) {
  return <>
    {workspaceReady && popover("more").shown && <section {...popover("more").props} id="workspace-more-popover" className="workspace-v2-action-popover is-more" role="dialog" aria-label={t("focus.moreWorkspaceActions")} onPointerDown={(event) => event.stopPropagation()}>
      <header><strong>{t("focus.workspace")}</strong><button type="button" aria-label={t("focus.closeWorkspaceActions")} onClick={() => closeSurfaceAndRestoreFocus('[data-workspace-surface="more"]')}><X size={17} /></button></header>
      <div className="workspace-v3-menu-list">
        <button type="button" data-drill="" aria-label={t("focus.workspaceSettings")} aria-controls="workspace-settings-popover" onClick={() => setOpenSurface("settings")}><Settings size={18} /><span><strong>{t("focus.settings")}</strong></span></button>
        {/* Shown only where the toolbar hides the tab row or these buttons
            for room (see "Toolbar layout" in focus-workspace-glass.css). */}
        {singleTab && <div className="workspace-v3-menu-document is-single-tab-entry" dir="auto">
          {whiteboard ? <NotebookPen size={18} aria-hidden="true" /> : <FileText size={18} aria-hidden="true" />}
          <span><strong>{sheet.title}</strong><small>{whiteboard ? t("workspaceTabs.whiteboardStoredHere") : personal ? t("personalSheets.readerLabel") : summaryMode ? t("materials.sheetSummary") : sheetEdition?.edition === "lockin" ? t("focus.lockinEdition") : t("focus.universityEdition")}</small></span>
        </div>}
        {!whiteboard && !personal && <button type="button" className="is-narrow-entry" data-workspace-action="study" onClick={() => setOpenSurface("study")}><Brain size={18} /><span><strong>{t("focus.study")}</strong>{studyInProgress && <small>{studyRangeLabel}</small>}</span></button>}
        {/* Notes is a surface of its own, so opening More has already closed it:
            this row only ever opens it. */}
        <button type="button" className="is-notes-entry" data-workspace-action="notes" onClick={() => selectTool("note")}><MessageSquare size={18} /><span><strong>{t("focus.openNotes")}</strong></span></button>
        {singleTab && <>
          <button type="button" className="is-single-tab-entry" data-workspace-action="new-whiteboard" onClick={() => { setOpenSurface(null); openNewWhiteboard(); }}><NotebookPen size={18} /><span><strong>{t("workspaceTabs.whiteboard")}</strong></span></button>
          <button type="button" className="is-single-tab-entry" data-workspace-action="open-sheet" onClick={() => { setOpenSurface(null); requestSheetPicker(); }}><FileText size={18} /><span><strong>{t("workspaceTabs.openSheet")}</strong></span></button>
          <button type="button" className="is-single-tab-entry" data-workspace-action="video" onClick={() => { setOpenSurface(null); requestFocusVideo(); }}><Youtube size={18} /><span><strong>{t("focusVideo.menu")}</strong></span></button>
        </>}
        {sheet.pdfUrl && <button type="button" data-workspace-action="search" onClick={() => setOpenSurface("search")} disabled={!searchDocumentProxy}><Search size={18} /><span><strong>{t("focus.searchDocument")}</strong>{documentSearch.matches.length > 0 && <small dir="auto">{documentSearch.query}</small>}</span></button>}
        <hr className="workspace-v9-menu-separator is-compact-separator" />
        {shareDocumentId && <button type="button" data-workspace-action="translate" onClick={() => { setOpenSurface(null); openTranslation(); }}><Languages size={18} /><span><strong>{t("sheetTranslation.title")}</strong></span></button>}
        {sheet.pdfUrl && !whiteboard && <button type="button" data-workspace-action="pdfText" onClick={() => selectTool("pdfText")} disabled={!searchDocumentProxy}><TextSelect size={18} /><span><strong>{t("focus.pdfSelect")}</strong></span></button>}
        <button type="button" data-workspace-action="zoom-window" onClick={openZoomWindow}><ZoomIn size={18} /><span><strong>{t("focus.zoomWindow")}</strong></span></button>
        <button type="button" className="is-phone-entry" onClick={() => chooseWritingTool("hand")}><Hand size={18} /><span><strong>{t("focus.tool.hand")}</strong></span></button>
        <button type="button" className="is-compact-entry" onClick={() => chooseWritingTool("shapes")}><Shapes size={18} /><span><strong>{t("focus.shapes")}</strong></span></button>
        <button type="button" className="is-phone-entry" data-workspace-action="add" onClick={() => setOpenSurface("add")}><Plus size={18} /><span><strong>{t("focus.addToPage")}</strong></span></button>
        {(shareDocumentId || canExport) && <hr className="workspace-v9-menu-separator" />}
        {shareDocumentId && <button type="button" data-workspace-action="marks" onClick={() => { setOpenSurface(null); setMarksOpen(true); }}><Users size={18} /><span><strong>{t("marks.menu")}</strong></span></button>}
        {canExport && <>
          <button type="button" onClick={() => { setExportRangeStart(page); setExportRangeEnd(page); setExportForShare(true); setOpenSurface("export"); }} disabled={exportBusy}><Share2 size={18} /><span><strong>{t("focus.share")}</strong></span></button>
          <button type="button" data-drill="" onClick={() => { setExportRangeStart(page); setExportRangeEnd(page); setExportForShare(false); setOpenSurface("export"); }}><FileText size={18} /><span><strong>{t("focus.export")}</strong></span></button>
        </>}
        <hr className="workspace-v9-menu-separator" />
        {canBookmark && !personal && <button type="button" aria-pressed={bookmarked} onClick={toggleBookmark} disabled={bookmarkBusy}><Bookmark size={18} fill={bookmarked ? "currentColor" : "none"} /><span><strong>{bookmarked ? t("focus.removeFromBookmarks") : t("focus.saveToBookmarks")}</strong></span></button>}
        {coverIds.length > 0 && <button type="button" onClick={toggleAllCovers}>{allCoversRevealed ? <EyeOff size={18} /> : <Eye size={18} />}<span><strong>{allCoversRevealed ? t("focus.hideAllCovers") : t("focus.revealAllCovers")}</strong><small>{t("focus.hiddenOnPage")}: {coverIds.length}</small></span></button>}
        <button type="button" onClick={() => { setAnnotationsHidden((value) => !value); setSelectedIds([]); setActiveTool("hand"); }} aria-pressed={annotationsHidden}>{annotationsHidden ? <Eye size={18} /> : <EyeOff size={18} />}<span><strong>{annotationsHidden ? t("focus.showAnnotations") : t("focus.hideAnnotations")}</strong></span></button>
        {activeVirtualPageId !== null && <button type="button" onClick={() => deleteBlankPage()}><Trash2 size={18} /><span><strong>{t("focus.deleteBlankPage")}</strong></span></button>}
      </div>
    </section>}
  </>;
}

/**
 * Study: switch between Normal Study and Active Study.
 */
export function StudyMenu({ activeStudy, closeSurfaceAndRestoreFocus, knowledgeNavigation, knowledgeOpen, openStudyTool, personal, popover, readingCheckpoint, setMarksOpen, setModeDialogOpen, setOpenSurface, setSummaryDialogOpen, shareDocumentId, sheetSummaries, studyMode, studyTools, summariesEnabled, t, whiteboard, workspaceReady }) {
  const summariesAvailable = MY_SUMMARY_RELEASED && summariesEnabled;
  return <>
    {workspaceReady && !whiteboard && !personal && popover("study").shown && <section {...popover("study").props} id="workspace-study-popover" className="workspace-v2-action-popover is-more is-study" role="dialog" aria-label={t("focus.study")} onPointerDown={(event) => event.stopPropagation()}>
      <header><strong>{t("focus.study")}</strong><button type="button" aria-label={t("focus.closeStudyMenu")} onClick={() => closeSurfaceAndRestoreFocus('[data-workspace-surface="study"]')}><X size={17} /></button></header>
      <div className="workspace-v3-menu-list">
        <button type="button" data-study-action="mode" onClick={() => { setOpenSurface(null); setModeDialogOpen(true); }}><Brain size={18} /><span><strong>{t(studyMode === "active" ? "focus.studyModeActive" : "focus.studyModeNormal")}</strong><small>{studyMode === "active" && activeStudy ? t("activeStudy.pageRange", { start: activeStudy.current_page_range?.start_page, end: activeStudy.current_page_range?.end_page }) : t("focus.studyModeHint")}</small></span></button>
        {readingCheckpoint}
        {summariesAvailable && <button type="button" data-study-action="my-summary" onClick={() => { setOpenSurface(null); setSummaryDialogOpen(true); void sheetSummaries.reload(); }}><FileText size={18} /><span><strong>{t("summary.title")}</strong>{sheetSummaries.summaries.length > 0 && <small>{sheetSummaries.summaries.length} / {sheetSummaries.maxPerSheet}</small>}</span></button>}
        {studyTools.map(([tool, Icon]) => <button key={tool} type="button" data-study-tool={tool} aria-pressed={knowledgeOpen && knowledgeNavigation?.tool === tool} onClick={() => openStudyTool(tool)}><Icon size={18} /><span><strong>{t(`knowledge.${tool}`)}</strong></span></button>)}
        {shareDocumentId && <button type="button" data-study-action="marks" onClick={() => { setOpenSurface(null); setMarksOpen(true); }}><Users size={18} /><span><strong>{t("marks.menu")}</strong></span></button>}
      </div>
    </section>}
  </>;
}

const TEXT_SIZE_PRESETS = [20, 28, 38, 52];

/**
 * Rebuilt Add/Edit Text annotation editor: quick size presets + stepper,
 * ink color swatches, Bold/Italic/Alignment controls, live styled input,
 * Arabic & English auto-direction, and Cmd/Ctrl+Enter submission.
 */
export function TextEditor({ textItalic, setTextItalic, activeVirtualPageId, addTextAnnotation, closeSurfaceAndRestoreFocus, editingTextId, page, popover, setTextAlign, setTextBold, setTextColor, setTextDraft, setTextFontSize, t, textAlign, textBold, textColor, textDraft, textFontSize, textInputRef, workspaceReady }) {
  const stepSize = (delta) => setTextFontSize(Math.min(64, Math.max(18, (Number(textFontSize) || 26) + delta)));
  const handleKeyDown = (event) => {
    if ((event.metaKey || event.ctrlKey) && event.key === "Enter" && textDraft.trim()) {
      event.preventDefault();
      addTextAnnotation();
    }
  };
  return <>
    {workspaceReady && popover("text").shown && <section {...popover("text").props} id="workspace-text-popover" className="workspace-v2-action-popover is-text workspace-text-editor-v2" role="dialog" aria-label={editingTextId ? t("focus.editTextAnnotation") : t("focus.addTextAnnotation")} onPointerDown={(event) => event.stopPropagation()}>
      <header>
        <strong>{editingTextId ? t("focus.editText") : activeVirtualPageId === null ? t("focus.addTextToPdfPage", { page }) : t("focus.addTextToBlankPage", { page })}</strong>
        <button type="button" aria-label={t("focus.closeTextEditor")} onClick={() => closeSurfaceAndRestoreFocus('[data-workspace-surface="add"]')}><X size={17} /></button>
      </header>
      <div className="workspace-text-editor-v2__body">
        <label className="workspace-v3-text-entry workspace-text-editor-v2__field">
          <span className="visually-hidden">{t("focus.annotationText")}</span>
          <textarea
            dir="auto"
            ref={textInputRef}
            className="workspace-text-editor-v2__input"
            placeholder={t("focus.annotationText")}
            style={{
              color: textColor,
              fontStyle: textItalic ? "italic" : "normal",
              fontWeight: textBold ? 700 : 500,
              textAlign,
              fontSize: Math.min(28, Math.max(15, Math.round(textFontSize * 0.72)))
            }}
            value={textDraft}
            maxLength={1000}
            rows={4}
            onKeyDown={handleKeyDown}
            onChange={(event) => setTextDraft(event.target.value)}
          />
        </label>

        <div className="workspace-text-editor-v2__row" role="group" aria-label={t("focus.size")}>
          <div className="workspace-text-editor-v2__presets">
            {TEXT_SIZE_PRESETS.map((size) => (
              <button
                key={size}
                type="button"
                className={Math.abs(textFontSize - size) <= 2 ? "is-active" : undefined}
                aria-pressed={Math.abs(textFontSize - size) <= 2}
                onClick={() => setTextFontSize(size)}
              >
                <span dir="ltr">{size}</span>
              </button>
            ))}
          </div>
          <div className="workspace-text-editor-v2__stepper">
            <button type="button" aria-label={t("focus.zoomOut")} disabled={textFontSize <= 18} onClick={() => stepSize(-4)}><Minus size={15} /></button>
            <input
              type="number"
              aria-label={t("focus.size")}
              min="18"
              max="64"
              value={textFontSize}
              onChange={(event) => setTextFontSize(Math.min(64, Math.max(18, Number(event.target.value) || 18)))}
            />
            <button type="button" aria-label={t("focus.zoomIn")} disabled={textFontSize >= 64} onClick={() => stepSize(4)}><Plus size={15} /></button>
          </div>
        </div>

        <div className="workspace-text-editor-v2__colors" role="group" aria-label={t("focus.color")}>
          {COLORS.map((color) => (
            <button
              key={color}
              type="button"
              className={`workspace-text-editor-v2__swatch${textColor.toLowerCase() === color.toLowerCase() ? " is-active" : ""}`}
              aria-label={t("focus.useColor", { color })}
              aria-pressed={textColor.toLowerCase() === color.toLowerCase()}
              style={/** @type {import("react").CSSProperties} */ ({ "--swatch": color })}
              onClick={() => setTextColor(color)}
            />
          ))}
          <label className="workspace-text-editor-v2__custom-color" title={t("focus.color")}>
            <span className="visually-hidden">{t("focus.color")}</span>
            <input type="color" value={textColor} onChange={(event) => setTextColor(event.target.value)} />
          </label>
        </div>

        <div className="workspace-text-editor-v2__format" role="group" aria-label={t("focus.style")}>
          <button type="button" aria-pressed={textBold} className={textBold ? "is-active" : ""} aria-label={t("focus.bold")} onClick={() => setTextBold((current) => !current)}><strong>B</strong></button>
          <button type="button" aria-pressed={textItalic} className={textItalic ? "is-active" : ""} aria-label={t("focus.italic")} onClick={() => setTextItalic(!textItalic)}><em>I</em></button>
          <span className="workspace-text-editor-v2__sep" aria-hidden="true" />
          <button type="button" aria-pressed={textAlign === "left"} className={textAlign === "left" ? "is-active" : ""} aria-label={t("focus.left")} onClick={() => setTextAlign("left")}><AlignLeft size={16} /></button>
          <button type="button" aria-pressed={textAlign === "center"} className={textAlign === "center" ? "is-active" : ""} aria-label={t("focus.center")} onClick={() => setTextAlign("center")}><AlignCenter size={16} /></button>
          <button type="button" aria-pressed={textAlign === "right"} className={textAlign === "right" ? "is-active" : ""} aria-label={t("focus.right")} onClick={() => setTextAlign("right")}><AlignRight size={16} /></button>
        </div>

        <button type="button" className="workspace-v3-menu-primary" onClick={addTextAnnotation} disabled={!textDraft.trim()}>
          {editingTextId ? t("focus.saveText") : t("focus.addText")}
        </button>
      </div>
    </section>}
  </>;
}

/**
 * Rebuilt Note Card editor: modern rounded study card preview with curated
 * medical/dental background palettes, interactive checklist support, Arabic &
 * English support, and clear visual distinction from plain text annotations.
 */
export function CardEditor({ cardDraft, cardKind, closeSurfaceAndRestoreFocus, deleteEditingCard, editingCardId, popover, saveCard, setCardDraft, setCardKind, setOpenSurface, t, workspaceReady }) {
  const activeStyle = NOTE_CARD_STYLES[cardKind] || NOTE_CARD_STYLES.note;
  const handleKeyDown = (event) => {
    if ((event.metaKey || event.ctrlKey) && event.key === "Enter" && cardDraft.trim()) {
      event.preventDefault();
      saveCard();
    }
  };
  return <>
    {workspaceReady && popover("card").shown && <section {...popover("card").props} id="workspace-card-popover" className="workspace-v2-action-popover is-add workspace-v6-card-editor workspace-card-editor-v2" role="dialog" aria-label={editingCardId ? t("focus.editStudyCard") : t("focus.addStudyCard")} onPointerDown={(event) => event.stopPropagation()}>
      <header>
        <strong>{editingCardId ? t("focus.editStudyCard") : t("focus.addStudyCard")}</strong>
        <button type="button" aria-label={t("focus.closeCardEditor")} onClick={() => closeSurfaceAndRestoreFocus ? closeSurfaceAndRestoreFocus('[data-workspace-surface="add"]') : setOpenSurface(null)}><X size={17} /></button>
      </header>
      <div className="workspace-card-editor-v2__body">
        <div className="workspace-card-editor-v2__palettes" role="group" aria-label={t("focus.cardStyle")}>
          {NOTE_CARD_KINDS.map((kind) => {
            const palette = NOTE_CARD_STYLES[kind];
            const active = cardKind === kind;
            return (
              <button
                key={kind}
                type="button"
                className={`workspace-card-editor-v2__palette${active ? " is-active" : ""}`}
                aria-pressed={active}
                data-card-palette={kind}
                onClick={() => setCardKind(kind)}
              >
                <span
                  className="workspace-card-editor-v2__chip"
                  aria-hidden="true"
                  style={{ background: palette.paper, borderColor: palette.border, borderTopColor: palette.accent }}
                />
                <span>{t(`focus.card.${kind}`)}</span>
              </button>
            );
          })}
        </div>

        <div
          className="workspace-card-editor-v2__surface"
          style={/** @type {import("react").CSSProperties} */ ({
            background: activeStyle.paper,
            borderColor: activeStyle.border,
            color: activeStyle.title,
            "--card-accent": activeStyle.accent,
            "--card-rule": activeStyle.rule || "transparent"
          })}
        >
          <span className="workspace-card-editor-v2__accent" aria-hidden="true" />
          <label className="workspace-v3-text-entry workspace-card-editor-v2__field">
            <span className="visually-hidden">{t("focus.cardText")}</span>
            <textarea
              dir="auto"
              className="workspace-card-editor-v2__textarea"
              value={cardDraft}
              maxLength={1200}
              rows={5}
              placeholder={t("focus.cardTextHint")}
              onKeyDown={handleKeyDown}
              onChange={(event) => setCardDraft(event.target.value)}
            />
          </label>
        </div>

        {cardKind === "checklist" && cardDraft.trim() && <div className="ink-tasks">
          <strong>{t("focus.tasks")}</strong>
          {cardDraft.split("\n").map((line, index, lines) => line.trim() && <label key={index}>
            <input type="checkbox" checked={line.startsWith("☑ ")} onChange={event => {
              lines[index] = (event.target.checked ? "☑ " : "") + line.replace(/^[☑☐] /, "");
              setCardDraft(lines.join("\n"));
            }} />{line.replace(/^[☑☐] /, "")}
          </label>)}
        </div>}

        <div className="workspace-card-editor-v2__actions">
          <button type="button" className="workspace-v3-menu-primary" onClick={saveCard} disabled={!cardDraft.trim()}>
            {editingCardId ? t("focus.saveCard") : t("focus.addCard")}
          </button>
          {editingCardId && <button type="button" className="workspace-v6-card-delete" onClick={deleteEditingCard}><Trash2 size={16} />{t("focus.deleteCard")}</button>}
        </div>
      </div>
    </section>}
  </>;
}

/**
 * The background of a page added to the sheet.
 */
export function PageBackgroundMenu({ addBlankPage, page, popover, setOpenSurface, t, workspaceReady }) {
  return <>
    {workspaceReady && popover("page-background").shown && <section {...popover("page-background").props} className="workspace-v2-action-popover is-add" role="dialog" aria-label={t("focus.chooseWorkspacePageBackground")} onPointerDown={(event) => event.stopPropagation()}>
      <header><strong>{t("focus.addPageAfterPdfPage", { page })}</strong><button type="button" aria-label={t("focus.closePageBackgrounds")} onClick={() => setOpenSurface("add")}><X size={17} /></button></header>
      <div className="workspace-v3-menu-list">
        {PAGE_BACKGROUND_CHOICES.map(([background, labelKey]) => <button key={background} type="button" onClick={() => addBlankPage(background)}><span className={`workspace-v6-page-pattern is-${background}`} aria-hidden="true" /><span><strong>{t(labelKey)}</strong></span></button>)}
      </div>
    </section>}
  </>;
}

/**
 * Add to page: text, image, note card, cover, and new pages.
 */
export function AddMenu({ insertSticker, companionUserId, companionAvailable, closeSurfaceAndRestoreFocus, page, popover, selectTool, setActiveTool, setCardDraft, setCardKind, setClipSelecting, setCoverSelecting, setEditingCardId, setEditingTextId, setFocusMessage, setLassoMode, setOpenSurface, setSelectedIds, setTextDraft, sheet, studyMode, t, workspaceReady }) {
  return <>
    {workspaceReady && popover("add").shown && <section {...popover("add").props} id="workspace-add-popover" className="workspace-v2-action-popover is-add" role="dialog" aria-label={t("focus.addToPage")} onPointerDown={(event) => event.stopPropagation()}>
      <header><strong>{t("focus.addToPage")} {page}</strong><button type="button" aria-label={t("focus.closeAddMenu")} onClick={() => closeSurfaceAndRestoreFocus('[data-workspace-surface="add"]')}><X size={17} /></button></header>
      <Suspense fallback={null}><StudyStickers insert={insertSticker} t={t} /></Suspense>
      <div className="workspace-v3-menu-list workspace-v5-add-list">
        <button type="button" onClick={() => { setEditingTextId(null); setTextDraft(""); setOpenSurface("text"); }} data-workspace-tool="text"><Type size={18} /><span><strong>{t("focus.addText")}</strong></span></button>
        <button type="button" data-workspace-tool="image" onClick={() => selectTool("image")}><ImageIcon size={18} /><span><strong>{t("focus.addImage")}</strong></span></button>
        <button type="button" onClick={() => { setCardKind("note"); setCardDraft(""); setEditingCardId(null); setOpenSurface("card"); }}><FileText size={18} /><span><strong>{t("focus.addNoteCard")}</strong></span></button>
        <button type="button" data-workspace-tool="cover" onClick={() => { setCoverSelecting(true); setClipSelecting(false); setLassoMode("rectangle"); setActiveTool("select"); setSelectedIds([]); setOpenSurface(null); setFocusMessage(t("focus.dragOverWhatToHide")); }}><EyeOff size={18} /><span><strong>{t("focus.hidePartOfPage")}</strong><small>{t("focus.hidePartOfPageHint")}</small></span></button>
        {sheet.pdfUrl && <hr className="workspace-v9-menu-separator" />}
        {sheet.pdfUrl && <button type="button" data-drill="" aria-label={t("focus.addPage")} onClick={() => setOpenSurface("page-background")}><Plus size={18} /><span><strong>{t("focus.addPage2")}</strong></span></button>}
        {companionAvailable && <button type="button" className="workspace-add-phone-companion" onClick={() => {
          saveCompanionPreferences(companionUserId, { ...readCompanionPreferences(companionUserId), hidden: false, phoneAdded: true });
          closeSurfaceAndRestoreFocus('[data-workspace-surface="add"]');
        }}><Sparkles size={18} aria-hidden="true" /><span><strong>{t(readCompanionPreferences(companionUserId).phoneAdded ? "studyCompanion.show" : "studyCompanion.add")}</strong><small>{t("studyCompanion.dragToMove")}</small></span></button>}
        {studyMode === "active" && <hr className="workspace-v9-menu-separator" />}
      </div>
      {studyMode === "active" && <p className="workspace-v7-menu-note"><Info size={15} aria-hidden="true" />{t("focus.pagesYouAddBelongTo")}</p>}
    </section>}
  </>;
}
