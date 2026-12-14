"""Localized copy for system-owned notifications; custom announcements stay intact."""

_COPY = {
    "study.plan_ready": (
        ("Study plan ready", "Your tasks are scheduled. Open your plan to get started."),
        ("خطتك الدراسية جاهزة", "تمت جدولة مهامك. افتح خطتك للبدء."),
    ),
    "study.streak.3": (
        (
            "Three days of progress",
            "You have studied for 3 consecutive days. Keep building your routine.",
        ),
        ("ثلاثة أيام من التقدّم", "درست لثلاثة أيام متتالية. واصل بناء عادتك الدراسية."),
    ),
    "study.streak.14": (
        (
            "Two weeks of consistent study",
            "You have studied for 14 consecutive days. Great progress.",
        ),
        ("أسبوعان من الدراسة المنتظمة", "درست لمدة 14 يومًا متتاليًا. تقدّم رائع."),
    ),
    "study.streak.30": (
        (
            "30-day study milestone",
            "You have completed 30 consecutive study days. Take a moment to review your progress.",
        ),
        ("30 يومًا من الدراسة", "أكملت 30 يومًا متتاليًا من الدراسة. اطّلع على تقدّمك."),
    ),
    "account.email_verified": (
        ("Account ready", "Your account is ready. You can start studying."),
        ("حسابك جاهز", "تم تفعيل حسابك. يمكنك بدء الدراسة."),
    ),
    "community.reply": (
        ("New discussion reply", "Someone replied to a discussion you follow."),
        ("رد جديد على نقاش", "لديك رد جديد في أحد النقاشات التي تتابعها."),
    ),
    "moderation.action": (
        ("Moderation update", "A decision was recorded for reported content."),
        ("تحديث بشأن المحتوى", "تم اتخاذ قرار بشأن المحتوى المبلّغ عنه."),
    ),
    "achievement.earned": (("New achievement", None), ("إنجاز جديد", None)),
    "content.sheet_published": (("New sheet available", None), ("شيت جديد متاح", None)),
    "billing.subscription.trialing": (
        ("Trial started", "Your trial access is ready."),
        ("بدأت الفترة التجريبية", "أصبح الوصول التجريبي متاحًا."),
    ),
    "billing.subscription.active": (
        ("Subscription active", "Your subscription is now active."),
        ("اشتراكك مفعّل", "أصبح اشتراكك فعالًا الآن."),
    ),
    "billing.subscription.grace": (
        ("Payment required", "Review your subscription payment details."),
        ("الدفع مطلوب", "راجع تفاصيل دفع اشتراكك."),
    ),
    "billing.subscription.expired": (
        ("Subscription expired", "Your subscription ended. Your study progress is saved."),
        ("انتهى اشتراكك", "انتهت مدة اشتراكك. تقدّمك الدراسي محفوظ."),
    ),
    "billing.subscription.cancelled": (
        ("Subscription cancelled", "Your subscription has ended."),
        ("تم إلغاء الاشتراك", "انتهى اشتراكك."),
    ),
    "billing.subscription.suspended": (
        ("Subscription suspended", "Your subscription is under review."),
        ("تم تعليق الاشتراك", "اشتراكك قيد المراجعة."),
    ),
    "billing.subscription.refunded": (
        ("Subscription refunded", "Your subscription was refunded and paid access ended."),
        ("تم استرداد الاشتراك", "تم استرداد مبلغ الاشتراك وانتهى الوصول المدفوع."),
    ),
    "billing.payment.succeeded": (
        ("Payment confirmed", "Your payment is confirmed. Your invoice is available."),
        ("تم تأكيد الدفع", "تم تأكيد دفعتك. فاتورتك متاحة."),
    ),
    "billing.payment.failed": (
        ("Payment unsuccessful", "Your payment was not completed. Review your billing details."),
        ("لم يكتمل الدفع", "راجع تفاصيل الدفع قبل المحاولة مجددًا."),
    ),
    "billing.refund.succeeded": (
        ("Refund confirmed", "Your refund is recorded in billing history."),
        ("تم تأكيد الاسترداد", "تم تسجيل الاسترداد في سجل المدفوعات."),
    ),
    "billing.refund.failed": (
        ("Refund pending review", "Your refund could not be confirmed."),
        ("الاسترداد قيد المراجعة", "تعذر تأكيد الاسترداد."),
    ),
}


def localized_notification_copy(
    template_key: str, language: str, title: str, body: str
) -> tuple[str, str]:
    copy = _COPY.get(template_key)
    if copy is None:
        return title, body
    translated_title, translated_body = copy[1 if language == "ar" else 0]
    return translated_title, body if translated_body is None else translated_body
