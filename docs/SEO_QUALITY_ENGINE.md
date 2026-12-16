# Lock-in SEO Quality Engine 1.0

Complements the existing SEO release gate. No deployment, account access, persistent service or runtime dependency.

- Offline: `node scripts/seo/audit-copy.mjs`. Checks locale key/section parity, required text, duplicate paragraphs and reference URL parity. Held entries are excluded from lint input. Does not verify translation meaning or scientific accuracy.
- Export: `node scripts/seo/audit-copy.mjs /tmp/lockin-seo-copy`.
- Linux x86_64: `bash scripts/seo/install-audit-tools.sh /tmp/lockin-seo-bin`. Vale 3.32.0 and Lychee 0.24.2 release archives are pinned and checked against upstream SHA-256 digests. See workflow for local commands.
- Vale (MIT): bilingual advisory editorial rules, not Arabic grammar checking or authorship detection.
- Lychee (MIT/Apache-2.0): allowlisted public academic reference URLs only; private addresses excluded. Review failures for rate limits or bot blocks.
- Lighthouse CI (Apache-2.0): CLI 0.17.0, isolated npm installation with install scripts disabled and audit before execution. Transitive dependencies are resolved at install time, not yet locked; verify before promotion to required gate.
- Manual workflow becomes dispatchable when present on default branch. Measures current deployed public pages, three runs per URL, advisory thresholds and repository artifacts only. A production baseline is not a PR measurement or field Core Web Vitals.
- Relevant PRs run the lightweight offline audit and a bounded Vale/Lychee smoke test (pinned binary download, bilingual warning fixtures, reference extraction and local file checks). External HTTP checks and Lighthouse measurements remain manual; existing SEO gate unchanged. No paid API; GitHub runner minutes may count against quota.
- LanguageTool and additional crawlers are deferred until Arabic medical vocabulary and dependency security are evaluated. Published static Help Q&A is now included in locale parity and Vale exports; pending answers and evidence paths stay excluded. Static landing/feature marketing copy and admin overrides still require separate review. Vale and Lychee binary, bilingual rule and offline fixture checks passed in run 49890942611. Live academic URL checks and Lighthouse measurements remain unverified.

Upstream: https://github.com/vale-cli/vale ; https://github.com/lycheeverse/lychee ; https://github.com/GoogleChrome/lighthouse-ci

## Static preview performance check

The separate `seo-lighthouse-preview.yml` workflow runs on relevant preview/static Help changes or manual dispatch. It serves checked-in public HTML on loopback and collects one Lighthouse lab run per language on `/help/what-is-lockin/`. Scores and raw reports are retained in the repository's Actions artifacts. No production requests are needed. The test checks tool execution and report completeness, not a score threshold. It is a static Help baseline only: it does not measure the Django routes, Home showcase, CDN, real network latency, or student application. The existing manual deployed-site workflow remains the production comparison path. A dependency audit failure is a blocker rather than a reason to bypass the audit. Actual measurements are pending successful CI execution.
