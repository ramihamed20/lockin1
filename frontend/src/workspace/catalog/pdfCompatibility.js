// Older WebKit (including iPadOS 15) has Promise but not withResolvers.
// Keep this function self-contained: the Vite worker asset embeds the same
// implementation in its separate execution realm before PDF.js starts.
export function installPdfPromiseCompatibility() {
  if (typeof Reflect.get(Promise, "withResolvers") === "function") return;

  Object.defineProperty(Promise, "withResolvers", {
    configurable: true,
    writable: true,
    value: function withResolvers() {
      let resolve;
      let reject;
      const promise = new this((resolvePromise, rejectPromise) => {
        if (resolve !== undefined || reject !== undefined) {
          throw new TypeError("Promise capability already initialized");
        }
        resolve = resolvePromise;
        reject = rejectPromise;
      });
      if (typeof resolve !== "function" || typeof reject !== "function") {
        throw new TypeError("Invalid promise capability");
      }
      return { promise, resolve, reject };
    }
  });
}
