import re
from urllib.parse import parse_qs, urlparse

from django.core import mail
from django.utils import timezone
from rest_framework.test import APIClient

from apps.accounts.email_delivery import dispatch_due_account_emails
from apps.accounts.models import User

PASSWORD = "Lock-in-test-pass-2026"


def create_user(
    *,
    email: str = "student@example.com",
    full_name: str = "Student Name",
    verified: bool = True,
    with_trial: bool = False,
    **extra_fields: object,
) -> User:
    if verified:
        extra_fields["email_verified_at"] = timezone.now()
    user = User.objects.create_user(
        email=email,
        full_name=full_name,
        password=PASSWORD,
        **extra_fields,
    )
    if verified and with_trial:
        from django.test import override_settings

        from apps.entitlements.services import sync_subscription_entitlements
        from apps.product_catalog.models import Plan, PlanVersion, Product
        from apps.subscriptions.services import create_trial_for_user

        if not Plan.objects.filter(code="lockin_trial").exists():
            product, _ = Product.objects.get_or_create(
                code="lockin",
                defaults={
                    "title": "Lock-in",
                    "description": "The Lock-in learning operating system.",
                    "status": "active",
                },
            )
            plan, _ = Plan.objects.get_or_create(
                code="lockin_trial",
                defaults={"product": product, "status": "active"},
            )
            version, _ = PlanVersion.objects.get_or_create(
                plan=plan,
                version=1,
                defaults={
                    "title": "Lock-in trial",
                    "description": "Thirty days to explore the core Lock-in study experience.",
                    "audience": "individual",
                    "trial_days": 30,
                    "grace_days": 0,
                    "terms": {"policy": "trial-v1"},
                    "published_at": timezone.now(),
                },
            )
            Plan.objects.filter(pk=plan.pk).update(status="active", current_version=version)
            Product.objects.filter(pk=product.pk).update(status="active")

            from apps.entitlements.models import EntitlementDefinition, PlanEntitlementRule

            for code, title in (
                ("focus.workspace", "Focus workspace"),
                ("content.premium", "Premium learning content"),
                ("files.download", "File downloads"),
            ):
                definition, _ = EntitlementDefinition.objects.get_or_create(
                    code=code, defaults={"title": title, "description": title}
                )
                PlanEntitlementRule.objects.get_or_create(
                    plan_version=version,
                    entitlement=definition,
                    defaults={"configuration": {}},
                )

        with override_settings(FREE_TRIAL_CREATION_ENABLED=True):
            subscription, _ = create_trial_for_user(
                user=user,
                source_reference="test-helper",
            )
        # pytest's database fixture wraps a test in a transaction, so ordinary
        # on_commit subscribers do not run until teardown. Materialize the same
        # grants here before protected endpoint and query-budget assertions.
        sync_subscription_entitlements(subscription_id=subscription.id)
    return user


def csrf_client() -> tuple[APIClient, str]:
    client = APIClient(enforce_csrf_checks=True)
    response = client.get("/api/v1/auth/csrf")
    assert response.status_code == 200
    return client, response.json()["csrf_token"]


def code_from_latest_email() -> str:
    """The six digits the verification email now carries instead of a link."""

    dispatch_due_account_emails()
    assert mail.outbox
    codes = re.findall(r"\d{6}", mail.outbox[-1].body)
    assert len(codes) == 1, mail.outbox[-1].body
    return codes[0]


def token_from_latest_email() -> str:
    # Registration, verification resend and password reset intentionally queue
    # delivery. Tests that need the link advance the local worker explicitly;
    # HTTP behavior remains independent from SMTP availability.
    dispatch_due_account_emails()
    assert mail.outbox
    links = [line for line in mail.outbox[-1].body.splitlines() if line.startswith("http")]
    assert len(links) == 1
    parsed = urlparse(links[0])
    query = parsed.query
    if not query and "?" in parsed.fragment:
        query = parsed.fragment.split("?", 1)[1]
    return parse_qs(query)["token"][0]
