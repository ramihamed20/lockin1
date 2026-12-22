import { useCallback, useEffect, useState } from "react";
import { passkeysApi } from "../../api/passkeys.js";
import { createPasskeyCredential, isPasskeySupported } from "../../lib/webauthn.js";
import { useI18n } from "../I18nProvider.jsx";

export function PasskeyManager() {
  const { locale } = useI18n();
  const isAr = locale === "ar";
  const supported = isPasskeySupported();
  const [passkeys, setPasskeys] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const items = await passkeysApi.listPasskeys();
      setPasskeys(items);
    } catch {
      setPasskeys([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (supported) void load();
    else setLoading(false);
  }, [load, supported]);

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
      setNotice(isAr ? "تمت إضافة مفتاح المرور بنجاح." : "Passkey added successfully.");
      await load();
    } catch (err) {
      if (err?.name !== "AbortError" && err?.name !== "NotAllowedError") {
        setError(err?.message || (isAr ? "تعذرت إضافة مفتاح المرور." : "Could not add passkey."));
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
      setNotice(isAr ? "تم حذف مفتاح المرور." : "Passkey removed.");
      await load();
    } catch (err) {
      setError(err?.message || (isAr ? "تعذر حذف مفتاح المرور." : "Could not remove passkey."));
    } finally {
      setBusy(false);
    }
  }

  if (!supported) return null;

  return (
    <section className="settings-passkeys" aria-label={isAr ? "مفاتيح المرور" : "Passkeys"}>
      <div className="settings-passkeys-header">
        <div>
          <h3>{isAr ? "مفاتيح المرور (Face ID / البصمة)" : "Passkeys (Face ID / Fingerprint)"}</h3>
          <p className="muted">
            {isAr
              ? "سجّل الدخول بسرعة وأمان باستخدام بصمتك أو الوجه بدون كتابة كلمة المرور."
              : "Sign in faster and more securely with Face ID, Touch ID, or device biometrics."}
          </p>
        </div>
        <button className="btn btn-secondary" type="button" disabled={busy} onClick={() => void addPasskey()}>
          {busy ? (isAr ? "جارٍ الإعداد…" : "Setting up…") : (isAr ? "إضافة مفتاح مرور" : "Add passkey")}
        </button>
      </div>
      {error && <p className="form-alert error" role="alert">{error}</p>}
      {notice && <p className="form-alert success" role="status">{notice}</p>}
      {!loading && passkeys.length > 0 && (
        <ul className="settings-passkeys-list">
          {passkeys.map((item) => (
            <li key={item.id}>
              <span>
                <strong>{item.device_label || (isAr ? "مفتاح مرور" : "Passkey")}</strong>
              </span>
              <button className="btn btn-ghost" type="button" disabled={busy} onClick={() => void remove(item.id)}>
                {isAr ? "حذف" : "Remove"}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
