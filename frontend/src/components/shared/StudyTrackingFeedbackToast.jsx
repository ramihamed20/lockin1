import { useEffect, useState } from "react";
import { useI18n } from "../I18nProvider.jsx";
import { useExpressiveReveal } from "../../lib/useExpressiveReveal.js";
import { Icon } from "../../lib/icons.jsx";
import { STUDY_TRACKING_FEEDBACK_EVENT } from "../../offline/studyTracking.js";

const AUTO_DISMISS_MS = 4500;

export function StudyTrackingFeedbackToast() {
  const { language } = useI18n();
  const [notice, setNotice] = useState(null);
  const motionRef = useExpressiveReveal(Boolean(notice));

  useEffect(() => {
    let timerId = null;
    const onFeedback = (event) => {
      const items = event?.detail?.feedback;
      if (!Array.isArray(items) || items.length === 0) return;
      const isArabic = language === "ar";
      const lines = items
        .map((item) => (isArabic ? item?.message_ar || item?.message_en : item?.message_en || item?.message_ar))
        .filter(Boolean);
      if (!lines.length) return;
      setNotice({
        title: isArabic ? "التتبع التلقائي" : "Lock-in Intelligence",
        message: lines.join(" · ")
      });
      if (timerId) window.clearTimeout(timerId);
      timerId = window.setTimeout(() => setNotice(null), AUTO_DISMISS_MS);
    };
    window.addEventListener(STUDY_TRACKING_FEEDBACK_EVENT, onFeedback);
    return () => {
      window.removeEventListener(STUDY_TRACKING_FEEDBACK_EVENT, onFeedback);
      if (timerId) window.clearTimeout(timerId);
    };
  }, [language]);

  if (!notice) return null;

  return (
    <div ref={motionRef} className="reminder-toast" role="status" aria-live="polite" data-testid="study-tracking-toast">
      <span className="stat-icon"><Icon name="check-circle" size={16} /></span>
      <div>
        <p className="eyebrow">{notice.title}</p>
        <strong>{notice.message}</strong>
      </div>
      <button
        className="icon-btn"
        onClick={() => setNotice(null)}
        aria-label={language === "ar" ? "إغلاق الإشعار" : "Dismiss notification"}
      >
        <Icon name="x" size={17} />
      </button>
    </div>
  );
}
