import "./styles/polish.css";
import "./styles/refine.css";
import "./styles/v2.css";
import "./styles/apple-skeleton.css";

import { Suspense } from "react";
import { Link, Navigate, Route, Routes, useLocation } from "react-router-dom";
import { hasOperationalCapability } from "./lib/authz.js";
import { MOTION_LAB } from "./components/motion-lab/labAvailability.js";
import { MOTION_SHOWCASE } from "./lib/motionPolicy.js";
import { FullScreenState, StartupPending } from "./components/shared/StartupStates.jsx";
import { ErrorBoundary } from "./components/ErrorBoundary.jsx";
import { loadNavigationRoute } from "./lib/navigationRoute.js";
import { lazyWithRecovery } from "./lib/lazyWithRecovery.js";
import { useI18n } from "./components/I18nProvider.jsx";
import { NavigationDataProvider } from "./hooks/navigationData.js";
import { isFeatureComingSoon } from "./lib/featureAvailability.js";

import { SubscriptionSessionProvider, useSubscriptionSession } from "./lib/SubscriptionSessionContext.jsx";
import { getPaymentDistributionMode } from "./platform/mobile/paymentsModule.js";
import { FREE_APPEARANCE_MODE } from "./lib/themes/freeAppearanceMode.js";
import { NotificationInboxProvider } from "./components/notifications/NotificationInboxProvider.jsx";
import { Shell } from "./components/layout/index.jsx";
import { ProtectedRoute } from "./components/auth/ProtectedRoute.jsx";
import { NotFoundPage, RouteLoadingBoundary } from "./components/ui/index.jsx";

const MotionLab = MOTION_LAB ? lazyWithRecovery(() => import("./components/motion-lab/MotionLab.jsx")) : null;
const StarmoLivingLab = MOTION_LAB ? lazyWithRecovery(() => import("./components/starmo-lab/StarmoLivingLab.jsx")) : null;
const MotionShowcase = MOTION_SHOWCASE ? lazyWithRecovery(() => import("./components/motion/MotionShowcase.jsx")) : null;
const OfflineIndicator = lazyWithRecovery(() => import("./offline/OfflineIndicator.jsx"));
const PolicyNotice = lazyWithRecovery(() => import("./components/PolicyNotice.jsx").then((m) => ({ default: m.PolicyNotice })));
const WeeklyReadyToast = lazyWithRecovery(() => import("./components/biweekly/WeeklyReadyToast.jsx").then((m) => ({ default: m.WeeklyReadyToast })));
const WhatsNew = lazyWithRecovery(() => import("./components/WhatsNew.jsx").then((m) => ({ default: m.WhatsNew })));
const ReminderToast = lazyWithRecovery(() => import("./components/shared/ReminderToast.jsx").then((m) => ({ default: m.ReminderToast })));
const StudyTrackingFeedbackToast = lazyWithRecovery(() => import("./components/shared/StudyTrackingFeedbackToast.jsx").then((m) => ({ default: m.StudyTrackingFeedbackToast })));
const FeatureComingSoon = lazyWithRecovery(() => import("./components/FeatureComingSoon.jsx").then((m) => ({ default: m.FeatureComingSoon })));

// --- Lazy-loaded authenticated pages ---
const StudyPlanEntry = lazyWithRecovery(() => loadNavigationRoute("/study-plan"));
const ReviewSource = lazyWithRecovery(() => import("./pages/ReviewSource.jsx"));
const Dashboard = lazyWithRecovery(() => loadNavigationRoute("/"));
const loadMaterialsPage = () => loadNavigationRoute("/materials");
const Materials = lazyWithRecovery(loadMaterialsPage);
const loadMaterialsDetail = () => import("./pages/Materials.jsx");
const CatalogMaterialSheets = lazyWithRecovery(() => loadMaterialsDetail().then((m) => ({ default: m.CatalogMaterialSheets })));
const CatalogSheetStudy = lazyWithRecovery(() => loadMaterialsDetail().then((m) => ({ default: m.CatalogSheetStudy })));
const PersonalSheetsPage = lazyWithRecovery(() => loadMaterialsDetail().then((m) => ({ default: m.PersonalSheetsPage })));
const CatalogFocusWorkspace = lazyWithRecovery(() => import("./pages/CatalogFocusWorkspace.jsx"));
const WorkspaceKeepAlive = lazyWithRecovery(() => import("./workspace/catalog/WorkspaceKeepAlive.jsx").then((module) => ({ default: module.WorkspaceKeepAlive })));
const LockInMode = lazyWithRecovery(() => import("./pages/LockInEntry.jsx"));
const PaperWorkspace = lazyWithRecovery(() => loadNavigationRoute("/paper-workspace"));
const MySummariesPage = lazyWithRecovery(() => loadNavigationRoute("/materials/summaries"));
const MyGroup = lazyWithRecovery(() => loadNavigationRoute("/my-group"));
const Search = lazyWithRecovery(() => loadNavigationRoute("/search"));
const Questions = lazyWithRecovery(() => loadNavigationRoute("/questions"));
const QuestionCategory = lazyWithRecovery(() => loadNavigationRoute("/questions").then((module) => ({ default: module.QuestionCategory })));
const QuestionSubjectSheets = lazyWithRecovery(() => loadNavigationRoute("/questions").then((module) => ({ default: module.QuestionSubjectSheets })));
const QuestionSheetQuestions = lazyWithRecovery(() => loadNavigationRoute("/questions").then((module) => ({ default: module.QuestionSheetQuestions })));
const QuizDetail = lazyWithRecovery(() => import("./pages/QuizDetail.jsx"));
const Attempt = lazyWithRecovery(() => import("./pages/Attempt.jsx"));
const AssessmentResult = lazyWithRecovery(() => import("./pages/AssessmentResult.jsx"));
const Review = lazyWithRecovery(() => loadNavigationRoute("/review"));
const ReviewBank = lazyWithRecovery(() => loadNavigationRoute("/review").then((module) => ({ default: module.ReviewBank })));
const SubjectReviewSession = lazyWithRecovery(() => loadNavigationRoute("/review").then((module) => ({ default: module.SubjectReviewSession })));
const WeeklyRecall = lazyWithRecovery(() => loadNavigationRoute("/review").then((module) => ({ default: module.WeeklyRecall })));
const Bookmarks = lazyWithRecovery(() => loadNavigationRoute("/bookmarks"));
const Progress = lazyWithRecovery(() => loadNavigationRoute("/progress"));
const LearningMemory = lazyWithRecovery(() => loadNavigationRoute("/memory"));
const PersonalBundleView = lazyWithRecovery(() => import("./pages/PersonalBundleView.jsx"));
const AnalysisPage = lazyWithRecovery(() => loadNavigationRoute("/analysis").then((module) => ({ default: module.AnalysisPage })));
const BiweeklyDetail = lazyWithRecovery(() => loadNavigationRoute("/analysis").then((module) => ({ default: module.BiweeklyDetail })));
const WeeklySummaryPage = lazyWithRecovery(() => loadNavigationRoute("/analysis").then((module) => ({ default: module.WeeklySummaryPage })));
const BiweeklyTest = lazyWithRecovery(() => loadNavigationRoute("/analysis").then((module) => ({ default: module.BiweeklyTest })));
const Ranked = lazyWithRecovery(() => loadNavigationRoute("/ranked"));
const Achievements = lazyWithRecovery(() => loadNavigationRoute("/achievements"));
const Notifications = lazyWithRecovery(() => loadNavigationRoute("/notifications"));
const Store = lazyWithRecovery(() => loadNavigationRoute("/store"));
const FreeThemes = lazyWithRecovery(() => loadNavigationRoute("/themes"));
const Profile = lazyWithRecovery(() => loadNavigationRoute("/profile"));
const Settings = lazyWithRecovery(() => loadNavigationRoute("/settings"));
const OperationsAdmin = lazyWithRecovery(() => loadNavigationRoute("/operations"));
const Subscription = lazyWithRecovery(() => loadNavigationRoute("/subscription"));
const WalletPilot = lazyWithRecovery(() => loadNavigationRoute("/wallet"));
const WelcomeOnboarding = lazyWithRecovery(() => import("./pages/WelcomeOnboarding.jsx"));
const Moderation = lazyWithRecovery(() => loadNavigationRoute("/moderation"));

function FinancePreview({ children }) {
  const { locale } = useI18n();
  if (import.meta.env.VITE_STAGING_FINANCIAL_PREVIEW !== "true") return children;
  return <><section className="panel" role="status"><strong>{locale === "ar" ? "معاينة فقط — بيانات وهمية" : "Preview only — mock data"}</strong><p>{locale === "ar" ? "لا توجد معاملات مالية. لا تدخل بيانات دفع حقيقية." : "No transactions are possible. Do not enter real payment details."}</p><Link to="/wallet">{locale === "ar" ? "المحفظة" : "Wallet"}</Link>{" · "}<Link to="/subscription">{locale === "ar" ? "الاشتراكات" : "Subscriptions"}</Link></section><div ref={node => { if (node) node.inert = true; }} aria-disabled="true">{children}</div></>;
}

function EducationalAccessSummary() {
  const { locale, t } = useI18n();
  const { subscription } = useSubscriptionSession();
  return <section className="panel">
    <h2>{locale === "ar" ? "الوصول إلى الدراسة" : "Study access"}</h2>
    <p>{subscription?.plan_title || subscription?.plan?.title || t("subscription.noPlan")}</p>
    <p>{locale === "ar" ? "يمكنك استخدام المحتوى المتاح لحسابك. لا تتوفر عمليات شراء أو تعبئة داخل هذه النسخة." : "You can study content available to your account. Purchases and top-ups are not available in this version."}</p>
  </section>;
}

export default function AuthenticatedApp({
  user,
  setUser,
  verifiedNavigationId,
  operationsSession,
  operationsSessionPending,
  themeSettings,
  activeTheme,
  activeStoreTheme,
  setActiveStoreTheme,
  updateThemeSettings,
  setManualTheme,
  storeCartCount,
  setStoreCartCount,
  lockBalance,
  setLockBalance,
  inFocusWorkspace,
  inLockInMode,
  sessionNotice,
  setSessionNotice,
  requestLogout,
  clearAuthenticatedUi,
  logoutConfirmDialog,
}) {
  const { locale, t } = useI18n();
  const location = useLocation();
  const consumptionOnly = getPaymentDistributionMode() === "consumption_only";

  if (user.welcomeRequired) {
    return (
      <Suspense fallback={<StartupPending />}>
        <SubscriptionSessionProvider key={user.id} user={user}>
          <Suspense fallback={null}>
            <WelcomeOnboarding user={user} onUserUpdate={setUser} onThemeSettingsChange={updateThemeSettings} />
          </Suspense>
        </SubscriptionSessionProvider>
      </Suspense>
    );
  }

  if (StarmoLivingLab && location.pathname === "/starmo-lab") {
    return (
      <Suspense fallback={<FullScreenState message="Opening Starmo Living Lab…" />}>
        <StarmoLivingLab />
      </Suspense>
    );
  }

  if (MotionLab && location.pathname === "/motion-lab") {
    return (
      <Suspense fallback={<FullScreenState message="Opening Motion Lab…" />}>
        <MotionLab />
      </Suspense>
    );
  }

  if (MotionShowcase && location.pathname === "/motion-showcase") {
    if (operationsSessionPending) return <FullScreenState message="Checking preview access…" />;
    if (!hasOperationalCapability(operationsSession, "overview.view")) return <Navigate to="/dashboard" replace />;
    return (
      <Suspense fallback={<FullScreenState message="Opening Motion Showcase…" />}>
        <MotionShowcase />
      </Suspense>
    );
  }

  if (consumptionOnly && /^\/(admin|operations|store|wallet)(?:\/|$)/.test(location.pathname)) {
    return <Navigate to="/dashboard" replace />;
  }

  if (/^\/(admin|operations)(?:\/|$)/.test(location.pathname)) {
    return (
      <Suspense fallback={<StartupPending />}>
        <SubscriptionSessionProvider key={user.id} user={user}>
          <Suspense fallback={null}>
            <PolicyNotice user={user} onAccepted={setUser} />
          </Suspense>
          <ErrorBoundary resetKey={location.pathname}>
            <RouteLoadingBoundary>
              <Routes>
                <Route element={<ProtectedRoute user={user} operationsSession={operationsSession} operationsSessionPending={operationsSessionPending} />}>
                  <Route path="/admin/*" element={<OperationsAdmin operationsSession={operationsSession} theme={activeTheme} onThemeChange={setManualTheme} onLogout={requestLogout} />} />
                  <Route path="/operations/*" element={<OperationsAdmin operationsSession={operationsSession} theme={activeTheme} onThemeChange={setManualTheme} onLogout={requestLogout} />} />
                </Route>
              </Routes>
            </RouteLoadingBoundary>
          </ErrorBoundary>
          {logoutConfirmDialog}
        </SubscriptionSessionProvider>
      </Suspense>
    );
  }

  return (
    <Suspense fallback={<StartupPending />}>
      <SubscriptionSessionProvider key={user.id} user={user}>
        <NavigationDataProvider scope={verifiedNavigationId === user.id ? JSON.stringify([user.id, user.cohort?.id, locale]) : ""}>
          <NotificationInboxProvider key={user.id} userId={verifiedNavigationId === user.id ? user.id : ""}>
            {!["/", "/dashboard"].includes(location.pathname) && (
              <Suspense fallback={null}>
                <OfflineIndicator userId={user.id} />
              </Suspense>
            )}
            <Suspense fallback={null}>
              <WhatsNew user={user} suppressed={inFocusWorkspace} />
            </Suspense>
            <Suspense fallback={<StartupPending />}>
              <Shell user={user} operationsSession={operationsSession} theme={activeTheme} onThemeChange={setManualTheme} onLogout={requestLogout} storeCartCount={storeCartCount} lockBalance={lockBalance} storeCommerceEnabled={false}>
                {!inFocusWorkspace && (
                  <Suspense fallback={null}>
                    <PolicyNotice user={user} onAccepted={setUser} />
                  </Suspense>
                )}
                <ErrorBoundary resetKey={location.pathname}>
                  <RouteLoadingBoundary>
                    <Routes>
                      <Route element={<ProtectedRoute user={user} operationsSession={operationsSession} operationsSessionPending={operationsSessionPending} />}>
                        <Route path="/" element={<Dashboard user={user} themeSettings={themeSettings} activeTheme={activeTheme} />} />
                        <Route path="/dashboard" element={<Dashboard user={user} themeSettings={themeSettings} activeTheme={activeTheme} />} />
                        <Route path="/my-group" element={<MyGroup />} />
                        <Route path="/study-plan/*" element={<StudyPlanEntry key={`${user.id}-${user.cohort?.id || ""}`} user={user} />} />
                        <Route path="/materials" element={<Materials user={user} />} />
                        <Route path="/materials/extra/:destinationId/:documentId/workspace" element={<CatalogFocusWorkspace user={user} variant="curriculum" />} />
                        <Route path="/materials/summaries" element={<MySummariesPage />} />
                        <Route path="/materials/catalog" element={<NotFoundPage variant="material-catalog" />} />
                        <Route path="/materials/catalog/:materialSlug" element={<CatalogMaterialSheets user={user} />} />
                        <Route path="/materials/catalog/:materialSlug/sheets/:sheetSlug" element={<CatalogSheetStudy user={user} />} />
                        <Route path="/materials/catalog/:materialSlug/mine" element={<PersonalSheetsPage user={user} />} />
                        <Route element={<WorkspaceKeepAlive user={user} Workspace={CatalogFocusWorkspace} />}>
                          <Route path="/materials/catalog/:materialSlug/mine/:sheetId/workspace" element={null} />
                          <Route path="/materials/catalog/:materialSlug/sheets/:sheetSlug/summary" element={null} />
                          <Route path="/materials/catalog/:materialSlug/sheets/:sheetSlug/workspace" element={null} />
                          <Route path="/whiteboards/:boardId/workspace" element={null} />
                        </Route>
                        <Route path="/paper-workspace" element={<PaperWorkspace user={user} />} />
                        {isFeatureComingSoon("lock-in")
                          ? <Route path="/lock-in/*" element={<FeatureComingSoon featureId="lock-in" />} />
                          : <>
                            <Route path="/lock-in" element={<LockInMode user={user} />} />
                            <Route path="/lock-in/:sessionId" element={<LockInMode user={user} />} />
                          </>}
                        <Route path="/search" element={<Search />} />
                        <Route path="/questions" element={<Questions user={user} />} />
                        <Route path="/questions/categories/:categoryId" element={<QuestionCategory user={user} />} />
                        <Route path="/questions/categories/:categoryId/subjects/:subjectId" element={<QuestionSubjectSheets user={user} />} />
                        <Route path="/questions/categories/:categoryId/subjects/:subjectId/sheets/:sheetId" element={<QuestionSheetQuestions user={user} />} />
                        <Route path="/questions/quizzes/:quizId" element={<QuizDetail />} />
                        <Route path="/questions/attempts/:attemptId" element={<Attempt />} />
                        <Route path="/questions/results/:resultId" element={<AssessmentResult />} />
                        <Route path="/review" element={<Review user={user} />} />
                        <Route path="/review/source/:itemId" element={<ReviewSource />} />
                        <Route path="/review/bank" element={<ReviewBank user={user} />} />
                        <Route path="/review/daily" element={<SubjectReviewSession key="daily" user={user} daily />} />
                        <Route path="/review/bank/:subjectKey" element={<SubjectReviewSession user={user} />} />
                        <Route path="/review/weekly" element={<WeeklyRecall user={user} />} />
                        <Route path="/review/biweekly/:id" element={<BiweeklyDetail type="review" />} />
                        <Route path="/review/biweekly/:id/test" element={<BiweeklyTest />} />
                        <Route path="/community/*" element={<FeatureComingSoon featureId="community" />} />
                        <Route path="/ranked/*" element={<Ranked />} />
                        <Route path="/bookmarks" element={<Bookmarks />} />
                        <Route path="/progress" element={<Progress user={user} />} />
                        <Route path="/memory" element={<LearningMemory />} />
                        <Route path="/bundles/:bundleId" element={<PersonalBundleView />} />
                        <Route path="/weekly-summary" element={<WeeklySummaryPage />} />
                        <Route path="/analysis" element={<AnalysisPage />} />
                        <Route path="/analysis/:id" element={<BiweeklyDetail type="analysis" />} />
                        <Route path="/progression" element={<Progress user={user} />} />
                        <Route path="/achievements" element={<Achievements />} />
                        <Route path="/notifications" element={<Notifications />} />
                        {FREE_APPEARANCE_MODE && <Route path="/themes" element={<FreeThemes user={user} activeTheme={activeStoreTheme} onActiveThemeChange={setActiveStoreTheme} />} />}
                        {FREE_APPEARANCE_MODE && !consumptionOnly && <Route path="/store" element={<Navigate to="/themes" replace />} />}
                        {!FREE_APPEARANCE_MODE && <Route path="/store" element={<Store user={user} onLockBalanceChange={setLockBalance} onCartCountChange={setStoreCartCount} onActiveThemeApplied={setActiveStoreTheme} />} />}
                        <Route path="/profile" element={<Profile user={user} onUserUpdate={setUser} />} />
                        <Route path="/security" element={<Navigate to="/settings" replace />} />
                        <Route path="/subscription" element={consumptionOnly ? <EducationalAccessSummary /> : <FinancePreview><Subscription user={user} onPoliciesAccepted={setUser} /></FinancePreview>} />
                        {consumptionOnly && <Route path="/subscription/*" element={<Navigate to="/subscription" replace />} />}
                        {!consumptionOnly && import.meta.env.VITE_WALLET_PILOT === "true" && <Route path="/wallet" element={<FinancePreview><WalletPilot /></FinancePreview>} />}
                        <Route path="/settings" element={<Settings user={user} onUserUpdate={setUser} settings={themeSettings} activeTheme={activeTheme} activeStoreTheme={activeStoreTheme} onActiveThemeApplied={setActiveStoreTheme} onSettingsChange={updateThemeSettings} onLogout={requestLogout} onSignedOut={clearAuthenticatedUi} />} />
                        <Route path="/creator/*" element={<Navigate to="/operations/admin/content" replace />} />
                        <Route path="/moderation/*" element={<Moderation user={user} />} />
                      </Route>
                      <Route path="*" element={<NotFoundPage />} />
                    </Routes>
                  </RouteLoadingBoundary>
                </ErrorBoundary>
              </Shell>
            </Suspense>
            {!inLockInMode && !inFocusWorkspace && user && (
              <Suspense fallback={null}>
                <WeeklyReadyToast />
              </Suspense>
            )}
            {!inLockInMode && !inFocusWorkspace && sessionNotice && (
              <Suspense fallback={null}>
                <ReminderToast title={t("auth.sessionLabel")} icon="alert-triangle" message={sessionNotice} onDismiss={() => setSessionNotice("")} />
              </Suspense>
            )}
            {user && (
              <Suspense fallback={null}>
                <StudyTrackingFeedbackToast />
              </Suspense>
            )}
            {logoutConfirmDialog}
          </NotificationInboxProvider>
        </NavigationDataProvider>
      </SubscriptionSessionProvider>
    </Suspense>
  );
}
