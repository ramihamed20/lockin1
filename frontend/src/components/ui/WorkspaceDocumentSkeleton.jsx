/**
 * Focus Workspace & PDF Reader loading skeleton.
 * Shared across route Suspense, metadata resolution, and PDF.js initial load
 * so opening a sheet shows one continuous silhouette matching the real toolbar,
 * centered A4 document page, and bottom page dock across phone, tablet, and desktop.
 *
 * @param {{ showChrome?: boolean, statusLabel?: string }} props
 */
export function WorkspaceDocumentSkeleton({ showChrome = true, statusLabel = "" }) {
  return (
    <div
      className={`workspace-doc-skeleton${showChrome ? " has-chrome" : " is-stage-only"}`}
      data-workspace-loading-skeleton=""
      aria-hidden={statusLabel ? undefined : "true"}
    >
      {statusLabel && <span className="visually-hidden" role="status">{statusLabel}</span>}
      {showChrome && (
        <header className="workspace-doc-skeleton__bar" aria-hidden="true">
          <span className="skeleton skeleton--circle workspace-doc-skeleton__btn" />
          <div className="workspace-doc-skeleton__rail">
            <span className="skeleton workspace-doc-skeleton__tool" />
            <span className="skeleton workspace-doc-skeleton__tool" />
            <span className="skeleton workspace-doc-skeleton__tool" />
            <span className="skeleton workspace-doc-skeleton__tool" />
            <span className="skeleton workspace-doc-skeleton__tool is-desktop-only" />
          </div>
          <div className="workspace-doc-skeleton__actions">
            <span className="skeleton skeleton--circle workspace-doc-skeleton__btn is-tablet-up" />
            <span className="skeleton skeleton--circle workspace-doc-skeleton__btn" />
          </div>
        </header>
      )}
      <div className="workspace-doc-skeleton__stage" aria-hidden="true">
        <article className="workspace-doc-skeleton__sheet">
          <div className="workspace-doc-skeleton__sheet-head">
            <span className="skeleton workspace-doc-skeleton__kicker" />
            <span className="skeleton workspace-doc-skeleton__title" />
          </div>
          <div className="workspace-doc-skeleton__para">
            <span className="skeleton" />
            <span className="skeleton" />
            <span className="skeleton is-mid" />
          </div>
          <div className="skeleton workspace-doc-skeleton__figure" />
          <div className="workspace-doc-skeleton__para">
            <span className="skeleton" />
            <span className="skeleton is-long" />
            <span className="skeleton is-short" />
          </div>
        </article>
      </div>
      {showChrome && (
        <div className="workspace-doc-skeleton__dock" aria-hidden="true">
          <span className="skeleton skeleton--pill workspace-doc-skeleton__dock-pill" />
        </div>
      )}
    </div>
  );
}
