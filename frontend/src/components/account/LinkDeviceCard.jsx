import { Suspense, lazy, useState } from "react";
import { Icon } from "../../lib/icons.jsx";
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
    <section className="settings-device-action" id="settings-qr" aria-label={t("auth.qr.linkDeviceTitle")}>
      <button className="settings-square-action" id="settings-qr-heading" type="button" onClick={() => setScannerOpen(true)}>
        <Icon name="qr-code" size={26} />
        <strong>{t("auth.qr.openScanner")}</strong>
      </button>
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
