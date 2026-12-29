import { useEffect, useRef, useState } from "react";
import { Check, Copy, FileText, X } from "lucide-react";
import { loadPdfLibrary } from "../../workspace/catalog/pdfJsAdapter.js";
import { A4_PAGE_WIDTH } from "../../workspace/catalog/ContinuousA4Pdf.jsx";

export function usePdfCopyPermission(documentProxy, enabled) {
  const [result, setResult] = useState(null);
  useEffect(() => {
    if (!enabled || !documentProxy) {
      setResult(null);
      return undefined;
    }
    let cancelled = false;
    Promise.all([loadPdfLibrary(), documentProxy.getPermissions()])
      .then(([pdf, permissions]) => {
        if (!cancelled) setResult({ documentProxy, allowed: !permissions || permissions.includes(pdf.PermissionFlag.COPY) });
      })
      .catch(() => {
        if (!cancelled) setResult({ documentProxy, allowed: false });
      });
    return () => { cancelled = true; };
  }, [documentProxy, enabled]);
  return enabled && documentProxy && result?.documentProxy === documentProxy ? result.allowed : null;
}

// Mount alongside the page's annotations only while the text tool is active.
// Use the unzoomed page width. The reader transforms all page layers together.
export function PdfTextLayer({ documentProxy, pageNumber }) {
  const ref = useRef(null);
  useEffect(() => {
    const container = ref.current;
    let cancelled = false;
    let layer;
    async function render() {
      const [pdf, page] = await Promise.all([loadPdfLibrary(), documentProxy.getPage(pageNumber)]);
      if (cancelled) return;
      const scale = A4_PAGE_WIDTH / page.getViewport({ scale: 1 }).width;
      const viewport = page.getViewport({ scale });
      container.style.setProperty("--total-scale-factor", String(scale * page.userUnit));
      layer = new pdf.TextLayer({ container, viewport, textContentSource: page.streamTextContent() });
      await layer.render();
      if (!cancelled) container.dataset.state = container.textContent.trim() ? "ready" : "empty";
    }
    render().catch(() => {
      if (!cancelled) {
        container.replaceChildren();
        container.dataset.state = "failed";
      }
    });
    return () => {
      cancelled = true;
      layer?.cancel();
      container.replaceChildren();
      delete container.dataset.state;
    };
  }, [documentProxy, pageNumber]);
  return <div className="workspace-pdf-text" ref={ref} dir="ltr" />;
}

function selectedPdfText(stage) {
  const selection = window.getSelection();
  if (!stage || !selection?.rangeCount || selection.isCollapsed) return "";
  const inLayer = (node) => stage.contains(node) && (node.nodeType === 1 ? node : node.parentElement)?.closest(".workspace-pdf-text");
  if (!inLayer(selection.anchorNode) || !inLayer(selection.focusNode)) return "";
  return selection.toString().trim();
}

export function PdfCopyBar({ stageRef, page, allowed, onClose, t }) {
  const [hasSelection, setHasSelection] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [status, setStatus] = useState("");
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return undefined;
    const update = () => setHasSelection(Boolean(selectedPdfText(stage)));
    const checkPage = () => {
      const layer = stage.querySelector('[data-pdf-page="' + page + '"] .workspace-pdf-text');
      setStatus(layer?.dataset.state || "");
    };
    checkPage();
    update();
    const observer = new MutationObserver(checkPage);
    observer.observe(stage, { attributes: true, attributeFilter: ["data-state"], childList: true, subtree: true });
    document.addEventListener("selectionchange", update);
    return () => {
      observer.disconnect();
      document.removeEventListener("selectionchange", update);
    };
  }, [page, stageRef]);
  useEffect(() => {
    if (!feedback) return undefined;
    const timer = window.setTimeout(() => setFeedback(""), 2100);
    return () => window.clearTimeout(timer);
  }, [feedback]);

  async function copy() {
    const stage = stageRef.current;
    const layer = stage.querySelector('[data-pdf-page="' + page + '"] .workspace-pdf-text');
    const selection = selectedPdfText(stage);
    const text = selection || (!hasSelection && layer?.dataset.state === "ready" ? layer.innerText.trim() : "");
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setFeedback("focus.pdfCopied");
    } catch {
      // Leave the selection available to the system copy menu on WebKit.
      if (!selection && layer?.isConnected) window.getSelection()?.selectAllChildren(layer);
      setFeedback("focus.pdfCopyManual");
    }
  }

  const unavailable = allowed === false ? "focus.pdfRestricted" : !hasSelection && (!page || status === "empty") ? "focus.pdfNoText"
    : !hasSelection && status === "failed" ? "focus.pdfTextFailed" : "";
  return <div className="workspace-pdf-copy" role="group" aria-label={t("focus.pdfSelect")}>
    <span role="status">{t(feedback || unavailable || (hasSelection ? "focus.pdfSelected" : "focus.pdfHint"))}</span>
    {!unavailable && <button type="button" disabled={!allowed || (!hasSelection && status !== "ready")}
      onMouseDown={(event) => event.preventDefault()} onClick={copy}>
      {feedback === "focus.pdfCopied" ? <Check size={17} /> : hasSelection ? <Copy size={17} /> : <FileText size={17} />}
      {t(hasSelection ? "focus.copy" : "focus.pdfCopyPage")}
    </button>}
    <button type="button" aria-label={t("common.close")} onClick={onClose}><X size={18} /></button>
  </div>;
}
