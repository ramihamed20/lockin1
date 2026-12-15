/** Toolbar-only glyphs; pen inspector controls stay unchanged. */
export function WorkspaceToolIcon({ tool, fallback: Fallback }) {
  const art = {
    pen: <>
      <path d="M16.4 3.6a2.1 2.1 0 0 1 3 3l-9.2 9.2-4.6 1.6 1.6-4.6Z" fill="currentColor" fillOpacity=".14" />
      <path d="M16.4 3.6a2.1 2.1 0 0 1 3 3l-9.2 9.2-4.6 1.6 1.6-4.6Z" />
      <path d="m14.2 5.8 3 3" />
      <path d="m7.2 12.8 3 3" />
      <circle className="fwm-icon-tip" cx="5.2" cy="18.8" r="1.2" fill="var(--workspace-tool-color, currentColor)" stroke="none" />
    </>,
    pencil: <>
      <path d="M15.8 4.2a2 2 0 0 1 2.8 2.8l-9.4 9.4-4.2 1.4 1.4-4.2Z" fill="currentColor" fillOpacity=".12" />
      <path d="M15.8 4.2a2 2 0 0 1 2.8 2.8l-9.4 9.4-4.2 1.4 1.4-4.2Z" />
      <path d="m13.6 6.4 2.8 2.8" />
      <path d="m6.4 13.6 2.8 2.8" />
    </>,
    highlighter: <>
      <path d="m9.4 13.8 7.4-8.4a1.6 1.6 0 0 1 2.3-.1l1.4 1.3a1.6 1.6 0 0 1 .1 2.3l-7.4 8.4Z" fill="currentColor" fillOpacity=".14" />
      <path d="m9.4 13.8 7.4-8.4a1.6 1.6 0 0 1 2.3-.1l1.4 1.3a1.6 1.6 0 0 1 .1 2.3l-7.4 8.4Z" />
      <path d="m9.4 13.8-3.8 3.6 1.4 2.2 4.3-1.2 1.9-1.1" />
      <path className="fwm-icon-hl-bar" d="M4.5 21h14.5" stroke="var(--workspace-tool-color, currentColor)" strokeWidth="2.4" />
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
