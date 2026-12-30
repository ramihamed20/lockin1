export const DOCK_EDGES = ['top', 'bottom', 'left', 'right', 'float'];
export const DEFAULT_DOCK = Object.freeze({ edge: 'top', x: .5, y: .25, collapsed: false, orientation: "horizontal" });
export function readDock(value) {
  if (!value || !DOCK_EDGES.includes(value.edge)) return { ...DEFAULT_DOCK };
  const vertical = ['left', 'right'].includes(value.edge) || (value.edge === 'float' && value.orientation === 'vertical');
  return { edge: value.edge, collapsed: value.collapsed === true, orientation: vertical ? 'vertical' : 'horizontal',
    x: Number.isFinite(value.x) ? Math.max(0, Math.min(1, value.x)) : .5, y: Number.isFinite(value.y) ? Math.max(0, Math.min(1, value.y)) : .25 };
}
export function clampDock(point, bounds, size) {
  return { x: Math.max(bounds.left, Math.min(bounds.right - size.width, point.x)), y: Math.max(bounds.top, Math.min(bounds.bottom - size.height, point.y)) };
}

export function snapDock(rect, bounds, travel = { x: 0, y: 0 }) {
  // Full-width rails touch both sides even on a straight vertical drag.
  /** @type {Array<[string, number]>} */
  const candidates = [];
  function axis(start, end, before, after, delta) {
    if (Math.max(before, after) <= 12) {
      if (Math.abs(delta) > 28) candidates.push([delta < 0 ? start : end, 0]);
    } else {
      candidates.push([start, before], [end, after]);
    }
  }
  axis('top', 'bottom', rect.top - bounds.top, bounds.bottom - rect.bottom, travel.y);
  axis('left', 'right', rect.left - bounds.left, bounds.right - rect.right, travel.x);
  candidates.sort((a, b) => a[1] - b[1]);
  return candidates.length && candidates[0][1] <= 12 ? candidates[0][0] : 'float';
}
