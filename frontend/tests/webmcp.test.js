import assert from "node:assert/strict";
import test from "node:test";

import { registerLockinWebMcpTools, resolveModelContext } from "../src/lib/webmcp.js";

test("resolveModelContext returns null cleanly when browser lacks WebMCP", () => {
  assert.equal(resolveModelContext({}, {}), null);
  const cleanup = registerLockinWebMcpTools({ doc: {}, nav: {} });
  assert.equal(typeof cleanup, "function");
  cleanup();
});

test("prefers document.modelContext over navigator.modelContext and registers public tools only when unauthenticated", async () => {
  const registered = new Map();
  const aborted = [];
  const docModelContext = {
    registerTool(tool, opts) {
      registered.set(tool.name, tool);
      opts?.signal?.addEventListener("abort", () => {
        aborted.push(tool.name);
        registered.delete(tool.name);
      });
    },
  };
  const navModelContext = {
    registerTool() {
      throw new Error("Should prefer document.modelContext");
    },
  };

  const fetched = [];
  const cleanup = registerLockinWebMcpTools({
    isAuthenticated: false,
    doc: { modelContext: docModelContext },
    nav: { modelContext: navModelContext },
    fetchImpl: async (url) => {
      fetched.push(url);
      return { status: 200, ok: true, text: async () => "# Results" };
    },
  });

  assert.deepEqual([...registered.keys()].sort(), [
    "find_platform_documentation",
    "open_public_page",
    "search_public_subjects",
  ]);
  assert.equal(registered.has("open_study_plan"), false);
  assert.equal(registered.has("get_my_study_progress"), false);

  const searchRes = await registered.get("search_public_subjects").execute({
    query: "dentistry",
    lang: "en",
  });
  assert.equal(searchRes.status, 200);
  assert.match(fetched[0], /^\/\.well-known\/search\?q=dentistry/);

  cleanup();
  assert.equal(registered.size, 0);
  assert.equal(aborted.length, 3);
});

test("registers authenticated student tools when signed in, never registers admin tools, and unregisters on cleanup", async () => {
  const registered = new Map();
  const unregistered = [];
  const navigated = [];
  const legacyNavContext = {
    registerTool(tool) {
      registered.set(tool.name, tool);
    },
    unregisterTool(name) {
      unregistered.push(name);
      registered.delete(name);
    },
  };

  const cleanup = registerLockinWebMcpTools({
    isAuthenticated: true,
    navigate: (path) => navigated.push(path),
    doc: {},
    nav: { modelContext: legacyNavContext },
    fetchImpl: async () => ({
      status: 200,
      ok: true,
      json: async () => ({ progress: { completed: 4 } }),
    }),
  });

  assert.equal(registered.has("open_study_plan"), true);
  assert.equal(registered.has("open_review_center"), true);
  assert.equal(registered.has("navigate_to_available_sheets"), true);
  assert.equal(registered.has("navigate_to_active_study"), true);
  assert.equal(registered.has("get_my_study_progress"), true);
  for (const name of registered.keys()) {
    assert.equal(name.includes("admin"), false);
    assert.equal(name.includes("wallet"), false);
  }

  await registered.get("open_study_plan").execute();
  await registered.get("open_review_center").execute();
  assert.deepEqual(navigated, ["/study-plan", "/review"]);

  const progress = await registered.get("get_my_study_progress").execute();
  assert.deepEqual(progress.progress, { completed: 4 });

  cleanup();
  assert.equal(registered.size, 0);
  assert.equal(unregistered.length, 8);
});
