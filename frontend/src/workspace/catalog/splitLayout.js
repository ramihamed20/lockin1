/** @typedef {string | {key: number, rows: boolean, percent: number, first: SplitPane, second: SplitPane}} SplitPane */

/** @param {SplitPane | null} pane @returns {string[]} */
export function splitPaneIds(pane) {
  if (!pane) return [];
  return typeof pane === "string" ? [pane] : [...splitPaneIds(pane.first), ...splitPaneIds(pane.second)];
}

/** Map leaves and promote the remaining sibling when one closes.
 * @param {SplitPane | null} pane
 * @param {(id: string) => SplitPane | null} map
 * @returns {SplitPane | null}
 */
export function mapSplitPanes(pane, map) {
  if (!pane) return null;
  if (typeof pane === "string") return map(pane);
  const first = mapSplitPanes(pane.first, map);
  const second = mapSplitPanes(pane.second, map);
  if (!first || !second) return first || second;
  return first === pane.first && second === pane.second ? pane : { ...pane, first, second };
}

/** @param {SplitPane} pane */
export function addSplitPane(pane, targetId, id, side, key) {
  const before = side === "top" || side === "left";
  return mapSplitPanes(pane, (leaf) => leaf === targetId ? {
    key, rows: side === "top" || side === "bottom", percent: 50,
    first: before ? id : leaf, second: before ? leaf : id
  } : leaf);
}

/** @param {SplitPane | null} pane @returns {SplitPane | null} */
export function resizeSplitPane(pane, key, percent) {
  if (!pane || typeof pane === "string") return pane;
  if (pane.key === key) return pane.percent === percent ? pane : { ...pane, percent };
  const first = resizeSplitPane(pane.first, key, percent);
  const second = resizeSplitPane(pane.second, key, percent);
  return first === pane.first && second === pane.second ? pane : { ...pane, first, second };
}

/** Keep the quick-split button balanced by splitting the shallowest pane.
 * @param {SplitPane} pane
 */
export function quickSplitPlacement(pane, side) {
  const queue = [{ pane, side }];
  for (const entry of queue) {
    if (typeof entry.pane === "string") return { targetId: entry.pane, side: entry.side };
    const nextSide = entry.pane.rows ? (side === "left" ? "left" : "right") : "bottom";
    queue.push({ pane: entry.pane.second, side: nextSide }, { pane: entry.pane.first, side: nextSide });
  }
}

export function splitRatioProperty(key) {
  return `--workspace-split-ratio-${key}`;
}

/**
 * The layout is a tree, but the reader DOM stays flat so splitting or closing
 * a neighboring pane never remounts a PDF. Each seam owns one live CSS ratio.
 * @param {SplitPane} pane
 * @param {Map<string, import("react").CSSProperties>} panes
 * @param {{node: Exclude<SplitPane, string>, style: import("react").CSSProperties}[]} dividers
 */
export function splitLayoutGeometry(pane, panes, dividers, left = "0%", top = "0%", right = "100%", bottom = "100%") {
  const start = (edge) => edge === "0%" ? edge : `calc(${edge} + 2.5px)`;
  const end = (edge) => edge === "100%" ? "0%" : `calc(100% - ${edge} + 2.5px)`;
  if (typeof pane === "string") {
    panes.set(pane, { left: start(left), top: start(top), right: end(right), bottom: end(bottom) });
    return;
  }
  const ratio = `var(${splitRatioProperty(pane.key)})`;
  const seam = (startEdge, endEdge) => `calc(${startEdge} + (${endEdge} - ${startEdge}) * ${ratio})`;
  if (pane.rows) {
    const y = seam(top, bottom);
    dividers.push({ node: pane, style: { top: y, left: start(left), right: end(right) } });
    splitLayoutGeometry(pane.first, panes, dividers, left, top, right, y);
    splitLayoutGeometry(pane.second, panes, dividers, left, y, right, bottom);
  } else {
    const x = seam(left, right);
    dividers.push({ node: pane, style: { left: x, top: start(top), bottom: end(bottom) } });
    splitLayoutGeometry(pane.first, panes, dividers, left, top, x, bottom);
    splitLayoutGeometry(pane.second, panes, dividers, x, top, right, bottom);
  }
}

/** Choose the nearest physical edge, normalized for wide or tall readers. */
export function splitDropSide(x, y) {
  const horizontal = Math.min(x, 1 - x);
  const vertical = Math.min(y, 1 - y);
  if (vertical < horizontal) return y < .5 ? "top" : "bottom";
  return x < .5 ? "left" : "right";
}
