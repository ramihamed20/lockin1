/**
 * Progressive WebMCP integration for Lock-in.
 *
 * Feature-detects the current W3C WebMCP interface (`document.modelContext`)
 * with fallback to early Chrome preview builds (`navigator.modelContext`).
 *
 * Security & compatibility guarantees:
 * - Zero errors in unsupported browsers (iOS Safari, Android, Firefox, PWA).
 * - Read-only / navigation tools only; never exposes hidden admin or mutation tools.
 * - Authenticated tools are registered only for signed-in users and unregistered
 *   immediately on sign-out or unmount via AbortController (and legacy unregisterTool).
 */

const PUBLIC_PAGES = new Set([
  "/home/",
  "/en/home/",
  "/universities/",
  "/en/universities/",
  "/pricing/",
  "/en/pricing/",
  "/features/",
  "/en/features/",
  "/study-tools/",
  "/en/study-tools/",
  "/help/",
  "/en/help/",
  "/faq/",
  "/en/faq/",
]);

/**
 * @param {object | undefined} [doc]
 * @param {object | undefined} [nav]
 * @returns {any}
 */
export function resolveModelContext(doc = globalThis.document, nav = globalThis.navigator) {
  const fromDoc = doc ? Reflect.get(doc, "modelContext") : null;
  const fromNav = nav ? Reflect.get(nav, "modelContext") : null;
  const candidate = fromDoc ?? fromNav ?? null;
  if (!candidate || typeof candidate.registerTool !== "function") {
    return null;
  }
  return candidate;
}

/**
 * @param {{ fetchImpl: typeof fetch, openExternal: (path: string) => void }} deps
 */
function buildPublicTools({ fetchImpl, openExternal }) {
  return [
    {
      name: "search_public_subjects",
      description: "Search Lock-in public subjects, academic programs, and sheet titles in Arabic or English.",
      inputSchema: {
        type: "object",
        properties: {
          query: { type: "string", minLength: 1, maxLength: 200 },
          lang: { type: "string", enum: ["ar", "en"] },
        },
        required: ["query"],
      },
      annotations: { readOnlyHint: true },
      /** @param {{ query?: string, lang?: string }} [args] */
      execute: async (args = {}) => {
        const { query, lang } = args;
        const cleaned = typeof query === "string" ? query.trim().slice(0, 200) : "";
        if (!cleaned) {
          return { error: "Query is required." };
        }
        const params = new URLSearchParams({ q: cleaned, limit: "10" });
        if (lang === "ar" || lang === "en") params.set("lang", lang);
        const res = await fetchImpl(`/.well-known/search?${params.toString()}`, {
          headers: { Accept: "text/markdown" },
        });
        const markdown = await res.text();
        return { status: res.status, markdown };
      },
    },
    {
      name: "find_platform_documentation",
      description: "Find official Lock-in public documentation and Help Center guides.",
      inputSchema: {
        type: "object",
        properties: {
          query: { type: "string", minLength: 1, maxLength: 200 },
          lang: { type: "string", enum: ["ar", "en"] },
        },
        required: ["query"],
      },
      annotations: { readOnlyHint: true },
      /** @param {{ query?: string, lang?: string }} [args] */
      execute: async (args = {}) => {
        const { query, lang } = args;
        const cleaned = typeof query === "string" ? query.trim().slice(0, 200) : "";
        if (!cleaned) {
          return { error: "Query is required." };
        }
        const params = new URLSearchParams({ q: cleaned, limit: "10" });
        if (lang === "ar" || lang === "en") params.set("lang", lang);
        const res = await fetchImpl(`/.well-known/search?${params.toString()}`, {
          headers: { Accept: "text/markdown" },
        });
        const markdown = await res.text();
        return { status: res.status, markdown };
      },
    },
    {
      name: "open_public_page",
      description: "Open an official public Lock-in page (home, universities, pricing, features, study-tools, help, or faq).",
      inputSchema: {
        type: "object",
        properties: {
          path: { type: "string", enum: [...PUBLIC_PAGES] },
        },
        required: ["path"],
      },
      annotations: { readOnlyHint: true },
      /** @param {{ path?: string }} [args] */
      execute: async (args = {}) => {
        const { path } = args;
        if (typeof path !== "string" || !PUBLIC_PAGES.has(path)) {
          return { error: "Unsupported public page path." };
        }
        openExternal(path);
        return { navigatedTo: path };
      },
    },
  ];
}

/**
 * @param {{ navigate: (path: string) => void, fetchImpl: typeof fetch }} deps
 */
function buildAuthenticatedTools({ navigate, fetchImpl }) {
  return [
    {
      name: "navigate_to_available_sheets",
      description: "Navigate to the signed-in student's available subjects and study sheets.",
      inputSchema: { type: "object", properties: {} },
      annotations: { readOnlyHint: true },
      execute: async () => {
        navigate("/materials");
        return { navigatedTo: "/materials" };
      },
    },
    {
      name: "open_study_plan",
      description: "Open the signed-in student's Study Plan view.",
      inputSchema: { type: "object", properties: {} },
      annotations: { readOnlyHint: true },
      execute: async () => {
        navigate("/study-plan");
        return { navigatedTo: "/study-plan" };
      },
    },
    {
      name: "open_review_center",
      description: "Open the signed-in student's Review Center and Mistake Bank.",
      inputSchema: { type: "object", properties: {} },
      annotations: { readOnlyHint: true },
      execute: async () => {
        navigate("/review");
        return { navigatedTo: "/review" };
      },
    },
    {
      name: "navigate_to_active_study",
      description: "Open the Materials view where the signed-in student can launch Active Study on prepared sheets.",
      inputSchema: { type: "object", properties: {} },
      annotations: { readOnlyHint: true },
      execute: async () => {
        navigate("/materials");
        return { navigatedTo: "/materials" };
      },
    },
    {
      name: "get_my_study_progress",
      description: "Display the signed-in student's own study progress overview.",
      inputSchema: { type: "object", properties: {} },
      annotations: { readOnlyHint: true },
      execute: async () => {
        const res = await fetchImpl("/api/v1/dashboard", {
          credentials: "same-origin",
          headers: { Accept: "application/json" },
        });
        if (!res.ok) {
          return { error: "Unable to load study progress.", status: res.status };
        }
        const data = await res.json();
        return {
          status: res.status,
          progress: data?.progress ?? data?.summary ?? data ?? null,
        };
      },
    },
  ];
}

/**
 * Register progressive WebMCP tools for the current session state.
 * Returns a synchronous cleanup function that unregisters all registered tools.
 *
 * @param {{
 *   isAuthenticated?: boolean,
 *   navigate?: (path: string) => void,
 *   fetchImpl?: typeof fetch,
 *   doc?: object,
 *   nav?: object,
 *   openExternal?: (path: string) => void,
 * }} [options]
 * @returns {() => void}
 */
export function registerLockinWebMcpTools({
  isAuthenticated = false,
  navigate = () => {},
  fetchImpl = globalThis.fetch?.bind(globalThis),
  doc = globalThis.document,
  nav = globalThis.navigator,
  openExternal = (path) => {
    if (globalThis.location) globalThis.location.assign(path);
  },
} = {}) {
  const modelContext = resolveModelContext(doc, nav);
  if (!modelContext || typeof fetchImpl !== "function") {
    return () => {};
  }

  const controller = new AbortController();
  const tools = [
    ...buildPublicTools({ fetchImpl, openExternal }),
    ...(isAuthenticated ? buildAuthenticatedTools({ navigate, fetchImpl }) : []),
  ];
  const registeredNames = [];

  for (const tool of tools) {
    try {
      const result = modelContext.registerTool(tool, { signal: controller.signal });
      registeredNames.push(tool.name);
      if (result && typeof result.catch === "function") {
        result.catch(() => {});
      }
    } catch {
      // Never break app rendering if a browser's experimental WebMCP implementation rejects a tool.
    }
  }

  return () => {
    controller.abort();
    if (typeof modelContext.unregisterTool === "function") {
      for (const name of registeredNames) {
        try {
          modelContext.unregisterTool(name);
        } catch {
          // Ignore already-unregistered tools.
        }
      }
    }
  };
}
