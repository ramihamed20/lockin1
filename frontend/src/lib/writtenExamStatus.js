export const ACTIVE_EXAM_STATES = ["submitted", "queued", "analyzing", "grading"];

export const STATUS_LABELS = {
  submitted: ["Submitted", "تم تسليم الامتحان"],
  queued: ["Queued", "في طابور التصحيح"],
  analyzing: ["Analyzing", "تحليل الإجابات"],
  grading: ["Grading", "تصحيح الإجابات"],
  temporarily_unavailable: ["Temporarily unavailable", "التصحيح غير متاح مؤقتًا"],
  auto_retry_scheduled: ["Automatic retry scheduled", "تمت جدولة إعادة التصحيح تلقائيًا"],
  retry_available: ["Retry available", "إعادة التصحيح متاحة"],
  consent_required: ["AI consent required", "مطلوب موافقة التصحيح بالذكاء الاصطناعي"],
  manual_review: ["Manual review required", "يتطلب مراجعة يدوية"],
  completed: ["Completed", "اكتمل التصحيح"],
};

export function resolveWrittenExamPresentation(session, pollCount = 0) {
  const active = ACTIVE_EXAM_STATES.includes(session.status);
  const reason = session.status_reason ?? null;
  const retryAfter = Number.isFinite(session.retry_after_seconds) ? session.retry_after_seconds : null;

  if (active) {
    if (reason === "auto_retry_scheduled") {
      const waitMs = retryAfter !== null ? Math.min(Math.max(retryAfter * 1000, 4000), 20000) : 6000;
      return {
        active: true,
        reason: "auto_retry_scheduled",
        heading: STATUS_LABELS.auto_retry_scheduled,
        badge: STATUS_LABELS.auto_retry_scheduled,
        description: [
          "Your answers are saved. A brief automatic retry is scheduled and your result will appear automatically.",
          "إجاباتك محفوظة. تمت جدولة إعادة تصحيح تلقائية قصيرة وستظهر النتيجة هنا تلقائيًا فور اكتمالها.",
        ],
        showProgress: true,
        showRetry: false,
        showConsentRecovery: false,
        pollDelayMs: waitMs,
      };
    }
    const steadyMs = pollCount === 0 ? 1500 : pollCount < 4 ? 3000 : 5000;
    return {
      active: true,
      reason: session.status,
      heading: ["Analyzing your answers", "يتم تحليل إجاباتك"],
      badge: STATUS_LABELS[session.status] ?? STATUS_LABELS.grading,
      description: null,
      showProgress: true,
      showRetry: false,
      showConsentRecovery: false,
      pollDelayMs: steadyMs,
    };
  }

  if (session.status === "failed") {
    if (reason === "temporarily_unavailable") {
      return {
        active: false,
        reason: "temporarily_unavailable",
        heading: STATUS_LABELS.temporarily_unavailable,
        badge: STATUS_LABELS.temporarily_unavailable,
        description: [
          "Your answers are saved. AI grading is temporarily unavailable right now. Return shortly to retry without repeating the exam.",
          "إجاباتك محفوظة. التصحيح بالذكاء الاصطناعي غير متاح مؤقتًا الآن؛ عُد بعد قليل لإعادة التصحيح دون إعادة الامتحان.",
        ],
        showProgress: false,
        showRetry: Boolean(session.retry_available) && !(retryAfter > 0),
        showConsentRecovery: false,
        pollDelayMs: 30000,
      };
    }
    return {
      active: false,
      reason: "retry_available",
      heading: STATUS_LABELS.retry_available,
      badge: STATUS_LABELS.retry_available,
      description: [
        "Your answers are saved. You can retry grading now without repeating the exam.",
        "إجاباتك محفوظة. يمكنك إعادة التصحيح الآن دون الحاجة لإعادة الامتحان.",
      ],
      showProgress: false,
      showRetry: Boolean(session.retry_available),
      showConsentRecovery: false,
      pollDelayMs: 30000,
    };
  }

  if (session.status === "pending_review") {
    if (session.ai_consent_available || reason === "consent_required") {
      return {
        active: false,
        reason: "consent_required",
        heading: STATUS_LABELS.consent_required,
        badge: STATUS_LABELS.consent_required,
        description: session.ai_consent_available
          ? [
              "Your answers are saved. Authorize AI grading to score this exam now without repeating it, or leave it for manual review.",
              "إجاباتك محفوظة. يمكنك تفعيل التصحيح بالذكاء الاصطناعي الآن لتصحيح هذه المحاولة دون إعادة الامتحان، أو تركها للمراجعة اليدوية.",
            ]
          : [
              "Your answers are saved. AI grading is currently unavailable, so a reviewer will check the unresolved criteria.",
              "إجاباتك محفوظة. التصحيح بالذكاء الاصطناعي غير متاح حاليًا، وسيراجع المسؤول المعايير التي تعذّر حسمها.",
            ],
        showProgress: false,
        showRetry: false,
        showConsentRecovery: Boolean(session.ai_consent_available),
        pollDelayMs: 30000,
      };
    }
    return {
      active: false,
      reason: "manual_review",
      heading: STATUS_LABELS.manual_review,
      badge: STATUS_LABELS.manual_review,
      description: [
        "Your answers are saved. A reviewer will check the unresolved criteria.",
        "إجاباتك محفوظة. سيراجع المسؤول المعايير التي تعذّر حسمها.",
      ],
      showProgress: false,
      showRetry: false,
      showConsentRecovery: false,
      pollDelayMs: 30000,
    };
  }

  return {
    active: false,
    reason: session.status,
    heading: STATUS_LABELS[session.status] ?? STATUS_LABELS.completed,
    badge: STATUS_LABELS[session.status] ?? STATUS_LABELS.completed,
    description: null,
    showProgress: false,
    showRetry: false,
    showConsentRecovery: false,
    pollDelayMs: 30000,
  };
}
