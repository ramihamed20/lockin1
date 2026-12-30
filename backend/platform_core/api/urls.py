from django.apps import apps
from django.urls import include, path

from apps.public_site.agent_discovery import public_openapi_schema

from .views import client_config, client_error, live, ready

app_name = "platform_core"

urlpatterns = [
    path("health/live", live, name="health-live"),
    path("health/ready", ready, name="health-ready"),
    path("client/config", client_config, name="client-config"),
    path("public/openapi.json", public_openapi_schema, name="public-openapi"),
    path("telemetry/client-errors", client_error, name="client-error"),
    path("", include("apps.accounts.urls")),
    path("", include("apps.focus.urls")),
    path("", include("apps.files.urls")),
    path("", include("apps.content.urls")),
    path("", include("apps.discovery.urls")),
    path("", include("apps.progress.urls")),
    path("", include("apps.review.urls")),
    path("", include("apps.knowledge.urls")),
    path("", include("apps.study_plans.urls")),
    path("", include("apps.class_schedule.urls")),
    path("", include("apps.questions.urls")),
    path("", include("apps.assessments.urls")),
    path("", include("apps.community.urls")),
    path("", include("apps.moderation.urls")),
    path("", include("apps.xp.urls")),
    path("", include("apps.streaks.urls")),
    path("", include("apps.achievements.urls")),
    path("", include("apps.rankings.urls")),
    path("", include("apps.notifications.urls")),
    path("", include("apps.product_catalog.urls")),
    path("", include("apps.subscriptions.urls")),
    path("", include("apps.entitlements.urls")),
    path("", include("apps.offline.urls")),
    path("", include("apps.payments.urls")),
    path("", include("apps.invoices.urls")),
    path("", include("apps.refunds.urls")),
    path("", include("apps.provider_integrations.urls")),
    path("", include("apps.administration.urls")),
    path("", include("apps.analytics.urls")),
    path("", include("apps.biweekly.urls")),
    path("", include("apps.audit.urls")),
    path("", include("apps.reporting.urls")),
    path("", include("apps.operational_actions.urls")),
    path("", include("apps.system_configuration.urls")),
    path("", include("apps.admin_control.urls")),
    path("operations/admin/public-site/", include("apps.public_site.editor_urls")),
    path("", include("apps.feedback.urls")),
    path("", include("apps.intelligence.urls")),
]

# Cosmetics routes are registered when the app is installed; permissions gate access.
if apps.is_installed("apps.cosmetics"):
    urlpatterns += [path("", include("apps.cosmetics.urls"))]
