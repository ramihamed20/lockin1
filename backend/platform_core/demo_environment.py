"""Strict environment guard for Lock-in Demo accounts and catalog provisioning.

Demo provisioning is explicitly forbidden in Production. Even if an environment
variable is misconfigured on a production host, ``is_demo_provisioning_allowed``
fails closed whenever ``ENVIRONMENT == "production"`` and
``DEPLOYMENT_ENVIRONMENT != "staging"``.
"""

from __future__ import annotations

from django.conf import settings

DEMO_PROGRAM_CODE = "lockin-demo"
DEMO_COHORT_CODE = "lockin-demo"
DEMO_ROOT_SLUG = "lockin-demo"
DEMO_ROOT_PATH_PREFIX = "/lockin-demo/"

_NON_PRODUCTION_ENVIRONMENTS = frozenset({"development", "development-demo", "demo", "testing"})


def is_production_deployment() -> bool:
    """Return True when running as real Production (not Staging)."""
    env_name = str(getattr(settings, "ENVIRONMENT", "") or "").strip().lower()
    deployment_env = str(getattr(settings, "DEPLOYMENT_ENVIRONMENT", "") or "").strip().lower()
    return env_name == "production" and deployment_env != "staging"


def is_demo_environment() -> bool:
    """Return True when the current deployment is allowed to host Lock-in Demo."""
    if is_production_deployment():
        return False
    env_name = str(getattr(settings, "ENVIRONMENT", "") or "").strip().lower()
    deployment_env = str(getattr(settings, "DEPLOYMENT_ENVIRONMENT", "") or "").strip().lower()
    return deployment_env == "staging" or env_name in _NON_PRODUCTION_ENVIRONMENTS


def is_demo_provisioning_allowed() -> bool:
    """Return True only when demo provisioning is explicitly enabled outside Production."""
    if not is_demo_environment():
        return False
    return bool(getattr(settings, "DEMO_ACCOUNTS_ENABLED", False))
