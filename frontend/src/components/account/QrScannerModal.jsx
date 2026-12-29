import { useCallback, useEffect, useRef, useState } from "react";
import { Icon } from "../../lib/icons.jsx";
import { extractQrTokenFromInput } from "../../api/qrLogin.js";
import { useI18n } from "../I18nProvider.jsx";
import { QrApprovalPanel } from "../auth/QrApprovalPanel.jsx";
import "../auth/auth.css";

async function decodeImageDataWithFallback(canvas, ctx) {
  const Detector = typeof window !== "undefined" ? /** @type {any} */ (window).BarcodeDetector : null;
  if (typeof Detector === "function") {
    try {
      const detector = new Detector({ formats: ["qr_code"] });
      const codes = await detector.detect(canvas);
      if (codes?.length && codes[0]?.rawValue) return String(codes[0].rawValue);
    } catch {
      // Fall through to jsQR
    }
  }
  const { default: jsQR } = await import("jsqr");
  const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const result = jsQR(imageData.data, imageData.width, imageData.height, {
    inversionAttempts: "dontInvert"
  });
  return result?.data || "";
}

/**
 * Lazy-loaded QR scanner modal for Settings -> Devices -> Link a device.
 * Supports live rear camera, native BarcodeDetector + dynamic jsQR fallback,
 * photo upload fallback, and manual QR link paste fallback.
 */
export default function QrScannerModal({ open, onClose, onApproved }) {
  const { direction, t } = useI18n();
  const [scannedToken, setScannedToken] = useState("");
  const [cameraState, setCameraState] = useState("starting"); // starting | active | unavailable
  const [scanError, setScanError] = useState("");
  const [pasteValue, setPasteValue] = useState("");

  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const frameTimerRef = useRef(null);
  const activeRef = useRef(false);

  const stopCamera = useCallback(() => {
    activeRef.current = false;
    if (frameTimerRef.current) {
      window.clearTimeout(frameTimerRef.current);
      frameTimerRef.current = null;
    }
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) track.stop();
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  const handleDecodedValue = useCallback((raw) => {
    const token = extractQrTokenFromInput(raw);
    if (!token) {
      setScanError(t("auth.qr.invalidScan"));
      return false;
    }
    stopCamera();
    setScanError("");
    setScannedToken(token);
    return true;
  }, [stopCamera, t]);

  useEffect(() => {
    if (!open || scannedToken) {
      stopCamera();
      return undefined;
    }
    let cancelled = false;
    activeRef.current = true;
    setCameraState("starting");
    setScanError("");

    const startCamera = async () => {
      if (!navigator?.mediaDevices?.getUserMedia) {
        if (!cancelled) setCameraState("unavailable");
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: "environment" } },
          audio: false
        });
        if (cancelled || !activeRef.current) {
          for (const track of stream.getTracks()) track.stop();
          return;
        }
        streamRef.current = stream;
        const video = videoRef.current;
        if (video) {
          video.srcObject = stream;
          await video.play().catch(() => {});
        }
        setCameraState("active");

        const canvas = document.createElement("canvas");
        const ctx = canvas.getContext("2d", { willReadFrequently: true });

        const scanLoop = async () => {
          if (cancelled || !activeRef.current || !videoRef.current || !ctx) return;
          const v = videoRef.current;
          if (v.readyState >= 2 && v.videoWidth > 0 && v.videoHeight > 0) {
            canvas.width = Math.min(640, v.videoWidth);
            canvas.height = Math.round((canvas.width / v.videoWidth) * v.videoHeight);
            ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
            try {
              const decoded = await decodeImageDataWithFallback(canvas, ctx);
              if (decoded && handleDecodedValue(decoded)) return;
            } catch {
              // Ignore single-frame decode error
            }
          }
          if (!cancelled && activeRef.current) {
            frameTimerRef.current = window.setTimeout(() => { void scanLoop(); }, 350);
          }
        };
        frameTimerRef.current = window.setTimeout(() => { void scanLoop(); }, 400);
      } catch {
        if (!cancelled) setCameraState("unavailable");
      }
    };

    void startCamera();
    return () => {
      cancelled = true;
      stopCamera();
    };
  }, [handleDecodedValue, open, scannedToken, stopCamera]);

  useEffect(() => {
    if (!open) {
      setScannedToken("");
      setPasteValue("");
      setScanError("");
      return undefined;
    }
    const onKeyDown = (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        stopCamera();
        onClose?.();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose, open, stopCamera]);

  async function loadImageSourceForCanvas(file) {
    if (typeof window.createImageBitmap === "function") {
      try {
        const bitmap = await window.createImageBitmap(file);
        return { source: bitmap, width: bitmap.width, height: bitmap.height, cleanup: () => bitmap.close?.() };
      } catch {
        // Fall through to HTMLImageElement for older Safari / HEIC blobs.
      }
    }
    const objectUrl = URL.createObjectURL(file);
    try {
      const img = await new Promise((resolve, reject) => {
        const el = new window.Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error("Image decode failed"));
        el.src = objectUrl;
      });
      return {
        source: img,
        width: img.naturalWidth || img.width,
        height: img.naturalHeight || img.height,
        cleanup: () => URL.revokeObjectURL(objectUrl)
      };
    } catch (error) {
      URL.revokeObjectURL(objectUrl);
      throw error;
    }
  }

  async function handlePhotoUpload(event) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setScanError("");
    let loaded = null;
    try {
      loaded = await loadImageSourceForCanvas(file);
      const canvas = document.createElement("canvas");
      const maxDim = 1024;
      const scale = Math.min(1, maxDim / Math.max(loaded.width || 1, loaded.height || 1));
      canvas.width = Math.max(1, Math.round(loaded.width * scale));
      canvas.height = Math.max(1, Math.round(loaded.height * scale));
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      if (!ctx) throw new Error("Canvas unavailable");
      ctx.drawImage(loaded.source, 0, 0, canvas.width, canvas.height);
      const decoded = await decodeImageDataWithFallback(canvas, ctx);
      if (!decoded || !handleDecodedValue(decoded)) {
        setScanError(t("auth.qr.invalidScan"));
      }
    } catch {
      setScanError(t("auth.qr.invalidScan"));
    } finally {
      loaded?.cleanup?.();
    }
  }

  function handlePasteSubmit(event) {
    event.preventDefault();
    handleDecodedValue(pasteValue);
  }

  if (!open) return null;

  return (
    <div
      className="auth-qr-backdrop auth-v2"
      style={{ minHeight: "auto", background: "rgba(0,0,0,0.72)", padding: 16 }}
      dir={direction}
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          stopCamera();
          onClose?.();
        }
      }}
    >
      <div
        className="auth-qr-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="qr-scanner-title"
      >
        <div className="auth-qr-dialog-head">
          <h2 id="qr-scanner-title">
            {scannedToken ? t("auth.qr.approveTitle") : t("auth.qr.scannerTitle")}
          </h2>
          <button
            type="button"
            className="auth-qr-close"
            onClick={() => {
              stopCamera();
              onClose?.();
            }}
            aria-label={t("auth.qr.close")}
          >
            <Icon name="x" size={20} aria-hidden="true" />
          </button>
        </div>

        {scannedToken ? (
          <QrApprovalPanel
            token={scannedToken}
            onDone={(outcome) => {
              if (outcome === "approved") onApproved?.();
            }}
            onCancel={() => {
              setScannedToken("");
              onClose?.();
            }}
          />
        ) : (
          <div className="auth-v2-form" style={{ textAlign: "start" }}>
            <p className="auth-qr-instruction" style={{ textAlign: "start" }}>
              {t("auth.qr.scannerHint")}
            </p>

            {cameraState !== "unavailable" ? (
              <div
                style={{
                  position: "relative",
                  width: "100%",
                  aspectRatio: "4 / 3",
                  borderRadius: 12,
                  overflow: "hidden",
                  background: "#09090b",
                  border: "1px solid var(--auth-border)",
                  display: "grid",
                  placeItems: "center"
                }}
              >
                <video
                  ref={videoRef}
                  playsInline
                  muted
                  style={{ width: "100%", height: "100%", objectFit: "cover" }}
                />
                {cameraState === "starting" && (
                  <span style={{ position: "absolute", color: "var(--auth-muted)", fontSize: 13 }}>
                    {t("auth.qr.cameraStarting")}
                  </span>
                )}
              </div>
            ) : (
              <p className="form-alert warning" role="status">
                {t("auth.qr.cameraDenied")}
              </p>
            )}

            {scanError && <p className="form-alert error" role="alert">{scanError}</p>}

            <label className="auth-v2-secondary" style={{ width: "100%", cursor: "pointer" }}>
              <span>{t("auth.qr.uploadPhoto")}</span>
              <input
                type="file"
                accept="image/*"
                capture="environment"
                onChange={(event) => void handlePhotoUpload(event)}
                style={{ position: "absolute", width: 1, height: 1, opacity: 0, pointerEvents: "none" }}
              />
            </label>

            <form onSubmit={handlePasteSubmit} className="auth-v2-field">
              <label htmlFor="qr-paste-input">{t("auth.qr.pasteLabel")}</label>
              <div style={{ display: "grid", gridTemplateColumns: "1fr auto", gap: 8 }}>
                <input
                  id="qr-paste-input"
                  type="text"
                  dir="ltr"
                  value={pasteValue}
                  onChange={(event) => setPasteValue(event.target.value)}
                  placeholder={t("auth.qr.pastePlaceholder")}
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck="false"
                />
                <button
                  type="submit"
                  className="auth-v2-primary"
                  style={{ width: "auto", paddingInline: 16 }}
                  disabled={!pasteValue.trim()}
                >
                  {t("auth.qr.pasteSubmit")}
                </button>
              </div>
            </form>
          </div>
        )}
      </div>
    </div>
  );
}
