import { currentMotion, effectiveMotion, MOTION_CHANGE, MOTION_LAUNCH, prefersSystemReduction, readMotionPreference } from "./motionPolicy.js";

export function prepareMotionLaunch() {
  if (!MOTION_LAUNCH) return () => {};
  const root = document.getElementById("root");
  const launch = root?.querySelector(":scope > [data-startup-poster]");
  if (!root || !(launch instanceof HTMLElement)) return () => {};

  const html = document.documentElement;
  html.dataset.lockinMotion = effectiveMotion(readMotionPreference(), prefersSystemReduction());
  launch.dataset.motionLaunch = "";

  // Keep the original poster while React takes ownership of the root.
  return () => {
    launch.id = "startup-handoff";
    document.body.append(launch);
    html.dataset.motionLaunching = "";
    let timeout = 0;
    const remove = () => {
      observer.disconnect();
      window.clearTimeout(timeout);
      window.removeEventListener(MOTION_CHANGE, onPolicy);
      window.removeEventListener("pagehide", remove);
      document.removeEventListener("pointerdown", onInteraction, true);
      document.removeEventListener("focusin", onInteraction, true);
      launch.remove();
      delete html.dataset.motionLaunching;
    };
    const onInteraction = () => { if (launch.hasAttribute("data-motion-leaving")) remove(); };
    const onPolicy = () => {
      if (launch.hasAttribute("data-motion-leaving") && currentMotion() === "reduced") remove();
    };
    const observer = new globalThis.MutationObserver(() => {
      if (!root.firstElementChild || root.querySelector(".startup-shell--continuation")) return;
      observer.disconnect();
      if (document.hidden || currentMotion() === "reduced") {
        remove();
        return;
      }
      launch.setAttribute("inert", "");
      launch.setAttribute("aria-hidden", "true");
      launch.dataset.motionLeaving = "";
      launch.addEventListener("transitionend", (event) => {
        if (event.target === launch) remove();
      });
      timeout = window.setTimeout(remove, 245);
    });
    observer.observe(root, { childList: true, subtree: true });
    window.addEventListener("pagehide", remove, { once: true });
    window.addEventListener(MOTION_CHANGE, onPolicy);
    document.addEventListener("pointerdown", onInteraction, true);
    document.addEventListener("focusin", onInteraction, true);
  };
}
