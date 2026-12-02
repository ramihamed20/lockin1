import { assetPath } from "../../lib/utils.js";
export { ForbiddenState } from "./ForbiddenState.jsx";
export { PwaUpdatePrompt } from "./PwaUpdatePrompt.jsx";
export { ConnectionStatus } from "./ConnectionStatus.jsx";

export function StartupPending() {
  return (
    <main className="startup-wait" data-startup-pending aria-busy="true">
      <p role="status">Opening your study room...</p>
    </main>
  );
}

export function FullScreenState({ message, actionLabel = "", onAction = null, startup = false }) {
  return (
    <main
      className={`screen-state startup-shell startup-shell--${startup ? "continuation" : "settled"}`}
      aria-busy={startup || undefined}
    >
      <span className="startup-emblem" aria-hidden="true">
        <span className="startup-halo" />
        <span className="startup-logo-frame">
          <img
            src={assetPath("/icons/lockin-logo.svg")}
            alt=""
            width="96"
            height="96"
            className="startup-logo"
          />
        </span>
      </span>
      <p className="startup-message" role="status" aria-live="polite">{message}</p>
      {startup && <span className="startup-progress" aria-hidden="true"><span /></span>}
      {actionLabel && onAction && <button className="btn btn-soft" type="button" onClick={onAction}>{actionLabel}</button>}
    </main>
  );
}
