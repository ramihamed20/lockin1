from django.urls import path

from .mobile_push_views import MobilePushDeviceView
from .push_views import PushSubscriptionView, PushTestView
from .reminder_views import StudyReminderView
from .views import (
    NotificationListView,
    NotificationOpenView,
    NotificationPreferenceView,
    NotificationReadAllView,
    NotificationReadView,
    NotificationSummaryView,
    PlatformNoticeView,
)

app_name = "notifications"

urlpatterns = [
    path("notifications/study-reminder", StudyReminderView.as_view(), name="study-reminder"),
    path("notifications/push", PushSubscriptionView.as_view(), name="push-subscription"),
    path("notifications/push/test", PushTestView.as_view(), name="push-test"),
    path("notifications/mobile-push", MobilePushDeviceView.as_view(), name="mobile-push-device"),
    path("notifications", NotificationListView.as_view(), name="list"),
    path("notifications/summary", NotificationSummaryView.as_view(), name="summary"),
    path("notifications/read-all", NotificationReadAllView.as_view(), name="read-all"),
    path("notifications/preferences", NotificationPreferenceView.as_view(), name="preferences"),
    path("notifications/platform-notices", PlatformNoticeView.as_view(), name="platform-notice"),
    path("notifications/<uuid:notification_id>/read", NotificationReadView.as_view(), name="read"),
    path("notifications/<uuid:notification_id>/open", NotificationOpenView.as_view(), name="open"),
]
