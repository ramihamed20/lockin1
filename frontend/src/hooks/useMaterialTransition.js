import { useNavigate } from "react-router-dom";
import { EXPRESSIVE_MOTION } from "../lib/motionVariant.js";
import { isMaterialCatalogRoute, MOTION_ROUTES } from "../lib/motionPolicy.js";
import { startMaterialTransition } from "./startMaterialTransition.js";

/**
 * Materials and sheets list routes use pop-in/fade-out transitions instead of
 * shared title sliding.
 *
 * @param {string} materialSlug
 * @param {string} to
 */
export function useMaterialTransition(materialSlug, to) {
  const navigate = useNavigate();
  /** @param {import("react").MouseEvent<HTMLAnchorElement>} event */
  return (event) => {
    if (EXPRESSIVE_MOTION || !MOTION_ROUTES || isMaterialCatalogRoute(to)) return;
    startMaterialTransition(event, materialSlug, () => navigate(to));
  };
}
