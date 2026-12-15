import "../styles/route-admin.css";
import { Suspense, useMemo } from "react";
import { lazyWithRecovery } from "../lib/lazyWithRecovery.js";
import { Navigate, useLocation } from "react-router-dom";
import { hasOperationalCapability } from "../lib/authz.js";
import { canOpenStudioArea, STUDIO_AREAS } from "../lib/studioAreas.js";
import { ErrorPanel, LoadingPanel } from "../components/ui/index.jsx";
import AdminLayout from "../features/admin/AdminLayout.jsx";
import "./creator-studio.css";

const Overview = lazyWithRecovery(() => import("../features/admin/CommandCenter.jsx").then(module => ({ default: module.Overview })));
const Analytics = lazyWithRecovery(() => import("../features/admin/Analytics.jsx").then(module => ({ default: module.Analytics })));
const Users = lazyWithRecovery(() => import("../features/admin/Students.jsx").then(module => ({ default: module.Users })));
const Notifications = lazyWithRecovery(() => import("../features/admin/Communication.jsx").then(module => ({ default: module.Notifications })));
const ReportsCenter = lazyWithRecovery(() => import("../features/admin/Communication.jsx").then(module => ({ default: module.ReportsCenter })));
const AuditLog = lazyWithRecovery(() => import("../features/admin/System.jsx").then(module => ({ default: module.AuditLog })));
const SettingsArea = lazyWithRecovery(() => import("../features/admin/System.jsx").then(module => ({ default: module.SettingsArea })));
const SystemStatus = lazyWithRecovery(() => import("../features/admin/System.jsx").then(module => ({ default: module.SystemStatus })));
const Roles = lazyWithRecovery(() => import("../features/admin/System.jsx").then(module => ({ default: module.Roles })));
const Exports = lazyWithRecovery(() => import("../features/admin/System.jsx").then(module => ({ default: module.Exports })));
const Plans = lazyWithRecovery(() => import("../features/admin/Finance.jsx").then(module => ({ default: module.Plans })));
const AdminContentManagement = lazyWithRecovery(() => import("./AdminContentManagement.jsx"));
const AdminAutomationHub = lazyWithRecovery(() => import("./admin/AdminAutomationHub.jsx"));
const WalletAdminPilot = lazyWithRecovery(() => import("./admin/WalletAdminPilot.jsx"));
const PaymentsConsole = lazyWithRecovery(() => import("./admin/PaymentsConsole.jsx"));
const SubscriptionsConsole = lazyWithRecovery(() => import("./admin/SubscriptionsConsole.jsx"));
const LockinCodesConsole = lazyWithRecovery(() => import("./admin/LockinCodesConsole.jsx"));
const LofiScenesPanel = lazyWithRecovery(() => import("./admin/LofiScenesPanel.jsx"));
const FeedbackInbox = lazyWithRecovery(() => import("./admin/FeedbackInbox.jsx"));
const SubjectRequestsInbox = lazyWithRecovery(() => import("./admin/SubjectRequestsInbox.jsx"));
const PublicSiteEditor = lazyWithRecovery(() => import("./admin/PublicSiteEditor.jsx"));
const Quality = lazyWithRecovery(() => import("../features/admin/Quality.jsx"));
const StudyPlanAdmin = lazyWithRecovery(() => import("../features/admin/StudyPlanAdmin.jsx"));
const KnowledgeGraphAdmin = lazyWithRecovery(() => import("../features/admin/KnowledgeGraphAdmin.jsx"));
const ContentQualityAdmin = lazyWithRecovery(() => import("../features/admin/ContentQualityAdmin.jsx"));
const FreeAccessManagement = lazyWithRecovery(() => import("../features/admin/FreeAccessManagement.jsx"));
const DecisionEngineAdmin = lazyWithRecovery(() => import("../features/admin/DecisionEngineAdmin.jsx"));
const AIManagementAdmin = lazyWithRecovery(() => import("../features/admin/AIManagementAdmin.jsx"));

export default function OperationsAdmin({ operationsSession, theme, onThemeChange, onLogout }) {
  const location = useLocation();
  const active = location.pathname.split("/").filter(Boolean).at(-1);
  const allowed = useMemo(() => STUDIO_AREAS.filter(([key, , capability]) =>
    canOpenStudioArea(operationsSession, key, capability)), [operationsSession]);
  if (!allowed.length) return <ErrorPanel message="No administrative access" />;
  if (!allowed.some(([key]) => key === active)) return <Navigate to={`/operations/admin/${allowed[0][0]}${location.search}`} replace />;
  const initialQuery = new URLSearchParams(location.search).get("q") || "";
  const screens = {
    overview: <Overview operationsSession={operationsSession} />,
    analytics: <Analytics />,
    users: <Users operationsSession={operationsSession} initialQuery={initialQuery} />,
    "public-site": <PublicSiteEditor />,
    content: <><AdminContentManagement operationsSession={operationsSession} initialArea="sheets" /><LofiScenesPanel canManage={hasOperationalCapability(operationsSession, "content.manage")} /></>,
    automation: <AdminAutomationHub operationsSession={operationsSession} />,
    questions: <AdminContentManagement key="questions" operationsSession={operationsSession} initialArea="questions" />,
    written: <AdminContentManagement key="written" operationsSession={operationsSession} initialArea="written" />,
    "study-plan": <StudyPlanAdmin operationsSession={operationsSession} />,
    "knowledge-graph": <KnowledgeGraphAdmin canManage={hasOperationalCapability(operationsSession, "content.manage")} />,
    "content-quality": <ContentQualityAdmin canManage={hasOperationalCapability(operationsSession, "content.manage")} />,
    "wallet-finance": <WalletAdminPilot />,
    "decision-engine": <DecisionEngineAdmin canManage={hasOperationalCapability(operationsSession, "content.manage")} />,
    "ai-management": <AIManagementAdmin canManage={hasOperationalCapability(operationsSession, "content.manage")} />,
    purchases: <PaymentsConsole canViewAnalytics={hasOperationalCapability(operationsSession, "analytics.view")} key={initialQuery} initialQuery={initialQuery} canManage={hasOperationalCapability(operationsSession, "payments.manage")} />,
    subscriptions: <><SubscriptionsConsole canViewAnalytics={hasOperationalCapability(operationsSession, "analytics.view")} key={initialQuery} initialQuery={initialQuery} canManage={hasOperationalCapability(operationsSession, "subscriptions.manage")} /><Plans operationsSession={operationsSession} /></>,
    codes: <LockinCodesConsole canManage={hasOperationalCapability(operationsSession, "subscriptions.manage")} />,
    "free-access": <FreeAccessManagement canManage={hasOperationalCapability(operationsSession, "subscriptions.manage")} canViewAnalytics={hasOperationalCapability(operationsSession, "analytics.view")} />,
    notifications: <Notifications operationsSession={operationsSession} />,
    feedback: <><SubjectRequestsInbox canManage={hasOperationalCapability(operationsSession, "moderation.manage")} /><FeedbackInbox canManage={hasOperationalCapability(operationsSession, "moderation.manage")} /></>,
    reports: <ReportsCenter operationsSession={operationsSession} />,
    audit: <AuditLog />,
    settings: <SettingsArea operationsSession={operationsSession} />,
    system: <SystemStatus />,
    roles: <Roles />,
    exports: <Exports />,
    quality: <Quality canViewAnalytics={hasOperationalCapability(operationsSession, "analytics.view")} />
  };
  return <AdminLayout active={active} allowed={allowed} theme={theme} onThemeChange={onThemeChange} onLogout={onLogout}>
    <Suspense fallback={<LoadingPanel variant="admin-list" />}>{screens[active]}</Suspense>
  </AdminLayout>;
}
