import { useSettingsLoading } from "./SettingsPanel.jsx";
import { useCallback, useEffect, useRef, useState } from "react";
import { accountsApi } from "../../api/accounts.js";
import { isApiError } from "../../api/client.js";
import { Icon } from "../../lib/icons.jsx";
import { useI18n } from "../I18nProvider.jsx";

function GoogleIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" width="19" height="19">
      <path fill="#4285F4" d="M21.6 12.23c0-.71-.06-1.4-.18-2.07H12v3.92h5.38a4.6 4.6 0 0 1-2 3.02v2.54h3.24c1.9-1.75 2.98-4.33 2.98-7.41Z" />
      <path fill="#34A853" d="M12 22c2.7 0 4.97-.9 6.62-2.36l-3.24-2.54c-.9.6-2.05.96-3.38.96-2.6 0-4.81-1.76-5.6-4.12H3.05v2.62A10 10 0 0 0 12 22Z" />
      <path fill="#FBBC05" d="M6.4 13.94A6 6 0 0 1 6.08 12c0-.67.12-1.33.32-1.94V7.44H3.05A10 10 0 0 0 2 12c0 1.64.39 3.2 1.05 4.56l3.35-2.62Z" />
      <path fill="#EA4335" d="M12 5.94c1.47 0 2.79.5 3.82 1.5l2.87-2.87A9.62 9.62 0 0 0 12 2a10 10 0 0 0-8.95 5.44l3.35 2.62c.79-2.36 3-4.12 5.6-4.12Z" />
    </svg>
  );
}

function TelegramIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" width="44" height="44">
      <circle cx="12" cy="12" r="10" fill="#229ED9" />
      <path
        fill="#FFFFFF"
        d="M16.92 7.56c.15-.63-.21-.88-.73-.69L6.57 10.6c-.65.26-.64.63-.11.79l2.46.77 5.71-3.6c.27-.16.51-.07.31.11l-4.63 4.18-.18 2.52c.26 0 .38-.12.52-.26l1.25-1.22 2.6 1.92c.48.26.82.13.94-.44l1.48-7.01Z"
      />
    </svg>
  );
}

export function ConnectedAccountsCard({
  telegramLinkOutcome = "", telegramLinkError = "", googleLinkOutcome = "", googleLinkError = "",
  onOpenDevices, onEdit, children, onMethodsLoaded, refreshKey = 0
}) {
  const { locale, t } = useI18n();
  const ar = locale === "ar";
  // Undefined only until the first response. Keep an open editor mounted on refresh.
  const [data, setData] = useState(undefined);
  const [loading, setLoading] = useState(true);
  useSettingsLoading(loading);
  const [loadFailed, setLoadFailed] = useState(false);
  const [busyAction, setBusyAction] = useState("");
  const [reauthAction, setReauthAction] = useState(null);
  const [currentPassword, setCurrentPassword] = useState("");
  const [confirmUnlink, setConfirmUnlink] = useState("");
  const [status, setStatus] = useState(null);
  const version = useRef(0);
  const inFlight = useRef(false);
  const reauthInput = useRef(null);

  const loadAccounts = useCallback(async () => {
    const current = ++version.current;
    setLoading(true); setLoadFailed(false);
    try {
      const payload = await accountsApi.getConnectedAccounts();
      if (current !== version.current) return;
      if (!payload?.email || !payload?.providers) throw new Error("Incomplete connected accounts");
      setData(payload);
      onMethodsLoaded?.(payload.email.has_password);
    } catch {
      if (current === version.current) { setData(null); setLoadFailed(true); }
    } finally {
      if (current === version.current) setLoading(false);
    }
  }, [onMethodsLoaded]);

  useEffect(() => {
    void loadAccounts();
    return () => { version.current += 1; };
  }, [loadAccounts, refreshKey]);

  useEffect(() => {
    if (reauthAction && data?.email.has_password) reauthInput.current?.focus();
  }, [reauthAction, data?.email.has_password]);

  const providerLabel = provider => provider === "google" ? "Google" : "Telegram";
  function describe(message) {
    if (!message) return "";
    const name = providerLabel(message.provider);
    if (message.type === "linked") return ar ? `تم ربط ${name}.` : `${name} connected.`;
    if (message.type === "unlinked") return ar ? `تم فصل ${name}.` : `${name} disconnected.`;
    if (message.type === "cancelled") return ar ? "تم إلغاء الربط." : "Linking cancelled.";
    if (message.type === "recent_auth_required") return t("settings.telegramRecentAuthRequired");
    if (message.type === "last_auth_method") return ar ? "أضف طريقة دخول أخرى قبل الفصل." : "Add another sign-in method before disconnecting.";
    if (message.type === "identity_already_linked") return ar ? "هذا الحساب مرتبط بحساب Lock-in آخر." : "This account is connected to another Lock-in account.";
    return ar ? `تعذر تحديث ربط ${name}. حاول مجددًا.` : `Could not update ${name}. Try again.`;
  }
  const initial = googleLinkOutcome ? { provider: "google", type: googleLinkError || googleLinkOutcome }
    : telegramLinkOutcome ? { provider: "telegram", type: telegramLinkError || telegramLinkOutcome } : null;
  const visibleStatus = status || initial;

  async function perform(provider, action, password = "") {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusyAction(`${provider}-${action}`);
    setStatus(null);
    try {
      if (action === "link") {
        const options = { preferredLanguage: locale, requestPhone: false, currentPassword: password };
        const url = provider === "telegram"
          ? await accountsApi.startTelegramLink(options)
          : await accountsApi.startConnectedAccountLink(provider, options);
        setCurrentPassword("");
        window.location.assign(url);
        return;
      }
      if (provider === "telegram") await accountsApi.unlinkTelegram({ currentPassword: password });
      else await accountsApi.unlinkConnectedAccount(provider, { currentPassword: password });
      setConfirmUnlink(""); setReauthAction(null); setCurrentPassword("");
      setStatus({ provider, type: "unlinked" });
      await loadAccounts();
    } catch (error) {
      const code = isApiError(error) ? error.code : "error";
      if (code === "recent_auth_required") setReauthAction({ provider, action });
      else setReauthAction(null);
      setStatus({ provider, type: code });
      setCurrentPassword("");
    } finally {
      inFlight.current = false;
      setBusyAction("");
    }
  }

  function methodStatus(label, tone) {
    return <span className="settings-method-status" data-tone={tone}>
      <span className="settings-method-status-dot" aria-hidden="true" />{label}
    </span>;
  }

  const row = provider => {
    const info = data?.providers?.[provider];
    const name = providerLabel(provider);
    const label = provider === "google" ? info?.email : info?.username ? `@${info.username}` : info?.display_name;
    const needsReauth = reauthAction?.provider === provider;
    const shortAction = info?.linked ? (ar ? "فصل" : "Unlink") : (ar ? "ربط" : "Link");
    return <article className="settings-provider-card settings-provider-card--social" data-provider={provider} key={provider}>
      <div className="settings-provider-title">
        <span className={`settings-provider-icon settings-provider-icon--${provider}`} aria-hidden="true">{provider === "google" ? <GoogleIcon /> : <TelegramIcon />}</span>
        <div><strong>{name}</strong>
          {methodStatus(
            info?.linked ? t("settings.connectedLinked") : info?.configured ? t("settings.connectedNotLinked") : ar ? "غير متاح" : "Unavailable",
            info?.linked ? "active" : info?.configured ? "ready" : "unavailable"
          )}
        </div>
      </div>
      {label && <small className="settings-provider-address" dir="auto">{label}</small>}
      {provider === "telegram" && info?.linked && info.phone_verified && info.phone_masked && <small dir="ltr">{info.phone_masked}</small>}
      {needsReauth && data.email.has_password ? <form className="settings-inline-reauth" aria-label={ar ? "تأكيد الهوية" : "Confirm your identity"}
        onSubmit={event => { event.preventDefault(); if (currentPassword) void perform(provider, reauthAction.action, currentPassword); }}>
        <p role="alert">{ar ? "أكّد كلمة مرورك للمتابعة." : "Confirm your password to continue."}</p>
        <label className="field"><span>{t("settings.currentPassword")}</span><input ref={reauthInput} type="password" dir="ltr" value={currentPassword} onChange={event => setCurrentPassword(event.target.value)} autoComplete="current-password" disabled={Boolean(busyAction)} required /></label>
        <div className="settings-tile-actions">
          <button type="button" className="btn btn-outline compact" disabled={Boolean(busyAction)} onClick={() => { setReauthAction(null); setCurrentPassword(""); setConfirmUnlink(""); setStatus(null); }}>{ar ? "إلغاء" : "Cancel"}</button>
          <button type="submit" className="btn btn-primary compact" disabled={Boolean(busyAction) || !currentPassword}>{t("settings.confirmAction")}</button>
        </div>
      </form> : needsReauth ? <div className="settings-provider-confirm">
        <p role="alert">{ar ? "سجّل الدخول مرة أخرى بطريقتك الحالية، ثم ارجع إلى الإعدادات لإكمال الربط أو الفصل." : "Sign in again using your existing sign-in method, then return to Settings to continue."}</p>
        <button type="button" className="btn btn-outline compact" onClick={() => { setReauthAction(null); setConfirmUnlink(""); setStatus(null); }}>{ar ? "حسنًا" : "OK"}</button>
      </div> : confirmUnlink === provider ? <div className="settings-provider-confirm">
        <small>{ar ? `فصل ${name} عن حسابك؟` : `Disconnect ${name}?`}</small>
        <div className="settings-tile-actions">
          <button type="button" className="btn btn-outline compact" disabled={Boolean(busyAction)} onClick={() => setConfirmUnlink("")}>{ar ? "إلغاء" : "Cancel"}</button>
          <button type="button" className="btn btn-danger compact" disabled={Boolean(busyAction)} onClick={() => void perform(provider, "unlink")}>{t("settings.confirmAction")}</button>
        </div>
      </div> : <button type="button" className={`btn ${info?.linked ? "btn-outline" : "btn-primary"} compact`}
        aria-label={`${shortAction} ${name}`} disabled={Boolean(busyAction) || (info?.linked ? !info.can_unlink : !info?.configured)}
        onClick={() => { setReauthAction(null); setCurrentPassword(""); if (info?.linked) setConfirmUnlink(provider); else void perform(provider, "link"); }}>
        {busyAction.startsWith(provider + "-") ? t("common.loading") : shortAction}
      </button>}
      {info?.linked && !info.can_unlink && <small>{ar ? "أضف وسيلة دخول أخرى أولًا." : "Add another sign-in method first."}</small>}
    </article>;
  };

  return <div className="ui-group-block settings-v2-block settings-connected" id="settings-connected-accounts">
    <h3 className="ui-group-title settings-security-group-title" id="settings-connected-accounts-heading" tabIndex={-1}>{t("settings.connectedAccounts")}</h3>
    {loading && <p role="status">{t("common.loading")}</p>}
    {loadFailed && <div className="settings-provider-card" role="alert"><p>{ar ? "تعذر تحميل طرق الدخول." : "Could not load sign-in methods."}</p><button type="button" className="btn btn-outline compact" onClick={() => void loadAccounts()}>{ar ? "أعد المحاولة" : "Retry"}</button></div>}
    {visibleStatus && !(reauthAction && visibleStatus.type === "recent_auth_required") && <p className="form-alert" role={["linked", "unlinked", "cancelled"].includes(visibleStatus.type) ? "status" : "alert"}>{describe(visibleStatus)}</p>}
    <div className="settings-provider-grid">
        <div className="credential-actions" data-provider="email">
          <div className="credential-identity">
            <Icon name="mail" size={21} />
            <div>
              <strong dir="ltr">{data?.email.address || t("settings.connectedEmail")}</strong>
              {data && methodStatus(data.email.has_password ? t("settings.connectedPasswordSet") : t("settings.connectedNoPassword"), data.email.has_password ? "active" : "ready")}
            </div>
          </div>
          <div className="credential-links">
            <button type="button" aria-haspopup="dialog" onClick={() => onEdit("email")}><Icon name="mail" size={24} />{t("settings.changeEmail")}</button>
            <button type="button" aria-haspopup="dialog" onClick={() => onEdit("password")}><Icon name="lock" size={24} />{data?.email.has_password === false ? (ar ? "إضافة كلمة مرور" : "Set password") : t("settings.changePassword")}</button>
          </div>
          {data !== undefined && children}
        </div>
        {data && !loadFailed && <>
        {row("google")}
        {row("telegram")}
        <article className="settings-provider-card settings-provider-card--passkeys" data-provider="passkeys">
          <div className="settings-provider-title">
            <span className="settings-provider-icon"><Icon name="fingerprint" size={23} /></span>
            <div><strong>{t("settings.connectedPasskeys")}</strong>
              {methodStatus(t("settings.connectedPasskeysCount", { count: Number(data.passkeys?.count || 0) }), Number(data.passkeys?.count || 0) > 0 ? "active" : "ready")}
            </div>
          </div>
          <button type="button" className="btn btn-outline compact" onClick={onOpenDevices}><span>{ar ? "إدارة" : "Manage"}</span><Icon name="chevron-right" className="settings-method-chevron" size={16} /></button>
        </article>
        </>}
      </div>
  </div>;
}
