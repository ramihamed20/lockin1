import { StudentStateArt } from "../ui/StudentStateArt.jsx";
import { assetPath } from "../../lib/utils.js";

export function StartupPending() {
  const ar = typeof document !== "undefined" && document.documentElement.lang.startsWith("ar");
  return (
    <main className="startup-wait" data-startup-pending aria-busy="true">
      <p role="status">{ar ? "جارٍ فتح مساحة الدراسة…" : "Opening your study room..."}</p>
    </main>
  );
}

export function FullScreenState({ message, actionLabel = "", onAction = null, startup = false }) {
  const ar = typeof document !== "undefined" && document.documentElement.lang.startsWith("ar");
  return (
    <main
      className={`screen-state startup-shell startup-shell--${startup ? "continuation" : "settled"}`}
      aria-busy={startup || undefined}
    >
      {startup ? <span className="startup-emblem" aria-hidden="true">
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
      </span> : <><StudentStateArt kind={typeof navigator !== "undefined" && navigator.onLine === false ? "offline" : "error"} /><h1 className="startup-error-title">{ar ? "تعذر فتح Lock-in" : "Could not open Lock-in"}</h1></>}
      <p className="startup-message" role="status" aria-live="polite">{message}</p>
      {startup && <span className="startup-progress" aria-hidden="true"><span /></span>}
      {actionLabel && onAction && <button className="btn btn-primary" type="button" onClick={onAction}>{actionLabel}</button>}
    </main>
  );
}
