import { useCallback, useEffect, useState } from "react";
import { useI18n } from "../components/I18nProvider.jsx";
import { Icon } from "../lib/icons.jsx";
import { downloadOfflineItem, fetchOfflineManifest, offlineItemState, readOfflineManifest, sheetEditionItems } from "./downloads.js";

/**
 * Compact per-edition shortcut; the Settings page remains the full manager.
 * It downloads everything the edition needs (PDF, Active Study with its
 * checkpoints and final exam, summary, question banks) and says "Available
 * Offline" only once every one of them is stored at its current version.
 */
export default function OfflineSheetAction({ userId, materialSlug, sheetSlug, edition }) {
  const { t } = useI18n();
  const [items, setItems] = useState([]);
  const [state, setState] = useState("loading");
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState("");
  const [downloading, setDownloading] = useState(false);
  const [confirmedEdition, setConfirmedEdition] = useState(null);
  const editionKey = JSON.stringify([userId, materialSlug, sheetSlug, edition]);

  const refresh = useCallback(async () => {
    if (!userId) return;
    let manifest = await readOfflineManifest(userId);
    if (!manifest && navigator.onLine) manifest = await fetchOfflineManifest(userId);
    const selected = sheetEditionItems(manifest, { materialSlug, sheetSlug, edition });
    setItems(selected);
    if (!selected.length) { setState("unavailable"); return "unavailable"; }
    const states = await Promise.all(selected.map((item) => offlineItemState(userId, item, manifest)));
    const nextState = states.every((value) => value === "downloaded") ? "downloaded"
      : states.some((value) => value === "incomplete") || (states.some((value) => value === "downloaded") && states.some((value) => value === "download")) ? "incomplete"
        : states.some((value) => value === "update") ? "update" : "download";
    setState(nextState);
    return nextState;
  }, [userId, materialSlug, sheetSlug, edition]);

  useEffect(() => {
    void refresh().catch(() => setState("unavailable"));
    const sync = (event) => { if (event.detail?.userId === userId && ["synced", "partial"].includes(event.detail.state)) void refresh(); };
    window.addEventListener("lock-in:offline-sync", sync);
    return () => window.removeEventListener("lock-in:offline-sync", sync);
  }, [refresh, userId]);

  async function download() {
    if (!items.length || !userId || downloading) return;
    setDownloading(true);
    setConfirmedEdition(null);
    setError("");
    try {
      const manifest = await readOfflineManifest(userId);
      let failure = null;
      for (const [index, item] of items.entries()) {
        try {
          await downloadOfflineItem(userId, item, (value) => setProgress((index + value) / items.length), { manual: true, manifest });
        } catch (cause) { failure ||= cause; }
      }
      const nextState = await refresh();
      if (failure) setError(failure.message);
      else if (nextState === "downloaded") setConfirmedEdition(editionKey);
    } catch (failure) {
      setState("incomplete");
      setError(failure.message || t("offline.incomplete"));
    } finally {
      setProgress(0);
      setDownloading(false);
    }
  }

  if (!downloading && (state === "loading" || state === "unavailable")) return null;
  const availableOffline = !downloading && state === "downloaded";
  const confirmed = availableOffline && confirmedEdition === editionKey;
  const label = downloading ? `${t("offline.downloading")} ${Math.round(progress * 100)}%`
    : availableOffline ? t("offline.availableOffline")
    : state === "incomplete" ? t("offline.incomplete")
      : state === "update" ? t("offline.updateAvailable")
        : t("offline.downloadForOffline");
  return <span className="offline-sheet-action">
    <button type="button" className="btn btn-soft compact" onClick={download} disabled={availableOffline || downloading || !navigator.onLine} aria-busy={downloading}>
      {!downloading && <Icon name={availableOffline ? "tick" : "download"} size={15} className={confirmed ? "action-confirmed-icon" : undefined} />}
      {label}
    </button>
    <span className="visually-hidden" role="status">{confirmed ? label : ""}</span>
    {error && <small role="alert">{error}</small>}
  </span>;
}
