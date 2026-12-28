import { useSettingsLoading } from "../settings/SettingsPanel.jsx";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPasskeyCredential, isPasskeySupported, passkeysApi } from "../../lib/webauthn.js";
import { Icon } from "../../lib/icons.jsx";
import { useI18n } from "../I18nProvider.jsx";

export function PasskeyManager() {
  const { locale } = useI18n();
  const isAr = locale === "ar";
  const supported = isPasskeySupported();
  const [passkeys, setPasskeys] = useState([]);
  const [loading, setLoading] = useState(true);
  useSettingsLoading(loading);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [confirming, setConfirming] = useState(null);
  const live = useRef(0);

  const load = useCallback(async () => {
    const version = ++live.current;
    setLoading(true); setError("");
    try {
      const items = await passkeysApi.listPasskeys();
      if (version === live.current) setPasskeys(items);
    } catch {
      if (version === live.current) setError("load_failed");
    } finally {
      if (version === live.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    return () => { live.current += 1; };
  }, [load]);

  async function addPasskey() {
    if (busy || !supported) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const challenge = await passkeysApi.passkeyRegisterOptions();
      const credential = await createPasskeyCredential(challenge.options);
      await passkeysApi.passkeyRegisterVerify({
        challengeId: challenge.challenge_id,
        credential
      });
      setNotice("added");
      await load();
    } catch (err) {
      if (err?.name !== "AbortError" && err?.name !== "NotAllowedError") {
        setError("add_failed");
      }
    } finally {
      setBusy(false);
    }
  }

  async function remove(id) {
    if (busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await passkeysApi.deletePasskey(id);
      setConfirming(null);
      setNotice("removed");
      await load();
    } catch (err) {
      setConfirming(null);
      setError(err?.code === "passkey_last_method" ? "last_method" : "remove_failed");
    } finally {
      setBusy(false);
    }
  }



  const messages = {
    load_failed: isAr ? "تعذر تحميل مفاتيح المرور." : "Could not load passkeys.",
    add_failed: isAr ? "تعذرت إضافة مفتاح المرور." : "Could not add passkey.",
    remove_failed: isAr ? "تعذر حذف مفتاح المرور." : "Could not remove passkey.",
    last_method: isAr ? "أضف طريقة دخول أخرى أولاً." : "Add another sign-in method first.",
    added: isAr ? "تمت إضافة مفتاح المرور." : "Passkey added.",
    removed: isAr ? "تم حذف مفتاح المرور." : "Passkey removed."
  };
  return (
    <>
      <section className="settings-device-action" id="settings-passkeys" aria-label={isAr ? "مفاتيح المرور" : "Passkeys"}>
        <button className="settings-square-action" id="settings-passkeys-heading" type="button" disabled={busy || !supported} onClick={() => void addPasskey()}>
          <Icon name="fingerprint" size={26} />
          <strong>{busy ? (isAr ? "جارٍ المعالجة…" : "Working…") : (isAr ? "إضافة مفتاح مرور" : "Add passkey")}</strong>
        </button>
        {!supported && <small>{isAr ? "الإضافة غير متاحة على هذا الجهاز." : "Adding is unavailable on this device."}</small>}
      </section>
      {(error || notice || loading || passkeys.length > 0) && <div className="settings-passkey-details">
        {error && <p className="form-alert error" role="alert">{messages[error]}</p>}
        {notice && <p className="form-alert success" role="status">{messages[notice]}</p>}
        {loading && <small role="status">{isAr ? "جارٍ التحميل…" : "Loading…"}</small>}
        {!loading && passkeys.length > 0 && <ul className="ui-group settings-passkeys-list">
          {passkeys.map(item => (
            <li className="ui-row" key={item.id}>
              <Icon name="fingerprint" size={20} />
              <span className="ui-row-body"><strong dir="auto">{item.device_label || (isAr ? "مفتاح مرور" : "Passkey")}</strong></span>
              {confirming === item.id ? <>
                <button className="btn btn-outline compact" type="button" disabled={busy} onClick={() => setConfirming(null)}>{isAr ? "إلغاء" : "Cancel"}</button>
                <button className="btn btn-danger compact" type="button" disabled={busy} onClick={() => void remove(item.id)}>{isAr ? "تأكيد" : "Confirm"}</button>
              </> : <button className="btn btn-outline compact" type="button" disabled={busy} onClick={() => setConfirming(item.id)}>{isAr ? "حذف" : "Remove"}</button>}
            </li>
          ))}
        </ul>}
      </div>}
    </>
  );
}
