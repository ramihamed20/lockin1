"""Publish Benghazi's 2026/27 full-access term offers without changing old payments."""

from datetime import datetime, timedelta, timezone

from django.db import migrations
from django.utils import timezone as django_timezone

TRIPOLI = timezone(timedelta(hours=2))
PROGRAM = "dentistry-benghazi"
LEGACY = ("dentistry_pre_midterm", "dentistry_post_midterm", "dentistry_full_year")
OFFERS = (
    (
        "benghazi_dentistry_midterm",
        "النصفي",
        "اشتراك بنغازي حتى 30 أبريل 2027",
        datetime(2027, 4, 30, 23, 59, 59, tzinfo=TRIPOLI),
        35_000,
        [15_000, 10_000, 10_000],
        4,
    ),
    (
        "benghazi_dentistry_final",
        "النهائي",
        "اشتراك بنغازي حتى 6 أغسطس 2027",
        datetime(2027, 8, 6, 23, 59, 59, tzinfo=TRIPOLI),
        60_000,
        [20_000, 10_000, 10_000, 10_000, 10_000],
        8,
    ),
)


def seed_benghazi_offers(apps, schema_editor):  # type: ignore[no-untyped-def]
    Product = apps.get_model("product_catalog", "Product")
    Plan = apps.get_model("product_catalog", "Plan")
    Version = apps.get_model("product_catalog", "PlanVersion")
    Price = apps.get_model("product_catalog", "Price")
    Rule = apps.get_model("entitlements", "PlanEntitlementRule")
    product = Product.objects.get(code="lockin")
    template = Plan.objects.get(code="dentistry_full_year")
    rules = list(Rule.objects.filter(plan_version_id=template.current_version_id))
    required = {"content.premium", "focus.workspace", "files.download"}
    if not required.issubset({rule.entitlement.code for rule in rules}):
        raise RuntimeError("The full-access template is missing study entitlements.")
    now = django_timezone.now()

    for code, title, description, end, amount, installments, months in OFFERS:
        plan = Plan.objects.create(code=code, product=product, status="active")
        version = Version.objects.create(
            plan=plan,
            version=1,
            title=title,
            description=description,
            audience="individual",
            trial_days=0,
            grace_days=0,
            terms={
                "policy": "manual-libyana-term-v1",
                "fixed_period_ends_at": end.isoformat(),
                "scope": {"program_code": PROGRAM, "cohort_codes": ["year-1", "year-2"]},
                "data_retained_after_expiry": True,
            },
            published_at=now,
        )
        for rule in rules:
            Rule.objects.create(
                plan_version=version,
                entitlement_id=rule.entitlement_id,
                quantity_limit=rule.quantity_limit,
                configuration=rule.configuration,
            )
        Price.objects.create(
            code=f"{code}_{amount // 1000}_lyd",
            plan_version=version,
            amount_minor=amount,
            currency="LYD",
            currency_exponent=3,
            region_code="LY",
            interval="month",
            interval_count=months,
            status="active",
            valid_until=end,
            published_at=now,
            installment_amounts_minor=installments,
        )
        Plan.objects.filter(pk=plan.pk).update(current_version=version)

    # Only sale eligibility changes. Existing subscription periods, prices,
    # entitlement rules, payments and installment agreements stay untouched.
    for version in Version.objects.filter(plan__code__in=LEGACY):
        terms = dict(version.terms or {})
        scope = dict(terms.get("scope") or {})
        excluded = list(scope.get("excluded_program_codes") or [])
        if PROGRAM not in excluded:
            excluded.append(PROGRAM)
        scope["excluded_program_codes"] = excluded
        terms["scope"] = scope
        Version.objects.filter(pk=version.pk).update(terms=terms)


class Migration(migrations.Migration):
    dependencies = [
        ("product_catalog", "0010_questions_to_full_upgrade_prices"),
        ("entitlements", "0007_tripoli_y2_questions_entitlement"),
    ]

    # Preserve financial references if a release is rolled back.
    operations = [migrations.RunPython(seed_benghazi_offers)]
