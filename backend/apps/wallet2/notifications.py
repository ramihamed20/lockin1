"""Financial status messages without monetary or identifying details in push text."""

from uuid import UUID

from django.conf import settings

from apps.accounts.models import User
from apps.notifications.models import Notification
from apps.notifications.services import create_notification

MESSAGES = {
    "night_reserved": (
        ("Temporary access", "Study access is available pending card redemption."),
        ("وصول مؤقت", "يمكنك الدراسة مؤقتًا حتى مراجعة الكروت."),
    ),
    "night_rejected": (
        ("Temporary access ended", "A pending card was rejected; check your wallet."),
        ("انتهى الوصول المؤقت", "رُفض كرت معلق؛ راجع محفظتك."),
    ),
    "night_review_needed": (
        ("Subscription needs review", "Your confirmed card credit is in your wallet."),
        ("الاشتراك يحتاج مراجعة", "رصيد الكروت المؤكدة موجود في محفظتك."),
    ),
    "wallet_frozen": (
        ("Wallet activity paused", "Open your wallet to review the status and contact support."),
        ("توقفت عمليات المحفظة", "افتح المحفظة لمراجعة الحالة والتواصل مع الدعم."),
    ),
    "wallet_unfrozen": (
        ("Wallet activity restored", "Your wallet is available again."),
        ("المحفظة متاحة مجددًا", "يمكنك استخدام محفظتك الآن."),
    ),
    "topup_requested": (
        ("Deposit under review", "Your wallet deposit request has been received."),
        ("تعبئة قيد المراجعة", "استلمنا طلب تعبئة محفظتك."),
    ),
    "topup_credited": (
        ("Wallet deposit credited", "Your reviewed deposit is available in your wallet."),
        ("تمت تعبئة المحفظة", "أُضيفت التعبئة المعتمدة إلى محفظتك."),
    ),
    "voucher_redeemed": (
        ("Wallet code redeemed", "Your code was applied to your wallet."),
        ("تم استخدام كود المحفظة", "أُضيفت قيمة الكود إلى محفظتك."),
    ),
    "purchase": (
        ("Subscription payment confirmed", "Your wallet payment and invoice are available."),
        ("تأكيد دفع الاشتراك", "يمكنك مراجعة عملية الدفع والفاتورة."),
    ),
    "installment": (
        ("Installment payment confirmed", "Your installment payment and invoice are available."),
        ("تأكيد دفع القسط", "يمكنك مراجعة دفعة القسط والفاتورة."),
    ),
    "refund": (
        ("Wallet refund completed", "Your approved refund was credited to your wallet."),
        ("تم الاسترداد إلى المحفظة", "أُضيف مبلغ الاسترداد المعتمد إلى محفظتك."),
    ),
}


def notify_wallet(user_id: UUID | None, event: str, reference: UUID) -> None:
    if getattr(settings, "WALLET3_NOTIFICATIONS_ENABLED", False) is not True or user_id is None:
        return
    language = (
        User.objects.filter(pk=user_id, is_active=True)
        .values_list(
            "preferred_language",
            flat=True,
        )
        .first()
    )
    if language is None:
        return
    english, arabic = MESSAGES[event]
    title, body = arabic if language == "ar" else english
    create_notification(
        recipient_id=user_id,
        category=Notification.Category.BILLING,
        template_key=f"wallet3.{event}",
        title=title,
        body=body,
        deduplication_key=f"wallet3:{event}:{reference}",
        target_route="/wallet",
    )
