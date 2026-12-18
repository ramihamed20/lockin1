import contextlib
import hashlib
import hmac
import json
from dataclasses import dataclass
from typing import Any
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen
from uuid import UUID

from django.conf import settings

from apps.system_configuration.services import get_configuration_value


@dataclass(frozen=True, slots=True)
class ManualPaymentTelegramMessage:
    class Event:
        NEW_SUBSCRIPTION = "new_subscription"
        EARLY_RENEWAL = "early_renewal"
        UPGRADE = "upgrade"
        APPROVED = "approved"
        REJECTED = "rejected"

    event: str
    payment_id: str
    user_id: str
    username: str
    plan: str
    amount: str
    payment_method: str
    submitted: str | None = None
    current_expiry: str | None = None
    recharge_codes: tuple[str, ...] = ()

    def _heading(self) -> str:
        return {
            self.Event.NEW_SUBSCRIPTION: "🔔 طلب اشتراك جديد",
            self.Event.EARLY_RENEWAL: "🔔 طلب تجديد مبكر",
            self.Event.UPGRADE: "🔔 طلب ترقية من الأسئلة إلى الشيتات",
            self.Event.APPROVED: "✅ تمت الموافقة على الدفع",
            self.Event.REJECTED: "❌ تم رفض الدفع",
        }[self.event]

    def render(self) -> str:
        event_label = {
            self.Event.NEW_SUBSCRIPTION: "New Subscription",
            self.Event.EARLY_RENEWAL: "Early Renewal",
            self.Event.UPGRADE: "Questions to Full Upgrade",
            self.Event.APPROVED: "Approved",
            self.Event.REJECTED: "Rejected",
        }[self.event]
        return "\n".join(
            (
                self._heading(),
                f"📌 Type: {event_label}",
                f"👤 Username: {self.username}",
                f"🆔 User ID: {self.user_id}",
                f"📦 الخطة: {self.plan}",
                f"💰 السعر: {self.amount}",
                f"💳 طريقة الدفع: {self.payment_method}",
                *((f"📅 Current expiry: {self.current_expiry}",) if self.current_expiry else ()),
                *(
                    f"🎫 Card {position}: •••• {code[-4:]}"
                    for position, code in enumerate(self.recharge_codes, start=1)
                ),
                *((f"🕐 وقت الإرسال: {self.submitted}",) if self.submitted else ()),
                f"📄 Request: #{self.payment_id}",
                *(
                    ("🟡 الدفع: تحت التدقيق", "🟡 الاشتراك: بانتظار اعتماد الدفع")
                    if self.event
                    in (
                        self.Event.NEW_SUBSCRIPTION,
                        self.Event.EARLY_RENEWAL,
                        self.Event.UPGRADE,
                    )
                    else ()
                ),
            )
        )


class TelegramCallbackError(ValueError):
    """Callback data that is malformed, unsigned, or signed with the wrong key."""


class TelegramEnvironmentMismatchError(TelegramCallbackError):
    """Callback data originated in a different deployment environment."""


STAGING_NOTIFICATION_PREFIX = "🧪 [STAGING TEST]"
STAGING_MANUAL_APPROVAL_NOTE = "🔒 Staging test: manual approval is handled in Staging Admin Panel."

# Telegram caps callback_data at 64 bytes, so the payload carries an identifier
# and nothing else. No recharge code, username, account id or token ever goes in
# here: callback_data is echoed back by the client and is visible to anyone who
# can read the bot's traffic.
#
#   Production: p1:a:<32 hex payment id>:<10 hex sig>  (48 bytes)
#               t1:a:<32 hex topup id>:<10 hex sig>    (48 bytes)
#   Staging:    sp1:a:<32 hex payment id>:<10 hex sig> (49 bytes)
#               st1:a:<32 hex topup id>:<10 hex sig>   (49 bytes)
#
# Staging and Production use distinct prefixes AND domain-separated HMAC keys so
# callbacks can never cross environments, even if both share the same bot token.
CALLBACK_VERSION = "p1"
STAGING_CALLBACK_VERSION = "sp1"
TOPUP_CALLBACK_VERSION = "t1"
STAGING_TOPUP_CALLBACK_VERSION = "st1"
CALLBACK_ACTIONS = {"a": "approve", "r": "reject"}
_ACTION_CODES = {value: key for key, value in CALLBACK_ACTIONS.items()}
_TOPUP_ACTIONS = {**CALLBACK_ACTIONS, "v": "reveal"}
_TOPUP_ACTION_CODES = {value: key for key, value in _TOPUP_ACTIONS.items()}
_SIGNATURE_LENGTH = 10


def is_staging_environment() -> bool:
    return str(getattr(settings, "DEPLOYMENT_ENVIRONMENT", "")).strip().lower() == "staging"


def staging_callbacks_enabled() -> bool:
    """Staging inline buttons are OFF by default when sharing the Production webhook."""
    return (
        is_staging_environment()
        and getattr(settings, "LIBYANA_STAGING_TELEGRAM_CALLBACKS_ENABLED", False) is True
    )


def format_environment_message(text: str) -> str:
    """Prefix every Staging Telegram message with 🧪 [STAGING TEST]."""
    cleaned = text.strip()
    if not is_staging_environment():
        return cleaned
    if cleaned.startswith(STAGING_NOTIFICATION_PREFIX):
        return cleaned
    return f"{STAGING_NOTIFICATION_PREFIX}\n{cleaned}"


def active_callback_version() -> str:
    return STAGING_CALLBACK_VERSION if is_staging_environment() else CALLBACK_VERSION


def active_topup_callback_version() -> str:
    return STAGING_TOPUP_CALLBACK_VERSION if is_staging_environment() else TOPUP_CALLBACK_VERSION


def _callback_signing_key() -> bytes:
    token = str(getattr(settings, "TELEGRAM_BOT_TOKEN", "")).strip()
    secret = str(getattr(settings, "TELEGRAM_WEBHOOK_SECRET_TOKEN", "")).strip()
    material = f"{token}|{secret}|{settings.SECRET_KEY}"
    # Preserve the exact Production key derivation so live chat buttons remain valid;
    # domain-separate Staging with an explicit environment namespace.
    if is_staging_environment():
        return hashlib.sha256(f"lockin:telegram-callback:v1:staging:{material}".encode()).digest()
    return hashlib.sha256(f"lockin:telegram-callback:v1:{material}".encode()).digest()


def _sign_callback(action: str, payment_id: str, *, version: str | None = None) -> str:
    ver = version or active_callback_version()
    prefix = f"{action}:{payment_id}" if ver == CALLBACK_VERSION else f"{ver}:{action}:{payment_id}"
    digest = hmac.new(_callback_signing_key(), prefix.encode(), hashlib.sha256).hexdigest()
    return digest[:_SIGNATURE_LENGTH]


def build_callback_data(*, action: str, payment_id: UUID | str) -> str:
    code = _ACTION_CODES.get(action)
    if code is None:
        raise TelegramCallbackError("Unsupported Telegram payment action.")
    identifier = UUID(str(payment_id)).hex
    version = active_callback_version()
    return f"{version}:{code}:{identifier}:{_sign_callback(action, identifier, version=version)}"


def build_topup_callback_data(*, action: str, topup_id: UUID | str) -> str:
    code = _TOPUP_ACTION_CODES.get(action)
    if code is None:
        raise TelegramCallbackError("Unsupported Telegram top-up action.")
    identifier = UUID(str(topup_id)).hex
    version = active_topup_callback_version()
    sig = _sign_callback(action, identifier, version=version)
    return f"{version}:{code}:{identifier}:{sig}"


def parse_callback_data(raw: str) -> tuple[str, UUID]:
    """Return ``(action, payment_id)`` for well-formed, environment-matched, signed data."""

    if not isinstance(raw, str) or len(raw) > 64:
        raise TelegramCallbackError("Telegram callback data is malformed.")
    parts = raw.split(":")
    if len(parts) != 4:
        raise TelegramCallbackError("Telegram callback data is malformed.")
    version, code, identifier, signature = parts
    expected_version = active_callback_version()
    if version != expected_version:
        if version in (CALLBACK_VERSION, STAGING_CALLBACK_VERSION):
            raise TelegramEnvironmentMismatchError(
                "Telegram callback belongs to a different environment."
            )
        raise TelegramCallbackError("Telegram callback data is malformed.")
    action = CALLBACK_ACTIONS.get(code)
    if action is None:
        raise TelegramCallbackError("Telegram callback data is malformed.")
    try:
        payment_id = UUID(hex=identifier)
    except (ValueError, AttributeError) as error:
        raise TelegramCallbackError("Telegram callback data is malformed.") from error
    expected_sig = _sign_callback(action, payment_id.hex, version=expected_version)
    if not hmac.compare_digest(signature, expected_sig):
        raise TelegramCallbackError("Telegram callback data failed verification.")
    return action, payment_id


def parse_topup_callback_data(raw: str) -> tuple[str, UUID]:
    """Return ``(action, topup_id)`` for an environment-matched signed hybrid top-up button."""

    if not isinstance(raw, str) or len(raw) > 64:
        raise TelegramCallbackError("Telegram callback data is malformed.")
    parts = raw.split(":")
    if len(parts) != 4:
        raise TelegramCallbackError("Telegram callback data is malformed.")
    version, code, identifier, signature = parts
    expected_version = active_topup_callback_version()
    if version != expected_version:
        if version in (TOPUP_CALLBACK_VERSION, STAGING_TOPUP_CALLBACK_VERSION):
            raise TelegramEnvironmentMismatchError(
                "Telegram top-up callback belongs to a different environment."
            )
        raise TelegramCallbackError("Telegram callback data is malformed.")
    action = _TOPUP_ACTIONS.get(code)
    if action is None:
        raise TelegramCallbackError("Telegram callback data is malformed.")
    try:
        topup_id = UUID(hex=identifier)
    except (ValueError, AttributeError) as error:
        raise TelegramCallbackError("Telegram callback data is malformed.") from error
    expected = _sign_callback(action, topup_id.hex, version=expected_version)
    if not hmac.compare_digest(signature, expected):
        raise TelegramCallbackError("Telegram callback data failed verification.")
    return action, topup_id


def payment_action_keyboard(payment_id: UUID | str) -> dict[str, object]:
    return {
        "inline_keyboard": [
            [
                {
                    "text": "☑ Approve",
                    "callback_data": build_callback_data(action="approve", payment_id=payment_id),
                },
                {
                    "text": "❌ Reject",
                    "callback_data": build_callback_data(action="reject", payment_id=payment_id),
                },
            ]
        ]
    }


def topup_action_keyboard(
    topup_id: UUID | str, *, card: bool = False
) -> dict[str, list[list[dict[str, str]]]]:
    reveal_row = [
        {
            "text": "عرض رقم الكرت",
            "callback_data": build_topup_callback_data(action="reveal", topup_id=topup_id),
        }
    ]
    return {
        "inline_keyboard": [
            *([reveal_row] if card else []),
            [
                {
                    "text": "تأكيد شحن الكرت وقيمته" if card else "☑ Approve",
                    "callback_data": build_topup_callback_data(action="approve", topup_id=topup_id),
                },
                {
                    "text": "رفض الكرت غير المستخدم" if card else "❌ Reject",
                    "callback_data": build_topup_callback_data(action="reject", topup_id=topup_id),
                },
            ],
        ]
    }


def _event_enabled(event: str) -> bool:
    if not get_configuration_value("telegram.notifications_enabled"):
        return False
    key = {
        ManualPaymentTelegramMessage.Event.NEW_SUBSCRIPTION: (
            "telegram.new_payment_notifications_enabled"
        ),
        ManualPaymentTelegramMessage.Event.EARLY_RENEWAL: (
            "telegram.new_payment_notifications_enabled"
        ),
        ManualPaymentTelegramMessage.Event.UPGRADE: ("telegram.new_payment_notifications_enabled"),
        ManualPaymentTelegramMessage.Event.APPROVED: "telegram.approval_notifications_enabled",
        ManualPaymentTelegramMessage.Event.REJECTED: "telegram.rejection_notifications_enabled",
    }[event]
    return bool(get_configuration_value(key))


def configured_chat_id() -> str:
    return str(
        getattr(settings, "TELEGRAM_ADMIN_CHAT_ID", "")
        or getattr(settings, "TELEGRAM_PAYMENT_CHAT_ID", "")
    ).strip()


def authorized_chat_ids() -> frozenset[str]:
    """Chats whose buttons may act on a payment.

    Both configured chats count: a deployment may route notifications to one and
    keep the other for operators. An update from anywhere else is refused before
    the payment is looked up.
    """

    return frozenset(
        value
        for value in (
            str(getattr(settings, "TELEGRAM_ADMIN_CHAT_ID", "")).strip(),
            str(getattr(settings, "TELEGRAM_PAYMENT_CHAT_ID", "")).strip(),
        )
        if value
    )


def _call_json(method: str, payload: dict[str, Any]) -> dict[str, Any] | None:
    """Best-effort isolated Telegram call returning parsed JSON; never raises."""

    token = str(getattr(settings, "TELEGRAM_BOT_TOKEN", "")).strip()
    if not token:
        return None
    request = Request(  # noqa: S310 - the Telegram API origin is fixed below.
        f"https://api.telegram.org/bot{token}/{method}",
        data=json.dumps(payload).encode(),
        headers={"Content-Type": "application/json", "Accept": "application/json"},
        method="POST",
    )
    try:
        with urlopen(  # noqa: S310 - fixed Telegram origin with configured bot credential.
            request,
            timeout=int(getattr(settings, "TELEGRAM_HTTP_TIMEOUT_SECONDS", 5)),
        ) as response:
            if not (200 <= int(response.status) < 300):
                return None
            raw = response.read(65_536)
            if not raw:
                return {"ok": True}
            parsed = json.loads(raw.decode("utf-8"))
            return parsed if isinstance(parsed, dict) else {"ok": True}
    except (HTTPError, URLError, TimeoutError, OSError, ValueError):
        return None


def _call(method: str, payload: dict[str, Any]) -> bool:
    """Best-effort isolated Telegram call; no credentials means a safe no-op.

    Never raises. The database is authoritative for every payment decision, and
    Telegram is a replaceable channel that must not be able to roll one back or
    turn a completed review into a server error.
    """

    return _call_json(method, payload) is not None


def notify_manual_payment(message: ManualPaymentTelegramMessage) -> bool:
    """Send a payment notification, with Approve/Reject buttons while it is pending."""

    if not _event_enabled(message.event):
        return False
    chat_id = configured_chat_id()
    if not chat_id:
        return False
    rendered = format_environment_message(message.render())
    attach_buttons = message.event in (
        ManualPaymentTelegramMessage.Event.NEW_SUBSCRIPTION,
        ManualPaymentTelegramMessage.Event.EARLY_RENEWAL,
    ) and (not is_staging_environment() or staging_callbacks_enabled())
    if (
        is_staging_environment()
        and not attach_buttons
        and message.event
        in (
            ManualPaymentTelegramMessage.Event.NEW_SUBSCRIPTION,
            ManualPaymentTelegramMessage.Event.EARLY_RENEWAL,
            ManualPaymentTelegramMessage.Event.UPGRADE,
        )
    ):
        rendered = f"{rendered}\n{STAGING_MANUAL_APPROVAL_NOTE}"
    payload: dict[str, Any] = {"chat_id": chat_id, "text": rendered[:4096]}
    if attach_buttons:
        # Only a pending submission gets buttons. An approved or rejected
        # notification is a record of something already decided.
        #
        # A payment id that cannot be signed still deserves its notification, so
        # the keyboard is the part that is dropped, not the message.
        with contextlib.suppress(TelegramCallbackError, ValueError):
            payload["reply_markup"] = payment_action_keyboard(message.payment_id)
    return _call("sendMessage", payload)


def send_hybrid_topup_notification(
    *,
    topup_id: UUID | str,
    chat_id: str,
    text: str,
    allow_buttons: bool = True,
    approval_only: bool = False,
    card: bool = False,
) -> int | None:
    """Send a Libyana hybrid top-up notification.

    On Staging sharing the Production bot webhook (``staging_callbacks_enabled()``
    is False), sends a ``🧪 [STAGING TEST]`` notification without inline approval
    buttons so manual approval remains safely in Staging Admin Panel.
    """
    if not _event_enabled(ManualPaymentTelegramMessage.Event.NEW_SUBSCRIPTION):
        return None
    if not chat_id:
        return None
    rendered = format_environment_message(text)
    attach_buttons = allow_buttons and (not is_staging_environment() or staging_callbacks_enabled())
    if is_staging_environment() and not attach_buttons:
        rendered = f"{rendered}\n{STAGING_MANUAL_APPROVAL_NOTE}"
    payload: dict[str, Any] = {"chat_id": chat_id, "text": rendered[:4096]}
    if attach_buttons:
        with contextlib.suppress(TelegramCallbackError, ValueError):
            payload["reply_markup"] = (
                {
                    "inline_keyboard": [
                        [
                            {
                                "text": "Approve verified credit",
                                "callback_data": build_topup_callback_data(
                                    action="approve", topup_id=topup_id
                                ),
                            }
                        ]
                    ]
                }
                if approval_only
                else topup_action_keyboard(topup_id, card=card)
            )
    result = _call_json("sendMessage", payload)
    if not isinstance(result, dict):
        return None
    message = result.get("result")
    if isinstance(message, dict) and isinstance(message.get("message_id"), int):
        return int(message["message_id"])
    return None


def notify_wallet_financial_event(*, text: str, pending: bool = False) -> bool:
    """Post-commit notification only; never carries voucher secrets or buttons."""
    if is_staging_environment() and not getattr(
        settings, "LIBYANA_STAGING_TELEGRAM_NOTIFICATIONS_ENABLED", False
    ):
        return False
    event = (
        ManualPaymentTelegramMessage.Event.NEW_SUBSCRIPTION
        if pending
        else ManualPaymentTelegramMessage.Event.APPROVED
    )
    if not _event_enabled(event):
        return False
    chat_id = configured_chat_id()
    if not chat_id:
        return False
    return _call(
        "sendMessage", {"chat_id": chat_id, "text": format_environment_message(text)[:4096]}
    )


def answer_callback_query(*, callback_query_id: str, text: str, alert: bool = False) -> bool:
    """Clear the client's loading spinner and say what happened."""

    return _call(
        "answerCallbackQuery",
        {
            "callback_query_id": callback_query_id,
            # Telegram truncates beyond 200 characters.
            "text": text[:200],
            "show_alert": alert,
        },
    )


def resolve_payment_message(
    *, chat_id: str | int, message_id: int, original_text: str, outcome: str, reviewer: str
) -> bool:
    """Rewrite the original notification so the decision is visible in the chat.

    The keyboard is dropped by sending an empty ``inline_keyboard``, which stops
    a second operator from pressing a button that has already been spent. The
    server would refuse it anyway; removing it keeps the chat honest.
    """

    if outcome == "auto_approve":
        banner = "✅ تمت الموافقة التلقائية (Auto-approved)"
    elif outcome == "approve":
        banner = "✅ Approved"
    else:
        banner = "❌ Rejected"
    body = format_environment_message(
        "\n".join((original_text.strip(), "", f"{banner} — {reviewer}"))
    )
    return _call(
        "editMessageText",
        {
            "chat_id": chat_id,
            "message_id": message_id,
            "text": body[:4096],
            # Telegram retains an existing inline keyboard when reply_markup is
            # omitted.  An explicit empty keyboard is the documented way to
            # remove spent Approve/Reject buttons after a terminal decision.
            "reply_markup": {"inline_keyboard": []},
        },
    )
