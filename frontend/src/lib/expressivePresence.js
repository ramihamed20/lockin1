import { APPROVED_MOTION, createExpressiveTrack, REST_POSE } from "./expressiveMotion.js";

const panelSelector = ".confirm-dialog, .free-upgrade-modal, .sp3-drawer, [role='alertdialog'], [role='dialog']";
const anchoredSurface = ".notifications-dropdown, .lockin-tool-inspector, [data-motion6-overlay='popover'], [data-motion6-overlay='popover-up'], [data-motion6-overlay='content']";
const sheetSurface = "[data-motion6-overlay='sheet']";
const timedDialog = ".confirm-backdrop, .free-upgrade-backdrop, .sp3-drawer-backdrop, .credential-backdrop, [data-motion6-overlay='dialog']";

function poseFor(panel, sheet, overlay) {
  if (sheet) return { ...REST_POSE, y: panel.offsetHeight + 8 };
  if (overlay === "notifications") return { ...REST_POSE, y: -18, sx: Math.min(.24, 42 / Math.max(1, panel.offsetWidth)), sy: Math.min(.30, 42 / Math.max(1, panel.offsetHeight)), opacity: .08 };
  if (overlay === "popover" || panel.classList.contains("lockin-tool-inspector")) {
    return { ...REST_POSE, y: -8, sx: 0.96, sy: 0.96, opacity: 0 };
  }
  if (overlay === "popover-up") {
    return { ...REST_POSE, y: 8, sx: 0.96, sy: 0.96, opacity: 0 };
  }
  return { ...REST_POSE, y: 12, sx: 0.96, sy: 0.96, opacity: 0 };
}

/**
 * Paint pose with individual `translate`/`scale` properties so anchored
 * popovers keep their CSS centering (`transform: translateX(-50%)`) intact
 * across both enter and exit animations.
 */
function renderComposablePose(element, { x, y, sx, sy, opacity }) {
  element.style.translate = `${x}px ${y}px`;
  element.style.scale = `${sx} ${sy}`;
  element.style.opacity = String(Math.max(0, Math.min(1, opacity)));
}

function own(element, from, { shade = false, composable = false } = {}) {
  const { transform, translate, scale, opacity } = element.style;
  element.setAttribute("data-motion6-driven", "");
  const paint = shade
    ? (node, pose) => { node.style.opacity = String(Math.max(0, Math.min(1, pose.opacity))); }
    : composable ? renderComposablePose : undefined;
  const track = createExpressiveTrack(element, from, paint);
  return {
    track,
    dispose() {
      track.destroy();
      if (composable) {
        element.style.translate = translate;
        element.style.scale = scale;
      } else if (!shade) {
        element.style.transform = transform;
      }
      element.style.opacity = opacity;
      element.removeAttribute("data-motion6-driven");
    }
  };
}

export function createExpressivePresence(node) {
  // Explicit paper confirmation uses one CSS-owned bottom-sheet path, so
  // its first frame cannot be replaced by a generic spring pose.
  if (node.matches(".confirm-backdrop--sheet")) return null;
  const isBackdrop = node.matches(timedDialog);
  if (!isBackdrop && !node.matches(`${anchoredSurface}, ${sheetSurface}`)) return null;
  const panel = isBackdrop ? node.querySelector(panelSelector) : node;
  if (!panel) return null;
  const sheet = node.matches(sheetSurface) || (isBackdrop && window.matchMedia("(max-width: 560px)").matches);
  const overlay = node.dataset.motion6Overlay || "";
  const loading = overlay === "content";
  const side = node.matches(".sp3-drawer-backdrop") && !sheet;
  const composable = !isBackdrop && !sheet && !side && node.matches(anchoredSurface);
  const offscreen = loading ? { ...REST_POSE, y: 8, opacity: 0.65 }
    : poseFor(panel, sheet, overlay);
  const player = own(panel, offscreen, { composable });
  const backdrop = (isBackdrop || node.matches(".notifications-dropdown")) &&
    (isBackdrop ? node : node.parentElement?.querySelector(".notifications-backdrop"));
  const shade = backdrop ? own(backdrop, { ...REST_POSE, opacity: 0 }, { shade: true }) : null;
  const duration = loading ? 330 : overlay === "notifications" ? 340 : sheet ? APPROVED_MOTION.duration : APPROVED_MOTION.duration * 0.72;
  return {
    node,
    move(open, finish) {
      // A completed drag already reached the closed position. Skip a second exit.
      if (!open && panel.dataset.sheetDismissed) {
        finish?.();
        return;
      }
      const moveDuration = !open && panel.classList.contains("lockin-tool-inspector") ? 150 : duration;
      player.track.move(open ? REST_POSE : offscreen, { duration: moveDuration, finish });
      shade?.track.move({ ...REST_POSE, opacity: open ? 1 : 0 }, { duration });
    },
    dispose() {
      player.dispose();
      shade?.dispose();
    }
  };
}
