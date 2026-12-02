import { flushSync } from "react-dom";
import { useNavigate } from "react-router-dom";
import { MOTION_ROUTES } from "../lib/motionPolicy.js";
import { startMaterialTransition } from "./startMaterialTransition.js";
import { prefersReducedMotion } from "../lib/motion.js";

const TITLE_NAME = "lockin-material-title";
let activeTransition;

/** @param {string} materialSlug @param {string} to */
export function useMaterialTransition(materialSlug, to) {
  const navigate = useNavigate();
  /** @param {import("react").MouseEvent<HTMLAnchorElement>} event */
  return (event) => {
    if (MOTION_ROUTES) return startMaterialTransition(event, materialSlug, () => navigate(to));
    if (
      event.defaultPrevented || event.button !== 0 || event.metaKey || event.altKey || event.ctrlKey || event.shiftKey
      || !materialSlug || typeof document.startViewTransition !== "function" || prefersReducedMotion()
      || document.visibilityState !== "visible"
    ) return;
    if (activeTransition) {
      activeTransition.skipTransition();
      return;
    }

    /** @param {HTMLElement} [previous] */
    function findTitle(previous) {
      const candidates = /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll("[data-material-transition-title]"));
      return Array.from(candidates).find((element) => (
        element !== previous && element.dataset.materialTransitionTitle === materialSlug
        && element.getClientRects().length > 0
      ));
    }

    const oldTitle = findTitle();
    if (!(oldTitle instanceof HTMLElement)) return;

    const sourceHash = window.location.hash;
    const root = document.documentElement;
    const priorOldName = oldTitle.style.viewTransitionName;
    let newTitle;
    let priorNewName = "";
    oldTitle.style.viewTransitionName = TITLE_NAME;
    root.dataset.materialViewTransition = "";

    let transition;
    async function update() {
      oldTitle.style.viewTransitionName = priorOldName;
      // A newer navigation may have landed before the old snapshot was taken.
      if (window.location.hash !== sourceHash) {
        transition.skipTransition();
        return;
      }
      flushSync(() => navigate(to));
      let readyTitle = findTitle(oldTitle);
      if (!readyTitle) {
        // Let the cached lazy module commit without waiting on network
        // requests or an animation frame during snapshot capture.
        await new Promise((resolve) => window.setTimeout(resolve, 24));
        readyTitle = findTitle(oldTitle);
      }
      if (!(readyTitle instanceof HTMLElement)) {
        transition.skipTransition();
        return;
      }
      newTitle = readyTitle;
      priorNewName = newTitle.style.viewTransitionName;
      newTitle.style.viewTransitionName = TITLE_NAME;
    }
    try {
      transition = document.startViewTransition(update);
    } catch {
      oldTitle.style.viewTransitionName = priorOldName;
      delete root.dataset.materialViewTransition;
      return;
    }
    event.preventDefault();
    activeTransition = transition;
    const cleanup = () => {
      if (newTitle) newTitle.style.viewTransitionName = priorNewName;
      if (activeTransition === transition) {
        activeTransition = null;
        delete root.dataset.materialViewTransition;
      }
    };
    // An intentionally skipped transition rejects ready and still navigates.
    void transition.ready.catch(() => undefined);
    void transition.finished.then(cleanup, cleanup);
  };
}
