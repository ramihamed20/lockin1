import { useEffect, useRef, useState } from "react";
import { A4_PAGE_WIDTH, ContinuousA4Pdf } from "../../workspace/catalog/ContinuousA4Pdf.jsx";
import "../../pages/catalog-focus-workspace.css";

const ignore = () => null;

export default function PilotSheetReader({ sheet, pdfUrl }) {
  const stageRef = useRef(null);
  const documentRef = useRef(null);
  const [pageCount, setPageCount] = useState(1);
  const [width, setWidth] = useState(() => window.innerWidth);
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return undefined;
    const measure = () => setWidth(stage.clientWidth);
    measure();
    const observer = new window.ResizeObserver(measure);
    observer.observe(stage);
    return () => observer.disconnect();
  }, []);

  return <section className="workspace-v2 pilot-sheet-preview" aria-label={sheet.title}>
    <div className="workspace-v2-document-stage" ref={stageRef}>
      <ContinuousA4Pdf pdfUrl={pdfUrl} pageCount={pageCount} onlineOnly
        zoom={Math.min(1.5, Math.max(0.2, (width - 24) / A4_PAGE_WIDTH))}
        stageRef={stageRef} documentRootRef={documentRef}
        onPageCount={setPageCount} onCurrentPageChange={ignore} renderPageOverlay={ignore} />
    </div>
  </section>;
}
