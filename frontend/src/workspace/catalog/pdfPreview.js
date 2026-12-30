// Key by PDF.js lifetime. A replacement document never inherits another's pixels.
const documents = new WeakMap();

export function rememberPreview(proxy, page, source, constrained) {
  if (!proxy || !source?.width || !source.height) return;
  const cache = documents.get(proxy) || new Map();
  if (cache.has(page)) return;
  const preview = document.createElement("canvas");
  const scale = Math.min(1, (constrained ? 240 : 320) / Math.max(source.width, source.height));
  preview.width = Math.max(1, Math.round(source.width * scale));
  preview.height = Math.max(1, Math.round(source.height * scale));
  try {
    const context = preview.getContext("2d", { alpha: false });
    if (!context || context.isContextLost?.()) return;
    context.drawImage(source, 0, 0, preview.width, preview.height);
  } catch { return; } // A preview is optional under memory pressure.
  cache.set(page, preview);
  documents.set(proxy, cache);
  while (cache.size > (constrained ? 8 : 24)) {
    const oldest = cache.keys().next().value;
    const discarded = cache.get(oldest);
    cache.delete(oldest);
    discarded.width = discarded.height = 0;
  }
}

export function restorePreview(proxy, page, canvas) {
  const cache = documents.get(proxy);
  const image = cache?.get(page);
  if (!canvas || canvas.width || !image) return;
  try {
    canvas.width = image.width;
    canvas.height = image.height;
    const context = canvas.getContext("2d", { alpha: false });
    if (!context || context.isContextLost?.()) throw new Error("Canvas unavailable");
    context.drawImage(image, 0, 0);
    cache.delete(page);
    cache.set(page, image);
  } catch {
    canvas.width = canvas.height = 0;
  }
}

export function pagePriority(delta, direction, fast) {
  if (!delta) return 0;
  const ahead = Math.sign(delta) === direction;
  if (fast && ahead && Math.abs(delta) === 2) return 9;
  return Math.abs(delta) * 10 + (ahead ? 0 : 1);
}
