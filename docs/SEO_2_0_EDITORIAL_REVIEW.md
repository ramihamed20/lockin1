# Editorial consistency review — SEO 2.0

Date: 2026-12-16. Branch: feature/seo-2.0.

## Scope and results

- Structured audit: both built-in Django public content files, 55 keys in each locale (110 locale editions), 544 content blocks. This count includes held entries and Home fallback content; it is not a count of indexed production pages.
- Checked key/section parity, required text fields, duplicate blocks within a page, and identical source URL lists between locales. No mismatches found in the audit. Source URLs were retained; this does not establish external source availability or independent fact verification.
- Two editorial passes revised 110 paragraphs across 52 distinct locale editions (26 keys). The first pass changed 30 blocks per locale; the second changed 25 per locale. See the repository diff for exact scope. This pass prioritised stale product wording and repetitive prose. Held features remain held.
- Corrected legacy companion-card descriptions to conditional page-text chat, aligned free-access descriptions, shortened core product and founder guides, and retained important medical, licensing, access and privacy cautions.
- The production Home/Card showcase layout and routes remain untouched. The built-in Home text changed, but the production showcase is served separately; no modification date is claimed for that showcase.
- Source lastmod coverage: 27 changed non-Home page keys (54 locale URLs), subject to publication and editorial overrides.

## Remaining verification

The structured audit and targeted editorial review are not a sentence-by-sentence independent translation, academic reference audit, or human editorial approval. Legacy static help/feature pages and administrator-published overrides are outside this source-content count. Run CI and staging checks, review production copy and verify the external academic references before claiming complete site-wide review. No production deployment or merge is authorised by this report.
