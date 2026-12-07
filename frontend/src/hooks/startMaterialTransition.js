import { flushSync } from "react-dom";
import { currentMotion, MOTION_CHANGE } from "../lib/motionPolicy.js";

const titleName = "lockin-material-title";
let active;

function titleFor(slug, previous) {
  const headings = document.querySelectorAll("[data-material-transition-title]");
  return Array.from(headings).find(/** @returns {element is HTMLElement} */ (element) => element !== previous &&
    element instanceof HTMLElement &&
    element.dataset.materialTransitionTitle === slug &&
    element.getClientRects().length > 0);
}

export function startMaterialTransition(event, slug, navigate) {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
  active?.cancel();
  if (!slug || currentMotion() !== "full" || document.hidden || typeof document.startViewTransition !== "function") return;
  const previous = titleFor(slug);
  if (!previous) return;

  const root = document.documentElement;
  const originalHash = window.location.hash;
  const oldTitle = previous.style.viewTransitionName;
  const exit = previous.closest("[data-motion-exit]") || previous.closest("a")?.querySelector(".sheet-library-footer");
  const oldExit = exit instanceof HTMLElement ? exit.style.viewTransitionName : "";
  const back = Boolean(previous.closest("[data-motion-exit]"));
  const horizontalSign = root.dir === "rtl" ? -1 : 1;
  let transition;
  let live = true;
  let committing = false;
  let expectedHash = "";
  let nextTitle;
  let nextName = "";
  const cancel = () => {
    transition?.skipTransition();
    cleanup();
  };
  const onClick = (nextEvent) => {
    if (nextEvent.target instanceof globalThis.Element && nextEvent.target.closest("a[href]")) cancel();
  };
  const onPopState = () => {
    if (committing || (expectedHash && window.location.hash === expectedHash)) return;
    cancel();
  };
  const onVisibility = () => { if (document.hidden) cancel(); };
  const resetNames = () => {
    previous.style.viewTransitionName = oldTitle;
    if (exit instanceof HTMLElement) exit.style.viewTransitionName = oldExit;
  };
  const cleanup = () => {
    if (!live) return;
    live = false;
    resetNames();
    if (nextTitle) nextTitle.style.viewTransitionName = nextName;
    if (active?.cancel === cancel) active = undefined;
    delete root.dataset.materialViewTransition;
    root.style.removeProperty("--p2-exit-x");
    document.removeEventListener("click", onClick, true);
    document.removeEventListener("visibilitychange", onVisibility);
    window.removeEventListener("popstate", onPopState);
    window.removeEventListener(MOTION_CHANGE, cancel);
  };

  previous.style.viewTransitionName = titleName;
  if (exit instanceof HTMLElement) exit.style.viewTransitionName = "lockin-material-exit";
  root.style.setProperty("--p2-exit-x", (back ? horizontalSign * 8 : horizontalSign * -8) + "px");
  root.dataset.materialViewTransition = "";
  try {
    transition = document.startViewTransition(async () => {
      if (!live || originalHash !== window.location.hash) {
        cancel();
        return;
      }
      resetNames();
      committing = true;
      try {
        flushSync(navigate);
        expectedHash = window.location.hash;
      } finally {
        committing = false;
      }
      nextTitle = titleFor(slug, previous);
      if (!nextTitle) {
        // Give a cached lazy route module one brief settle window to commit
        // without blocking on network requests.
        await new Promise((resolve) => window.setTimeout(resolve, 48));
        if (!live) return;
        nextTitle = titleFor(slug, previous);
      }
      if (!nextTitle) {
        cancel();
        return;
      }
      nextName = nextTitle.style.viewTransitionName;
      nextTitle.style.viewTransitionName = titleName;
    });
  } catch {
    cleanup();
    return;
  }

  event.preventDefault();
  active = { cancel };
  document.addEventListener("click", onClick, true);
  document.addEventListener("visibilitychange", onVisibility);
  window.addEventListener("popstate", onPopState);
  window.addEventListener(MOTION_CHANGE, cancel);
  void transition.ready.catch(() => {});
  void transition.finished.then(cleanup, cleanup);
}
