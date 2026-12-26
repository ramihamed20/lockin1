# Lock-in 0.1.7 — AI Agent Readiness Report

**Scanner:** `https://isitagentready.com/lockin.ly` | **Baseline:** Level 2 (`Bot-Aware`)

## 1. Baseline vs. Implemented Capabilities

| Capability | Baseline (Live `lockin.ly`) | Implemented in `0.1.7` | Endpoint / Mechanism |
|---|---|---|---|
| `robots.txt` + AI bot rules + Content Signals | Pass (Cloudflare-augmented) | Preserved & verified | `/robots.txt` |
| `sitemap.xml` | Pass | Preserved & verified | `/sitemap.xml` |
| `llms.txt` & `llms-full.txt` | Pass | Preserved & verified | `/llms.txt`, `/llms-full.txt` |
| **Markdown for Agents** | Fail | **Implemented** | `Accept: text/markdown` on all public pages (`Vary: Accept`, `x-markdown-tokens`) |
| **RFC 8288 `Link` Headers** | Fail | **Implemented** | Emitted on all public pages (`api-catalog`, `describedby`, `service-doc`, `agent-skills`, `alternate`) |
| **RFC 9727 API Catalog** | Fail | **Implemented** | `/.well-known/api-catalog` (`application/linkset+json`) |
| **Search for Agents** | Fail | **Implemented** | `GET /api/v1/public/search?q=<query>&lang=ar\|en&limit=10` |
| **Agent Skills** | Fail | **Implemented** | `/.well-known/agent-skills/index.json` + SHA-256 verified `SKILL.md` |
| **ARD / AI Catalog** | Fail | **Implemented** | `/.well-known/ai-catalog.json` |
| **Read-Only Public MCP Server** | Fail | **Implemented** | `POST /mcp` (JSON-RPC 2.0: `search_public_docs`, `get_public_page`, `list_public_cohorts_and_pricing`) |
| **MCP Server Card** | Fail | **Implemented** | `/.well-known/mcp/server-card.json` |
| **WebMCP** | Fail | **Implemented** | `/public-site/webmcp.js` (progressive `navigator.modelContext.registerTool`, CSP-safe) |
| **Auth Boundaries (`auth.md`)** | Fail | **Implemented** | `/auth.md` and `/.well-known/auth.md` |
| **OAuth/OIDC Discovery** | Fail (N/A) | **Intentionally omitted** | Lock-in uses first-party `__Host-` session cookies + browser Google OAuth; does not operate a third-party OAuth Authorization Server for external agents (no fake metadata published). |
| **DNS-AID** | Fail | **Manual DNS action** | Requires Cloudflare DNS record (see below). |

## 2. Security & Privacy Guarantees

- All AI Agent Readiness endpoints in [`backend/apps/public_site/agent_readiness.py`](../backend/apps/public_site/agent_readiness.py) are **strictly read-only and account-independent**.
- Draft `PublicPage` entries, `visible=False` pages, held features, student accounts, private PDFs, annotations, wallets, subscriptions, and admin routes are **never** exposed.
- `/mcp` enforces a 16 KiB payload limit, strict JSON-RPC 2.0 validation, key regex allowlisting (`^[a-z0-9-]+$`), and rejects unknown methods (`-32601`) and unauthorized tool names (`-32602`).
- Covered by automated PostgreSQL regression tests in [`backend/apps/public_site/tests/test_agent_readiness.py`](../backend/apps/public_site/tests/test_agent_readiness.py).

## 3. Manual Cloudflare DNS Record for DNS-AID

Once `0.1.7` is deployed to production, add the following DNS record in Cloudflare (with owner approval):

```dns
_mcp._tcp.lockin.ly.  300  IN  TXT  "v=1; url=https://lockin.ly/mcp; card=https://lockin.ly/.well-known/mcp/server-card.json; auth=none"
```

After deployment, re-run `.github/workflows/quality-external.yml` to record the updated live `isitagentready.com` level.
