import re
from ipaddress import ip_network
from urllib.parse import urlparse

from django.core.exceptions import ImproperlyConfigured

from .base import *  # noqa: F403
from .database import (
    connection_max_age,
    database_options,
    resolve_database_target,
    resolve_sslmode,
)
from .env import env, env_bool, env_int, env_list, require_env, require_secret_env

DEBUG = False
ENVIRONMENT = "production"
DEMO_ACCOUNTS_ENABLED = False
# Store/Lock Coin use non-monetary balances and must migrate under the release owner.
# Keep the API explicitly disabled unless the operator enables Store 1.0.
INSTALLED_APPS = [*INSTALLED_APPS, "apps.cosmetics.apps.CosmeticsConfig"]  # noqa: F405
COSMETICS_API_ENABLED = env_bool("STORE_V1_ENABLED", False)

# Install the real wallet schema only on explicit operator opt-in.
# Synthetic routes remain disabled; writes require a separate explicit opt-in.
WALLET_PRODUCTION_SCHEMA_ENABLED = env_bool("WALLET_PRODUCTION_SCHEMA_ENABLED", False)
WALLET_PRODUCTION_READ_ENABLED = env_bool("WALLET_PRODUCTION_READ_ENABLED", False)
if WALLET_PRODUCTION_READ_ENABLED and not WALLET_PRODUCTION_SCHEMA_ENABLED:
    raise ImproperlyConfigured("Wallet production reads require the production schema.")
if WALLET_PRODUCTION_SCHEMA_ENABLED:
    INSTALLED_APPS = [*INSTALLED_APPS, "apps.wallet2.apps.Wallet2Config"]
WALLET_PRODUCTION_WRITES_ENABLED = env_bool("WALLET_PRODUCTION_WRITES_ENABLED", False)
WALLET2_ENABLED = WALLET_PRODUCTION_WRITES_ENABLED
WALLET2_STUDENT_API_ENABLED = WALLET2_ADMIN_API_ENABLED = WALLET2_ENABLED
WALLET2_TRANSFERS_ENABLED = WALLET2_ISSUANCE_ENABLED = WALLET2_ENABLED
WALLET2_CHECKOUT_ENABLED = WALLET2_REFUNDS_ENABLED = WALLET2_ENABLED
WALLET2_RENEWALS_ENABLED = WALLET2_UPGRADES_ENABLED = WALLET2_ENABLED
WALLET2_INSTALLMENTS_ENABLED = WALLET2_TRIAL_CONVERSION_ENABLED = WALLET2_ENABLED
WALLET3_LEDGER_ENABLED = WALLET3_RESTRICTIONS_ENABLED = WALLET2_ENABLED
_bank_funding_enabled = env_bool("WALLET_PRODUCTION_BANK_FUNDING_ENABLED", True)
WALLET3_BANK_STATEMENTS_ENABLED = WALLET2_ENABLED and _bank_funding_enabled
WALLET3_VOUCHER_BATCHES_ENABLED = WALLET3_BANK_STATEMENTS_ENABLED
WALLET2_PEER_TRANSFERS_ENABLED = WALLET2_ENABLED and env_bool(
    "WALLET_PRODUCTION_PEER_TRANSFERS_ENABLED", False
)
WALLET2_LIBYANA_DEMO_CARDS_ENABLED = False
WALLET3_GATEWAY_ENABLED = WALLET3_GATEWAY_SYNTHETIC_EVENTS_ENABLED = False
WALLET_PRODUCTION_LIBYANA_FUNDING_ENABLED = env_bool(
    "WALLET_PRODUCTION_LIBYANA_FUNDING_ENABLED", False
)
LIBYANA_AUTOPAY_AUTO_CREDIT_ENABLED = env_bool(
    "WALLET_PRODUCTION_LIBYANA_AUTO_CREDIT_ENABLED", False
)
WALLET3_BANK_REFUNDS_ENABLED = False
# Production device transport only: no wallet funding or test events.
WALLET_PRODUCTION_LIBYANA_GATEWAY_ENABLED = env_bool(
    "WALLET_PRODUCTION_LIBYANA_GATEWAY_ENABLED", False
)
WALLET_PRODUCTION_LIBYANA_GATEWAY_PRIVACY_KEY = ""
if WALLET_PRODUCTION_LIBYANA_GATEWAY_ENABLED:
    if (
        not WALLET_PRODUCTION_SCHEMA_ENABLED
        or not WALLET_PRODUCTION_READ_ENABLED
        or (WALLET_PRODUCTION_WRITES_ENABLED and not WALLET_PRODUCTION_LIBYANA_FUNDING_ENABLED)
    ):
        raise ImproperlyConfigured(
            "Libyana gateway requires the wallet schema and an explicit funding profile."
        )
    WALLET_PRODUCTION_LIBYANA_GATEWAY_PRIVACY_KEY = require_secret_env(
        "WALLET_PRODUCTION_LIBYANA_GATEWAY_PRIVACY_KEY"
    )
    if len(WALLET_PRODUCTION_LIBYANA_GATEWAY_PRIVACY_KEY.encode()) < 32:
        raise ImproperlyConfigured("Libyana gateway requires a separate production privacy key.")

# Separate, explicitly opted-in SMS funding mode. Never fabricate provider records.
WALLET_PRODUCTION_LIBYANA_SMS_AUTOPAY_ENABLED = env_bool(
    "WALLET_PRODUCTION_LIBYANA_SMS_AUTOPAY_ENABLED", False
)
WALLET_PRODUCTION_LIBYANA_SMS_DEVICE_ID = ""
if WALLET_PRODUCTION_LIBYANA_SMS_AUTOPAY_ENABLED:
    from uuid import UUID

    WALLET_PRODUCTION_LIBYANA_SMS_DEVICE_ID = require_env("WALLET_PRODUCTION_LIBYANA_SMS_DEVICE_ID")
    try:
        if (
            str(UUID(WALLET_PRODUCTION_LIBYANA_SMS_DEVICE_ID))
            != WALLET_PRODUCTION_LIBYANA_SMS_DEVICE_ID
        ):
            raise ValueError("Noncanonical device UUID")
    except ValueError as exc:
        raise ImproperlyConfigured("SMS AutoPay requires a dedicated device UUID.") from exc
    if (
        not WALLET_PRODUCTION_LIBYANA_FUNDING_ENABLED
        or _bank_funding_enabled
        or env_bool("WALLET_PRODUCTION_LIBYANA_EVIDENCE_ENABLED", False)
    ):
        raise ImproperlyConfigured("SMS-only funding must be an explicit separate Libyana profile.")

# Independent carrier evidence intake; does not authorize credit or enable SMS auto-pay.
WALLET_PRODUCTION_LIBYANA_EVIDENCE_ENABLED = env_bool(
    "WALLET_PRODUCTION_LIBYANA_EVIDENCE_ENABLED", False
)
WALLET_PRODUCTION_LIBYANA_STATEMENT_KEYS: dict[str, tuple[str, str]] = {}
if WALLET_PRODUCTION_LIBYANA_EVIDENCE_ENABLED:
    if not WALLET_PRODUCTION_SCHEMA_ENABLED:
        raise ImproperlyConfigured("Libyana settlement intake requires the wallet schema.")
    libyana_signer = require_env("WALLET_PRODUCTION_LIBYANA_SIGNER_ID")
    libyana_recipient = require_env("WALLET_PRODUCTION_LIBYANA_RECIPIENT_ALIAS")
    libyana_public_key = require_env("WALLET_PRODUCTION_LIBYANA_SIGNER_PUBLIC_KEY")
    if (
        not re.fullmatch(r"[a-z0-9][a-z0-9_-]{0,31}", libyana_signer)
        or not re.fullmatch(r"[a-z0-9][a-z0-9_-]{0,39}", libyana_recipient)
        or not re.fullmatch(r"[0-9a-f]{64}", libyana_public_key)
    ):
        raise ImproperlyConfigured("Libyana settlement signer configuration is invalid.")
    WALLET_PRODUCTION_LIBYANA_STATEMENT_KEYS = {
        libyana_signer: (libyana_recipient, libyana_public_key)
    }

if WALLET_PRODUCTION_LIBYANA_FUNDING_ENABLED and (
    not WALLET_PRODUCTION_WRITES_ENABLED
    or not WALLET_PRODUCTION_LIBYANA_GATEWAY_ENABLED
    or (
        not WALLET_PRODUCTION_LIBYANA_STATEMENT_KEYS
        and not WALLET_PRODUCTION_LIBYANA_SMS_AUTOPAY_ENABLED
    )
):
    raise ImproperlyConfigured(
        "Libyana funding needs a signed gateway and an explicit evidence mode."
    )
if LIBYANA_AUTOPAY_AUTO_CREDIT_ENABLED and not WALLET_PRODUCTION_LIBYANA_FUNDING_ENABLED:
    raise ImproperlyConfigured("Libyana automatic credit requires verified production funding.")

WALLET3_BANK_STATEMENT_KEYS: dict[str, tuple[str, str]] = {}
WALLET2_CODE_HMAC_KEY = ""
if WALLET_PRODUCTION_WRITES_ENABLED:
    if not WALLET_PRODUCTION_SCHEMA_ENABLED or not WALLET_PRODUCTION_READ_ENABLED:
        raise ImproperlyConfigured("Production wallet writes require the schema and read API.")
    if env_bool("LEGACY_RECHARGE_NEW_PURCHASES_PAUSED", False):
        raise ImproperlyConfigured("Preserve the legacy checkout during wallet rollout.")
    WALLET2_CODE_HMAC_KEY = require_secret_env("WALLET2_CODE_HMAC_KEY")
    if len(WALLET2_CODE_HMAC_KEY.encode("utf-8")) < 32 or WALLET2_CODE_HMAC_KEY.startswith(
        ("test-", "replace-", "unsafe-")
    ):
        raise ImproperlyConfigured("Production wallet requires a dedicated HMAC key.")
    if not WALLET3_BANK_STATEMENTS_ENABLED and not WALLET_PRODUCTION_LIBYANA_FUNDING_ENABLED:
        raise ImproperlyConfigured(
            "Production wallet requires an explicitly configured funding provider."
        )
if WALLET3_BANK_STATEMENTS_ENABLED:
    signer = require_env("WALLET_PRODUCTION_BANK_SIGNER_ID")
    recipient = require_env("WALLET_PRODUCTION_BANK_RECIPIENT_ALIAS")
    public_key = require_env("WALLET_PRODUCTION_BANK_SIGNER_PUBLIC_KEY")
    if (
        len(WALLET2_CODE_HMAC_KEY.encode("utf-8")) < 32
        or WALLET2_CODE_HMAC_KEY.startswith(("test-", "replace-", "unsafe-"))
        or not re.fullmatch(r"[a-z0-9][a-z0-9_-]{0,31}", signer)
        or not re.fullmatch(r"[a-z0-9][a-z0-9_-]{0,39}", recipient)
        or not re.fullmatch(r"[0-9a-f]{64}", public_key)
    ):
        raise ImproperlyConfigured("Production wallet requires a dedicated key and real signer.")
    WALLET3_BANK_STATEMENT_KEYS = {signer: (recipient, public_key)}

SECRET_KEY = require_secret_env("DJANGO_SECRET_KEY")
OFFLINE_LEASE_ED25519_PRIVATE_KEY = require_secret_env("OFFLINE_LEASE_ED25519_PRIVATE_KEY")
if len(SECRET_KEY) < 50 or SECRET_KEY.startswith(("unsafe-", "replace-", "test-")):
    raise ImproperlyConfigured("DJANGO_SECRET_KEY must be a strong production-only secret.")
ALLOWED_HOSTS = env_list("DJANGO_ALLOWED_HOSTS")
if not ALLOWED_HOSTS or "*" in ALLOWED_HOSTS:
    raise ImproperlyConfigured("DJANGO_ALLOWED_HOSTS must list explicit production hosts.")

ACCOUNT_POLICY_VERSION = require_env("ACCOUNT_POLICY_VERSION")
PUBLIC_APP_URL = require_env("PUBLIC_APP_URL")
public_url = urlparse(PUBLIC_APP_URL)
if public_url.scheme != "https" or not public_url.hostname or public_url.username:
    raise ImproperlyConfigured("PUBLIC_APP_URL must use HTTPS in production.")
if public_url.hostname not in ALLOWED_HOSTS:
    raise ImproperlyConfigured("PUBLIC_APP_URL host must be present in DJANGO_ALLOWED_HOSTS.")


def _validate_optional_oauth_provider(
    *, provider: str, values: dict[str, str], redirect_uri: str, expected_path: str
) -> None:
    configured_values = {key: value for key, value in values.items() if value}
    if not configured_values and not redirect_uri:
        return
    missing = [key for key, value in values.items() if not value]
    if not redirect_uri:
        missing.append("redirect URI")
    if missing:
        raise ImproperlyConfigured(
            f"{provider} OAuth is partially configured; missing {', '.join(missing)}."
        )
    redirect = urlparse(redirect_uri)
    if (
        redirect.scheme != "https"
        or redirect.netloc != public_url.netloc
        or redirect.path != expected_path
        or redirect.params
        or redirect.query
        or redirect.fragment
    ):
        raise ImproperlyConfigured(
            f"{provider} OAuth redirect URI must be the production HTTPS callback {expected_path}."
        )


_validate_optional_oauth_provider(
    provider="Google",
    values={
        "client ID": GOOGLE_OAUTH_CLIENT_ID,  # noqa: F405
        "client secret": GOOGLE_OAUTH_CLIENT_SECRET,  # noqa: F405
    },
    redirect_uri=GOOGLE_OAUTH_REDIRECT_URI,  # noqa: F405
    expected_path="/api/v1/auth/oauth/google/callback",
)
_validate_optional_oauth_provider(
    provider="Apple",
    values={
        "Services ID": APPLE_OAUTH_SERVICES_ID,  # noqa: F405
        "Team ID": APPLE_OAUTH_TEAM_ID,  # noqa: F405
        "Key ID": APPLE_OAUTH_KEY_ID,  # noqa: F405
        "private key": APPLE_OAUTH_PRIVATE_KEY,  # noqa: F405
    },
    redirect_uri=APPLE_OAUTH_REDIRECT_URI,  # noqa: F405
    expected_path="/api/v1/auth/oauth/apple/callback",
)
if TELEGRAM_LOGIN_ENABLED or any(  # noqa: F405
    (TELEGRAM_CLIENT_ID, TELEGRAM_CLIENT_SECRET, TELEGRAM_REDIRECT_URI)  # noqa: F405
):
    _validate_optional_oauth_provider(
        provider="Telegram",
        values={
            "client ID": TELEGRAM_CLIENT_ID,  # noqa: F405
            "client secret": TELEGRAM_CLIENT_SECRET,  # noqa: F405
        },
        redirect_uri=TELEGRAM_REDIRECT_URI,  # noqa: F405
        expected_path="/api/v1/auth/telegram/callback",
    )
    if TELEGRAM_LOGIN_ENABLED and not all(  # noqa: F405
        (TELEGRAM_CLIENT_ID, TELEGRAM_CLIENT_SECRET, TELEGRAM_REDIRECT_URI)  # noqa: F405
    ):
        raise ImproperlyConfigured(
            "Telegram OAuth is enabled without complete client ID, client secret, and redirect URI."
        )
CSRF_TRUSTED_ORIGINS = env_list("DJANGO_CSRF_TRUSTED_ORIGINS")
if not CSRF_TRUSTED_ORIGINS or any(
    urlparse(origin).scheme != "https"
    or not urlparse(origin).hostname
    or "*" in origin
    or urlparse(origin).username is not None
    or urlparse(origin).path
    or urlparse(origin).params
    or urlparse(origin).query
    or urlparse(origin).fragment
    for origin in CSRF_TRUSTED_ORIGINS
):
    raise ImproperlyConfigured(
        "DJANGO_CSRF_TRUSTED_ORIGINS must contain explicit HTTPS origins only."
    )
EMAIL_BACKEND = require_env("DJANGO_EMAIL_BACKEND")
DEFAULT_FROM_EMAIL = require_env("DEFAULT_FROM_EMAIL")
if "\n" in DEFAULT_FROM_EMAIL or "\r" in DEFAULT_FROM_EMAIL or "@" not in DEFAULT_FROM_EMAIL:
    raise ImproperlyConfigured("DEFAULT_FROM_EMAIL must be a valid single-line sender.")
if EMAIL_BACKEND in {
    "django.core.mail.backends.console.EmailBackend",
    "django.core.mail.backends.locmem.EmailBackend",
}:
    raise ImproperlyConfigured("Production requires a real email backend.")
if EMAIL_BACKEND == "django.core.mail.backends.smtp.EmailBackend":
    EMAIL_HOST = require_env("EMAIL_HOST")
    EMAIL_HOST_USER = require_env("EMAIL_HOST_USER")
    EMAIL_HOST_PASSWORD = require_secret_env("EMAIL_HOST_PASSWORD")
if EMAIL_USE_TLS and EMAIL_USE_SSL:  # noqa: F405
    raise ImproperlyConfigured("EMAIL_USE_TLS and EMAIL_USE_SSL cannot both be enabled.")

if PAYMENT_PROVIDER == "fake":  # noqa: F405
    raise ImproperlyConfigured("The fake payment provider cannot run in production.")
if PAYMENT_PROVIDER != "none":  # noqa: F405
    raise ImproperlyConfigured(
        "No production payment-provider adapter is installed. Keep PAYMENT_PROVIDER=none."
    )
PAYMENT_CODE_ENCRYPTION_KEY = require_secret_env("PAYMENT_CODE_ENCRYPTION_KEY")
if len(PAYMENT_CODE_ENCRYPTION_KEY) < 32 or PAYMENT_CODE_ENCRYPTION_KEY.startswith(
    ("replace-", "test-")
):
    raise ImproperlyConfigured(
        "PAYMENT_CODE_ENCRYPTION_KEY must be a strong, dedicated production secret."
    )
if bool(TELEGRAM_BOT_TOKEN) != bool(TELEGRAM_ADMIN_CHAT_ID or TELEGRAM_PAYMENT_CHAT_ID):  # noqa: F405
    raise ImproperlyConfigured(
        "Telegram payment forwarding requires both a bot token and administrator chat ID."
    )
# The webhook secret is optional -- a deployment may send notifications without
# accepting Approve/Reject callbacks -- but a weak one is worse than none, since
# it is the whole authentication of an endpoint that approves payments.
if TELEGRAM_WEBHOOK_SECRET_TOKEN:  # noqa: F405
    if not TELEGRAM_BOT_TOKEN:  # noqa: F405
        raise ImproperlyConfigured(
            "TELEGRAM_WEBHOOK_SECRET_TOKEN is set without a Telegram bot token."
        )
    if len(TELEGRAM_WEBHOOK_SECRET_TOKEN) < 32:  # noqa: F405
        raise ImproperlyConfigured("TELEGRAM_WEBHOOK_SECRET_TOKEN must be at least 32 characters.")
    # Telegram only accepts A-Z, a-z, 0-9, _ and - in this header value, so a
    # secret outside that set would be silently unusable.
    if not set(TELEGRAM_WEBHOOK_SECRET_TOKEN) <= set(  # noqa: F405
        "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-"
    ):
        raise ImproperlyConfigured(
            "TELEGRAM_WEBHOOK_SECRET_TOKEN may contain only letters, digits, underscore and dash."
        )
if not 60 <= SUBSCRIPTION_SCHEDULER_INTERVAL_SECONDS <= 86_400:  # noqa: F405
    raise ImproperlyConfigured(
        "SUBSCRIPTION_SCHEDULER_INTERVAL_SECONDS must be between 60 and 86400."
    )
if not OBSERVABILITY_STATSD_HOST:  # noqa: F405
    raise ImproperlyConfigured("OBSERVABILITY_STATSD_HOST is required in production.")
if not 1 <= OBSERVABILITY_STATSD_PORT <= 65_535:  # noqa: F405
    raise ImproperlyConfigured("OBSERVABILITY_STATSD_PORT must be a valid UDP port.")
error_webhook = urlparse(OBSERVABILITY_ERROR_WEBHOOK_URL)  # noqa: F405
if error_webhook.scheme != "https" or not error_webhook.hostname or error_webhook.username:
    raise ImproperlyConfigured(
        "OBSERVABILITY_ERROR_WEBHOOK_URL must be an operator-owned HTTPS endpoint."
    )
if len(OBSERVABILITY_ERROR_WEBHOOK_TOKEN) < 20:  # noqa: F405
    raise ImproperlyConfigured(
        "OBSERVABILITY_ERROR_WEBHOOK_TOKEN must be a dedicated production secret."
    )

# DATABASE_URL is the portable contract; explicit POSTGRES_* values still win so
# the one-shot release service can migrate under the owning role.
database_target = resolve_database_target()
missing_connection_fields = database_target.missing_fields()
if missing_connection_fields or not database_target.password:
    raise ImproperlyConfigured(
        "Production requires DATABASE_URL, or the complete POSTGRES_DB, POSTGRES_USER, "
        "POSTGRES_PASSWORD, POSTGRES_HOST and POSTGRES_PORT values."
    )
configured_sslmode = env("POSTGRES_SSLMODE") or database_target.sslmode
if not configured_sslmode:
    raise ImproperlyConfigured(
        "Set POSTGRES_SSLMODE, or an sslmode query parameter on DATABASE_URL, so the "
        "database transport is explicit."
    )
ssl_mode = resolve_sslmode(database_target, default=configured_sslmode)
# "allow" and "prefer" silently downgrade to plaintext, so production excludes them.
if ssl_mode not in {"disable", "require", "verify-ca", "verify-full"}:
    raise ImproperlyConfigured(
        "POSTGRES_SSLMODE must be disable, require, verify-ca, or verify-full."
    )
if ssl_mode == "disable" and not env_bool("POSTGRES_TRUSTED_PRIVATE_NETWORK", False):
    raise ImproperlyConfigured(
        "Disabling PostgreSQL TLS requires POSTGRES_TRUSTED_PRIVATE_NETWORK=true."
    )
ssl_root_cert = env("POSTGRES_SSLROOTCERT")
if ssl_mode in {"verify-ca", "verify-full"} and not ssl_root_cert:
    raise ImproperlyConfigured("Verified PostgreSQL TLS requires POSTGRES_SSLROOTCERT.")
DATABASES["default"].update(  # noqa: F405
    {
        "NAME": database_target.name,
        "USER": database_target.user,
        "PASSWORD": database_target.password,
        "HOST": database_target.host,
        "PORT": database_target.port,
        "CONN_MAX_AGE": connection_max_age(60),
        "CONN_HEALTH_CHECKS": True,
        "OPTIONS": database_options(
            application_name="lockin-api",
            sslmode=ssl_mode,
            sslrootcert=ssl_root_cert,
            statement_timeout_ms=env_int("POSTGRES_STATEMENT_TIMEOUT_MS", 15000),
            lock_timeout_ms=env_int("POSTGRES_LOCK_TIMEOUT_MS", 3000),
            idle_transaction_timeout_ms=env_int("POSTGRES_IDLE_TRANSACTION_TIMEOUT_MS", 30000),
        ),
    }
)

SESSION_COOKIE_SECURE = True
SESSION_COOKIE_NAME = "__Host-lockin_session"
SESSION_COOKIE_PATH = "/"
SESSION_COOKIE_DOMAIN = None
CSRF_COOKIE_SECURE = True
CSRF_COOKIE_HTTPONLY = True
CSRF_COOKIE_NAME = "__Host-lockin_csrf"
CSRF_COOKIE_PATH = "/"
CSRF_COOKIE_DOMAIN = None
SECURE_SSL_REDIRECT = env_bool("DJANGO_SECURE_SSL_REDIRECT", True)
SECURE_HSTS_SECONDS = env_int("DJANGO_SECURE_HSTS_SECONDS", 31_536_000)
if SECURE_HSTS_SECONDS < 300:
    raise ImproperlyConfigured("DJANGO_SECURE_HSTS_SECONDS must be at least 300 in production.")
# A parent domain can have legacy or third-party HTTP subdomains. Operators
# must inventory them before opting in; the edge uses the same default.
SECURE_HSTS_INCLUDE_SUBDOMAINS = env_bool("DJANGO_SECURE_HSTS_INCLUDE_SUBDOMAINS", False)
SECURE_HSTS_PRELOAD = env_bool("DJANGO_SECURE_HSTS_PRELOAD", False)
SECURE_REFERRER_POLICY = "no-referrer"
EXPOSE_API_DOCS = False
# The Catalog directory is cohort-scoped, so every resolver and file delivery
# path must apply the same scope in production.
COHORT_CONTENT_ENFORCEMENT = env_bool("COHORT_CONTENT_ENFORCEMENT", True)
# Malware scanning is a deployment decision, not a code constant.
#
# The default stays secure: enforcement is on unless a deployment explicitly
# turns it off. The initial launch turns it off, and that is a temporary,
# accepted risk rather than a claim that nothing unscanned can arrive.
#
# Be precise about the residual exposure, because an earlier version of this
# comment was not. Study material -- PDFs and audio -- is restricted to creators
# and administrators by ``IsCreatorOrAdministrator``. Avatars are not: any
# authenticated account can reach ``ProfileAvatarView`` and create a
# ``ManagedFile`` through ``create_managed_file``. So unprivileged accounts CAN
# introduce a file that no scanner has seen, and it is served to other readers.
#
# What contains that today is type validation rather than scanning:
# ``validate_upload`` requires the extension, the declared content type and the
# leading signature bytes to agree, and admits only JPEG, PNG and WebP for an
# avatar. Delivery adds ``X-Content-Type-Options: nosniff``, the response is
# inline-only (``can_access_managed_file`` refuses ``download`` for an avatar),
# and the edge CSP has no ``unsafe-eval`` and permits images only from 'self'.
# SVG is not an accepted avatar type.
#
# Nothing else changes when this is off. Upload authorisation, entitlement
# checks in ``can_access_managed_file``, and the proxied /api/v1/files/
# delivery path are all independent of it, and quarantined or failed files stay
# undeliverable either way. Re-enabling is configuration only: set this true and
# start the file-scanning Compose profile. See docs/DEPLOYMENT.md, "Malware
# scanning".
CONTENT_REQUIRE_CLEAN_SCAN = env_bool("CONTENT_REQUIRE_CLEAN_SCAN", True)
if CONTENT_REQUIRE_CLEAN_SCAN:
    if not FILE_SCAN_HOST:  # noqa: F405
        raise ImproperlyConfigured("FILE_SCAN_HOST is required when clean scans are enforced.")
    if not 1 <= FILE_SCAN_PORT <= 65_535:  # noqa: F405
        raise ImproperlyConfigured("FILE_SCAN_PORT must be a valid TCP port.")
    if not 1 <= FILE_SCAN_MAX_ATTEMPTS <= 10:  # noqa: F405
        raise ImproperlyConfigured("FILE_SCAN_MAX_ATTEMPTS must be between 1 and 10.")
    scan_read_timeout = FILE_SCAN_READ_TIMEOUT_SECONDS  # noqa: F405
    scan_claim_timeout = FILE_SCAN_CLAIM_TIMEOUT_SECONDS  # noqa: F405
    if scan_read_timeout < 1 or scan_claim_timeout <= scan_read_timeout:
        raise ImproperlyConfigured(
            "FILE_SCAN_CLAIM_TIMEOUT_SECONDS must exceed the scanner read timeout."
        )
AUTH_PASSWORD_VALIDATORS = [
    {"NAME": "django.contrib.auth.password_validation.UserAttributeSimilarityValidator"},
    {
        "NAME": "django.contrib.auth.password_validation.MinimumLengthValidator",
        "OPTIONS": {"min_length": 8},
    },
    {"NAME": "django.contrib.auth.password_validation.CommonPasswordValidator"},
    {"NAME": "django.contrib.auth.password_validation.NumericPasswordValidator"},
]

# Private study material belongs in object storage: container-host disks are
# ephemeral and a host volume cannot follow the application across a migration.
# 4 GiB of the persistent media volume: room for a few hundred sheets on the
# 40 GB host, evicted least-recently-read first.
MANAGED_OBJECT_CACHE_MAX_BYTES = env_int("MANAGED_OBJECT_CACHE_MAX_BYTES", 4 * 1024**3)

if STORAGE_BACKEND == "filesystem" and not env_bool(  # noqa: F405
    "STORAGE_ALLOW_LOCAL_MEDIA", False
):
    raise ImproperlyConfigured(
        "Production private media must use object storage. Set STORAGE_BACKEND=s3, or set "
        "STORAGE_ALLOW_LOCAL_MEDIA=true only for a single-host deployment whose media volume "
        "is backed up with the database."
    )
if STORAGE_BACKEND == "s3" and not STORAGES["default"]["OPTIONS"]["querystring_auth"]:  # noqa: F405
    raise ImproperlyConfigured(
        "STORAGE_QUERYSTRING_AUTH must stay enabled so bucket objects are never anonymously "
        "readable."
    )

# Managed providers issue one role per URL, so the runtime role defaults to the
# connecting user and stays overridable where owner/runtime separation exists.
DATABASE_RUNTIME_ROLE = env("POSTGRES_RUNTIME_ROLE", database_target.user)
if not DATABASE_RUNTIME_ROLE:
    raise ImproperlyConfigured("POSTGRES_RUNTIME_ROLE must name the runtime database role.")

if not env_bool("DJANGO_TRUST_PROXY_SSL_HEADER", False):
    raise ImproperlyConfigured("Production requires the trusted reverse-proxy SSL header contract.")
if not TRUSTED_PROXY_CIDRS:  # noqa: F405
    raise ImproperlyConfigured("DJANGO_TRUSTED_PROXY_CIDRS must identify the edge proxy network.")
try:
    tuple(ip_network(value, strict=False) for value in TRUSTED_PROXY_CIDRS)  # noqa: F405
except ValueError as error:
    raise ImproperlyConfigured("DJANGO_TRUSTED_PROXY_CIDRS contains an invalid network.") from error
SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")
