// Remove only earlier identical declaration blocks within the same cascade
// context. Keep selector order, fallback declarations, importance and every
// conditional boundary; never merge different selectors or move a rule.
module.exports = function dedupeCss() {
  return {
    postcssPlugin: "lock-in-exact-css-dedupe",
    OnceExit(root) {
      function visit(container) {
        const seen = new Set();
        for (const node of [...(container.nodes || [])].reverse()) {
          if (node.type === "atrule" && ["layer", "media", "supports", "container"].includes(node.name)) {
            visit(node);
          }
          if (node.type !== "rule" || !node.nodes?.length || node.nodes.some((child) => child.type !== "decl")) continue;
          // Include raw declaration syntax as well: legacy browser hacks or
          // meaningful comments in values must never be normalized together.
          const key = node.toString();
          if (seen.has(key)) node.remove();
          else seen.add(key);
        }
      }
      visit(root);
    }
  };
};
