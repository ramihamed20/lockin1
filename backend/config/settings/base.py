from pathlib import Path

from django.core.exceptions import ImproperlyConfigured

from .database import connection_max_age, database_options, resolve_database_target, resolve_sslmode
from .env import env, env_bool, env_int, env_list, secret_env
from .storage import storage_backend_name, storages_setting

BASE_DIR = Path(__file__).resolve().parents[2]

SECRET_KEY = env("DJANGO_SECRET_KEY", "unsafe-local-only-key")
OFFLINE_LEASE_ED25519_PRIVATE_KEY = secret_env("OFFLINE_LEASE_ED25519_PRIVATE_KEY", "")
DEBUG = False
ALLOWED_HOSTS: list[str] = []
ENVIRONMENT = "base"

INSTALLED_APPS = [
    "django.contrib.admin",
    "django.contrib.auth",
    "django.contrib.contenttypes",
    "django.contrib.sessions",
    "django.contrib.messages",
    "django.contrib.staticfiles",
    "rest_framework",
    "drf_spectacular",
    "platform_core.apps.PlatformCoreConfig",
    "apps.accounts.apps.AccountsConfig",
    "apps.focus.apps.FocusConfig",
    "apps.discovery.apps.DiscoveryConfig",
    "apps.education.apps.EducationConfig",
    "apps.files.apps.FilesConfig",
    "apps.content.apps.ContentConfig",
    "apps.telegram_content.apps.TelegramContentConfig",
    "apps.questions.apps.QuestionsConfig",
    "apps.assessments.apps.AssessmentsConfig",
    "apps.progress.apps.ProgressConfig",
    "apps.review.apps.ReviewConfig",
    "apps.knowledge.apps.KnowledgeConfig",
    "apps.study_plans.apps.StudyPlansConfig",
    "apps.class_schedule.apps.ClassScheduleConfig",
    "apps.biweekly.apps.BiweeklyConfig",
    "apps.community.apps.CommunityConfig",
    "apps.moderation.apps.ModerationConfig",
    "apps.xp.apps.XpConfig",
    "apps.streaks.apps.StreaksConfig",
    "apps.achievements.apps.AchievementsConfig",
    "apps.rankings.apps.RankingsConfig",
    "apps.notifications.apps.NotificationsConfig",
    "apps.motivation_integrations.apps.MotivationIntegrationsConfig",
    "apps.product_catalog.apps.ProductCatalogConfig",
    "apps.subscriptions.apps.SubscriptionsConfig",
    "apps.entitlements.apps.EntitlementsConfig",
    "apps.offline.apps.OfflineConfig",
    "apps.payments.apps.PaymentsConfig",
    "apps.invoices.apps.InvoicesConfig",
    "apps.refunds.apps.RefundsConfig",
    "apps.provider_integrations.apps.ProviderIntegrationsConfig",
    "apps.commerce_integrations.apps.CommerceIntegrationsConfig",
    "apps.audit.apps.AuditConfig",
    "apps.administration.apps.AdministrationConfig",
    "apps.system_configuration.apps.SystemConfigurationConfig",
    "apps.analytics.apps.AnalyticsConfig",
    "apps.reporting.apps.ReportingConfig",
    "apps.operational_actions.apps.OperationalActionsConfig",
    "apps.operations_integrations.apps.OperationsIntegrationsConfig",
    "apps.admin_control.apps.AdminControlConfig",
    "apps.feedback.apps.FeedbackConfig",
    "apps.public_site",
    "apps.intelligence.apps.IntelligenceConfig",
]

MIDDLEWARE = [
    "django.middleware.security.SecurityMiddleware",
    # Outermost after security so it stamps every API response on the way out,
    # including error responses produced further down the chain.
    "platform_core.api.middleware.ApiNoStoreMiddleware",
    "platform_core.api.middleware.MobileApiCorsMiddleware",
    "platform_core.logging.middleware.RequestIdMiddleware",
    "platform_core.observability.middleware.OperationalTelemetryMiddleware",
    "django.contrib.sessions.middleware.SessionMiddleware",
    "django.middleware.locale.LocaleMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.csrf.CsrfViewMiddleware",
    "django.contrib.auth.middleware.AuthenticationMiddleware",
    # After authentication, because it needs request.user; before maintenance
    # and the views, so an expired ceiling is anonymous everywhere downstream.
    "apps.accounts.middleware.SlidingSessionMiddleware",
    "platform_core.maintenance.middleware.MaintenanceModeMiddleware",
    "django.contrib.messages.middleware.MessageMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
]

PUBLIC_SITE_SUPPORT_EMAIL = env("LOCKIN_SUPPORT_EMAIL", "lockin.support.team@gmail.com")
PUBLIC_SITE_GOOGLE_VERIFICATION = env("LOCKIN_GOOGLE_SITE_VERIFICATION")
PUBLIC_SITE_BING_VERIFICATION = env("LOCKIN_BING_SITE_VERIFICATION")

ROOT_URLCONF = "config.urls"
WSGI_APPLICATION = "config.wsgi.application"
ASGI_APPLICATION = "config.asgi.application"

TEMPLATES = [
    {
        "BACKEND": "django.template.backends.django.DjangoTemplates",
        "DIRS": [],
        "APP_DIRS": True,
        "OPTIONS": {
            "context_processors": [
                "django.template.context_processors.request",
                "django.contrib.auth.context_processors.auth",
                "django.contrib.messages.context_processors.messages",
            ],
        },
    },
]

DATABASE_TARGET = resolve_database_target(
    default_name="lockin",
    default_user="lockin",
    default_password="replace-this-local-password",  # noqa: S106 - local placeholder only
    default_host="127.0.0.1",
)
DATABASES = {
    "default": {
        "ENGINE": "django.db.backends.postgresql",
        "NAME": DATABASE_TARGET.name,
        "USER": DATABASE_TARGET.user,
        "PASSWORD": DATABASE_TARGET.password,
        "HOST": DATABASE_TARGET.host,
        "PORT": DATABASE_TARGET.port,
        "CONN_MAX_AGE": connection_max_age(0),
        "OPTIONS": database_options(
            application_name="lockin-api",
            sslmode=resolve_sslmode(DATABASE_TARGET, default="prefer"),
            statement_timeout_ms=-1,
            lock_timeout_ms=-1,
        ),
    }
}

AUTH_USER_MODEL = "accounts.User"
AUTHENTICATION_BACKENDS = [
    "apps.accounts.authentication.LockinModelBackend",
    "django.contrib.auth.backends.ModelBackend",
]

ACCOUNT_POLICY_VERSION = env("ACCOUNT_POLICY_VERSION", "2026.10")
if ACCOUNT_POLICY_VERSION == "2026.12":
    raise ImproperlyConfigured("Policy 2026.12 is a review candidate and cannot be activated.")
LEGACY_RECHARGE_NEW_PURCHASES_PAUSED = env_bool("LEGACY_RECHARGE_NEW_PURCHASES_PAUSED", False)
USER_POLICY_EFFECTIVE_AT = env("USER_POLICY_EFFECTIVE_AT")
# A six-digit code, not a link: short-lived on purpose, because a million
# possibilities only stay safe while the window to guess them is small.
ACCOUNT_EMAIL_VERIFICATION_TTL_SECONDS = env_int("ACCOUNT_EMAIL_VERIFICATION_TTL_SECONDS", 600)
# The wait the screen counts down and the server holds to.
ACCOUNT_VERIFICATION_RESEND_COOLDOWN_SECONDS = env_int(
    "ACCOUNT_VERIFICATION_RESEND_COOLDOWN_SECONDS", 60
)
ACCOUNT_PASSWORD_RESET_TTL_SECONDS = env_int("ACCOUNT_PASSWORD_RESET_TTL_SECONDS", 3_600)
ACCOUNT_EMAIL_CHANGE_TTL_SECONDS = env_int("ACCOUNT_EMAIL_CHANGE_TTL_SECONDS", 3_600)
ACCOUNT_DELETION_CONFIRM_TTL_SECONDS = env_int("ACCOUNT_DELETION_CONFIRM_TTL_SECONDS", 86_400)
ACCOUNT_DELETION_POLICY_VERSION = env("ACCOUNT_DELETION_POLICY_VERSION")
# Explicit cohort-to-content mappings are introduced in a two-stage rollout.
# Keep this off only while production mappings are audited and populated; once
# enabled, an ordinary learner with no matching mapping is denied (fail closed).
COHORT_CONTENT_ENFORCEMENT = env_bool("COHORT_CONTENT_ENFORCEMENT", False)
# Sessions slide on authenticated activity and stop at an absolute ceiling.
#
# ACCOUNT_SESSION_AGE_SECONDS is the idle window: how long a session survives
# with no activity. ACCOUNT_SESSION_ABSOLUTE_AGE_SECONDS is measured from
# sign-in and is never extended, so it bounds how long a stolen cookie can be
# useful no matter how busy the session looks.
#
#   ordinary sign-in   idle 12 hours, absolute  7 days
#   "remember me"      idle 30 days,  absolute 90 days
#
# Both ceilings are new; before this a session was a single fixed window and had
# no upper bound beyond it. See apps/accounts/middleware.py.
ACCOUNT_SESSION_AGE_SECONDS = env_int("ACCOUNT_SESSION_AGE_SECONDS", 43_200)
ACCOUNT_SESSION_ABSOLUTE_AGE_SECONDS = env_int("ACCOUNT_SESSION_ABSOLUTE_AGE_SECONDS", 604_800)
ACCOUNT_REMEMBER_SESSION_AGE_SECONDS = env_int("ACCOUNT_REMEMBER_SESSION_AGE_SECONDS", 2_592_000)
ACCOUNT_REMEMBER_SESSION_ABSOLUTE_AGE_SECONDS = env_int(
    "ACCOUNT_REMEMBER_SESSION_ABSOLUTE_AGE_SECONDS", 7_776_000
)
# How often an active session may be re-saved. One write per interval per active
# reader, rather than one per request.
ACCOUNT_SESSION_SLIDE_INTERVAL_SECONDS = env_int("ACCOUNT_SESSION_SLIDE_INTERVAL_SECONDS", 300)
ACCOUNT_LOGIN_WINDOW_SECONDS = env_int("ACCOUNT_LOGIN_WINDOW_SECONDS", 900)
ACCOUNT_LOGIN_ATTEMPT_LIMIT = env_int("ACCOUNT_LOGIN_ATTEMPT_LIMIT", 5)
ACCOUNT_LOGIN_ACCOUNT_ATTEMPT_LIMIT = env_int("ACCOUNT_LOGIN_ACCOUNT_ATTEMPT_LIMIT", 10)
# Per-account and per-(email, IP) budgets remain strict (5/10 per 15m). The
# IP-only source ceiling is sized for shared campus Wi-Fi and carrier-grade NAT.
ACCOUNT_LOGIN_SOURCE_ATTEMPT_LIMIT = env_int("ACCOUNT_LOGIN_SOURCE_ATTEMPT_LIMIT", 120)
ACCOUNT_SENSITIVE_WINDOW_SECONDS = env_int("ACCOUNT_SENSITIVE_WINDOW_SECONDS", 900)
ACCOUNT_SENSITIVE_REQUEST_LIMIT = env_int("ACCOUNT_SENSITIVE_REQUEST_LIMIT", 5)
ACCOUNT_SENSITIVE_SOURCE_REQUEST_LIMIT = env_int("ACCOUNT_SENSITIVE_SOURCE_REQUEST_LIMIT", 120)
# OAuth starts allocate a short-lived state, not an account credential attempt.
ACCOUNT_OAUTH_START_WINDOW_SECONDS = env_int("ACCOUNT_OAUTH_START_WINDOW_SECONDS", 900)
ACCOUNT_OAUTH_START_PROVIDER_LIMIT = env_int("ACCOUNT_OAUTH_START_PROVIDER_LIMIT", 120)
ACCOUNT_OAUTH_START_SOURCE_LIMIT = env_int("ACCOUNT_OAUTH_START_SOURCE_LIMIT", 120)
ACCOUNT_PASSWORD_RESET_CODE_TTL_SECONDS = env_int("ACCOUNT_PASSWORD_RESET_CODE_TTL_SECONDS", 600)
OPERATIONAL_DATA_RETENTION_DAYS = env_int("OPERATIONAL_DATA_RETENTION_DAYS", 30)
OPERATIONS_SCHEDULER_POLL_SECONDS = env_int("OPERATIONS_SCHEDULER_POLL_SECONDS", 15)
OPERATIONS_JOB_LEASE_SECONDS = env_int("OPERATIONS_JOB_LEASE_SECONDS", 7200)
NOTIFICATION_SCHEDULER_INTERVAL_SECONDS = env_int("NOTIFICATION_SCHEDULER_INTERVAL_SECONDS", 60)
ACCOUNT_EMAIL_DELIVERY_INTERVAL_SECONDS = env_int("ACCOUNT_EMAIL_DELIVERY_INTERVAL_SECONDS", 10)
SUBSCRIPTION_SCHEDULER_INTERVAL_SECONDS = env_int("SUBSCRIPTION_SCHEDULER_INTERVAL_SECONDS", 900)
OPERATIONAL_CLEANUP_INTERVAL_SECONDS = env_int("OPERATIONAL_CLEANUP_INTERVAL_SECONDS", 3600)
# Entitlement state now converges inside the transaction that changes a
# subscription, so this is a repair pass rather than the primary mechanism. It
# still runs often, because the window it leaves open is a paying reader being
# refused: six hours was long enough for that to look like a broken product.
COMMERCE_RECONCILIATION_INTERVAL_SECONDS = env_int("COMMERCE_RECONCILIATION_INTERVAL_SECONDS", 900)
ANALYTICS_REBUILD_INTERVAL_SECONDS = env_int("ANALYTICS_REBUILD_INTERVAL_SECONDS", 86400)
MOTIVATION_REBUILD_INTERVAL_SECONDS = env_int("MOTIVATION_REBUILD_INTERVAL_SECONDS", 86400)
TRUSTED_PROXY_CIDRS = env_list("DJANGO_TRUSTED_PROXY_CIDRS")
PUBLIC_APP_URL = env("PUBLIC_APP_URL", "http://127.0.0.1:5173")
WEBAUTHN_RP_NAME = env("WEBAUTHN_RP_NAME", "Lock-in")
WEBAUTHN_RP_ID = env("WEBAUTHN_RP_ID", "")
WEBAUTHN_ALLOWED_ORIGINS = env_list("WEBAUTHN_ALLOWED_ORIGINS")
WEBAUTHN_CHALLENGE_TTL_SECONDS = env_int("WEBAUTHN_CHALLENGE_TTL_SECONDS", 300)
QR_LOGIN_CHALLENGE_TTL_SECONDS = env_int("QR_LOGIN_CHALLENGE_TTL_SECONDS", 120)
QR_LOGIN_POLL_INTERVAL_MS = env_int("QR_LOGIN_POLL_INTERVAL_MS", 2500)
ACCOUNT_QR_START_WINDOW_SECONDS = env_int("ACCOUNT_QR_START_WINDOW_SECONDS", 300)
ACCOUNT_QR_START_SOURCE_LIMIT = env_int("ACCOUNT_QR_START_SOURCE_LIMIT", 30)
ACCOUNT_QR_POLL_WINDOW_SECONDS = env_int("ACCOUNT_QR_POLL_WINDOW_SECONDS", 60)
ACCOUNT_QR_POLL_SOURCE_LIMIT = env_int("ACCOUNT_QR_POLL_SOURCE_LIMIT", 60)
ACCOUNT_QR_ACTION_WINDOW_SECONDS = env_int("ACCOUNT_QR_ACTION_WINDOW_SECONDS", 300)
ACCOUNT_QR_ACTION_LIMIT = env_int("ACCOUNT_QR_ACTION_LIMIT", 30)
GOOGLE_OAUTH_CLIENT_ID = env("GOOGLE_OAUTH_CLIENT_ID")
GOOGLE_OAUTH_CLIENT_SECRET = secret_env("GOOGLE_OAUTH_CLIENT_SECRET")
GOOGLE_OAUTH_REDIRECT_URI = env("GOOGLE_OAUTH_REDIRECT_URI")
APPLE_OAUTH_SERVICES_ID = env("APPLE_OAUTH_SERVICES_ID")
APPLE_OAUTH_TEAM_ID = env("APPLE_OAUTH_TEAM_ID")
APPLE_OAUTH_KEY_ID = env("APPLE_OAUTH_KEY_ID")
APPLE_OAUTH_PRIVATE_KEY = secret_env("APPLE_OAUTH_PRIVATE_KEY")
APPLE_OAUTH_REDIRECT_URI = env("APPLE_OAUTH_REDIRECT_URI")
TELEGRAM_LOGIN_ENABLED = env_bool("TELEGRAM_LOGIN_ENABLED", False)
TELEGRAM_CLIENT_ID = env("TELEGRAM_CLIENT_ID")
TELEGRAM_CLIENT_SECRET = secret_env("TELEGRAM_CLIENT_SECRET")
TELEGRAM_REDIRECT_URI = env("TELEGRAM_REDIRECT_URI")
TELEGRAM_OIDC_ISSUER = env("TELEGRAM_OIDC_ISSUER", "https://oauth.telegram.org")
TELEGRAM_OIDC_DISCOVERY_URL = env(
    "TELEGRAM_OIDC_DISCOVERY_URL",
    "https://oauth.telegram.org/.well-known/openid-configuration",
)
TELEGRAM_OIDC_AUTHORIZATION_URL = env(
    "TELEGRAM_OIDC_AUTHORIZATION_URL",
    "https://oauth.telegram.org/auth",
)
TELEGRAM_OIDC_TOKEN_URL = env(
    "TELEGRAM_OIDC_TOKEN_URL",
    "https://oauth.telegram.org/token",
)
TELEGRAM_OIDC_JWKS_URL = env(
    "TELEGRAM_OIDC_JWKS_URL",
    "https://oauth.telegram.org/.well-known/jwks.json",
)
ACCOUNT_RECENT_AUTH_MAX_AGE_SECONDS = env_int("ACCOUNT_RECENT_AUTH_MAX_AGE_SECONDS", 900)
OAUTH_FLOW_TTL_SECONDS = env_int("OAUTH_FLOW_TTL_SECONDS", 600)
OAUTH_HTTP_TIMEOUT_SECONDS = env_int("OAUTH_HTTP_TIMEOUT_SECONDS", 10)
DEFAULT_FROM_EMAIL = env("DEFAULT_FROM_EMAIL", "Lock-in <no-reply@localhost>")
EMAIL_BACKEND = env("DJANGO_EMAIL_BACKEND", "django.core.mail.backends.console.EmailBackend")
EMAIL_HOST = env("EMAIL_HOST")
EMAIL_PORT = env_int("EMAIL_PORT", 587)
EMAIL_HOST_USER = env("EMAIL_HOST_USER")
EMAIL_HOST_PASSWORD = secret_env("EMAIL_HOST_PASSWORD")
EMAIL_USE_TLS = env_bool("EMAIL_USE_TLS", True)
EMAIL_USE_SSL = env_bool("EMAIL_USE_SSL", False)
EMAIL_TIMEOUT = env_int("EMAIL_TIMEOUT_SECONDS", 10)
OBSERVABILITY_STATSD_HOST = env("OBSERVABILITY_STATSD_HOST")
OBSERVABILITY_STATSD_PORT = env_int("OBSERVABILITY_STATSD_PORT", 8125)
OBSERVABILITY_METRIC_PREFIX = env("OBSERVABILITY_METRIC_PREFIX", "lockin")
OBSERVABILITY_ERROR_WEBHOOK_URL = env("OBSERVABILITY_ERROR_WEBHOOK_URL")
OBSERVABILITY_ERROR_WEBHOOK_TOKEN = secret_env("OBSERVABILITY_ERROR_WEBHOOK_TOKEN")
OBSERVABILITY_ERROR_TIMEOUT_SECONDS = env_int("OBSERVABILITY_ERROR_TIMEOUT_SECONDS", 3)
CLIENT_ERROR_SOURCE_LIMIT_PER_HOUR = env_int("CLIENT_ERROR_SOURCE_LIMIT_PER_HOUR", 30)

AUTH_PASSWORD_VALIDATORS: list[dict[str, object]] = [
    {"NAME": "django.contrib.auth.password_validation.UserAttributeSimilarityValidator"},
    {"NAME": "django.contrib.auth.password_validation.MinimumLengthValidator"},
    {"NAME": "django.contrib.auth.password_validation.CommonPasswordValidator"},
    {"NAME": "django.contrib.auth.password_validation.NumericPasswordValidator"},
]

LANGUAGE_CODE = "en"
LANGUAGES = [("en", "English"), ("ar", "Arabic")]
TIME_ZONE = "UTC"
USE_I18N = True
USE_TZ = True

STATIC_URL = "/static/"
STATIC_ROOT = BASE_DIR / "staticfiles"
MEDIA_ROOT = BASE_DIR / "media"
# Managed files are never served from a static path. Every read goes through the
# API so entitlement and scan state are enforced on each request.
MEDIA_URL = "/unserved-media/"
STORAGE_BACKEND = storage_backend_name()
STORAGES = storages_setting(
    static_backend="django.contrib.staticfiles.storage.StaticFilesStorage",
)
# A verified local copy of each delivered private object, shared by every
# reader, so a sheet opened once is read from disk afterwards rather than from
# object storage (platform_core/object_cache.py). 0 turns it off; production
# turns it on.
MANAGED_OBJECT_CACHE_DIR = env("MANAGED_OBJECT_CACHE_DIR", str(MEDIA_ROOT / "object-cache"))
MANAGED_OBJECT_CACHE_MAX_BYTES = env_int("MANAGED_OBJECT_CACHE_MAX_BYTES", 0)
# Feature-flagged Nginx X-Accel-Redirect offload for verified local object_cache
# hits. Disabled by default so Django StreamingHttpResponse remains the fallback.
FILES_X_ACCEL_REDIRECT_ENABLED = env_bool("FILES_X_ACCEL_REDIRECT_ENABLED", False)
FILES_X_ACCEL_INTERNAL_PREFIX = env("FILES_X_ACCEL_INTERNAL_PREFIX", "/_internal/object-cache/")
# Offload single-question written AI grading from HTTP workers to operations-scheduler.
WRITTEN_PRACTICE_ASYNC_GRADING_ENABLED = env_bool("WRITTEN_PRACTICE_ASYNC_GRADING_ENABLED", False)
# Spaced-repetition evolution feature flags (shadow/opt-in until owner activation).
REVIEW_RESURFACE_DUE_HIDDEN_ENABLED = env_bool("REVIEW_RESURFACE_DUE_HIDDEN_ENABLED", False)
REVIEW_SCHEDULER_VERSION = env("REVIEW_SCHEDULER_VERSION", "legacy_v1")
DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"

CONTENT_MAX_PDF_BYTES = env_int("CONTENT_MAX_PDF_BYTES", 50 * 1024 * 1024)
CONTENT_MAX_AUDIO_BYTES = env_int("CONTENT_MAX_AUDIO_BYTES", 100 * 1024 * 1024)
PERSONAL_SHEET_MAX_BYTES = env_int("PERSONAL_SHEET_MAX_BYTES", 20 * 1024 * 1024)
PERSONAL_SHEETS_MAX_PER_ACCOUNT = env_int("PERSONAL_SHEETS_MAX_PER_ACCOUNT", 20)
ANNOTATION_SHARE_MAX_BYTES = env_int("ANNOTATION_SHARE_MAX_BYTES", 25 * 1024 * 1024)
ANNOTATION_COPIES_MAX_PER_ACCOUNT = env_int("ANNOTATION_COPIES_MAX_PER_ACCOUNT", 20)
PRACTICE_IMAGE_MAX_BYTES = env_int("PRACTICE_IMAGE_MAX_BYTES", 8 * 1024 * 1024)
PRACTICE_SLIDES_MAX_PER_SET = env_int("PRACTICE_SLIDES_MAX_PER_SET", 200)
# Lo-Fi scenes are short clips the player loops on the client, so a few seconds
# to a few minutes is all one ever needs; nothing longer is stored.
PAPER_WORKSPACE_MEDIA_MAX_BYTES = env_int("PAPER_WORKSPACE_MEDIA_MAX_BYTES", 80 * 1024 * 1024)
LOFI_VIDEO_MIN_SECONDS = env_int("LOFI_VIDEO_MIN_SECONDS", 2)
LOFI_VIDEO_MAX_SECONDS = env_int("LOFI_VIDEO_MAX_SECONDS", 300)
CONTENT_REQUIRE_CLEAN_SCAN = env_bool("CONTENT_REQUIRE_CLEAN_SCAN", False)
FILE_SCAN_HOST = env("FILE_SCAN_HOST", "127.0.0.1")
FILE_SCAN_PORT = env_int("FILE_SCAN_PORT", 3310)
FILE_SCAN_CONNECT_TIMEOUT_SECONDS = env_int("FILE_SCAN_CONNECT_TIMEOUT_SECONDS", 5)
FILE_SCAN_READ_TIMEOUT_SECONDS = env_int("FILE_SCAN_READ_TIMEOUT_SECONDS", 120)
FILE_SCAN_CHUNK_BYTES = env_int("FILE_SCAN_CHUNK_BYTES", 64 * 1024)
FILE_SCAN_MAX_ATTEMPTS = env_int("FILE_SCAN_MAX_ATTEMPTS", 3)
FILE_SCAN_RETRY_BASE_SECONDS = env_int("FILE_SCAN_RETRY_BASE_SECONDS", 30)
FILE_SCAN_RETRY_MAX_SECONDS = env_int("FILE_SCAN_RETRY_MAX_SECONDS", 900)
FILE_SCAN_CLAIM_TIMEOUT_SECONDS = env_int("FILE_SCAN_CLAIM_TIMEOUT_SECONDS", 300)
FILE_SCAN_WORKER_INTERVAL_SECONDS = env_int("FILE_SCAN_WORKER_INTERVAL_SECONDS", 10)
FILE_SCAN_BATCH_SIZE = env_int("FILE_SCAN_BATCH_SIZE", 8)

# Community is implemented but not launched: the front end shows "coming soon"
# and the API stays closed unless a deployment says otherwise. Off by default so
# a new environment cannot expose it by omission; development and tests opt in.
COMMUNITY_ENABLED = env_bool("COMMUNITY_ENABLED", False)
# Study Plan 2.0 is opt-in. A nonempty allowlist restricts an enabled pilot.
STUDY_PLAN_V2_ENABLED = env_bool("STUDY_PLAN_V2_ENABLED", False)
STUDY_PLAN_V2_USER_IDS = env_list("STUDY_PLAN_V2_USER_IDS")
# Study Plan 3.0 is opt-in (cohort rollout rules take precedence when present).
STUDY_PLAN_V3_ENABLED = env_bool("STUDY_PLAN_V3_ENABLED", False)
STUDY_PLAN_V3_USER_IDS = env_list("STUDY_PLAN_V3_USER_IDS")
# Temporary MVP safety fences (recommendation-only Intelligence & single active V3 plan).
STUDY_PLAN_V3_SINGLE_ACTIVE_PLAN_MVP = env_bool("STUDY_PLAN_V3_SINGLE_ACTIVE_PLAN_MVP", True)
INTELLIGENCE_PLAN_PATCH_MUTATIONS_ENABLED = env_bool(
    "INTELLIGENCE_PLAN_PATCH_MUTATIONS_ENABLED", False
)
COMMUNITY_DISCUSSION_RATE_WINDOW_SECONDS = env_int("COMMUNITY_DISCUSSION_RATE_WINDOW_SECONDS", 300)
COMMUNITY_DISCUSSION_RATE_LIMIT = env_int("COMMUNITY_DISCUSSION_RATE_LIMIT", 5)
COMMUNITY_COMMENT_RATE_WINDOW_SECONDS = env_int("COMMUNITY_COMMENT_RATE_WINDOW_SECONDS", 300)
COMMUNITY_COMMENT_RATE_LIMIT = env_int("COMMUNITY_COMMENT_RATE_LIMIT", 20)
COMMUNITY_EDIT_RATE_WINDOW_SECONDS = env_int("COMMUNITY_EDIT_RATE_WINDOW_SECONDS", 300)
COMMUNITY_EDIT_RATE_LIMIT = env_int("COMMUNITY_EDIT_RATE_LIMIT", 30)
MODERATION_REPORT_RATE_WINDOW_SECONDS = env_int("MODERATION_REPORT_RATE_WINDOW_SECONDS", 600)
MODERATION_REPORT_RATE_LIMIT = env_int("MODERATION_REPORT_RATE_LIMIT", 10)

# Every account's 14-day report cycle starts on the later of this instant and its
# sign-up day, so the first Biweekly PDF always arrives two weeks after either.
# Moving it after reports exist shifts the cycle of every account that began here.
BIWEEKLY_LAUNCH_AT = env("BIWEEKLY_LAUNCH_AT", "2026-10-01T00:00:00+00:00")

DEFAULT_TRIAL_PLAN_CODE = env("DEFAULT_TRIAL_PLAN_CODE", "lockin_trial")
# Lock-in Free Access 1.0 replaces time-limited free trials with permanent
# first-sheet-free access per subject. Enabled by default; an explicit
# rollback flag NEVER re-enables new trial creation.
FREE_ACCESS_V1_ENABLED = env_bool("FREE_ACCESS_V1_ENABLED", True)
FREE_TRIAL_CREATION_ENABLED = False
FREE_ACCESS_WRITTEN_AI_DAILY_LIMIT = env_int("FREE_ACCESS_WRITTEN_AI_DAILY_LIMIT", 10)
FREE_ACCESS_WRITTEN_AI_GLOBAL_DAILY_LIMIT = env_int(
    "FREE_ACCESS_WRITTEN_AI_GLOBAL_DAILY_LIMIT", 500
)
PAYMENT_PROVIDER = env("PAYMENT_PROVIDER", "none")
PAYMENT_FAKE_WEBHOOK_SECRET = env("PAYMENT_FAKE_WEBHOOK_SECRET", "")
PAYMENT_WEBHOOK_TOLERANCE_SECONDS = env_int("PAYMENT_WEBHOOK_TOLERANCE_SECONDS", 300)
PAYMENT_WEBHOOK_MAX_BYTES = env_int("PAYMENT_WEBHOOK_MAX_BYTES", 65_536)
PAYMENT_CODE_ENCRYPTION_KEY = secret_env("PAYMENT_CODE_ENCRYPTION_KEY")
MANUAL_PAYMENT_RATE_WINDOW_SECONDS = env_int("MANUAL_PAYMENT_RATE_WINDOW_SECONDS", 3_600)
MANUAL_PAYMENT_RATE_LIMIT = env_int("MANUAL_PAYMENT_RATE_LIMIT", 5)
TELEGRAM_BOT_TOKEN = secret_env("TELEGRAM_BOT_TOKEN")
TELEGRAM_ADMIN_CHAT_ID = env("TELEGRAM_ADMIN_CHAT_ID")
TELEGRAM_PAYMENT_CHAT_ID = env("TELEGRAM_PAYMENT_CHAT_ID")
TELEGRAM_HTTP_TIMEOUT_SECONDS = env_int("TELEGRAM_HTTP_TIMEOUT_SECONDS", 5)
# Shared secret echoed by Telegram in X-Telegram-Bot-Api-Secret-Token on every
# webhook delivery. It is the only thing that makes the webhook URL more than a
# guessable public endpoint, so an unset value disables callback handling
# entirely rather than accepting unauthenticated updates.
TELEGRAM_WEBHOOK_SECRET_TOKEN = secret_env("TELEGRAM_WEBHOOK_SECRET_TOKEN")
# YouTube Data API key for Paper Workspace search. Server-side only: it is
# never serialized to a client. Empty disables in-app search (links still play).
YOUTUBE_API_KEY = secret_env("YOUTUBE_API_KEY")
YOUTUBE_HTTP_TIMEOUT_SECONDS = env_int("YOUTUBE_HTTP_TIMEOUT_SECONDS", 5)
SUBSCRIPTION_SCHEDULER_INTERVAL_SECONDS = env_int("SUBSCRIPTION_SCHEDULER_INTERVAL_SECONDS", 900)
OBSERVABILITY_SLOW_REQUEST_MS = env_int("OBSERVABILITY_SLOW_REQUEST_MS", 1000)

DATA_UPLOAD_MAX_MEMORY_SIZE = env_int("DJANGO_DATA_UPLOAD_MAX_MEMORY_BYTES", 2_621_440)
FILE_UPLOAD_MAX_MEMORY_SIZE = env_int("DJANGO_FILE_UPLOAD_MAX_MEMORY_BYTES", 2_621_440)
DATA_UPLOAD_MAX_NUMBER_FIELDS = env_int("DJANGO_DATA_UPLOAD_MAX_NUMBER_FIELDS", 1_000)
DATA_UPLOAD_MAX_NUMBER_FILES = env_int("DJANGO_DATA_UPLOAD_MAX_NUMBER_FILES", 10)
PROFILE_AVATAR_MAX_BYTES = env_int("PROFILE_AVATAR_MAX_BYTES", 5 * 1024 * 1024)
FILE_UPLOAD_PERMISSIONS = 0o640
FILE_UPLOAD_DIRECTORY_PERMISSIONS = 0o750

SESSION_COOKIE_HTTPONLY = True
SESSION_COOKIE_SAMESITE = "Lax"
CSRF_COOKIE_HTTPONLY = False
CSRF_COOKIE_SAMESITE = "Lax"
CSRF_TRUSTED_ORIGINS = env_list("DJANGO_CSRF_TRUSTED_ORIGINS")
X_FRAME_OPTIONS = "DENY"
SECURE_CONTENT_TYPE_NOSNIFF = True
SECURE_REFERRER_POLICY = "strict-origin-when-cross-origin"
SECURE_CROSS_ORIGIN_OPENER_POLICY = "same-origin"
EXPOSE_API_DOCS = True

REST_FRAMEWORK = {
    "DEFAULT_PARSER_CLASSES": [
        "platform_core.api.parsers.BoundedJSONParser",
        "rest_framework.parsers.FormParser",
        "rest_framework.parsers.MultiPartParser",
    ],
    "DEFAULT_AUTHENTICATION_CLASSES": [
        "apps.accounts.authentication.MobileBearerTokenAuthentication",
        "apps.accounts.authentication.CsrfEnforcedSessionAuthentication",
    ],
    "DEFAULT_PERMISSION_CLASSES": [
        "rest_framework.permissions.IsAuthenticated",
        "platform_core.api.permissions.FeatureEnabledPermission",
        "apps.entitlements.access_permissions.DemoFinancialIsolationPermission",
        "apps.entitlements.access_permissions.SubscriptionProtectedPermission",
    ],
    "DEFAULT_PAGINATION_CLASS": "platform_core.api.pagination.LockinPagination",
    "PAGE_SIZE": 25,
    "EXCEPTION_HANDLER": "platform_core.api.exceptions.lockin_exception_handler",
    "DEFAULT_SCHEMA_CLASS": "platform_core.api.openapi.LockinAutoSchema",
    "DEFAULT_RENDERER_CLASSES": ["rest_framework.renderers.JSONRenderer"],
}

# Demo accounts are strictly disabled by default and fail-closed in Production.
DEMO_ACCOUNTS_ENABLED = False
DEMO_PROVISION_ATTEMPT_LIMIT = env_int("DEMO_PROVISION_ATTEMPT_LIMIT", 20)
DEMO_PROVISION_WINDOW_SECONDS = env_int("DEMO_PROVISION_WINDOW_SECONDS", 900)

SPECTACULAR_SETTINGS = {
    "TITLE": "Lock-in API",
    "DESCRIPTION": "Versioned API for the Lock-in university learning platform.",
    "VERSION": "1.0.0",
    "SERVE_INCLUDE_SCHEMA": False,
    "ENUM_NAME_OVERRIDES": {
        "QuestionDifficultyEnum": ("easy", "medium", "hard"),
        "CosmeticKindEnum": "apps.cosmetics.models.CosmeticProduct.Kind",
        "CatalogProductStatusEnum": "apps.cosmetics.models.CosmeticProduct.Status",
        "ExamKindEnum": "apps.study_plans.exam_models.ExamPeriod.Kind",
        "ExamScheduleStatusEnum": "apps.study_plans.exam_models.ExamPeriod.Status",
        "RefundReasonKindEnum": "apps.refunds.models.RefundClaim.Kind",
        "LocaleLanguageEnum": ("ar", "en"),
        "AssessmentModeEnum": "apps.assessments.models.QuizVersion.Mode",
        "StudyPlanStartModeEnum": "apps.study_plans.v3_models.StudyPlan.Mode",
        "ContentWorkflowStatusEnum": "apps.questions.models.Question.WorkflowStatus",
        "SubscriptionStatusEnum": "apps.subscriptions.models.Subscription.Status",
        "CommunityContextTypeEnum": "apps.community.models.LearningContextType",
        "FocusContextTypeEnum": "apps.focus.models.FocusSession.ContextType",
        "ModerationReportReasonEnum": "apps.moderation.models.Report.Reason",
        "FeedbackCategoryEnum": "apps.feedback.models.FeedbackSuggestion.Category",
        "NotificationCategoryEnum": "apps.notifications.models.Notification.Category",
        "ScheduleGroupEnum": ("A", "B"),
    },
}

LOGGING = {
    "version": 1,
    "disable_existing_loggers": False,
    "formatters": {
        "json": {"()": "platform_core.logging.formatters.JsonFormatter"},
    },
    "handlers": {
        "console": {"class": "logging.StreamHandler", "formatter": "json"},
    },
    "root": {
        "handlers": ["console"],
        "level": env("DJANGO_LOG_LEVEL", "INFO"),
    },
}

KNOWLEDGE_ENABLED = env_bool("KNOWLEDGE_ENABLED", True)
# Disabled until the owner enables a privacy-reviewed, source-grounded Explain pilot.
KNOWLEDGE_AI_ENABLED = env_bool("KNOWLEDGE_AI_ENABLED", False)
KNOWLEDGE_AI_ACCOUNT_ID = env("KNOWLEDGE_AI_ACCOUNT_ID", "")
KNOWLEDGE_AI_API_TOKEN = secret_env("KNOWLEDGE_AI_API_TOKEN", "")
KNOWLEDGE_AI_MODEL = env("KNOWLEDGE_AI_MODEL", "@cf/google/gemma-4-26b-a4b-it")
KNOWLEDGE_AI_USER_DAILY_LIMIT = env_int("KNOWLEDGE_AI_USER_DAILY_LIMIT", 50)
KNOWLEDGE_AI_USER_WEEKLY_LIMIT = env_int("KNOWLEDGE_AI_USER_WEEKLY_LIMIT", 200)
KNOWLEDGE_AI_SITE_DAILY_LIMIT = env_int("KNOWLEDGE_AI_SITE_DAILY_LIMIT", 300)

WRITTEN_EXAMS_ENABLED = env_bool("WRITTEN_EXAMS_ENABLED", False)
WRITTEN_EXAM_INTERVAL_SECONDS = env_int("WRITTEN_EXAM_INTERVAL_SECONDS", 15)
WRITTEN_AI_ENABLED = env_bool("WRITTEN_AI_ENABLED", False)
WRITTEN_AI_ACCOUNT_ID = env("WRITTEN_AI_ACCOUNT_ID", "")
WRITTEN_AI_API_TOKEN = secret_env("WRITTEN_AI_API_TOKEN", "")
WRITTEN_AI_MODEL = env("WRITTEN_AI_MODEL", "@cf/google/gemma-4-26b-a4b-it")
WRITTEN_AI_USER_DAILY_LIMIT = env_int("WRITTEN_AI_USER_DAILY_LIMIT", 10)
WRITTEN_AI_SITE_DAILY_LIMIT = env_int("WRITTEN_AI_SITE_DAILY_LIMIT", 300)
WRITTEN_AI_DAILY_NEURON_LIMIT = env_int("WRITTEN_AI_DAILY_NEURON_LIMIT", 9000)

# Google AI Studio (Free Tier only, $0 additional budget; key read strictly from backend env).
GOOGLE_AI_ENABLED = env_bool("GOOGLE_AI_ENABLED", False)
# Project billing and eligibility require independent operator verification.
GOOGLE_AI_FREE_MODELS = frozenset(
    model.strip() for model in env("GOOGLE_AI_FREE_MODELS", "").split(",") if model.strip()
)
# Keep closed until age, regional, provider and privacy review is complete.
GOOGLE_AI_STUDENT_APPROVED = env_bool("GOOGLE_AI_STUDENT_APPROVED", False)
# Legacy approval is retained for diagnostics only; plan context never leaves Lock-in.
STUDY_PLAN_CONTEXT_AI_APPROVED = False
# PDF text may leave Lock-in only for content licensed for the approved provider.
STARMO_APPROVED_PDF_CHECKSUMS = frozenset(
    checksum.strip().lower()
    for checksum in env("STARMO_APPROVED_PDF_CHECKSUMS", "").split(",")
    if checksum.strip()
)
GEMINI_API_KEY = secret_env("GEMINI_API_KEY", "")
GOOGLE_AI_PROJECT_ID = env("GOOGLE_AI_PROJECT_ID", "lookin-yt")
GOOGLE_AI_BASE_URL = env("GOOGLE_AI_BASE_URL", "https://generativelanguage.googleapis.com")
GOOGLE_AI_BILLING_TIER = "free_only"
GOOGLE_AI_SAFETY_RESERVE_PCT = env_int("GOOGLE_AI_SAFETY_RESERVE_PCT", 15)
GOOGLE_AI_USER_DAILY_LIMIT = env_int("GOOGLE_AI_USER_DAILY_LIMIT", 20)
GOOGLE_AI_CONNECT_TIMEOUT_SECONDS = env_int("GOOGLE_AI_CONNECT_TIMEOUT_SECONDS", 10)
GOOGLE_AI_RESPONSE_TIMEOUT_SECONDS = env_int("GOOGLE_AI_RESPONSE_TIMEOUT_SECONDS", 25)
GOOGLE_AI_EMBEDDING_DIMENSIONS = env_int("GOOGLE_AI_EMBEDDING_DIMENSIONS", 768)

# Optional behavioral starts remain off until device validation and owner activation.
START_RESCUE_ENABLED = env_bool("START_RESCUE_ENABLED", False)


# Optional Web Push. Private keys stay on the server and can use *_FILE secrets.
WEB_PUSH_ENABLED = env_bool("WEB_PUSH_ENABLED", False)
WEB_PUSH_VAPID_PRIVATE_KEY = secret_env("WEB_PUSH_VAPID_PRIVATE_KEY", "")
WEB_PUSH_VAPID_PUBLIC_KEY = env("WEB_PUSH_VAPID_PUBLIC_KEY", "")
WEB_PUSH_CONTACT = env("WEB_PUSH_CONTACT", "https://lockin.ly")

# Opening discovery never replaces server authorization. Existing runs remain recoverable.
LOCKIN_MODE_ENABLED = env_bool("LOCKIN_MODE_ENABLED", False)
LOCKIN_MODE_PILOT_USER_IDS = tuple(
    value.strip() for value in env("LOCKIN_MODE_PILOT_USER_IDS", "").split(",") if value.strip()
)

# Store 1.0, Lock Coin rewards, paid themes, and cross-college curriculum discovery
# remain independently gated and off by default in production until owner approval.
STORE_V1_ENABLED = env_bool("STORE_V1_ENABLED", False)
LOCK_COIN_REWARDS_ENABLED = env_bool("LOCK_COIN_REWARDS_ENABLED", False)
PAID_THEMES_ENABLED = env_bool("PAID_THEMES_ENABLED", False)
CURRICULUM_DISCOVERY_ENABLED = env_bool("CURRICULUM_DISCOVERY_ENABLED", False)

# Android / future iOS Capacitor client settings (isolated from web cookie auth).
MOBILE_CORS_ALLOWED_ORIGINS = env_list(
    "MOBILE_CORS_ALLOWED_ORIGINS",
    "https://app.lockin.ly,https://staging-app.lockin.ly,https://localhost,capacitor://localhost",
)
ANDROID_APP_PACKAGE_NAME = env("ANDROID_APP_PACKAGE_NAME", "ly.lockin.app")
ANDROID_APP_SHA256_CERT_FINGERPRINTS = env_list("ANDROID_APP_SHA256_CERT_FINGERPRINTS", "")

# Optional Firebase Cloud Messaging (FCM HTTP v1) for native Android push notifications.
FCM_PUSH_ENABLED = env_bool("FCM_PUSH_ENABLED", False)
FCM_PROJECT_ID = env("FCM_PROJECT_ID", "")
FCM_SERVICE_ACCOUNT_JSON = secret_env("FCM_SERVICE_ACCOUNT_JSON", "")
FCM_SERVICE_ACCOUNT_FILE = env("FCM_SERVICE_ACCOUNT_FILE", "")
FCM_HTTP_TIMEOUT_SECONDS = env_int("FCM_HTTP_TIMEOUT_SECONDS", 5)
