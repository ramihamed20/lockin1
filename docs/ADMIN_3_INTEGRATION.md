# Admin 3 integration review

Compared the trees at f1125446 (integration base) and 251e2b83 (alternative). There are 70 differing paths. Common files from the four earlier PRs do not represent competing implementations. The two input references remain available. This branch changes the admin application and tests only.

| Surface | Integration decision and evidence |
| --- | --- |
| Command Center | Retain independent capability checks on analytics and audit. The alternate command center always requests analytics, which can fail for an overview-only operator. Keep service and queue details on demand. |
| Automation | Both use the same draft PDF upload, worker, reference and candidate review services. Keep their server-side authorization and explicit approval. The alternate wrapper adds navigation rather than a model runner. |
| Content | Keep the integrated editor and separately loaded Active Study settings. The alternate media tab separates scene management, while the existing route exposes it alongside the library. Retain existing deep links and workflow entry points. |
| Assessment | Adapt the alternate duplicate, missing source and explanation checks to the operator's actual filtered sheet list. Compare normalized correct choices within repeated prompts of the same question type. Show the prompt so the operator can inspect the item. No extra server scan or automatic change. |
| Quality | Keep paginated, edition-specific physical-page inventory and version-specific learning signals. The alternative iterates at most 15,000 question prompts and reports that count as a total. Its subject filter uses the current version to select rows but reads the published version for the reported fields. |
| Learning analytics | The alternative gives content-only and analytics-only accounts the same response. Subject-filtered reports still include platform-wide review, focus and recall totals. These independent event counts do not measure individual progress between steps. Keep separate content and analytics access gates. |
| Students | Both panels use Django user actions, entitlement inspection, operational grants and revision-aware dialogs. Keep the tested drawer, directory query and confirmation path. |
| Finance | Preserve query handoffs to the payment/subscription queues and currency/exponent grouping. The alternate finance wrapper drops the initial query, and its analytics formats the combined minor-unit amount directly. |
| Communication | Both implementations use real campaign and moderation APIs. Retain campaign audience preview, explicit dispatch, feedback and subject requests. |
| System & Security | Bring the alternative's read-only role catalogue into a direct, bilingual destination. Use the same operational_roles.manage capability as Django. Keep health, audit, configuration, export and grant mutations separate. |
| Shell | Adopt mobile primary destinations, subject lookup and arrow-key navigation from the alternative. Reuse the native command dialog and its focus containment. Subject search is debounced, capped at eight displayed matches, abortable and gated by content.view. Retain confirmed sign-out. |
| Loading & performance | Adopt the alternative's recoverable lazy import mechanism for section chunks. The mobile upload and select controls now reserve at least 44 CSS pixels. |

## File comparison

Each row identifies a path that differed between the input commits. An adapted feature can live under a different path in the result. The evidence above explains the selection across each surface.

| Path | Decision |
| --- | --- |
| `backend/apps/admin_control/intelligence.py` | Adapt sheet-level quality checks; omit global intelligence scan |
| `backend/apps/admin_control/learning_signals.py` | Retain integration-base file |
| `backend/apps/admin_control/selectors.py` | Retain integration-base file |
| `backend/apps/admin_control/tests/test_analytics_query_budget.py` | Retain integration-base file |
| `backend/apps/admin_control/tests/test_intelligence.py` | Review alternative coverage; keep integrated regression suite |
| `backend/apps/admin_control/urls.py` | Retain integration-base file |
| `backend/apps/administration/tests/test_http_acceptance.py` | Retain integration-base file |
| `backend/apps/content/page_coverage.py` | Retain integration-base file |
| `backend/apps/content/tests/test_page_coverage.py` | Retain integration-base file |
| `backend/apps/knowledge/tests/test_connected_learning.py` | Retain integration-base file |
| `docs/ADMIN_3.md` | Retain integration-base file |
| `frontend/content/public-knowledge.json` | Retain integration-base file |
| `frontend/e2e/admin-workspace.spec.js` | Extend integration-base implementation or tests |
| `frontend/e2e/admin3-rebuild.spec.js` | Review alternative coverage; keep integrated regression suite |
| `frontend/e2e/helpers/mock-admin-workspace.js` | Extend integration-base implementation or tests |
| `frontend/playwright.config.js` | Retain integration-base file |
| `frontend/src/App.jsx` | Retain integration-base file |
| `frontend/src/admin3/Admin3App.jsx` | Adapt chunk recovery in existing route controller |
| `frontend/src/admin3/components/AdminUi.jsx` | Alternative implementation reviewed; existing integrated module retained |
| `frontend/src/admin3/features/AnalyticsFeature.jsx` | Alternative implementation reviewed; existing integrated module retained |
| `frontend/src/admin3/features/AssessmentStudioFeature.jsx` | Adapt sheet-level quality checks; omit global intelligence scan |
| `frontend/src/admin3/features/AutomationCenterFeature.jsx` | Alternative implementation reviewed; existing integrated module retained |
| `frontend/src/admin3/features/CommandCenterFeature.jsx` | Alternative implementation reviewed; existing integrated module retained |
| `frontend/src/admin3/features/CommunicationFeature.jsx` | Alternative implementation reviewed; existing integrated module retained |
| `frontend/src/admin3/features/ContentStudioFeature.jsx` | Alternative implementation reviewed; existing integrated module retained |
| `frontend/src/admin3/features/FinanceFeature.jsx` | Alternative implementation reviewed; existing integrated module retained |
| `frontend/src/admin3/features/QualityIntelligenceFeature.jsx` | Adapt sheet-level quality checks; omit global intelligence scan |
| `frontend/src/admin3/features/StudentsFeature.jsx` | Alternative implementation reviewed; existing integrated module retained |
| `frontend/src/admin3/features/SystemSecurityFeature.jsx` | Adapt role catalogue to System.jsx |
| `frontend/src/admin3/features/shared.jsx` | Alternative implementation reviewed; existing integrated module retained |
| `frontend/src/admin3/layout/AdminCommandPalette.jsx` | Adapt navigation to AdminLayout.jsx |
| `frontend/src/admin3/layout/AdminShell.jsx` | Adapt navigation to AdminLayout.jsx |
| `frontend/src/admin3/lib/admin3I18n.js` | Alternative implementation reviewed; existing integrated module retained |
| `frontend/src/admin3/lib/admin3Nav.js` | Alternative implementation reviewed; existing integrated module retained |
| `frontend/src/admin3/styles/admin3.css` | Alternative implementation reviewed; existing integrated module retained |
| `frontend/src/api/adminControl.js` | Extend integration-base implementation or tests |
| `frontend/src/api/studyAssistance.js` | Retain integration-base file |
| `frontend/src/components/layout/index.jsx` | Retain integration-base file |
| `frontend/src/features/admin/AdminLayout.jsx` | Extend integration-base implementation or tests |
| `frontend/src/features/admin/Analytics.jsx` | Retain integration-base file |
| `frontend/src/features/admin/CommandCenter.jsx` | Retain integration-base file |
| `frontend/src/features/admin/Communication.jsx` | Retain integration-base file |
| `frontend/src/features/admin/Finance.jsx` | Retain integration-base file |
| `frontend/src/features/admin/Quality.jsx` | Retain integration-base file |
| `frontend/src/features/admin/Students.jsx` | Retain integration-base file |
| `frontend/src/features/admin/System.jsx` | Extend integration-base implementation or tests |
| `frontend/src/features/admin/admin.css` | Extend integration-base implementation or tests |
| `frontend/src/features/admin/content/ActiveStudySettings.jsx` | Retain integration-base file |
| `frontend/src/features/admin/content/shared.jsx` | Retain integration-base file |
| `frontend/src/features/admin/navigation.js` | Extend integration-base implementation or tests |
| `frontend/src/features/admin/shared.jsx` | Retain integration-base file |
| `frontend/src/lib/authz.js` | Extend integration-base implementation or tests |
| `frontend/src/lib/studioAreas.js` | Extend integration-base implementation or tests |
| `frontend/src/pages/AdminContentManagement.jsx` | Extend integration-base implementation or tests |
| `frontend/src/pages/OperationsAdmin.jsx` | Extend integration-base implementation or tests |
| `frontend/src/pages/admin/Admin2ActionBar.jsx` | Retain integration-base file |
| `frontend/src/pages/admin/PageCoveragePanel.jsx` | Retain integration-base file |
| `frontend/src/pages/admin/PaymentsConsole.jsx` | Retain integration-base file |
| `frontend/src/pages/admin/StudyAssistancePanel.jsx` | Retain integration-base file |
| `frontend/src/pages/admin/SubscriptionsConsole.jsx` | Retain integration-base file |
| `frontend/tests/admin-automation.test.js` | Retain integration-base file |
| `frontend/tests/admin-content-management.test.js` | Retain integration-base file |
| `frontend/tests/admin-system.test.js` | Extend integration-base implementation or tests |
| `frontend/tests/admin3.test.js` | Review alternative coverage; keep integrated regression suite |
| `frontend/tests/all-questions.test.js` | Retain integration-base file |
| `frontend/tests/auth-flow.test.js` | Retain integration-base file |
| `frontend/tests/creator-studio.test.js` | Retain integration-base file |
| `frontend/tests/questions-workflow.test.js` | Retain integration-base file |
| `frontend/tests/sheet-editions.test.js` | Retain integration-base file |
| `frontend/tests/subscription-flow.test.js` | Retain integration-base file |
