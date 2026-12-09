import { useNavigate } from "react-router-dom";
import { EXPRESSIVE_MOTION } from "../lib/motionVariant.js";
import { isMaterialSheetsRoute, MOTION_ROUTES } from "../lib/motionPolicy.js";
import { startMaterialTransition } from "./startMaterialTransition.js";

/**
 * Shares the material title when returning to the directory. The sheets
 * route uses its own entrance so it can open in place.
 *
 * @param {string} materialSlug
 * @param {string} to
 */
export function useMaterialTransition(materialSlug, to) {
  const navigate = useNavigate();
  /** @param {import("react").MouseEvent<HTMLAnchorElement>} event */
  return (event) => {
    if (EXPRESSIVE_MOTION || !MOTION_ROUTES || isMaterialSheetsRoute(to)) return;
    startMaterialTransition(event, materialSlug, () => navigate(to));
  };
}
