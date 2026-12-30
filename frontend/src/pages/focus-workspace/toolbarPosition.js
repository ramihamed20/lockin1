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

// Normalized bubble coordinates remain stable when the rail changes axis.
// A short rail still needs the toggle, grip, history and one scrollable tool.
export function expansionPlan(dock, box, previous = '', length = 500) {
  const width = box.right - box.left;
  const height = box.bottom - box.top;
  const x = dock.edge === 'left' ? 0 : dock.edge === 'right' ? 1 : dock.x;
  const y = dock.edge === 'top' ? 0 : dock.edge === 'bottom' ? 1 : dock.y;
  const left = box.left + x * Math.max(0, width - 50);
  const top = box.top + y * Math.max(0, height - 50);
  const right = box.right - left;
  const down = box.bottom - top;
  const up = top + 50 - box.top;
  const back = left + 50 - box.left;
  const verticalRoom = Math.max(up, down);
  const horizontalRoom = Math.max(back, right);
  const margin = previous ? (['up','down'].includes(previous) ? 8 : -8) / Math.max(1, width) : 0;
  let vertical = x < .25 + margin || x > .75 - margin;
  const minimum = Math.min(length, 240);
  if (vertical && verticalRoom < minimum && horizontalRoom > verticalRoom) vertical = false;
  else if (!vertical && horizontalRoom < minimum && verticalRoom > horizontalRoom) vertical = true;
  const direction = vertical ? (down >= up ? 'down' : 'up') : (right >= back ? 'right' : 'left');
  return { left, top, vertical, direction, room: vertical ? verticalRoom : horizontalRoom };
}
