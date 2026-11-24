# Lock-in Admin 3.0

## Integration and release boundary

Base main e868fba3. Inspected 91 remote references, including 29 unmerged branch heads. Reviewed the following draft PRs by their commit trees. The old #97 description predates the persistent worker and candidate review implementation.

| PR | Tip | Integration |
| --- | --- | --- |
| #97 | 1cabc05c | Combined the duplicate-PDF check and the existing sheet export restriction in the serializer, view and service. Its staging branch had the same tree. |
| #109 | c9b16210 | Full-scope companion counts and paginated card editing. Existing saves and published cards retain their identities. |
| #112 | ec579a82 | Adds verified page-source evidence to review items and mistake events. Requires the review migration. |
| #113 | 009822bb | Edition-specific sheet and physical-page coverage, gaps, draft counts and source mapping status. |

The branch carries the administration job, reference and artifact migrations from #97. Run migrations only against an isolated preview database. The existing staging controller targets one fixed Compose project; using it on the current staging host switches that project. A branch or a published image alone is not a running preview.

## Route and function matrix

Django owns every write, capability, revision check and audit record. The new layout is mounted after authentication and profile completion inside the existing protected route. The student shell and its sidebar are separate. The command menu uses only the session's permitted destinations. Its student search hands off to the server-backed directory. No new runtime service or admin API cache is required.

| Workspace | Existing operations reachable in the branch | Destination and read gate |
| --- | --- | --- |
| Command Center | Operational queues, live users, subscriptions, usage, publication and audit activity | overview · overview.view; optional reads separately gated |
| AI Automation | Batch draft PDFs, duplicate and quarantine checks, references and revisions, package generation, operator handoff, queue, retry/cancel, candidate validation and explicit approval | automation · task-specific capabilities |
| Content Studio | Hierarchy browsing, ordered sheets, university and Lock-in PDFs, summaries, export control, Arabic translations, publication, archive, display scenes | content · content.view |
| Study Companion | Version/edition/view-specific cards at physical pages, manual editing, paging, reviewed import | content → sheet → Study Companion |
| Assessment Studio | Sheet questions, exams, page/legacy banks, exclusions, difficulty and final counts, practice sets, JSON preview/import and undo | questions · assessments.view; practice · content.view |
| Quality | Edition/version/source identity, page gaps, difficulty counts, translations, general/out-of-range companion cards, links to normal/exam questions | quality · content.view |
| Student Management | Server-filtered directory, details, learning activity, exam results, account actions, entitlements and role assignments | users · users.view; separate change grants |
| Finance | Manual recharge decisions, corrections/refunds, subscription actions, plan pricing, entitlements and notes | purchases, subscriptions · payments.view, subscriptions.view |
| Communication | Campaign preview/dispatch and history, suggestions, subject requests and moderation decisions | notifications, feedback, reports · notifications.view, moderation.view |
| Analytics | Activity, engagement, assessments, subscription lifecycle, revenue and scoped academic breakdowns | analytics · analytics.view |
| System & Security | Service health, versioned settings, immutable audit, report preview and confirmed CSV/XLSX export | system, settings, audit, exports · system_health.view, configuration.view, audit.view, reports.export |

## Architecture and verification

Feature modules under frontend/src/features/admin share controls and load on navigation. Heavy editors and payment consoles remain behind lazy imports. The layout owns its sidebar, native modal command menu, locale switch and theme control. Content keeps its URL-based subject and sheet navigation. The readiness client requests bounded batches; global coverage totals use the full eligible page set even when inspecting only gaps.

The inventory measures coverage, not scientific correctness. The Antigravity integration prepares a package for an operator. No background model invocation is implied. Some inherited editors still use English labels. A live, independently hosted staging instance, native Safari validation and measured VPS load remain release checks.
