from .base import *  # noqa: F403
from .env import env, env_bool, env_list

DEBUG = True
ENVIRONMENT = "development"
SECRET_KEY = env("DJANGO_SECRET_KEY", "unsafe-local-only-key")
ALLOWED_HOSTS = env_list("DJANGO_ALLOWED_HOSTS", "localhost,127.0.0.1")
SESSION_COOKIE_SECURE = False
CSRF_COOKIE_SECURE = False
ACCOUNT_POLICY_VERSION = env("ACCOUNT_POLICY_VERSION", "2026.10")
EMAIL_BACKEND = env("DJANGO_EMAIL_BACKEND", "django.core.mail.backends.console.EmailBackend")
# Community is unlaunched and closed in production; development opts in so the
# implementation stays exercised while it waits.
COMMUNITY_ENABLED = env_bool("COMMUNITY_ENABLED", True)
FREE_ACCESS_V1_ENABLED = env_bool("FREE_ACCESS_V1_ENABLED", True)
DEMO_ACCOUNTS_ENABLED = env_bool("DEMO_ACCOUNTS_ENABLED", True)

if env_bool("LOCKIN_LOCAL_HTTPS_PREVIEW", False):
    # The loopback-only preview gateway validates the host and sets this header.
    DEBUG = False
    SESSION_COOKIE_SECURE = True
    CSRF_COOKIE_SECURE = True
    SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")
    EMAIL_BACKEND = "django.core.mail.backends.dummy.EmailBackend"
