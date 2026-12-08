import { APPROVED_MOTION, createExpressiveTrack, REST_POSE } from "./expressiveMotion.js";

const panelSelector = ".confirm-dialog, .free-upgrade-modal, .sp3-drawer, [role='alertdialog'], [role='dialog']";
const anchoredSurface = ".notifications-dropdown, .lockin-tool-inspector, [data-motion6-overlay='popover'], [data-motion6-overlay='content']";
const sheetSurface = "[data-motion6-overlay='sheet']";
const timedDialog = ".confirm-backdrop, .free-upgrade-backdrop, .sp3-drawer-backdrop, [data-motion6-overlay='dialog']";

function poseFor(panel, sheet) {
  if (sheet) return { ...REST_POSE, y: panel.offsetHeight + 8 };
  return { ...REST_POSE, y: 12, sx: 0.96, sy: 0.96, opacity: 0 };
}

function own(element, from, shade = false) {
  const { transform, opacity } = element.style;
  element.setAttribute("data-motion6-driven", "");
  const track = createExpressiveTrack(element, from, shade
    ? (node, pose) => { node.style.opacity = String(Math.max(0, Math.min(1, pose.opacity))); }
    : undefined);
  return {
    track,
    dispose() {
      track.destroy();
      element.style.transform = transform;
      element.style.opacity = opacity;
      element.removeAttribute("data-motion6-driven");
    }
  };
}

export function createExpressivePresence(node) {
  const isBackdrop = node.matches(timedDialog);
  if (!isBackdrop && !node.matches(`${anchoredSurface}, ${sheetSurface}`)) return null;
  const panel = isBackdrop ? node.querySelector(panelSelector) : node;
  if (!panel) return null;
  const sheet = node.matches(sheetSurface) || (isBackdrop && window.matchMedia("(max-width: 560px)").matches);
  const loading = node.dataset.motion6Overlay === "content";
  const side = node.matches(".sp3-drawer-backdrop") && !sheet;
  const offscreen = loading ? { ...REST_POSE, y: 8, opacity: 0.65 }
    : side ? { ...REST_POSE, x: panel.offsetWidth * (document.documentElement.dir === "rtl" ? -1 : 1) }
    : poseFor(panel, sheet);
  const player = own(panel, offscreen);
  const backdrop = (isBackdrop || node.matches(".notifications-dropdown")) &&
    (isBackdrop ? node : node.parentElement?.querySelector(".notifications-backdrop"));
  const shade = backdrop ? own(backdrop, { ...REST_POSE, opacity: 0 }, true) : null;
  const duration = loading ? 330 : sheet || side ? APPROVED_MOTION.duration : APPROVED_MOTION.duration * 0.72;
  return {
    node,
    move(open, finish) {
      // A completed drag already reached the closed position. Skip a second exit.
      if (!open && panel.dataset.sheetDismissed) {
        finish?.();
        return;
      }
      player.track.move(open ? REST_POSE : offscreen, { duration, finish });
      shade?.track.move({ ...REST_POSE, opacity: open ? 1 : 0 }, { duration });
    },
    dispose() {
      player.dispose();
      shade?.dispose();
    }
  };
}
