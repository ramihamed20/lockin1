from __future__ import annotations

import pytest
from django.utils import timezone
from rest_framework.test import APIClient

from apps.accounts.models import User
from apps.notifications.mobile_push import dispatch_mobile_push
from apps.notifications.models import MobilePushDelivery, MobilePushDevice, Notification
from apps.notifications.services import create_notification


@pytest.mark.django_db
def test_mobile_push_registration_enqueue_and_session_cascade() -> None:
    user = User.objects.create_user(
        email="push.student@example.com",
        password="StrongPassword!123",
        full_name="Push Student",
        username="pushstudent",
        email_verified_at=timezone.now(),
    )
    client = APIClient()
    login_resp = client.post(
        "/api/v1/auth/mobile/login",
        {"email": user.email, "password": "StrongPassword!123", "platform": "android"},
        format="json",
    )
    assert login_resp.status_code == 200
    access_token = login_resp.json()["access_token"]

    fake_fcm_token = "fcm_test_token_" + ("a" * 64)
    reg_resp = client.post(
        "/api/v1/notifications/mobile-push",
        {
            "device_token": fake_fcm_token,
            "platform": "android",
            "app_version": "0.1.7",
            "locale": "ar",
        },
        format="json",
        HTTP_AUTHORIZATION=f"Bearer {access_token}",
    )
    assert reg_resp.status_code == 201, reg_resp.content
    assert MobilePushDevice.objects.filter(account_session__user=user, active=True).count() == 1

    status_resp = client.get(
        "/api/v1/notifications/mobile-push",
        HTTP_AUTHORIZATION=f"Bearer {access_token}",
    )
    assert status_resp.status_code == 200
    assert status_resp.json()["registered"] is True

    # Creating a notification enqueues a durable MobilePushDelivery row
    notice, created = create_notification(
        recipient_id=user.id,
        category=Notification.Category.PLATFORM,
        template_key="android.test",
        title="Lock-in Test",
        body="مرحبا من تطبيق Lock-in",
        deduplication_key="android-test-1",
    )
    assert created is True
    assert notice is not None
    assert MobilePushDelivery.objects.filter(notification=notice, status="pending").count() == 1

    # When FCM_PUSH_ENABLED is False (default), dispatch is a safe no-op
    stats = dispatch_mobile_push(limit=10)
    assert stats == {"claimed": 0, "accepted": 0, "failed": 0, "cancelled": 0}

    # Logout cascades AccountSession -> MobilePushDevice
    logout_resp = client.post(
        "/api/v1/auth/mobile/logout",
        HTTP_AUTHORIZATION=f"Bearer {access_token}",
    )
    assert logout_resp.status_code == 204
    assert not MobilePushDevice.objects.filter(account_session__user=user).exists()
