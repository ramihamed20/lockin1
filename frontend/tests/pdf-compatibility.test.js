import assert from "node:assert/strict";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { installPdfPromiseCompatibility } from "../src/workspace/catalog/pdfCompatibility.js";
import { compatiblePdfWorkerSource, pdfWorkerCompatibilityPlugin } from "../scripts/pdf-worker-compat.mjs";

const install = `(${installPdfPromiseCompatibility.toString()})();`;

test("old WebKit gets a working Promise capability before PDF.js executes", async () => {
  const result = runInNewContext(`
    delete Promise.withResolvers;
    ${install}
    const first = Promise.withResolvers();
    first.resolve(42);
    const second = Promise.withResolvers();
    second.reject(new Error("rejected"));
    class SubPromise extends Promise {}
    const sub = SubPromise.withResolvers();
    sub.resolve("subclass");
    ({ first, second, sub, isSubclass: sub.promise instanceof SubPromise,
       enumerable: Object.keys(Promise).includes("withResolvers") });
  `);
  assert.equal(await result.first.promise, 42);
  await assert.rejects(result.second.promise, /rejected/);
  assert.equal(await result.sub.promise, "subclass");
  assert.equal(result.isSubclass, true);
  assert.equal(result.enumerable, false);
});

test("native implementations are unchanged and installation is idempotent", () => {
  assert.equal(runInNewContext(`
    const native = function native() {};
    Promise.withResolvers = native;
    ${install}
    const preserved = Promise.withResolvers === native;
    delete Promise.withResolvers;
    ${install}
    const installed = Promise.withResolvers;
    ${install}
    preserved && installed === Promise.withResolvers;
  `), true);
});

test("separate PDF worker realm has compatibility before its first statement", async () => {
  const source = 'globalThis.ready = Promise.withResolvers(); ready.resolve("worker");';
  const context = {};
  runInNewContext("delete Promise.withResolvers;\n" + compatiblePdfWorkerSource(source), context);
  assert.equal(await context.ready.promise, "worker");
});

test("production emits one cacheable worker asset and preserves its module export", () => {
  const source = "export const WorkerMessageHandler = {};";
  const plugin = pdfWorkerCompatibilityPlugin({ readWorker: () => source });
  plugin.configResolved({ command: "build", base: "/" });
  const id = plugin.resolveId("pdfjs-dist/legacy/build/pdf.worker.min.mjs?url");
  const assets = [];
  const code = plugin.load.call({ emitFile(asset) { assets.push(asset); return "workerRef"; } }, id);
  assert.equal(code, "export default import.meta.ROLLUP_FILE_URL_workerRef;");
  assert.equal(assets.length, 1);
  assert.equal(assets[0].type, "asset");
  assert.equal(assets[0].name, "pdf.worker.compat.mjs");
  assert.ok(assets[0].source.endsWith(source));
});

test("development uses the same compatible worker and respects the base path", async () => {
  const plugin = pdfWorkerCompatibilityPlugin({ readWorker: () => "globalThis.workerReady = true;" });
  plugin.configResolved({ command: "serve", base: "/preview/" });
  const id = plugin.resolveId("pdfjs-dist/legacy/build/pdf.worker.min.mjs?url");
  assert.equal(plugin.load(id), 'export default "/preview/@lockin/pdf.worker.compat.mjs";');
  let middleware;
  plugin.configureServer({ middlewares: { use(handler) { middleware = handler; } } });
  let body;
  const headers = {};
  middleware({ url: "/preview/@lockin/pdf.worker.compat.mjs" }, {
    setHeader(name, value) { headers[name] = value; },
    end(value) { body = value; }
  }, () => assert.fail("worker route was not served"));
  assert.match(headers["Content-Type"], /javascript/);
  const context = {};
  runInNewContext("delete Promise.withResolvers;\n" + body, context);
  assert.equal(context.workerReady, true);
});
