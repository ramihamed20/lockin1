import { useNavigate } from "react-router-dom";
import { EXPRESSIVE_MOTION } from "../lib/motionVariant.js";
import { MOTION_ROUTES } from "../lib/motionPolicy.js";
import { startMaterialTransition } from "./startMaterialTransition.js";

/**
 * Shared-element View Transition hook for Material <-> Sheet navigation.
 * Gracefully degrades to immediate React Router navigation when View
 * Transitions are unsupported or OS reduced motion is active.
 *
 * @param {string} materialSlug
 * @param {string} to
 */
export function useMaterialTransition(materialSlug, to) {
  const navigate = useNavigate();
  /** @param {import("react").MouseEvent<HTMLAnchorElement>} event */
  return (event) => {
    if (EXPRESSIVE_MOTION || !MOTION_ROUTES) return;
    startMaterialTransition(event, materialSlug, () => navigate(to));
  };
}
