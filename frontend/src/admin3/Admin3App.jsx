import { Suspense, useEffect, useMemo } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { lazyWithRecovery } from "../lib/lazyWithRecovery.js";
import { adminControlApi } from "../api/adminControl.js";
import { hasOperationalCapability } from "../lib/authz.js";
import { useAsyncData } from "../hooks/useAsyncData.js";
import { useI18n } from "../components/I18nProvider.jsx";
import { ErrorPanel, LoadingPanel, Page } from "../components/ui/index.jsx";
import { AdminShell } from "./layout/AdminShell.jsx";
import { resolveAdmin3Route, visibleAdmin3Sections } from "./lib/admin3Nav.js";
import { createAdmin3Translator } from "./lib/admin3I18n.js";
import "../pages/creator-studio.css";

// Feature-based lazy chunks so each Admin 3.0 studio loads strictly on demand.
const CommandCenterFeature = lazyWithRecovery(() => import("./features/CommandCenterFeature.jsx"));
const AutomationCenterFeature = lazyWithRecovery(() => import("./features/AutomationCenterFeature.jsx"));
const ContentStudioFeature = lazyWithRecovery(() => import("./features/ContentStudioFeature.jsx"));
const AssessmentStudioFeature = lazyWithRecovery(() => import("./features/AssessmentStudioFeature.jsx"));
const QualityIntelligenceFeature = lazyWithRecovery(() => import("./features/QualityIntelligenceFeature.jsx"));
const StudentsFeature = lazyWithRecovery(() => import("./features/StudentsFeature.jsx"));
const FinanceFeature = lazyWithRecovery(() => import("./features/FinanceFeature.jsx"));
const CommunicationFeature = lazyWithRecovery(() => import("./features/CommunicationFeature.jsx"));
const AnalyticsFeature = lazyWithRecovery(() => import("./features/AnalyticsFeature.jsx"));
const SystemSecurityFeature = lazyWithRecovery(() => import("./features/SystemSecurityFeature.jsx"));

export default function Admin3App({ user, operationsSession, theme = "day", onThemeChange }) {
  const location = useLocation();
  const navigate = useNavigate();
  const { locale } = useI18n();
  const tr = useMemo(() => createAdmin3Translator(locale), [locale]);

  const requested = location.pathname.split("/").filter(Boolean).at(-1) || "overview";
  const visibleSections = useMemo(() => visibleAdmin3Sections(operationsSession), [operationsSession]);
  const resolved = useMemo(() => resolveAdmin3Route(requested, operationsSession), [requested, operationsSession]);

  const canOverview = hasOperationalCapability(operationsSession, "overview.view");
  const queuesState = useAsyncData(
    () => (canOverview ? adminControlApi.overview().catch(() => null) : Promise.resolve(null)),
    [canOverview]
  );

  const badgeCounts = useMemo(() => {
    const q = queuesState.data?.queues || {};
    return {
      finance: Number(q.pending_payment_reviews || 0) + Number(q.failed_payments || 0),
      communication: Number(q.moderation || 0) + Number(q.failed_notifications || 0)
    };
  }, [queuesState.data]);

  useEffect(() => {
    if (visibleSections.length && requested !== resolved.requestedArea) {
      navigate(`/operations/admin/${resolved.requestedArea}`, { replace: true });
    }
  }, [navigate, requested, resolved.requestedArea, visibleSections.length]);

  const initialQuery = new URLSearchParams(location.search).get("q") || "";
  const activeKey = resolved.section.key;

  let featureNode = (
    <ErrorPanel message="This Lock-in Admin 3.0 section is not available for the current server permission." />
  );
  if (visibleSections.some((item) => item.key === activeKey)) {
    if (activeKey === "overview") featureNode = <CommandCenterFeature operationsSession={operationsSession} />;
    else if (activeKey === "automation") featureNode = <AutomationCenterFeature operationsSession={operationsSession} />;
    else if (activeKey === "content") featureNode = <ContentStudioFeature operationsSession={operationsSession} />;
    else if (activeKey === "questions") featureNode = <AssessmentStudioFeature operationsSession={operationsSession} />;
    else if (activeKey === "intelligence") featureNode = <QualityIntelligenceFeature />;
    else if (activeKey === "users") featureNode = <StudentsFeature operationsSession={operationsSession} initialQuery={initialQuery} />;
    else if (activeKey === "finance") featureNode = <FinanceFeature operationsSession={operationsSession} initialTab={resolved.subTab || "payments"} />;
    else if (activeKey === "communication") featureNode = <CommunicationFeature operationsSession={operationsSession} initialTab={resolved.subTab || "campaigns"} />;
    else if (activeKey === "analytics") featureNode = <AnalyticsFeature />;
    else if (activeKey === "system") featureNode = <SystemSecurityFeature operationsSession={operationsSession} initialTab={resolved.subTab || "health"} />;
  }

  // Keep the page's single accessible <h1> inside .studio-header so screen
  // readers, keyboard users, and visual layout stay consistent across routes.
  const headingText = tr(resolved.section.labelKey);

  return (
    <Page title="Lock-in Admin 3.0" showHeading={false} headingHandled>
      <AdminShell
        user={user}
        operationsSession={operationsSession}
        theme={theme}
        onThemeChange={onThemeChange}
        activeSection={resolved.section}
        badgeCounts={badgeCounts}
      >
        <div className="creator-studio-frame">
          <div className="creator-studio">
            <header className="studio-header">
              <h1>{headingText}</h1>
              <p>{tr(resolved.section.descKey)}</p>
            </header>
            <div className="creator-studio-content">
              <Suspense fallback={<LoadingPanel variant="admin-overview" />}>
                {featureNode}
              </Suspense>
            </div>
          </div>
        </div>
      </AdminShell>
    </Page>
  );
}
