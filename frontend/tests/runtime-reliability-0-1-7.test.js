import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

import { createCatalogServerSync } from "../src/workspace/catalog/catalogServerSync.js";

const ROOT = path.resolve(import.meta.dirname, "..");

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

function createHarness() {
  let revision = 1;
  let state = { view: { page: 1, zoom: 1 }, notes: [], virtual_pages: [], virtual_annotations: [] };
  const events = [];
  let saveGate = null;
  let probeGate = null;

  const catalog = {
    async get() {
      events.push("load:start");
      events.push("load:end");
      return { document_version_id: "ver-1", revision, collection_revision: 0, state };
    },
    async probe() {
      events.push("probe:start");
      if (probeGate) await probeGate.promise;
      events.push("probe:end");
      return { document_version_id: "ver-1", revision, collection_revision: 0 };
    },
    async save(_docId, expected, nextState) {
      events.push("save:start");
      if (saveGate) await saveGate.promise;
      if (expected !== revision) {
        events.push("save:conflict");
        throw Object.assign(new Error("conflict"), { status: 409 });
      }
      revision += 1;
      state = nextState;
      events.push("save:end");
      return { revision };
    }
  };
  const focus = {
    async getAnnotations() { return { collection_revision: 0, results: [], has_more: false }; },
    async batchAnnotations() { return { collection_revision: 0, results: [] }; }
  };
  const sync = createCatalogServerSync({
    owner: "u1",
    documentId: "doc-1",
    documentVersionId: "ver-1",
    workspaceDocumentId: "ws-1",
    scope: "study",
    catalog,
    focus,
    storage: null,
    idFactory: () => `k-${events.length}`
  });
  return {
    sync,
    events,
    setSaveGate(gate) { saveGate = gate; },
    setProbeGate(gate) { probeGate = gate; },
    bumpRemoteNote(note) {
      revision += 1;
      state = { ...state, notes: [...state.notes, note] };
    }
  };
}

test("catalogServerSync serializes refresh() after an in-flight push()", async () => {
  const h = createHarness();
  await h.sync.load({ pageCount: 1 });
  h.sync.reconcile({ annotations: [], notes: [] });

  const saveGate = deferred();
  h.setSaveGate(saveGate);
  const pushPromise = h.sync.push({ savedAt: "t1", view: { page: 1, zoom: 1 }, notes: [{ id: "n1", page: 1, body: "A" }], annotations: [] });
  const refreshPromise = h.sync.refresh({ pageCount: 1, local: { annotations: [], notes: [{ id: "n1", page: 1, body: "A" }] } });

  await Promise.resolve();
  assert.equal(h.events.includes("probe:start"), false, "refresh must wait for in-flight push before probing");
  saveGate.resolve();
  assert.equal((await pushPromise).status, "synced");
  assert.equal((await refreshPromise).changed, false);
  assert.ok(h.events.indexOf("save:end") < h.events.indexOf("probe:start"));
});

test("catalogServerSync serializes push() after an in-flight refresh()", async () => {
  const h = createHarness();
  await h.sync.load({ pageCount: 1 });
  h.sync.reconcile({ annotations: [], notes: [] });

  const probeGate = deferred();
  h.setProbeGate(probeGate);
  const refreshPromise = h.sync.refresh({ pageCount: 1, local: { annotations: [], notes: [] } });
  const pushPromise = h.sync.push({ savedAt: "t1", view: { page: 1, zoom: 1 }, notes: [{ id: "n2", page: 1, body: "B" }], annotations: [] });

  await Promise.resolve();
  assert.equal(h.events.includes("save:start"), false, "push must wait for in-flight refresh before saving");
  probeGate.resolve();
  await refreshPromise;
  assert.equal((await pushPromise).status, "synced");
  assert.ok(h.events.indexOf("probe:end") < h.events.indexOf("save:start"));
});

test("catalogServerSync still allows refresh() three-way merge after a 409 push conflict", async () => {
  const h = createHarness();
  await h.sync.load({ pageCount: 1 });
  h.sync.reconcile({ annotations: [], notes: [] });

  h.bumpRemoteNote({ id: "remote-1", page: 1, body: "remote" });
  const failed = await h.sync.push({ savedAt: "t1", view: { page: 1, zoom: 1 }, notes: [{ id: "local-1", page: 1, body: "local" }], annotations: [] });
  assert.equal(failed.status, "failed");

  const merged = await h.sync.refresh({ pageCount: 1, local: { annotations: [], notes: [{ id: "local-1", page: 1, body: "local" }] } });
  assert.equal(merged.changed, true);
  assert.deepEqual(new Set(merged.notes.map((n) => n.id)), new Set(["remote-1", "local-1"]));
});

test("ContinuousA4Pdf does not spin requestAnimationFrame while pane is suspended", () => {
  const source = fs.readFileSync(path.join(ROOT, "src/workspace/catalog/ContinuousA4Pdf.jsx"), "utf8");
  const start = source.indexOf("const applyWhenSettled = () =>");
  assert.notEqual(start, -1, "applyWhenSettled must exist");
  const block = source.slice(start, start + 500);
  assert.doesNotMatch(
    block,
    /scrollingRef\.current\s*\|\|\s*renderControllerRef\.current\.suspended/,
    "suspended panes must not busy-loop requestAnimationFrame"
  );
  assert.match(block, /if\s*\(renderControllerRef\.current\.suspended\)/);
  assert.match(block, /pendingPageGeometryRef\.current\.set/);
});

test("CatalogFocusWorkspace gates background sync polling on paneActive", () => {
  const source = fs.readFileSync(path.join(ROOT, "src/pages/CatalogFocusWorkspace.jsx"), "utf8");
  const start = source.indexOf("const refreshServerState = async () =>");
  assert.notEqual(start, -1);
  const effectHeader = source.slice(Math.max(0, start - 120), start);
  assert.match(effectHeader, /if\s*\(!paneActive\)\s*return undefined;/);
});
