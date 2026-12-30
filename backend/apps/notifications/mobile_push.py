"""Firebase Cloud Messaging (FCM HTTP v1) push notification adapter.

Uses PyJWT[crypto] + stdlib urllib to authenticate via a Google Cloud service
account without adding new dependencies, Redis, or Celery. Defaults to disabled
(`FCM_PUSH_ENABLED=False`) so deployments without Firebase credentials remain
safe no-ops.
"""

from __future__ import annotations

import hashlib
import json
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from datetime import timedelta
from pathlib import Path
from typing import Any

import jwt
from django.conf import settings
from django.db import transaction
from django.db.models import Q
from django.utils import timezone

from apps.accounts.models import AccountSession

from .delivery_policy import STUDY_TEMPLATES
from .models import (
    MobilePushDelivery,
    MobilePushDevice,
    Notification,
    NotificationPreference,
)

FCM_SCOPE = "https://www.googleapis.com/auth/firebase.messaging"
GOOGLE_OAUTH_TOKEN_URL = "https://oauth2.googleapis.com/token"  # noqa: S105
MAX_MOBILE_DEVICES_PER_USER = 10
MAX_DELIVERY_ATTEMPTS = 5
CLAIM_LEASE_SECONDS = 120
DEFAULT_HTTP_TIMEOUT_SECONDS = 5

_TOKEN_CACHE: dict[str, Any] = {"access_token": "", "expires_at": 0.0}


def mobile_push_enabled() -> bool:
    return bool(getattr(settings, "FCM_PUSH_ENABLED", False))


def _load_service_account() -> dict[str, str] | None:
    raw_json = str(getattr(settings, "FCM_SERVICE_ACCOUNT_JSON", "") or "").strip()
    if not raw_json:
        file_path = str(getattr(settings, "FCM_SERVICE_ACCOUNT_FILE", "") or "").strip()
        if file_path:
            path = Path(file_path)
            if path.is_file():
                raw_json = path.read_text(encoding="utf-8").strip()
    if not raw_json:
        return None
    try:
        parsed = json.loads(raw_json)
    except ValueError:
        return None
    if not isinstance(parsed, dict):
        return None
    client_email = str(parsed.get("client_email") or "").strip()
    private_key = str(parsed.get("private_key") or "").strip()
    project_id = str(
        getattr(settings, "FCM_PROJECT_ID", "") or parsed.get("project_id") or ""
    ).strip()
    if not client_email or not private_key or not project_id:
        return None
    return {
        "client_email": client_email,
        "private_key": private_key,
        "project_id": project_id,
    }


def mobile_push_configured() -> bool:
    return mobile_push_enabled() and _load_service_account() is not None


def hash_device_token(raw_token: str) -> str:
    return hashlib.sha256(raw_token.strip().encode("utf-8")).hexdigest()


def register_mobile_push_device(
    *,
    account_session: AccountSession,
    device_token: str,
    platform: str = MobilePushDevice.Platform.ANDROID,
    app_version: str = "",
    locale: str = "ar",
) -> MobilePushDevice:
    token = str(device_token or "").strip()
    if len(token) < 20 or len(token) > 4096:
        raise ValueError("Invalid mobile push registration token.")
    norm_platform = (
        MobilePushDevice.Platform.IOS
        if str(platform or "").strip().lower() == MobilePushDevice.Platform.IOS
        else MobilePushDevice.Platform.ANDROID
    )
    norm_locale = "en" if str(locale or "").strip().lower().startswith("en") else "ar"
    digest = hash_device_token(token)

    with transaction.atomic():
        device, _ = MobilePushDevice.objects.update_or_create(
            token_hash=digest,
            defaults={
                "account_session": account_session,
                "platform": norm_platform,
                "device_token": token,
                "app_version": str(app_version or "").strip()[:32],
                "locale": norm_locale,
                "active": True,
            },
        )
        # Keep at most MAX_MOBILE_DEVICES_PER_USER active devices per user.
        excess_ids = list(
            MobilePushDevice.objects.filter(
                account_session__user_id=account_session.user_id,
                active=True,
            )
            .order_by("-updated_at")
            .values_list("id", flat=True)[MAX_MOBILE_DEVICES_PER_USER:]
        )
        if excess_ids:
            MobilePushDevice.objects.filter(id__in=excess_ids).update(active=False)
    return device


def unregister_mobile_push_device(
    *, account_session: AccountSession, device_token: str = ""
) -> int:
    qs = MobilePushDevice.objects.filter(account_session=account_session)
    if device_token.strip():
        qs = qs.filter(token_hash=hash_device_token(device_token))
    deleted, _ = qs.delete()
    return deleted


def _user_allows_push(notification: Notification) -> bool:
    if notification.is_required:
        return True
    pref = NotificationPreference.objects.filter(
        user_id=notification.recipient_id,
        category=notification.category,
        channel=NotificationPreference.Channel.PUSH,
    ).first()
    if pref is None:
        return True
    return bool(pref.enabled)


def enqueue_mobile_push(notification: Notification) -> None:
    """Create durable MobilePushDelivery rows for active mobile devices of the recipient."""
    if not _user_allows_push(notification):
        return
    now = timezone.now()
    devices = list(
        MobilePushDevice.objects.filter(
            account_session__user_id=notification.recipient_id,
            account_session__expires_at__gt=now,
            active=True,
        ).only("id")
    )
    if not devices:
        return
    MobilePushDelivery.objects.bulk_create(
        [MobilePushDelivery(notification=notification, device=device) for device in devices],
        ignore_conflicts=True,
    )


def _obtain_fcm_access_token(sa: dict[str, str], timeout: int) -> str:
    now = time.time()
    cached_token = str(_TOKEN_CACHE.get("access_token") or "")
    cached_exp = float(_TOKEN_CACHE.get("expires_at") or 0.0)
    if cached_token and cached_exp - 60 > now:
        return cached_token

    assertion = jwt.encode(
        {
            "iss": sa["client_email"],
            "sub": sa["client_email"],
            "aud": GOOGLE_OAUTH_TOKEN_URL,
            "scope": FCM_SCOPE,
            "iat": int(now),
            "exp": int(now) + 3600,
        },
        sa["private_key"],
        algorithm="RS256",
    )
    body = urllib.parse.urlencode(
        {
            "grant_type": "urn:ietf:params:oauth:grant-type:jwt-bearer",
            "assertion": assertion,
        }
    ).encode("utf-8")
    req = urllib.request.Request(  # noqa: S310
        GOOGLE_OAUTH_TOKEN_URL,
        data=body,
        headers={"Content-Type": "application/x-www-form-urlencoded"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:  # noqa: S310
        payload = json.loads(resp.read().decode("utf-8"))
    access_token = str(payload["access_token"])
    expires_in = int(payload.get("expires_in", 3600))
    _TOKEN_CACHE["access_token"] = access_token
    _TOKEN_CACHE["expires_at"] = now + expires_in
    return access_token


def _send_fcm_message(
    *,
    sa: dict[str, str],
    device: MobilePushDevice,
    notification: Notification,
    timeout: int,
) -> tuple[bool, bool, str]:
    """Send a single FCM HTTP v1 notification.

    Returns ``(accepted, permanent_token_invalid, error_code)``.
    """
    access_token = _obtain_fcm_access_token(sa, timeout)
    channel_id = (
        "lockin_reminders" if notification.template_key in STUDY_TEMPLATES else "lockin_general"
    )
    url = f"https://fcm.googleapis.com/v1/projects/{sa['project_id']}/messages:send"
    message_payload = {
        "message": {
            "token": device.device_token,
            "notification": {
                "title": notification.title[:120],
                "body": notification.body[:240],
            },
            "data": {
                "notification_id": str(notification.id),
                "category": str(notification.category),
                "route": "/notifications",
            },
            "android": {
                "priority": "high",
                "ttl": "86400s",
                "notification": {
                    "channel_id": channel_id,
                    "tag": f"lockin-{notification.id}",
                },
            },
        }
    }
    req = urllib.request.Request(  # noqa: S310
        url,
        data=json.dumps(message_payload).encode("utf-8"),
        headers={
            "Authorization": f"Bearer {access_token}",
            "Content-Type": "application/json; charset=utf-8",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:  # noqa: S310
            if 200 <= resp.status < 300:
                return True, False, ""
            return False, False, f"http_{resp.status}"
    except urllib.error.HTTPError as error:
        body_text = ""
        try:
            body_text = error.read().decode("utf-8", errors="ignore")
        except Exception:
            body_text = ""
        if error.code in {400, 404} and "UNREGISTERED" in body_text.upper():
            return False, True, "unregistered"
        if error.code == 404:
            return False, True, "not_found"
        return False, False, f"http_{error.code}"
    except (urllib.error.URLError, TimeoutError, OSError):
        return False, False, "network_error"


def dispatch_mobile_push(*, limit: int = 50) -> dict[str, int]:
    """Claim and dispatch due MobilePushDelivery rows via FCM HTTP v1."""
    if not mobile_push_enabled():
        return {"claimed": 0, "accepted": 0, "failed": 0, "cancelled": 0}
    sa = _load_service_account()
    if sa is None:
        return {"claimed": 0, "accepted": 0, "failed": 0, "cancelled": 0}

    now = timezone.now()
    lock_token = uuid.uuid4()
    lease_until = now + timedelta(seconds=CLAIM_LEASE_SECONDS)
    with transaction.atomic():
        due_ids = list(
            MobilePushDelivery.objects.select_for_update(skip_locked=True)
            .filter(
                Q(status=MobilePushDelivery.Status.PENDING, next_attempt_at__lte=now)
                | Q(status=MobilePushDelivery.Status.SENDING, locked_until__lte=now)
            )
            .order_by("next_attempt_at", "id")
            .values_list("id", flat=True)[: max(1, min(limit, 200))]
        )
        if not due_ids:
            return {"claimed": 0, "accepted": 0, "failed": 0, "cancelled": 0}
        MobilePushDelivery.objects.filter(id__in=due_ids).update(
            status=MobilePushDelivery.Status.SENDING,
            locked_until=lease_until,
            lock_token=lock_token,
        )

    deliveries = list(
        MobilePushDelivery.objects.select_related("notification", "device__account_session").filter(
            id__in=due_ids, lock_token=lock_token
        )
    )
    timeout = int(getattr(settings, "FCM_HTTP_TIMEOUT_SECONDS", DEFAULT_HTTP_TIMEOUT_SECONDS))
    stats = {"claimed": len(deliveries), "accepted": 0, "failed": 0, "cancelled": 0}

    for delivery in deliveries:
        device = delivery.device
        session = device.account_session
        if not device.active or session.expires_at <= timezone.now():
            MobilePushDelivery.objects.filter(pk=delivery.pk, lock_token=lock_token).update(
                status=MobilePushDelivery.Status.CANCELLED,
                locked_until=None,
                error_code="session_expired",
            )
            stats["cancelled"] += 1
            continue

        if device.platform != MobilePushDevice.Platform.ANDROID:
            MobilePushDelivery.objects.filter(pk=delivery.pk, lock_token=lock_token).update(
                status=MobilePushDelivery.Status.CANCELLED,
                locked_until=None,
                error_code="platform_not_enabled",
            )
            stats["cancelled"] += 1
            continue

        accepted, invalid_token, error_code = _send_fcm_message(
            sa=sa,
            device=device,
            notification=delivery.notification,
            timeout=timeout,
        )
        if accepted:
            MobilePushDelivery.objects.filter(pk=delivery.pk, lock_token=lock_token).update(
                status=MobilePushDelivery.Status.ACCEPTED,
                attempts=delivery.attempts + 1,
                locked_until=None,
                error_code="",
            )
            stats["accepted"] += 1
        elif invalid_token:
            MobilePushDevice.objects.filter(pk=device.pk).update(active=False)
            MobilePushDelivery.objects.filter(pk=delivery.pk, lock_token=lock_token).update(
                status=MobilePushDelivery.Status.CANCELLED,
                attempts=delivery.attempts + 1,
                locked_until=None,
                error_code=error_code[:40],
            )
            stats["cancelled"] += 1
        else:
            next_attempts = delivery.attempts + 1
            if next_attempts >= MAX_DELIVERY_ATTEMPTS:
                MobilePushDelivery.objects.filter(pk=delivery.pk, lock_token=lock_token).update(
                    status=MobilePushDelivery.Status.FAILED,
                    attempts=next_attempts,
                    locked_until=None,
                    error_code=error_code[:40],
                )
                stats["failed"] += 1
            else:
                backoff_seconds = min(3600, 30 * (2**next_attempts))
                MobilePushDelivery.objects.filter(pk=delivery.pk, lock_token=lock_token).update(
                    status=MobilePushDelivery.Status.PENDING,
                    attempts=next_attempts,
                    next_attempt_at=timezone.now() + timedelta(seconds=backoff_seconds),
                    locked_until=None,
                    error_code=error_code[:40],
                )
                stats["failed"] += 1
    return stats
