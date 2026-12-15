import { usePresence as useSharedPresence } from "../../lib/motion.js";

/**
 * Focus overlays use the shared presence lifecycle. Keep the original node
 * mounted during exit and remove it from pointer and accessibility input.
 * @param {boolean} open
 * @param {number} [exitMs=150]
 */
export function usePresence(open, exitMs = 150) {
  const { mounted, closing: exiting, ref } = useSharedPresence(open, exitMs);
  const attrs = exiting
    ? { "data-exiting": "true", "aria-hidden": true, inert: /** @type {""} */ ("") }
    : {};
  return { mounted, exiting, attrs, ref };
}
