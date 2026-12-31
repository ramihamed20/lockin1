import { useI18n } from "../components/I18nProvider.jsx";
import { StudentStateArt } from "../components/ui/StudentStateArt.jsx";

export default function OfflineExpiredScreen({ onCheck, checking = false, reason = "" }) {
  const { t } = useI18n();
  return <main className="screen-state startup-shell startup-shell--settled" aria-labelledby="offline-expired-heading">
    <StudentStateArt kind="offline" />
    <h1 id="offline-expired-heading" className="startup-error-title">{t("offline.expired")}</h1>
    <p className="startup-message">{t(reason === "clock_rollback" ? "offline.clockRollback" : "offline.expiredMessage")}</p>
    <button className="btn btn-primary" type="button" onClick={onCheck} disabled={checking}>{t("offline.checkConnection")}</button>
  </main>;
}
