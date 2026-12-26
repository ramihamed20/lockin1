/**
 * Progressive WebMCP registration for Lock-in public pages.
 * Exposes strictly read-only public knowledge tools when navigator.modelContext is available.
 * Zero inline scripts; compatible with strict CSP (script-src 'self').
 */
(() => {
  if (typeof navigator === "undefined" || !navigator.modelContext) {
    return;
  }
  const mc = navigator.modelContext;
  if (typeof mc.registerTool !== "function") {
    return;
  }

  const lang = document.documentElement.lang === "en" ? "en" : "ar";

  try {
    mc.registerTool({
      name: "search_lockin_public_docs",
      description:
        "Search Lock-in's official public product guides, learning articles, and help topics.",
      inputSchema: {
        type: "object",
        properties: {
          query: { type: "string", description: "Search keywords" },
          language: { type: "string", enum: ["ar", "en"], default: lang },
        },
        required: ["query"],
      },
      async execute({ query, language = lang }) {
        const params = new URLSearchParams({
          q: String(query || ""),
          lang: language === "en" ? "en" : "ar",
          limit: "5",
        });
        const response = await fetch(`/api/v1/public/search?${params.toString()}`, {
          headers: { Accept: "application/json" },
        });
        if (!response.ok) {
          return { error: `Search unavailable (${response.status})` };
        }
        return response.json();
      },
    });

    mc.registerTool({
      name: "get_lockin_page_summary",
      description:
        "Return canonical metadata and summary of the currently loaded Lock-in public page.",
      inputSchema: { type: "object", properties: {} },
      async execute() {
        const canonical = document.querySelector('link[rel="canonical"]')?.getAttribute("href") || window.location.href;
        const description = document.querySelector('meta[name="description"]')?.getAttribute("content") || "";
        const heading = document.querySelector("h1")?.textContent?.trim() || document.title;
        return {
          title: document.title,
          heading,
          description,
          language: lang,
          canonical,
          llmsTxt: `${window.location.origin}/llms.txt`,
          mcpServerCard: `${window.location.origin}/.well-known/mcp/server-card.json`,
        };
      },
    });
  } catch {
    // Progressive enhancement: ignore unsupported browser/spec variations silently.
  }
})();
