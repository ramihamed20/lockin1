/** Toolbar-only glyphs; pen inspector controls stay unchanged. */
export function WorkspaceToolIcon({ tool, fallback: Fallback }) {
  const art = {
    pen: <>
      <path d="m11 7 6 6-2.3 5.6L3 21l2.4-11.7Z" fill="currentColor" fillOpacity=".12" />
      <path d="m11 7 3.6-3.6a1.6 1.6 0 0 1 2.3 0l3.7 3.7a1.6 1.6 0 0 1 0 2.3L17 13M3 21l6.6-6.6" />
      <circle className="fwm-icon-tip" cx="10.6" cy="13.4" r="1.6" fill="currentColor" stroke="none" />
    </>,
    pencil: <>
      <path d="M15.8 4.2a2 2 0 0 1 2.8 2.8l-9.4 9.4-4.2 1.4 1.4-4.2Z" fill="currentColor" fillOpacity=".12" />
      <path d="M15.8 4.2a2 2 0 0 1 2.8 2.8l-9.4 9.4-4.2 1.4 1.4-4.2Z" />
      <path d="m13.6 6.4 2.8 2.8" />
      <path d="m6.4 13.6 2.8 2.8" />
    </>,
    highlighter: <>
      <path d="m7 12 9-9a1.5 1.5 0 0 1 2.1 0L21 5.9a1.5 1.5 0 0 1 0 2.1l-9 9Z" fill="currentColor" fillOpacity=".14" />
      <path d="m7 12-1 3-2.5 2.5L5 19l2.5-2.5L12 17" />
      <path className="fwm-icon-hl-bar" d="M4 21h15" stroke="var(--workspace-tool-color, currentColor)" strokeWidth="2.2" />
    </>,
    eraser: <>
      <path d="m7.4 19.5-3.9-3.8a2.1 2.1 0 0 1 0-3l8.6-8.6a2.1 2.1 0 0 1 3 0l4.8 4.8a2.1 2.1 0 0 1 0 3l-7.6 7.6Z" />
      <path d="m7.4 19.5-3.9-3.8a2.1 2.1 0 0 1 0-3l4.1-4.1 6.8 6.8-4.1 4.1Z" fill="currentColor" fillOpacity=".14" stroke="none" />
      <path d="m7.6 8.6 6.8 6.8" />
    </>,
    select: <>
      <path className="fwm-icon-lasso" d="M12.2 17.8c-4.8 0-8.2-2.7-8.2-6.4C4 7.4 7.7 4.5 12.4 4.5c4.6 0 7.9 2.7 7.9 6.3 0 3.2-2.7 5.9-6.6 6.7" strokeDasharray="2.6 2.8" />
      <circle cx="9.6" cy="18.1" r="2.2" fill="currentColor" fillOpacity=".12" />
      <path d="M11.1 19.7 13 21.3" />
    </>
  }[tool];
  return art ? <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{art}</svg> : <Fallback size={20} strokeWidth={1.75} aria-hidden="true" />;
}
