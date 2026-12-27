import { useCallback, useEffect, useState } from "react";
import { accountsApi } from "../../api/accounts.js";
import { isApiError } from "../../api/client.js";
import { useI18n } from "../I18nProvider.jsx";

function formatLinkDate(iso, locale) {
  if (!iso) return "";
  try {
    return new Intl.DateTimeFormat(locale === "ar" ? "ar-LY" : "en-US", {
      year: "numeric",
      month: "short",
      day: "numeric"
    }).format(new Date(iso));
  } catch {
    return "";
  }
}

export function ConnectedAccountsCard({
  telegramLinkOutcome = "",
  telegramLinkError = "",
  onOpenDevices = null
}) {
  const { locale, t } = useI18n();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState("");
  const [requestPhone, setRequestPhone] = useState(false);
  const [reauthAction, setReauthAction] = useState("");
  const [currentPassword, setCurrentPassword] = useState("");
  const [confirmUnlink, setConfirmUnlink] = useState(false);
  const [statusMessage, setStatusMessage] = useState(() => {
    if (telegramLinkOutcome === "linked") {
      return { kind: "success", text: t("settings.telegramLinkSuccess") };
    }
    if (telegramLinkOutcome === "cancelled") {
      return { kind: "info", text: t("settings.telegramLinkCancelled") };
    }
    if (telegramLinkOutcome === "error") {
      const text = telegramLinkError === "identity_already_linked"
        ? t("settings.telegramLinkAlreadyUsed")
        : t("settings.telegramLinkError");
      return { kind: "error", text };
    }
    return null;
  });

  const loadAccounts = useCallback(async () => {
    setLoading(true);
    try {
      const payload = await accountsApi.getConnectedAccounts();
      setData(payload);
    } catch {
      setData(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAccounts();
  }, [loadAccounts]);

  async function handleStartLink(passwordOverride = "") {
    if (busyAction) return;
    setBusyAction("link");
    setStatusMessage(null);
    try {
      const authorizationUrl = await accountsApi.startTelegramLink({
        preferredLanguage: locale,
        requestPhone,
        currentPassword: passwordOverride
      });
      window.location.assign(authorizationUrl);
    } catch (error) {
      if (isApiError(error) && error.code === "recent_auth_required") {
        setReauthAction("link");
        setStatusMessage({ kind: "error", text: t("settings.telegramRecentAuthRequired") });
      } else {
        setStatusMessage({ kind: "error", text: t("settings.telegramLinkError") });
      }
      setBusyAction("");
    }
  }

  async function handleUnlink(passwordOverride = "") {
    if (busyAction) return;
    setBusyAction("unlink");
    setStatusMessage(null);
    try {
      await accountsApi.unlinkTelegram({ currentPassword: passwordOverride });
      setConfirmUnlink(false);
      setReauthAction("");
      setCurrentPassword("");
      setStatusMessage({ kind: "success", text: t("settings.telegramUnlinkSuccess") });
      await loadAccounts();
    } catch (error) {
      if (isApiError(error) && error.code === "recent_auth_required") {
        setReauthAction("unlink");
        setStatusMessage({ kind: "error", text: t("settings.telegramRecentAuthRequired") });
      } else if (isApiError(error) && error.code === "last_auth_method") {
        setStatusMessage({ kind: "error", text: t("settings.telegramLastMethodHint") });
      } else {
        setStatusMessage({ kind: "error", text: t("settings.telegramLinkError") });
      }
    } finally {
      setBusyAction("");
    }
  }

  function submitReauth(event) {
    event.preventDefault();
    if (!currentPassword.trim()) return;
    if (reauthAction === "link") {
      void handleStartLink(currentPassword);
    } else if (reauthAction === "unlink") {
      void handleUnlink(currentPassword);
    }
  }

  const email = data?.email;
  const google = data?.providers?.google;
  const telegram = data?.providers?.telegram;
  const passkeysCount = Number(data?.passkeys?.count || 0);
  const telegramIdentityLabel = telegram?.username
    ? `@${telegram.username}`
    : (telegram?.display_name || "");

  return (
    <div className="ui-group-block settings-v2-block" id="settings-connected-accounts">
      <h3 className="ui-group-title" id="settings-connected-accounts-heading">
        {t("settings.connectedAccounts")}
      </h3>
      <p className="ui-group-footer">{t("settings.connectedAccountsDesc")}</p>

      {statusMessage && (
        <p
          className={`form-alert ${statusMessage.kind === "error" ? "error" : "info"}`}
          role={statusMessage.kind === "error" ? "alert" : "status"}
          dir="auto"
        >
          {statusMessage.text}
        </p>
      )}

      <div className="ui-group">
        {/* Email & Password */}
        <div className="ui-row">
          <span className="ui-row-body">
            <strong>{t("settings.connectedEmail")}</strong>
            <small dir="ltr">{email?.address || "—"}</small>
          </span>
          <span className="ui-row-value">
            {loading
              ? "…"
              : (email?.has_password ? t("settings.connectedPasswordSet") : t("settings.connectedNoPassword"))}
          </span>
        </div>

        {/* Google */}
        <div className="ui-row">
          <span className="ui-row-body">
            <strong>{t("settings.connectedGoogle")}</strong>
            {google?.linked && (
              <small>
                {google.email ? <span dir="ltr">{google.email}</span> : null}
                {google.linked_at
                  ? `${google.email ? " · " : ""}${t("settings.connectedLinkedOn", { date: formatLinkDate(google.linked_at, locale) })}`
                  : ""}
              </small>
            )}
          </span>
          <span className="ui-row-value">
            {loading ? "…" : (google?.linked ? t("settings.connectedLinked") : t("settings.connectedNotLinked"))}
          </span>
        </div>

        {/* Telegram */}
        <div className="ui-row">
          <span className="ui-row-body">
            <strong>{t("settings.connectedTelegram")}</strong>
            {telegram?.linked ? (
              <small>
                {telegramIdentityLabel ? <span dir="ltr">{telegramIdentityLabel}</span> : null}
                {telegram.linked_at
                  ? `${telegramIdentityLabel ? " · " : ""}${t("settings.connectedLinkedOn", { date: formatLinkDate(telegram.linked_at, locale) })}`
                  : ""}
                {telegram.phone_verified && telegram.phone_masked
                  ? ` · ${telegram.phone_masked}`
                  : ""}
              </small>
            ) : (
              telegram?.configured ? (
                <label className="settings-inline-check">
                  <input
                    type="checkbox"
                    checked={requestPhone}
                    onChange={(event) => setRequestPhone(event.target.checked)}
                    disabled={Boolean(busyAction)}
                  />
                  <span>{t("settings.telegramSharePhone")}</span>
                </label>
              ) : (
                <small>{t("auth.telegramUnavailable")}</small>
              )
            )}
          </span>

          <span className="ui-row-value">
            {loading ? "…" : telegram?.linked ? (
              telegram.can_unlink ? (
                confirmUnlink ? (
                  <button
                    type="button"
                    className="btn-secondary btn-sm"
                    disabled={Boolean(busyAction)}
                    onClick={() => void handleUnlink()}
                  >
                    {busyAction === "unlink" ? t("settings.telegramUnlinking") : t("settings.confirmAction")}
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn-secondary btn-sm"
                    disabled={Boolean(busyAction)}
                    onClick={() => setConfirmUnlink(true)}
                  >
                    {t("settings.telegramUnlinkAction")}
                  </button>
                )
              ) : (
                <span>{t("settings.connectedLinked")}</span>
              )
            ) : telegram?.configured ? (
              <button
                type="button"
                className="btn-primary btn-sm"
                disabled={Boolean(busyAction)}
                aria-busy={busyAction === "link" || undefined}
                onClick={() => void handleStartLink()}
              >
                {busyAction === "link" ? t("settings.telegramLinking") : t("settings.telegramLinkAction")}
              </button>
            ) : (
              <span>{t("settings.connectedNotLinked")}</span>
            )}
          </span>
        </div>

        {/* Passkeys */}
        <div className="ui-row">
          <span className="ui-row-body">
            <strong>{t("settings.connectedPasskeys")}</strong>
            <small>{t("settings.connectedPasskeysCount", { count: passkeysCount })}</small>
          </span>
          {onOpenDevices ? (
            <button type="button" className="btn-secondary btn-sm" onClick={onOpenDevices}>
              {t("settings.devices")}
            </button>
          ) : (
            <span className="ui-row-value">{passkeysCount}</span>
          )}
        </div>
      </div>

      {telegram?.linked && !telegram.can_unlink && (
        <p className="ui-group-footer">{t("settings.telegramLastMethodHint")}</p>
      )}

      {confirmUnlink && (
        <p className="ui-group-footer" role="status">{t("settings.telegramUnlinkConfirm")}</p>
      )}

      {reauthAction && email?.has_password && (
        <form className="settings-inline-reauth" onSubmit={submitReauth}>
          <input
            type="password"
            value={currentPassword}
            onChange={(event) => setCurrentPassword(event.target.value)}
            placeholder={t("settings.confirmPasswordPlaceholder")}
            autoComplete="current-password"
            disabled={Boolean(busyAction)}
          />
          <button type="submit" className="btn-primary btn-sm" disabled={Boolean(busyAction) || !currentPassword}>
            {t("settings.confirmAction")}
          </button>
        </form>
      )}
    </div>
  );
}
