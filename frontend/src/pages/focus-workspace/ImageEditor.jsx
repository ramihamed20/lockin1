import { useState } from "react";
import { AlignCenter, RotateCw, X } from "lucide-react";
import { ToolRange } from "./controls.jsx";
import { WorkspaceAnnotation } from "./annotationVisuals.jsx";
import { rotateAnnotation } from "../../workspace/catalog/catalogWorkspaceState.js";

// Work on a local draft. A drag of either range is one edit on Apply.
export function ImageEditor({ item, aspect, surface, onClose, onCommit, t }) {
  const [draft, setDraft] = useState(item);
  const ratio = draft.height / draft.width;
  const resize = width => {
    const height = width * ratio;
    const x = Math.max(0, Math.min(1000 - width, draft.x + (draft.width - width) / 2));
    const y = Math.max(0, Math.min(1000 - height, draft.y + (draft.height - height) / 2));
    setDraft({ ...draft, width, height, x, y });
  };
  return <section {...surface.props} className="workspace-v2-action-popover is-text ink-image-editor"
    role="dialog" aria-label={t("focus.image")} onPointerDown={event => event.stopPropagation()}>
    <header><strong>{t("focus.image")}</strong>
      <button type="button" aria-label={t("common.close")} onClick={onClose}><X size={18} /></button>
    </header>
    <svg className="ink-image-proof" viewBox={`0 0 1000 ${1000 * aspect}`} aria-hidden="true">
      <rect width="1000" height={1000 * aspect} rx="16" fill="white" />
      <g transform={`scale(1 ${aspect})`}><WorkspaceAnnotation annotation={draft} pageAspect={aspect} /></g>
    </svg>
    <ToolRange label={t("focus.size")} min={Math.ceil(Math.max(20, 20 / ratio))} max={Math.floor(Math.min(900, 900 / ratio))}
      step={1} value={draft.width} onChange={resize} />
    <ToolRange label={t("focus.opacity")} min={.05} max={1} step={.01} value={draft.opacity}
      onChange={opacity => setDraft({ ...draft, opacity })} />
    <div className="workspace-v6-text-controls">
      <button type="button" onClick={() => setDraft(rotateAnnotation(draft, draft, Math.PI / 2, aspect))}>
        <RotateCw size={16} />{t("focus.rotate")}
      </button>
      <button type="button" onClick={() => setDraft({ ...draft, x: (1000 - draft.width) / 2, y: (1000 - draft.height) / 2 })}>
        <AlignCenter size={16} />{t("focus.centerPage")}
      </button>
    </div>
    <button type="button" className="workspace-v3-menu-primary" onClick={() => onCommit(draft)}>{t("focus.applyImage")}</button>
  </section>;
}
