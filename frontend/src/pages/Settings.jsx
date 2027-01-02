import "../styles/route-settings.css";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { accountsApi, isTrustedOAuthAuthorizationUrl } from "../api/accounts.js";
import { ApiError, clearCsrfToken, request, setSessionMarker } from "../api/client.js";
import { clearMobileTokens, saveDemoRestoreToken } from "../platform/mobile/authStorage.js";
import { storeApi } from "../api/store.js";
import { clearStoreThemeOverrides, writeAccountThemeCache } from "../lib/themes/storeThemeState.js";
import { FREE_APPEARANCE_MODE } from "../lib/themes/freeAppearanceMode.js";
import { motivationApi } from "../api/motivation.js";
import { Icon } from "../lib/icons.jsx";
import { lazyWithRecovery } from "../lib/lazyWithRecovery.js";
import { useSubscriptionSession } from "../lib/SubscriptionSessionContext.jsx";
import { appIconOptions, themeOptions } from "../lib/constants.js";
import { assetPath, normalizeThemeSettings } from "../lib/utils.js";
import { useAsyncData } from "../hooks/useAsyncData.js";
import SettingsPanel, { useSettingsLoading } from "../components/settings/SettingsPanel.jsx";
import { AccountFieldErrors, AccountFormAlert, fieldErrorAttributes } from "../components/account/AccountFormErrors.jsx";
import { normalizeAuthError } from "../lib/authValidation.js";
import { hasProductRole } from "../lib/authz.js";
import { useI18n } from "../components/I18nProvider.jsx";
import EmailChangeSettings from "../components/settings/EmailChangeSettings.jsx";
import CredentialDialog from "../components/settings/CredentialDialog.jsx";
import SettingsAction from "../components/settings/SettingsAction.jsx";
import { SETTINGS_SECTIONS, resolveSettingsSection, searchSettingsTargets } from "../lib/settingsNavigation.js";
import { UserAvatar } from "../components/shared/UserAvatar.jsx";
import { Page, ErrorPanel, RadioGroup, RadioOption, Switch } from "../components/ui/index.jsx";
import { canAddSubjects } from "../components/learning/AddedSubjectsSettings.jsx";
import { BUILD_INFO } from "../pwa/buildInfo.js";
import { UPDATE_STATUS } from "../pwa/updateManager.js";
import { usePwaUpdates } from "../pwa/usePwaUpdates.js";

const CompanionCard = lazyWithRecovery(() => import("../components/profile/CompanionCard.jsx").then((m) => ({ default: m.CompanionCard })));
const AppearanceThemesSection = lazyWithRecovery(() => import("../components/settings/AppearanceThemesSection.jsx"));
const FreeAppearanceThemes = lazyWithRecovery(() => import("../components/settings/FreeAppearanceThemes.jsx"));
const LearnFromOthersSettings = lazyWithRecovery(() => import("../components/settings/LearnFromOthersSettings.jsx"));
const ConnectedAccountsCard = lazyWithRecovery(() => import("../components/settings/ConnectedAccountsCard.jsx").then((m) => ({ default: m.ConnectedAccountsCard })));
const AccountDataExport = lazyWithRecovery(() => import("../components/settings/AccountDataExport.jsx"));
const playBuild = import.meta.env.VITE_PAYMENT_DISTRIBUTION_MODE === "consumption_only";
const PaymentHistory = lazyWithRecovery(() => import("../components/settings/PaymentHistory.jsx"));
const LinkDeviceCard = lazyWithRecovery(() => import("../components/account/LinkDeviceCard.jsx").then((m) => ({ default: m.LinkDeviceCard })));
const PasskeyManager = lazyWithRecovery(() => import("../components/account/PasskeyManager.jsx").then((m) => ({ default: m.PasskeyManager })));
const SessionList = lazyWithRecovery(() => import("../components/account/SessionList.jsx").then((m) => ({ default: m.SessionList })));
const SubscriptionStatus = lazyWithRecovery(() => import("../components/subscription/SubscriptionStatus.jsx").then((m) => ({ default: m.SubscriptionStatus })));
const OfflineSettings = lazyWithRecovery(() => import("../offline/OfflineSettings.jsx"));
const StudyReminderSettings = lazyWithRecovery(() => import("../pwa/StudyReminderSettings.jsx"));
const DevicePushSettings = lazyWithRecovery(() => import("../pwa/DevicePushSettings.jsx"));
const AppUpdateSettings = lazyWithRecovery(() => import("../pwa/AppUpdateSettings.jsx"));
const FeedbackSettings = lazyWithRecovery(() => import("./Feedback.jsx"));
const AddedSubjectsSettings = lazyWithRecovery(() => import("../components/learning/AddedSubjectsSettings.jsx"));
const PublicKnowledgeSettings = lazyWithRecovery(() => import("./PublicKnowledgeSettings.jsx"));

/**
 * Settings is organised the way a native settings app is: a short list of
 * sections, each a page of grouped rows. On phones and tablets the list is its
 * own screen and a section opens over it with a way back; on wide screens the
 * list stays beside the open section.
 *
 * Earlier links name the six sections the page used to have. They still work:
 * each one opens the section that now holds it and scrolls to its group.
 */
const SECTIONS = SETTINGS_SECTIONS;
const DEFAULT_WIDE_SECTION = "account";

export default function Settings({
  user,
  onUserUpdate,
  settings,
  activeTheme,
  activeStoreTheme = null,
  onActiveThemeApplied,
  onSettingsChange,
  onLogout,
  onSignedOut
}) {
  const { t, locale } = useI18n();
  const isAdmin = hasProductRole(user, "administrator");
  const location = useLocation();
  const navigate = useNavigate();
  const savingRef = useRef(false);
  const listScrollRef = useRef(null);
  const previousViewRef = useRef(null);
  const [query, setQuery] = useState("");
  const [saving, setSaving] = useState("");
  const [error, setError] = useState("");
  const [sessionsRefreshKey, setSessionsRefreshKey] = useState(0);
  const [connectedRefreshKey, setConnectedRefreshKey] = useState(0);
  const [methodState, setMethodState] = useState(null);
  const onMethodsLoaded = useCallback(hasPassword => setMethodState({ userId: user?.id, hasPassword: hasPassword !== false }), [user?.id]);
  const hasPassword = methodState?.userId !== user?.id || methodState?.hasPassword !== false;

  const { status: updateStatus } = usePwaUpdates();
  const searchParameters = new URLSearchParams(location.search);
  const requestedSection = searchParameters.get("section") || "";
  const deletionToken = searchParameters.get("token") || "";
  const focusedAction = searchParameters.get("focus") || "";
  const resolved = resolveSettingsSection(requestedSection, deletionToken, searchParameters.get("focus"));
  // With no section named, a phone shows the list; a wide screen shows the
  // list beside the default section. CSS decides which of the two is visible.
  const activeSection = resolved.section || DEFAULT_WIDE_SECTION;
  const view = resolved.section ? "detail" : "root";

  // Compact settings share one route but have separate list/detail scroll.
  // Restore the list before paint, including native browser Back.
  useLayoutEffect(() => {
    const previousView = previousViewRef.current;
    previousViewRef.current = view;
    if (!window.matchMedia("(max-width: 1099px)").matches || previousView === view) return;
    const main = document.getElementById("main-content");
    if (view === "root" && previousView === "detail" && listScrollRef.current) {
      const { mainTop, windowTop } = listScrollRef.current;
      main?.scrollTo({ top: mainTop, behavior: "instant" });
      window.scrollTo({ top: windowTop, behavior: "instant" });
    } else if (view === "detail") {
      main?.scrollTo({ top: 0, behavior: "instant" });
      window.scrollTo({ top: 0, behavior: "instant" });
    }
  }, [view]);

  const handleDeletionConfirmation = useCallback(() => {
    const search = new URLSearchParams(location.search);
    search.delete("token");
    search.set("section", "privacy");
    navigate(
      { pathname: "/settings", search: `?${search.toString()}` },
      { replace: true }
    );
  }, [location.search, navigate]);

  function openSection(section, focus = "") {
    if (view === "root" && window.matchMedia("(max-width: 1099px)").matches) {
      listScrollRef.current = {
        mainTop: document.getElementById("main-content")?.scrollTop || 0,
        windowTop: window.scrollY
      };
    }
    const search = new URLSearchParams(location.search);
    search.delete("google_link");
    search.delete("google_link_error");
    search.delete("telegram_link");
    search.delete("telegram_link_error");
    search.set("section", section);
    if (focus) search.set("focus", focus);
    else search.delete("focus");
    navigate({ pathname: "/settings", search: `?${search.toString()}` }, { replace: view === "detail" && activeSection === section, state: { fromSettingsList: view === "root" || location.state?.fromSettingsList === true } });
  }

  function backToList() {
    if (location.state?.fromSettingsList) navigate(-1);
    else navigate({ pathname: "/settings" }, { replace: true });
  }

  async function saveSettings(nextSettings, source) {
    if (savingRef.current) return;
    const normalized = normalizeThemeSettings(nextSettings);
    const previous = normalizeThemeSettings(settings);
    onSettingsChange(normalized);
    setError("");
    if (source.startsWith("app-icon-")) return;
    savingRef.current = true;
    setSaving(source);
    try {
      const updated = await accountsApi.updateProfile({
        mascotPreference: normalized.character,
        themePreference: normalized.theme,
        dynamicTheme: normalized.autoTheme
      });
      if (source.startsWith("theme-") || source === "auto" || source === "reset-default") {
        clearStoreThemeOverrides();
        const builtinActive = { source: "builtin", code: normalized.theme, auto_theme: normalized.autoTheme };
        onActiveThemeApplied?.(builtinActive);
        if (user?.id) writeAccountThemeCache(user.id, { activeTheme: builtinActive, pendingThemeCode: null });
        if (!FREE_APPEARANCE_MODE) storeApi.applyTheme(source === "reset-default" ? "default" : normalized.theme, normalized.autoTheme).catch(() => {});
      }
      onUserUpdate(updated);
    } catch (requestError) {
      onSettingsChange(previous);
      setError(requestError.message || t("settings.themeSaveError"));
    } finally {
      savingRef.current = false;
      setSaving("");
    }
  }

  const builtinThemeName = theme => themeOptions.find(option => option.id === theme)?.label || "Night";
  const themeValue = (activeStoreTheme?.source === "store" || activeStoreTheme?.source === "appearance")
    ? activeStoreTheme.title_en
    : settings.autoTheme
      ? t("settings.autoThemeValue", { name: builtinThemeName(activeTheme) })
      : builtinThemeName(settings.theme);
  const sectionValues = {
    account: user?.username || "",
    appearance: themeValue,
    notifications: "",
    offline: "",
    suggest: "",
    updates: updateStatus === UPDATE_STATUS.AVAILABLE || updateStatus === UPDATE_STATUS.RELOAD_REQUIRED
      ? t("settings.updates.availableShort")
      : BUILD_INFO.version
  };
  const visibleSections = searchSettingsTargets(SECTIONS.filter(section => section.id !== "subjects" || canAddSubjects(user)), query, t, { isAdmin });
  const sectionTitle = t(SECTIONS.find((entry) => entry.id === activeSection)?.labelKey || "settings.pageTitle");

  return (
    <Page title={t("settings.pageTitle")} headingHandled>
      <section className="settings-v2" data-view={view} data-active-section={activeSection}>
        <h1 className="visually-hidden" dir="auto">{t("settings.pageTitle")}</h1>

        <nav className="settings-v2-nav" aria-label={t("settings.sectionsLabel")}>
          <AccountSummary user={user} />
          <div className="settings-search">
            <Icon name="search" size={18} />
            <input type="search" aria-label={t("settings.search")} placeholder={t("settings.searchPlaceholder")} value={query} onChange={event => setQuery(event.target.value)} />
            {query && <button type="button" aria-label={t("settings.searchClear")} onClick={() => setQuery("")}><Icon name="x" size={16} /></button>}
          </div>
          {query && !visibleSections.length && <p className="ui-group-footer" role="status">{t("settings.searchEmpty")}</p>}
          {["account", "preferences", "help"].map(group => visibleSections.some(section => section.group === group) && <div className="ui-group-block settings-nav-group" key={group}>
          <ul className="ui-group" aria-label={t(`settings.group.${group}`)}>
            {visibleSections.filter(section => section.group === group).map((section) => {
              const current = Boolean(resolved.section) && activeSection === section.id && (!section.focus || focusedAction === section.focus);
              return <li key={section.id + (section.focus || "")}>
                <button
                  type="button"
                  className="ui-row"
                  aria-label={section.label || t(section.labelKey)}
                  aria-controls="settings-v2-detail"
                  aria-current={current ? "location" : undefined}
                  data-current={current ? "" : undefined}
                  onClick={() => openSection(section.id, section.focus)}
                >
                  <span className={`ui-row-icon settings-v2-icon settings-v2-icon--${section.id}`}><Icon name={section.icon} size={23} absoluteStrokeWidth strokeWidth={2} /></span>
                  <span className="ui-row-body"><span>{section.label || t(section.labelKey)}</span>{section.focus && <small>{t(section.labelKey)}</small>}</span>
                  {!section.focus && sectionValues[section.id] && <span className="ui-row-value" aria-hidden="true" dir="auto">{sectionValues[section.id]}</span>}
                  <Icon className="ui-row-chevron" name="chevron-right" size={17} />
                </button>
              </li>;
            })}
          </ul>
          </div>)}
          {!query.trim() && onLogout && <button type="button" className="settings-logout" onClick={onLogout}>
            <Icon name="logout" size={21} aria-hidden="true" />
            <span>{t("common.logout")}</span>
          </button>}
          <p className="settings-version" dir="ltr">Lockin · {BUILD_INFO.version}</p>
        </nav>

        <div className="settings-v2-detail" id="settings-v2-detail">
          <header className="settings-v2-detail-head">
            <button type="button" className="settings-v2-back" onClick={backToList}>
              <Icon name="chevron-left" size={20} />
              <span>{locale === "ar" ? "رجوع" : "Back"}</span>
            </button>
            <h2 id={`settings-${activeSection}-heading`} tabIndex={-1} dir="auto">{sectionTitle}</h2>
          </header>

          {error && <ErrorPanel message={error} />}

          <SettingsPanel key={`${user?.id}:${activeSection}`} section={resolved.section} anchor={resolved.anchor} navigationKey={location.key}>
          {activeSection === "account" && <section className="settings-v2-section" id="settings-account" aria-labelledby="settings-account-heading">
            <AccountSummary user={user} />
            <UsernameCard key={user?.id} user={user} onUserUpdate={onUserUpdate} initialOpen={focusedAction === "username"} />
            <div className="ui-group">
              {["security", "devices", "billing", "privacy"].filter(id => !playBuild || id !== "billing").map(id => <button type="button" className="ui-row" key={id} onClick={() => openSection(id)}>
                <span className={`ui-row-icon settings-v2-icon settings-v2-icon--${id}`}><Icon name={SECTIONS.find(section => section.id === id).icon} size={23} absoluteStrokeWidth strokeWidth={2} /></span>
                <span className="ui-row-body"><strong>{t(SECTIONS.find(section => section.id === id).labelKey)}</strong></span>
                <Icon className="ui-row-chevron" name="chevron-right" size={17} />
              </button>)}
            </div>
          </section>}

          {activeSection === "companion" && <section className="settings-v2-section" id="settings-companion" aria-labelledby="settings-companion-heading">
            <SettingsCompanion key={user?.id} userId={user?.id} />
          </section>}

          {activeSection === "security" && <section className="settings-v2-section" id="settings-security" aria-labelledby="settings-security-heading">
            <ConnectedAccountsCard
              key={`connected-${user?.id}`}
              telegramLinkOutcome={searchParameters.get("telegram_link") || ""}
              telegramLinkError={searchParameters.get("telegram_link_error") || ""}
              googleLinkOutcome={searchParameters.get("google_link") || ""}
              googleLinkError={searchParameters.get("google_link_error") || ""}
              onOpenDevices={() => openSection("devices", "passkeys")}
              onEdit={action => openSection("security", action)}
              onMethodsLoaded={onMethodsLoaded}
              refreshKey={connectedRefreshKey}
            >
              {focusedAction === "email" && <EmailChangeSettings onClose={() => openSection("security")} email={user?.email} hasPassword={hasPassword} />}
              {focusedAction === "password" && <PasswordCard onClose={() => openSection("security")} hasPassword={hasPassword} onChanged={() => { onMethodsLoaded(true); setConnectedRefreshKey(value => value + 1); }} />}
            </ConnectedAccountsCard>
          </section>}

          {activeSection === "devices" && <section className="settings-v2-section" id="settings-devices" aria-labelledby="settings-devices-heading">
            <div className="settings-device-actions">
              <LinkDeviceCard onDeviceLinked={() => setSessionsRefreshKey((k) => k + 1)} />
              <PasskeyManager />
            </div>
            <SessionList key={user?.id} refreshKey={sessionsRefreshKey} onCurrentSessionRevoked={onSignedOut} />
          </section>}

          {!playBuild && activeSection === "billing" && <section className="settings-v2-section" id="settings-billing" aria-labelledby="settings-billing-heading">
            {import.meta.env.VITE_STAGING_FINANCIAL_PREVIEW === "true" ? <p role="status">{locale === "ar" ? "بيانات وهمية — معاينة غير قابلة للدفع" : "Mock data — payment preview only"}</p> : <AccountSubscriptionGroup />}
            <PaymentHistory key={user?.id} userId={user?.id} />
          </section>}

          {activeSection === "privacy" && <section className="settings-v2-section" id="settings-privacy" aria-labelledby="settings-privacy-heading">
            <AccountDeletionCard key={user?.id} user={user} onSignedOut={onSignedOut} initialOpen={focusedAction === "deletion"} confirmationToken={deletionToken} onConfirmationHandled={handleDeletionConfirmation} googleOutcome={searchParameters.get("google_deletion") || ""} />
            <div className="ui-group-block settings-v2-block"><h3 className="ui-group-title">{t("settings.privacyPolicies")}</h3><div className="ui-group">
              {[["/privacy", "settings.privacyPolicy"], ["/terms", "settings.termsPolicy"], ["/refunds", "settings.refundPolicy"]].map(([to, key]) => <Link className="ui-row" to={to} key={to}><span className="ui-row-body">{t(key)}</span><Icon name="chevron-right" className="ui-row-chevron" size={17} /></Link>)}
            </div></div>
          </section>}

          {activeSection === "appearance" && <section className="settings-v2-section" id="settings-appearance" aria-labelledby="settings-appearance-heading">
            <div className="ui-group-block settings-v2-block" id="settings-themes">
              <h3 className="ui-group-title" id="settings-themes-heading" tabIndex={-1}>{t("settings.themeLabel")}</h3>
              <div className="ui-group settings-v2-pad">
                <RadioGroup className={`settings-v2-choices settings-v2-choices--themes ${settings.autoTheme && activeStoreTheme?.source !== "appearance" ? "manual-disabled" : ""}`} label={t("settings.themeLabel")} value={settings.autoTheme || activeStoreTheme?.source === "appearance" ? "" : settings.theme} onChange={(next) => saveSettings({ ...settings, theme: next, autoTheme: false }, `theme-${next}`)}>
                  {themeOptions.map((option) => {
                    return (
                      <RadioOption
                        className={`settings-v2-choice settings-v2-choice--${option.id}`}
                        key={option.id}
                        value={option.id}
                        disabled={(settings.autoTheme && activeStoreTheme?.source !== "appearance") || Boolean(saving)}
                      >
                        <span className={`settings-v2-choice-art settings-theme-swatch settings-theme-swatch--${option.id}`} aria-hidden="true"><Icon name={option.id === "night" ? "moon" : "sun"} size={28} /></span>
                        <span className="settings-v2-choice-label" lang="en" dir="ltr">{option.label}</span>
                      </RadioOption>
                    );
                  })}
                </RadioGroup>
              </div>
              <div className="ui-group">
                <div className="ui-row">
                  <span className="ui-row-body"><label htmlFor="settings-auto-theme">{t("settings.autoTheme")}</label></span>
                  <Switch id="settings-auto-theme" disabled={Boolean(saving)} checked={settings.autoTheme && activeStoreTheme?.source !== "appearance"} busy={saving === "auto"} onCheckedChange={(next) => saveSettings({ ...settings, autoTheme: next }, "auto")} />
                </div>
              </div>
            </div>

            {FREE_APPEARANCE_MODE && user?.id && (
              <FreeAppearanceThemes userId={user.id} activeTheme={activeStoreTheme}
                onActiveThemeChange={onActiveThemeApplied}
                onResetDefault={() => saveSettings({ ...settings, theme: "night", autoTheme: false }, "reset-default")} />
            )}
            {!FREE_APPEARANCE_MODE && user?.id && (
              <AppearanceThemesSection
                userId={user.id}
                activeStoreTheme={activeStoreTheme}
                onActiveThemeChange={onActiveThemeApplied}
                onResetDefault={() => saveSettings({ ...settings, theme: "night", autoTheme: false }, "reset-default")}
              />
            )}

            <LanguageCard onUserUpdate={onUserUpdate} />

            <div className="ui-group-block settings-v2-block" id="settings-app-icon">
              <h3 className="ui-group-title" id="settings-app-icon-heading" tabIndex={-1}>{t("settings.appIcon")}</h3>
              <div className="ui-group settings-v2-pad">
                <RadioGroup className="app-icon-grid settings-v2-icons" label={t("settings.appIconChoices")} value={settings.appIcon} onChange={(next) => saveSettings({ ...settings, appIcon: next }, `app-icon-${next}`)}>
                  {appIconOptions.map((option) => {
                    return (
                      <RadioOption
                        className="settings-v2-icon-option"
                        disabled={Boolean(saving)}
                        key={option.id}
                        value={option.id}
                      >
                        <img src={assetPath(option.preview)} alt="" />
                        <span>{t(`settings.appIcon.${option.id}`)}</span>
                      </RadioOption>
                    );
                  })}
                </RadioGroup>
              </div>
              <p className="ui-group-footer">{t("settings.appIconPlatformNote")}</p>
            </div>
          </section>}

          {activeSection === "notifications" && <section className="settings-v2-section" id="settings-notifications" aria-labelledby="settings-notifications-heading">
            <DevicePushSettings key={`push-${user?.id}`} userId={user?.id} />
            <StudyReminderSettings key={user?.id} userId={user?.id} />
            {isAdmin && <SettingsAction id="settings-notification-preferences" title={t("settings.serverNotifications")} icon="bell" initialOpen={focusedAction === "notification-preferences"}>
              <NotificationPreferences userId={user?.id} />
            </SettingsAction>}
          </section>}

          {activeSection === "offline" && user?.id && <OfflineSettings userId={user.id} />}

          {activeSection === "personalization" && user?.id && <LearnFromOthersSettings key={user.id} userId={user.id} />}

          {activeSection === "subjects" && canAddSubjects(user) && <AddedSubjectsSettings />}

          {activeSection === "suggest" && <FeedbackSettings />}

          {activeSection === "updates" && <AppUpdateSettings user={user} />}

          {["about", "support"].includes(activeSection) && <PublicKnowledgeSettings section={activeSection} />}
          </SettingsPanel>

          {saving && <p className="save-hint settings-v2-saving" role="status">{t("settings.saving")}</p>}
        </div>
      </section>
    </Page>
  );
}

function SettingsCompanion({ userId }) {
  const xp = useAsyncData((signal) => motivationApi.xpSummary({ signal }), [userId], { cacheKey: "progress:xp" });
  useSettingsLoading(xp.loading);
  return <CompanionCard userId={userId} xp={xp.data} xpAvailable={!xp.loading && !xp.error && Boolean(xp.data)} />;
}

/** The account's own row at the top, the way a settings app opens on "you". */
function AccountSummary({ user }) {
  const { t } = useI18n();
  return <div className="ui-group settings-v2-profile">
    <Link className="ui-row" to="/profile">
      <UserAvatar user={user} className="settings-v2-avatar" loading="eager" />
      <span className="ui-row-body">
        <strong dir="auto">{user?.name || user?.full_name || user?.username || t("common.account")}</strong>
        <small dir="auto">{user?.email}</small>
      </span>
      <Icon className="ui-row-chevron" name="chevron-right" size={17} />
    </Link>
  </div>;
}

function AccountSubscriptionGroup() {
  const { t } = useI18n();
  const { subscription } = useSubscriptionSession();
  return <div className="ui-group-block settings-v2-block settings-subscription" id="settings-subscription">
    <h3 className="ui-group-title" id="settings-subscription-heading" tabIndex={-1}>{t("subscription.title")}</h3>
    <div className="ui-group">
      <Link className="ui-row" to="/subscription">
        <span className="ui-row-icon"><Icon name="coins" size={17} /></span>
        <span className="ui-row-body">
          <strong dir="auto">{subscription?.plan_title || subscription?.plan?.title || t(subscription ? "settings.currentSubscription" : "subscription.noPlan")}</strong>
          {subscription && <SubscriptionStatus subscription={subscription} compact />}
          <small>{t("settings.payment.manage")}</small>
        </span>
        <Icon className="ui-row-chevron" name="chevron-right" size={17} />
      </Link>
    </div>
  </div>;
}

function UsernameCard({ user, onUserUpdate, initialOpen }) {
  const { t } = useI18n();
  const [username, setUsername] = useState(user?.username || "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const [message, setMessage] = useState("");

  useEffect(() => setUsername(user?.username || ""), [user?.username]);

  async function submit(event) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    setMessage("");
    try {
      const updated = await accountsApi.updateProfile({ username: username.trim() });
      onUserUpdate(updated);
      setUsername(updated.username || "");
      setMessage(t("settings.usernameUpdated"));
    } catch (requestError) {
      setError(normalizeAuthError(requestError, { t, mode: "complete" }));
    } finally {
      setSaving(false);
    }
  }

  const unchanged = username.trim() === (user?.username || "");

  return (
    <SettingsAction id="settings-username" title={t("settings.changeUsername")} icon="user" value={user?.username} initialOpen={initialOpen} busy={saving} onClose={() => { setUsername(user?.username || ""); setError(null); setMessage(""); }}>
      <form className="ui-group settings-v2-form" onSubmit={submit}>
        <label className="field">
          <span>{t("auth.username")}</span>
          <input
            type="text"
            autoComplete="username"
            value={username}
            minLength={3}
            maxLength={30}
            pattern="[A-Za-z0-9][A-Za-z0-9_]{2,29}"
            required
            onChange={(event) => setUsername(event.target.value.toLowerCase())}
            {...fieldErrorAttributes(error, "username", "settings-username-error")}
          />
          <small>{t("settings.usernameHint")}</small>
          <AccountFieldErrors error={error} field="username" id="settings-username-error" />
        </label>
        <AccountFormAlert error={error} />
        <div className="settings-v2-form-actions">
          <span role="status">{message}</span>
          <button className="btn btn-primary compact" type="submit" aria-busy={saving || undefined} disabled={saving || !username.trim() || unchanged}>
            {saving ? t("settings.saving") : t("settings.saveUsername")}
          </button>
        </div>
      </form>
    </SettingsAction>
  );
}

function PasswordCard({ onClose, hasPassword = true, onChanged }) {
  const { t, locale } = useI18n();
  const [form, setForm] = useState({ currentPassword: "", password: "", passwordConfirm: "" });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const [message, setMessage] = useState("");

  async function submit(event) {
    event.preventDefault();
    if (form.password !== form.passwordConfirm) {
      setError({ message: t("settings.passwordMismatch"), fields: { new_password_confirm: [t("settings.passwordMismatch")] } });
      return;
    }
    setSaving(true);
    setError(null);
    setMessage("");
    try {
      await accountsApi.changePassword(form.currentPassword, form.password, form.passwordConfirm);
      setForm({ currentPassword: "", password: "", passwordConfirm: "" });
      setMessage(t("settings.passwordUpdated"));
      onChanged?.();
    } catch (requestError) {
      setError(requestError?.code === "recent_auth_required" ? { message: t("settings.telegramRecentAuthRequired") } : normalizeAuthError(requestError, { t, mode: "password_change" }));
    } finally {
      setSaving(false);
    }
  }

  return <CredentialDialog completed={Boolean(message)} id="settings-password" title={hasPassword ? t("settings.changePassword") : locale === "ar" ? "إضافة كلمة مرور" : "Set password"} icon="lock" busy={saving} onClose={onClose}>
    <form className="credential-form" onSubmit={submit}>
      {hasPassword && <label className="field"><span>{t("settings.currentPassword")}</span><input type="password" dir="ltr" autoComplete="current-password" value={form.currentPassword} onChange={(event) => setForm((current) => ({ ...current, currentPassword: event.target.value }))} required {...fieldErrorAttributes(error, "current_password", "settings-current-password-error")} /><AccountFieldErrors error={error} field="current_password" id="settings-current-password-error" /></label>}
      <label className="field"><span>{t("settings.newPassword")}</span><input type="password" dir="ltr" minLength={8} autoComplete="new-password" value={form.password} onChange={(event) => setForm((current) => ({ ...current, password: event.target.value }))} required {...fieldErrorAttributes(error, "new_password", "settings-new-password-error")} /><AccountFieldErrors error={error} field="new_password" id="settings-new-password-error" /></label>
      <label className="field"><span>{t("settings.confirmNewPassword")}</span><input type="password" dir="ltr" minLength={8} autoComplete="new-password" value={form.passwordConfirm} onChange={(event) => setForm((current) => ({ ...current, passwordConfirm: event.target.value }))} required {...fieldErrorAttributes(error, "new_password_confirm", "settings-confirm-password-error")} /><AccountFieldErrors error={error} field="new_password_confirm" id="settings-confirm-password-error" /></label>
      <AccountFormAlert error={error} />
      <div className="settings-v2-form-actions">
        <span role="status">{message}</span>
        <button className="btn btn-primary compact" type="submit" aria-busy={saving || undefined} disabled={saving}>{saving ? t("settings.updatingPassword") : t("settings.updatePassword")}</button>
      </div>
    </form>
  </CredentialDialog>;
}

const accountDeletionApi = {
  getDeletionStatus: () => request("/account/deletion"),
  async startGoogleDeletion(action) {
    if (action !== "request" && action !== "cancel") {
      throw new ApiError(400, null, "Invalid deletion action.", "invalid_request");
    }
    const payload = await request(`/account/deletion/google/${action}`, { method: "POST", body: {} });
    const authorizationUrl = payload && typeof payload === "object"
      ? /** @type {{authorization_url?: unknown}} */ (payload).authorization_url
      : null;
    if (typeof authorizationUrl !== "string" || !isTrustedOAuthAuthorizationUrl("google", authorizationUrl)) {
      throw new ApiError(500, payload, "The sign-in redirect was invalid.", "invalid_oauth_redirect");
    }
    return authorizationUrl;
  },
  requestDeletion: (currentPassword) =>
    request("/account/deletion", { method: "POST", body: { current_password: currentPassword } }),
  deleteDemoAccount: () =>
    request("/account/deletion", { method: "POST", body: { confirm_demo_deletion: true } }),
  confirmDeletion: (token) =>
    request("/account/deletion/confirm", { method: "POST", body: { token } }),
  cancelDeletion: (currentPassword) =>
    request("/account/deletion", { method: "DELETE", body: { current_password: currentPassword } })
};

function AccountDeletionCard({ user, onSignedOut, confirmationToken, onConfirmationHandled, googleOutcome, initialOpen }) {
  const { t, locale } = useI18n();
  const isDemo = Boolean(user?.isDemo);
  const [googleAvailable, setGoogleAvailable] = useState(false);
  const [state, setState] = useState({ loading: true, status: "not_requested", request: null });
  useSettingsLoading(state.loading);
  const [password, setPassword] = useState("");
  const [demoConfirmed, setDemoConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [message, setMessage] = useState("");
  const [open, setOpen] = useState(Boolean(confirmationToken || googleOutcome || initialOpen));
  useEffect(() => { if (initialOpen) setOpen(true); }, [initialOpen]);

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        let payload;
        if (confirmationToken) {
          payload = await accountDeletionApi.confirmDeletion(confirmationToken);
          onConfirmationHandled?.();
        } else {
          payload = await accountDeletionApi.getDeletionStatus();
        }
        if (active) {
          setState({ loading: false, ...payload });
          const status = confirmationToken ? await accountDeletionApi.getDeletionStatus() : payload;
          if (active) setGoogleAvailable(status.google_reauth_available === true);
        }
      } catch (requestError) {
        if (active) {
          setError(requestError);
          setState((current) => ({ ...current, loading: false }));
        }
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [confirmationToken, onConfirmationHandled]);

  async function submitDemoDelete() {
    if (!demoConfirmed || busy) return;
    setBusy(true);
    setError(null);
    setMessage("");
    try {
      await accountDeletionApi.deleteDemoAccount();
      await import("../offline/profile.js")
        .then(({ forgetOfflineUser }) => forgetOfflineUser(user.id, { discardPendingWork: true }))
        .catch(() => undefined);
      await clearMobileTokens();
      await saveDemoRestoreToken("");
      clearCsrfToken();
      setSessionMarker(false);
      onSignedOut?.();
    } catch (requestError) {
      setError(normalizeAuthError(requestError, { t, mode: "deletion" }));
      setBusy(false);
    }
  }

  async function submit(action) {
    if (!password || busy) return;
    setBusy(true);
    setError(null);
    setMessage("");
    try {
      const payload = action === "cancel"
        ? await accountDeletionApi.cancelDeletion(password)
        : await accountDeletionApi.requestDeletion(password);
      setState({ loading: false, ...payload });
      setPassword("");
      setMessage(action === "cancel"
        ? t("settings.deletionCancelled")
        : t("settings.deletionCheckEmail"));
    } catch (requestError) {
      setError(normalizeAuthError(requestError, { t, mode: "deletion" }));
    } finally {
      setBusy(false);
    }
  }

  async function submitGoogle(action) {
    if (busy) return;
    setBusy(true);
    setError(null);
    setMessage("");
    try {
      window.location.assign(await accountDeletionApi.startGoogleDeletion(action));
    } catch (requestError) {
      setError(normalizeAuthError(requestError, { t, mode: "deletion" }));
      setBusy(false);
    }
  }

  const isOpen = ["pending_confirmation", "confirmed", "processing"].includes(state.status);
  const statusLabel = state.status === "pending_confirmation"
    ? t("settings.deletionEmailRequired")
    : state.status === "confirmed"
      ? t("settings.deletionConfirmed")
      : state.status === "processing"
        ? t("settings.deletionProcessing")
        : state.status === "completed"
          ? t("settings.deletionCompleted")
          : t("settings.deletionNone");
  // A request in progress is always shown; otherwise the destructive form
  // waits behind one deliberate tap instead of sitting open on the page.
  const expanded = open || isOpen || Boolean(error);

  return <div className="ui-group-block settings-v2-block account-deletion-card settings-modern-deletion" id="settings-deletion">
    <h3 className="ui-group-title" id="settings-deletion-heading" tabIndex={-1}>{t("settings.dataRights")}</h3>
    <AccountDataExport />
    <div className="ui-group">
      <button type="button" className="ui-row is-danger" aria-expanded={expanded} aria-controls="settings-deletion-form" onClick={() => setOpen((value) => !value)}>
        <span className="ui-row-icon"><Icon name="trash" size={18} /></span><span className="ui-row-body"><strong>{t("settings.deleteAccount")}</strong></span>
        <span className="ui-row-value" role="status">{state.loading ? t("settings.deletionChecking") : statusLabel}</span>
        <Icon className="ui-row-chevron settings-v2-disclosure" name="chevron-down" size={17} />
      </button>
      {expanded && <div className="settings-v2-form settings-v2-form--inset" id="settings-deletion-form">
        <p className="settings-v2-note">{t("settings.deletionDescription")}</p>
        {isDemo ? (
          <>
            <p className="settings-v2-note">
              {locale === "ar"
                ? "سيتم إغلاق حسابك التجريبي فوراً وطلب حذف بياناته دون الحاجة إلى كلمة مرور."
                : "Your demo account will close immediately and its data deletion will be requested without a password."}
            </p>
            <label className="settings-v2-note" style={{ display: "flex", gap: "8px", alignItems: "center" }}>
              <input type="checkbox" checked={demoConfirmed} onChange={(event) => setDemoConfirmed(event.target.checked)} disabled={busy} data-testid="demo-delete-confirm-checkbox" />
              <span>{locale === "ar" ? "أؤكد حذف هذا الحساب التجريبي فوراً" : "I confirm deleting this demo account immediately"}</span>
            </label>
            <AccountFormAlert error={error instanceof Error ? normalizeAuthError(error, { t, mode: "deletion" }) : error} />
            <div className="settings-v2-form-actions">
              <span />
              <button className="btn btn-danger compact" type="button" aria-busy={busy || undefined} onClick={() => void submitDemoDelete()} disabled={!demoConfirmed || busy} data-testid="demo-delete-submit-button">
                {busy ? t("settings.submittingDeletion") : (locale === "ar" ? "حذف الحساب التجريبي" : "Delete Demo Account")}
              </button>
            </div>
          </>
        ) : (
          <>
            <p className="settings-v2-note">{t("settings.deletionNotice")}</p>
            {state.request?.processing_note && <p className="form-notice" role="status">{state.request.processing_note}</p>}
            {state.status === "confirmed" && !state.request?.policy_version && <p className="form-notice" role="alert">{t("settings.deletionPolicyPending")}</p>}
            <label className="field"><span>{t("settings.currentPassword")}</span><input type="password" dir="ltr" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} disabled={busy || state.loading || state.status === "processing" || state.status === "completed"} /></label>
            {/* The status load keeps its raw error (its effect must not re-run on a
                language change -- it may spend a single-use link), so it is put
                into words here. */}
            <AccountFormAlert error={error instanceof Error ? normalizeAuthError(error, { t, mode: "deletion" }) : error} />
            {message && <p className="save-hint" role="status">{message}</p>}
            {googleOutcome === "error" && <p className="form-notice" role="alert">{locale === "ar" ? "تعذر التحقق. اختر حساب Google المرتبط بحسابك وحاول مجددًا." : "Verification failed. Select the Google account linked to your account and try again."}</p>}
            {googleOutcome === "cancelled" && <p role="status">{locale === "ar" ? "تم إلغاء التحقق عبر Google." : "Google verification cancelled."}</p>}
            {googleOutcome === "success" && state.status === "pending_confirmation" && <p className="save-hint" role="status">{t("settings.deletionCheckEmail")}</p>}
            {googleOutcome === "success" && !state.loading && ["cancelled", "not_requested"].includes(state.status) && <p className="save-hint" role="status">{t("settings.deletionCancelled")}</p>}
            {googleAvailable && !state.loading && !["processing", "completed"].includes(state.status) && <button className={`btn ${isOpen ? "btn-outline" : "btn-danger"} compact`} type="button" disabled={busy} onClick={() => void submitGoogle(isOpen ? "cancel" : "request")}>{locale === "ar" ? (isOpen ? "إلغاء طلب الحذف عبر Google" : "طلب الحذف عبر Google") : (isOpen ? "Cancel deletion with Google" : "Request deletion with Google")}</button>}
            <div className="settings-v2-form-actions">
              <span />
              {isOpen ? <button className="btn btn-outline compact" type="button" onClick={() => void submit("cancel")} disabled={!password || busy}>{t("settings.cancelDeletion")}</button> : <button className="btn btn-danger compact" type="button" aria-busy={busy || undefined} onClick={() => void submit("request")} disabled={!password || busy || state.loading || state.status === "completed"}>{busy ? t("settings.submittingDeletion") : t("settings.requestDeletion")}</button>}
            </div>
          </>
        )}
      </div>}
    </div>
  </div>;
}

/**
 * The interface language lived only on the sign-in screen and inside a tab on
 * the profile, so a reader who had already signed in had nowhere obvious to
 * change it. It belongs beside the other appearance settings.
 */
function LanguageCard({ onUserUpdate }) {
  const { t, locale } = useI18n();
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState(null);

  async function change(next) {
    if (next === locale || saving) return;
    setSaving(true);
    setError(null);
    setMessage("");
    try {
      const updated = await accountsApi.updateProfile({ preferredLanguage: next });
      onUserUpdate?.(updated);
      setMessage(t("settings.languageSaved"));
    } catch (requestError) {
      setError(normalizeAuthError(requestError, { t }));
    } finally {
      setSaving(false);
    }
  }

  return <div className="ui-group-block settings-v2-block" id="settings-language">
    <h3 className="ui-group-title">{t("settings.language")}</h3>
    <div className="ui-group">
      <div className="ui-row">
        <span className="ui-row-icon"><Icon name="globe" size={17} /></span>
        <span className="ui-row-body"><label htmlFor="settings-language-select">{t("settings.interfaceLanguage")}</label></span>
        <select id="settings-language-select" className="ui-row-input settings-v2-select" value={locale} disabled={saving} onChange={(event) => { void change(event.target.value); }} {...fieldErrorAttributes(error, "preferred_language", "settings-language-error")}>
          <option value="en">English</option>
          <option value="ar">العربية</option>
        </select>
      </div>
    </div>
    <AccountFieldErrors error={error} field="preferred_language" id="settings-language-error" />
    <AccountFormAlert error={error} />
    {message && <p className="ui-group-footer" role="status">{message}</p>}
  </div>;
}

function NotificationPreferences({ userId }) {
  const { t } = useI18n();
  const preferenceData = useAsyncData(signal => motivationApi.notificationPreferences({ signal }), [userId], { cacheKey: "settings:notifications", freshMs: 0 });
  const [preferences, setPreferences] = useState([]);
  const [saving, setSaving] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    if (preferenceData.data) setPreferences(preferenceData.data);
  }, [preferenceData.data]);

  async function togglePreference(index) {
    const selected = preferences[index];
    if (!selected || selected.required || !selected.available || saving) return;
    const next = preferences.map((item, itemIndex) => itemIndex === index ? { ...item, enabled: !item.enabled } : item);
    setSaving(`${selected.category}-${selected.channel}`);
    setError("");
    try {
      const updated = await motivationApi.updateNotificationPreferences(next);
      setPreferences(updated);
    } catch (requestError) {
      setError(requestError.message || t("settings.notificationSaveError"));
    } finally {
      setSaving("");
    }
  }

  return (
    <div className="ui-group-block settings-v2-block">
      <h3 className="ui-group-title">{t("settings.serverNotifications")}</h3>
      {preferenceData.loading && <p className="ui-group-footer">{t("settings.loadingNotifications")}</p>}
      {preferenceData.error && <ErrorPanel message={preferenceData.errorDetails || preferenceData.error} onRetry={preferenceData.reload} />}
      {error && <ErrorPanel message={error} onRetry={preferenceData.reload} />}
      {!preferenceData.loading && !preferenceData.error && <div className="ui-group">
        {!preferences.length && <p className="ui-row">{t("settings.noNotificationCategories")}</p>}
        {[...new Set(preferences.map(preference => preference.category))].map(category => <div className="settings-notification-category" key={category}>
          <h4 className="settings-notification-category-title">{t(`notifications.category.${category}`)}</h4>
        {preferences.filter(preference => preference.category === category).map((preference) => {
          const index = preferences.indexOf(preference);
          const unavailable = !preference.available;
          const locked = preference.required;
          const key = `${preference.category}-${preference.channel}`;
          const label = t("settings.notificationToggleLabel", { category: t(`notifications.category.${preference.category}`), channel: t(`notifications.channel.${preference.channel}`) });
          return (
            <div className="ui-row" key={key}>
              <span className="ui-row-body"><label htmlFor={`notification-${key}`} dir="auto">{t(`notifications.channel.${preference.channel}`)}</label><small>{t(locked ? "settings.alwaysOn" : unavailable ? "settings.channelUnavailable" : preference.enabled ? "settings.enabled" : "settings.disabled")}</small></span>
              <Switch id={`notification-${key}`} label={label} checked={preference.enabled} busy={saving === key} onCheckedChange={() => { void togglePreference(index); }} disabled={locked || unavailable || Boolean(saving)} />
            </div>
          );
        })}
        </div>)}
      </div>}
      <p className="ui-group-footer">{t("settings.serverNotificationsHint")}</p>
    </div>
  );
}
