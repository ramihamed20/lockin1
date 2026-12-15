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

/**
 * Compile a split tree into a flat real CSS grid. Keeping readers as stable
 * sibling grid items preserves their DOM, ink, scroll and PDF caches.
 * All percentages are numeric; no live inherited variables or nested calc().
 * @param {SplitPane} tree
 */
export function splitGridGeometry(tree) {
  const cells = [];
  const seams = [];
  const xs = new Set([0, 1]);
  const ys = new Set([0, 1]);
  const canonical = value => Math.round(value * 1e9) / 1e9;
  function visit(node, left, top, right, bottom) {
    if (typeof node === "string") {
      cells.push({ id: node, left, top, right, bottom });
      return;
    }
    const ratio = Math.max(.2, Math.min(.8, node.percent / 100));
    if (node.rows) {
      const y = canonical(top + (bottom - top) * ratio);
      ys.add(y);
      seams.push({ node, left, top: y, right, bottom: y });
      visit(node.first, left, top, right, y);
      visit(node.second, left, y, right, bottom);
    } else {
      const x = canonical(left + (right - left) * ratio);
      xs.add(x);
      seams.push({ node, left: x, top, right: x, bottom });
      visit(node.first, left, top, x, bottom);
      visit(node.second, x, top, right, bottom);
    }
  }
  visit(tree, 0, 0, 1, 1);
  const columns = [...xs].sort((a, b) => a - b);
  const rows = [...ys].sort((a, b) => a - b);
  const tracks = lines => lines.slice(1).map((line, index) =>
    `minmax(0, ${((line - lines[index]) * 100).toFixed(7)}%)`).join(" ");
  const percent = n => `${(n * 100).toFixed(7)}%`;
  const start = n => n === 0 ? "0px" : `calc(${percent(n)} + 2.5px)`;
  const end = n => n === 1 ? "0px" : `calc(${percent(1 - n)} + 2.5px)`;
  const panes = new Map(cells.map(cell => [cell.id, {
    gridArea: `${rows.indexOf(cell.top) + 1} / ${columns.indexOf(cell.left) + 1} / ${rows.indexOf(cell.bottom) + 1} / ${columns.indexOf(cell.right) + 1}`,
    marginLeft: cell.left === 0 ? "0px" : "2.5px",
    marginRight: cell.right === 1 ? "0px" : "2.5px",
    marginTop: cell.top === 0 ? "0px" : "2.5px",
    marginBottom: cell.bottom === 1 ? "0px" : "2.5px"
  }]));
  const dividers = seams.map(({ node, left, top, right, bottom }) => ({
    node,
    style: node.rows
      ? { gridArea: "1 / 1 / -1 / -1", top: percent(top), left: start(left), right: end(right) }
      : { gridArea: "1 / 1 / -1 / -1", left: percent(left), top: start(top), bottom: end(bottom) }
  }));
  return { panes, dividers, layout: { gridTemplateColumns: tracks(columns), gridTemplateRows: tracks(rows) } };
}
