import { useEffect, useState } from "react";
import { intelligenceApi } from "../../api/intelligence.js";
import { studyAssistanceApi } from "../../api/studyAssistance.js";
import { useI18n } from "../../components/I18nProvider.jsx";
import "./active-reading-checkpoint.css";

export function ActiveReadingCheckpoint({ documentId, versionId, view, page }) {
  const { locale } = useI18n();
  const tr = (en, ar) => locale === "ar" ? ar : en;
  const [open, setOpen] = useState(false);
  const [preference, setPreference] = useState(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);
  const [card, setCard] = useState(null);
  const [reveal, setReveal] = useState(false);

  useEffect(() => {
    if (!open || preference !== null) return undefined;
    const controller = new AbortController();
    intelligenceApi.status({ signal: controller.signal }).then((result) => {
      if (controller.signal.aborted) return;
      if (result.flags?.intelligence_core?.effective !== true) {
        setPreference("unavailable");
        setLoading(false);
        return;
      }
      const enabled = result.active_reading_enabled === true;
      setPreference(enabled);
      setLoading(enabled);
    }, () => { if (!controller.signal.aborted) setError(true); });
    return () => controller.abort();
  }, [open, preference]);

  useEffect(() => {
    if (!open || preference !== true) return undefined;
    const controller = new AbortController();
    studyAssistanceApi.list(documentId, { page, view, signal: controller.signal }).then((result) => {
      if (controller.signal.aborted) return;
      setCard(result.versionId === versionId
        ? result.results.find((idea) => idea.page === page) || null
        : null);
      setLoading(false);
    }, () => {
      if (controller.signal.aborted) return;
      setError(true);
      setLoading(false);
    });
    return () => controller.abort();
  }, [documentId, open, page, preference, versionId, view]);

  async function changePreference(enabled) {
    setSaving(true);
    setError(false);
    try {
      await intelligenceApi.updateProfile({ active_reading_enabled: enabled });
      setPreference(enabled);
      setLoading(enabled);
      setCard(null);
      setReveal(false);
    } catch {
      setError(true);
    } finally {
      setSaving(false);
    }
  }

  function toggle() {
    setOpen(!open);
    setLoading(!open);
    setError(false);
    setPreference(null);
    setReveal(false);
    setCard(null);
  }

  return <div className="active-reading-checkpoint">
    <button type="button" aria-expanded={open} onClick={toggle} disabled={saving}>
      {tr("Active Reading", "القراءة النشطة")}
    </button>
    {open && <div aria-live="polite">
      {error && <p role="alert">{tr("The recall checkpoint could not be loaded.", "تعذر تحميل نقطة الاسترجاع.")}</p>}
      {preference === null && !error && <p>{tr("Loading…", "جارٍ التحميل…")}</p>}
      {preference === "unavailable" && <p>{tr("Active Reading is currently unavailable.", "القراءة النشطة غير متاحة حاليًا.")}</p>}
      {preference === false && <button type="button" disabled={saving} onClick={() => void changePreference(true)}>
        {tr("Enable optional recall", "تفعيل الاسترجاع الاختياري")}
      </button>}
      {preference === true && <>
        {loading && <p>{tr("Loading…", "جارٍ التحميل…")}</p>}
        {!loading && !error && (card ? <>
          <p dir="auto">{card.question}</p>
          <button type="button" aria-expanded={reveal} onClick={() => setReveal(!reveal)}>
            {reveal ? tr("Hide explanation", "إخفاء الشرح") : tr("Reveal explanation", "عرض الشرح")}
          </button>
          {reveal && <p dir="auto">{card.explanation}</p>}
        </> : <p>{tr("No reviewed checkpoint for this page.", "لا توجد نقطة استرجاع مراجَعة لهذه الصفحة.")}</p>)}
        <button type="button" disabled={saving} onClick={() => void changePreference(false)}>
          {tr("Turn off optional recall", "إيقاف الاسترجاع الاختياري")}
        </button>
      </>}
    </div>}
  </div>;
}
