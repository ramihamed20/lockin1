# Lock-in for ChatGPT • Phase 1 staging review

This branch extends the Django endpoint at `POST /mcp`. The Apps UI, tool output schemas and stateless discovery are advertised only with `DEPLOYMENT_ENVIRONMENT=staging` (the local harness sets this explicitly). Staging inherits production security settings and sets `ENVIRONMENT=production`. Never switch off those settings to enable the preview. The router delegates other environments to the original 0.1.7 MCP server. Production keeps the original discovery, pricing tool and public search. Never point ChatGPT at that legacy endpoint.

## What ships

|Public tool|Intended use|
|---|---|
|search_public_content|Public academic programs, indexed titles and reviewed help|
|list_academic_programs|Get program and selectable cohort codes, including academic years|
|list_subjects|Search titles and material slugs, filter by program and cohort|
|list_available_sheets|Search published PDF titles or subject names, filter by material, program or cohort|
|get_public_sheet_metadata|Resolve a returned sheet UUID and open the Lock-in catalog|
|get_platform_features|Visible feature guides|
|get_access_policy|Explain general study-path rules without identifying an account|
|search_help_center|Published, documentable help only|

Use explicit `language=ar` or `en`. The ChatGPT locale is a fallback. Catalog titles retain their original spelling. Queries match existing titles and slugs without AI translation. The three catalog tools return cards. A live CatalogDocument alias for the published version and subject opens the sheet page. Otherwise the link opens the parent material. Neither URL authorizes access. A missing, archived or unpublished sheet has the same negative result. Authentication and subscriptions continue to be checked inside Lock-in.

The [MCP transport](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http) uses single JSON responses. The [stateless discovery](https://modelcontextprotocol.io/specification/2026-07-28/server/discover) path validates version, method and name headers against the body. Legacy clients keep initialize, initialized and ping. Check both server card URLs (`/.well-known/mcp/server-card.json`, `/.well-known/mcp.json`), API and AI catalogs, Link headers and `/auth.md`. No OAuth issuer is advertised.

The server imports no model provider and makes no paid AI calls. The widget is bundled offline from existing SubjectCardArt and subjectCards themes. No browser API calls, tracking or storage. Public tool calls still cost server CPU, database work and bandwidth. Sheet listing uses one bounded ORM query including a correlated alias lookup. Search retains the existing bounded public index. The per-IP budget defaults to 60 requests per 60 seconds with a 32 KiB body limit. The existing database-backed throttle records hashed attempts and fails closed on storage failure. Configure trusted proxy IP handling and enforce edge limits for bursts across workers. Keep body logging off. Application errors log an allowlisted tool name and exception class only. Review retention of proxy logs separately.

The [OpenAI plugin guidelines](https://developers.openai.com/plugins/plugin-guidelines) prohibit digital commerce and promotional upgrades. The preview never registers the subscription tool or queries the price index. It uses a reviewed help snapshot and academic entries in place of general marketing pages. Feature visibility remains live but summaries come from bundled study guides. No billing, purchase or personal tool is available.

## Reproduce with synthetic data

Use Python 3.11–3.14, Node 24 and a fresh local environment. From the repository root, in PowerShell:

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -e "./backend[dev]" jsonschema Pillow
npm --prefix tools/lockin-widget ci
npm --prefix tools/lockin-widget run build
Push-Location tools/lockin-widget
node smoke.mjs  # requires Chrome
Pop-Location
Set-Location backend
$env:DJANGO_SETTINGS_MODULE = "config.settings.test"
$env:LOCKIN_TEST_USE_SQLITE = "1"
$env:LOCKIN_TEST_SQLITE_PATH = Join-Path $env:TEMP "lockin-mcp-fresh.sqlite3"
python manage.py check
python -m pytest apps/public_site/tests --no-cov -q
python ../tools/lockin-widget/staging.py
```

The harness creates and migrates a fresh temporary SQLite database, seeds a synthetic user without a password and one metadata-only sheet, verifies all eight tools and serves only /mcp on loopback. It ignores incoming credentials and uses no real account. Stop with Ctrl+C. Demo links target protected staging and do not provision a matching sheet there. Exercise real navigation only with approved staging fixtures. In another terminal:

```powershell
$url = "http://127.0.0.1:18767/mcp"
npx -y @modelcontextprotocol/inspector@2.21.0 --cli $url --method tools/list --strict
npx -y @modelcontextprotocol/inspector@2.21.0 --cli $url --method tools/call --tool-name list_available_sheets --tool-arg query=Tooth language=ar
npx -y @modelcontextprotocol/inspector@2.21.0 --cli $url --method resources/read --uri ui://widget/lockin-catalog-v1.html
```

After editing frontend help, regenerate the backend-only Docker fallback from a full checkout in backend, then run test_help_snapshot. Review deletions and publication status before committing.

```powershell
python manage.py shell -c "from apps.public_site.agent_search import _load_help_center_entries; import json,pathlib; pathlib.Path('apps/public_site/mcp_help.json').write_text(json.dumps([vars(x) for x in _load_help_center_entries()],ensure_ascii=False,indent=1)+'\n',encoding='utf8')"
```

Rebuild after changing subject artwork or the widget. Bump the template URI when changing deployed markup to invalidate host caches.

## Connect privately to ChatGPT

1. Leave HTTP Basic and Nginx unchanged. Use the loopback harness above. Follow [Secure MCP Tunnel](https://developers.openai.com/api/docs/guides/secure-mcp-tunnels). In Platform tunnel settings create or choose a tunnel associated with the target ChatGPT workspace and Platform organization. Creation requires Tunnels Read + Manage. The operator and restricted runtime key need Read + Use. Install the official [tunnel-client](https://github.com/openai/tunnel-client/releases/latest). Inject CONTROL_PLANE_API_KEY from your secret manager into the client process only. Never place it in Django, the archive, source control or chat.
2. From another terminal on the same machine, run these commands using the assigned tunnel ID.

```powershell
tunnel-client init --profile lockin-staging --tunnel-id <tunnel_id> --mcp-server-url http://127.0.0.1:18767/mcp
tunnel-client doctor --profile lockin-staging --explain
tunnel-client run --profile lockin-staging
```

3. Keep both processes running. Open [ChatGPT Plugins](https://chatgpt.com/plugins), choose **+**, **Add custom MCP server**, **Tunnel**, select the same tunnel and choose **No authentication**. Review the warning and connect. Refresh the tools after schema changes. Check eight tools including get_access_policy, then try “Find Tooth morphology”, “كيف أفتح الشيت؟” and “Show subscription prices”. The last prompt must produce no commercial information. Verify both widget themes, link confirmations and empty results. Stop the tunnel and local server when done. See [OpenAI connection instructions](https://developers.openai.com/plugins/deploy/connect-chatgpt).

## Container and ZIP verification

1. The containers CI job builds the backend image and runs this offline check. From the root in Bash:

```bash
docker build -t lockin-backend:ci backend
docker run --rm --network none -i lockin-backend:ci python - --smoke < tools/lockin-widget/staging.py
```

2. Download the official generic schemas to a temporary working checkout and build the staging ZIP from the root:

```powershell
foreach ($kind in "plugin","mcp") {
  Invoke-WebRequest "https://agent-plugins.org/schemas/1.0.0/$kind.schema.json" -OutFile "$kind.schema.json"
}
python tools/lockin-widget/package_plugin.py
```

3. [OpenAI submission guidance](https://developers.openai.com/plugins/deploy/submission) requires the server extension extensions.com.openai.auth.type set to none. The generic MCP 1.0.0 schema rejects extensions. The verifier checks the exact OpenAI profile separately and validates the generic core in memory. It leaves the ZIP intact. Final validation requires the OpenAI portal. The tunnel is for private testing only. The configured staging URL is protected by HTTP Basic and cannot serve an anonymous public submission.
4. The [submission checklist](https://developers.openai.com/plugins/deploy/submission-errors) requires exactly five positive and three negative cases. In the portal justify the three annotations on each of the eight tools. Each reads only Lock-in’s public index, metadata, or static guidance (readOnlyHint true), contacts no user-supplied or third-party destinations (openWorldHint false), and cannot delete or alter user content (destructiveHint false). Opening a link is a separate user gesture. No reviewer credentials apply to this public-only server.
5. Before submitting, obtain publisher approval and domain verification, an approved stable public HTTPS endpoint, working privacy, terms and support pages covering MCP logging, final listing translations and regional availability, review cases, screenshots and demo evidence. Review [UI metadata](https://developers.openai.com/plugins/reference), CSP, widget domain and [submission guidelines](https://developers.openai.com/plugins/plugin-guidelines). Never submit the staging ZIP as a production connection.
6. No Lock-in fee is introduced for public lookups. [OpenAI's connected apps policy](https://help.openai.com/en/articles/11487775-connected-apps-in-chatgpt) describes availability by app, plan, region, workspace and interface, with usage limits. Free users may be eligible after publication. Universal Free availability, developer access and directory approval cannot be promised. Verify with an eligible Free account in the target market after approval. Existing Lock-in content charges still apply.

## Phase 2 design only

The Google and Apple integrations in apps/accounts/oauth.py make Lock-in a client. They cannot issue delegated MCP grants. Keep this public allowlist and its open CORS separate from a future protected resource. No student handlers, consent records, token endpoints or write scopes ship here.

|Proposed scope|Minimum permitted response after consent|
|---|---|
|study_plan.read|Current user's scheduled study tasks and dates|
|progress.read|Own completion totals by subject|
|reviews.read|Own review queue and due dates without answer keys|
|learning_content.read|Entitled catalog metadata and app links only|

Follow [MCP authorization](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization) and [OpenAI authentication](https://developers.openai.com/plugins/build/auth). Implement protected-resource metadata and authorization server discovery, resource indicators, authorization code with PKCE S256 and registered exact redirects. Use Lock-in's existing secure login, CSRF protection and reauthentication for consent. Display requested scopes and client. Bind the grant to the authenticated subject, client and audience. Redeem a short-lived code once. Validate issuer, audience, expiry, revocation and scope on every request, derive the student from the token and recheck current cohort and entitlement selectors. Reject session cookies as delegated credentials. Never forward tokens to another service. Return a challenge for missing authorization and deny insufficient scope.

Provide a connected-app screen with per-client revocation. Revoke the grant and rotated refresh-token family, invalidate outstanding access via grant checks, clear derived caches and require new consent. Handle provider disconnects where supported and test revocation, account suspension, cross-student isolation and subscription expiry. Store only redacted audit events. Require a separate review before enabling any personal tool.

## Evidence and remaining work

Local synthetic SQLite tests cover the public site, sessions, dates, missing/draft and hidden content, input errors, throttling and both protocol styles. Inspector 2.21.0 exercised eight calls plus resource read. Structured outputs were checked against the eight schemas. Chrome smoke tests use a simulated host at 320px RTL dark and 680px LTR light. See PR #258 for per-commit PostgreSQL, Docker and CI results. Actual ChatGPT clients, Free eligibility, portal validation and publisher approval require an authorized workspace. No production deployment or directory submission is part of this branch.
