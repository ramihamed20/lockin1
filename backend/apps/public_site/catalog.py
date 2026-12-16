from decimal import Decimal
from typing import Any
from zoneinfo import ZoneInfo

from django.conf import settings
from django.db import DatabaseError
from django.utils import timezone

from apps.accounts.policies import policy_effective_at
from apps.education.models import StudentCohort
from apps.education.selectors import selectable_cohorts
from apps.product_catalog.selectors import available_products, scope_allows_cohort

TRIPOLI = ZoneInfo("Africa/Tripoli")


def public_cohorts(language: str) -> dict[str, list[str]] | None:
    result: dict[str, list[str]] = {}
    try:
        cohorts = list(selectable_cohorts())
    except DatabaseError:
        return None
    for cohort in cohorts:
        program = cohort.program.name_ar if language == "ar" else cohort.program.name_en
        result.setdefault(program, []).append(
            cohort.name_ar if language == "ar" else cohort.name_en
        )
    return result


def _scope_labels(scope: Any, cohorts: list[StudentCohort], language: str) -> list[str]:
    if not isinstance(scope, dict) or not (
        scope.get("program_code")
        or scope.get("cohort_code")
        or scope.get("cohort_codes")
        or scope.get("excluded_program_codes")
    ):
        return []
    return [
        (
            f"{cohort.program.name_ar} · {cohort.name_ar}"
            if language == "ar"
            else f"{cohort.program.name_en} · {cohort.name_en}"
        )
        for cohort in cohorts
        if scope_allows_cohort(scope=scope, cohort=cohort)
        and cohort.program.code.startswith(scope.get("program_code_prefix") or "")
    ]


def public_pricing(language: str) -> dict[str, Any]:
    now = timezone.now()
    activation = policy_effective_at()
    manual = activation is not None and activation <= now
    try:
        cohorts = list(selectable_cohorts())
        products = list(available_products(region_code="LY"))
    except DatabaseError:
        return {"offers": [], "trial_days": 0, "manual": False, "unavailable": True}
    offers = []
    trial_days = 0
    for product in products:
        if product.code != "lockin":
            continue
        for plan in product.plans.all():
            version = plan.current_version
            if not version or not version.published_at or version.published_at > now:
                continue
            if version.terms.get("availability") == "coming_soon":
                continue
            end = None
            scope = version.terms.get("scope")
            labels = _scope_labels(scope, cohorts, language)
            if scope and not labels:
                continue
            if plan.code == settings.DEFAULT_TRIAL_PLAN_CODE:
                # The legacy catalog row can remain for existing subscriptions, but
                # the public page must not advertise new trials when creation is disabled.
                if not getattr(settings, "FREE_TRIAL_CREATION_ENABLED", False):
                    continue
                trial_days = version.trial_days
            for price in version.prices.all():
                if price.eligibility or price.currency != "LYD" or not price.published_at:
                    continue
                if price.published_at > now:
                    continue
                end = price.fixed_period_ends_at
                if end is not None and (timezone.is_naive(end) or end <= now):
                    continue
                amount = Decimal(price.amount_minor).scaleb(-price.currency_exponent)
                offers.append(
                    {
                        "title": version.title,
                        "lang": "ar"
                        if any("\u0600" <= c <= "\u06ff" for c in version.title)
                        else "en",
                        "amount": format(amount.normalize(), "f"),
                        "sort_amount": amount,
                        "currency": price.currency,
                        "count": price.interval_count,
                        "interval": price.interval,
                        "end": end.astimezone(TRIPOLI).date() if end else None,
                        "scope": labels,
                        "questions": version.terms.get("questions_only") is True,
                        "introductory": price.first_subscription_only,
                    }
                )
    offers.sort(key=lambda offer: (offer["questions"], offer["sort_amount"], offer["title"]))
    return {"offers": offers, "trial_days": trial_days, "manual": manual and bool(offers)}
