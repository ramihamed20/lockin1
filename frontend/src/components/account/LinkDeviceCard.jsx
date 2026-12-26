import { Suspense, lazy, useState } from "react";
import { useI18n } from "../I18nProvider.jsx";

const QrScannerModal = lazy(() => import("./QrScannerModal.jsx"));

/**
 * "Link a device" entry inside Settings -> Devices, right alongside Passkeys
 * and Active Sessions. Lazy-loads the QR scanner only when opened.
 */
export function LinkDeviceCard({ onDeviceLinked }) {
  const { t } = useI18n();
  const [scannerOpen, setScannerOpen] = useState(false);

  return (
    <section className="settings-passkeys" aria-label={t("auth.qr.linkDeviceTitle")}>
      <div className="settings-passkeys-header">
        <div>
          <h3>{t("auth.qr.linkDeviceTitle")}</h3>
          <p className="muted">{t("auth.qr.linkDeviceSubtitle")}</p>
        </div>
        <button
          className="btn btn-secondary"
          type="button"
          onClick={() => setScannerOpen(true)}
        >
          {t("auth.qr.openScanner")}
        </button>
      </div>
      {scannerOpen && (
        <Suspense fallback={null}>
          <QrScannerModal
            open={scannerOpen}
            onClose={() => setScannerOpen(false)}
            onApproved={() => onDeviceLinked?.()}
          />
        </Suspense>
      )}
    </section>
  );
}
