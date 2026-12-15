from typing import Any
from uuid import UUID

from django.db import models
from django.db.models import Prefetch, Q, QuerySet
from django.utils import timezone

from .models import Plan, PlanVersion, Price, Product


def available_products(*, region_code: str = "") -> QuerySet[Product]:
    now = timezone.now()
    prices = Price.objects.filter(status=Price.Status.ACTIVE).filter(
        Q(valid_from__isnull=True) | Q(valid_from__lte=now),
        Q(valid_until__isnull=True) | Q(valid_until__gt=now),
    )
    if region_code:
        prices = prices.filter(Q(region_code="") | Q(region_code=region_code.upper()))
    plans = (
        Plan.objects.filter(status=Plan.Status.ACTIVE, current_version__isnull=False)
        .select_related("current_version")
        .prefetch_related(Prefetch("current_version__prices", queryset=prices))
    )
    return Product.objects.filter(status=Product.Status.ACTIVE).prefetch_related(
        Prefetch("plans", queryset=plans)
    )


def active_price(*, price_id: UUID | str) -> Price:
    now = timezone.now()
    price = (
        Price.objects.select_related("plan_version__plan__product")
        .filter(
            id=price_id,
            status=Price.Status.ACTIVE,
            plan_version__published_at__isnull=False,
            plan_version__plan__status=Plan.Status.ACTIVE,
        )
        .filter(
            Q(valid_from__isnull=True) | Q(valid_from__lte=now),
            Q(valid_until__isnull=True) | Q(valid_until__gt=now),
        )
        .get()
    )
    if price.plan_version.terms.get("availability") == "coming_soon":
        raise Price.DoesNotExist
    return price


def price_for_reader(*, prices: list[Price], eligibilities: frozenset[str]) -> Price | None:
    """One price per plan: a restricted price the reader holds wins over the general one."""

    restricted = [p for p in prices if p.eligibility and p.eligibility in eligibilities]
    # A user may qualify for an old four-month discount *and* a new same-term
    # questions->full upgrade. The old discount would be blocked by the
    # covered-term rule, so never let it hide the valid feature upgrade.
    questions_upgrades = [
        p
        for p in restricted
        if p.eligibility
        in {
            Price.Eligibility.QUESTIONS_PRE_UPGRADE,
            Price.Eligibility.QUESTIONS_POST_UPGRADE,
            Price.Eligibility.QUESTIONS_YEAR_UPGRADE,
        }
    ]
    general = [p for p in prices if not p.eligibility]
    pool = questions_upgrades or restricted or general
    return min(pool, key=lambda p: (p.amount_minor, str(p.id))) if pool else None


def active_libyana_price_for_plan(
    *, plan_id: UUID | str, eligibilities: frozenset[str] = frozenset()
) -> Price:
    now = timezone.now()
    prices = list(
        Price.objects.select_related("plan_version__plan__product")
        .filter(
            plan_version__plan_id=plan_id,
            plan_version__plan__current_version_id=models.F("plan_version_id"),
            plan_version__plan__status=Plan.Status.ACTIVE,
            plan_version__published_at__isnull=False,
            status=Price.Status.ACTIVE,
            currency="LYD",
        )
        .filter(
            Q(region_code="") | Q(region_code="LY"),
            Q(valid_from__isnull=True) | Q(valid_from__lte=now),
            Q(valid_until__isnull=True) | Q(valid_until__gt=now),
        )
        .order_by("-published_at", "id")
    )
    price = price_for_reader(prices=prices, eligibilities=eligibilities)
    if price is None:
        raise Price.DoesNotExist
    if price.plan_version.terms.get("availability") == "coming_soon":
        raise Price.DoesNotExist
    return price


def scope_allows_cohort(*, scope: Any, cohort: Any) -> bool:
    """Match a catalog sale scope without changing existing subscription grants."""
    if not isinstance(scope, dict):
        return True
    restricted = bool(
        scope.get("program_code") or scope.get("cohort_code") or scope.get("cohort_codes")
    )
    if cohort is None:
        return not restricted
    program_code = cohort.program.code
    return bool(
        program_code not in (scope.get("excluded_program_codes") or [])
        and (not scope.get("program_code") or program_code == scope["program_code"])
        and (not scope.get("cohort_code") or cohort.code == scope["cohort_code"])
        and (not scope.get("cohort_codes") or cohort.code in scope["cohort_codes"])
    )


def plan_version_available_to_user(*, version: PlanVersion, user: Any) -> bool:
    """Cohort-restricted offers are verified server-side at checkout."""
    return scope_allows_cohort(
        scope=(version.terms or {}).get("scope"), cohort=getattr(user, "cohort", None)
    )
