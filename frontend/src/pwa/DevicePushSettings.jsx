import { useSettingsLoading } from "../components/settings/SettingsPanel.jsx";
import { useEffect, useRef, useState } from "react";
import { Switch } from "../components/ui/index.jsx";
import { Icon } from "../lib/icons.jsx";
import { useI18n } from "../components/I18nProvider.jsx";
import { pushState, pushSupport, enableDevicePush, disableDevicePush } from "./devicePush.js";

export default function DevicePushSettings({ userId }) {
  const { t } = useI18n();
  const [state, setState] = useState({ loading: true, enabled: false, config: null });
  useSettingsLoading(state.loading);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const live = useRef("");
  useEffect(() => {
    live.current = String(userId);
    let active = true;
    pushState(userId).then((next) => { if (active) setState({ loading: false, ...next }); })
      .catch(() => { if (active) { setState((next) => ({ ...next, loading: false })); setError(t("push.loadFailed")); } });
    return () => { active = false; live.current = ""; };
  }, [userId, t]);
  const support = pushSupport();
  const reason = support !== "supported" ? support : !state.config?.enabled ? "unconfigured" : "ready";
  const assertCurrent = () => { if (live.current !== String(userId)) throw new Error("push.accountChanged"); };
  async function toggle() {
    setBusy(true); setError("");
    try {
      if (state.enabled) await disableDevicePush(userId);
      else await enableDevicePush(userId, state.config.public_key, assertCurrent);
      assertCurrent();
      setState((next) => ({ ...next, enabled: !next.enabled }));
    } catch (failure) {
      if (live.current) setError(t(failure.message?.startsWith("push.") ? failure.message : "push.saveFailed"));
      if (state.enabled) setState((next) => ({ ...next, enabled: false }));
    } finally { if (live.current) setBusy(false); }
  }
  return <div className="ui-group-block settings-v2-block" id="settings-device-push">
    <h3 className="ui-group-title" id="settings-device-push-heading" tabIndex={-1}>{t("push.title")}</h3>
    <div className="ui-group">
      <div className="ui-row">
        <span className="ui-row-icon"><Icon name="bell" size={18} /></span>
        <span className="ui-row-body"><strong>{t(state.enabled ? "push.enabled" : "push.disabled")}</strong>{reason !== "ready" && <small>{t(`push.${reason}`)}</small>}</span>
        <Switch label={t("push.title")} checked={state.enabled} busy={busy} disabled={busy || state.loading || (!state.enabled && reason !== "ready")} onCheckedChange={() => void toggle()} />
      </div>
    </div>
    {error && <p className="ui-group-footer" role="alert">{error}</p>}
  </div>;
}
