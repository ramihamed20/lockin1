from typing import Any

from django.conf import settings
from django.utils import timezone
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.accounts.policies import policy_effective_at

from .models import Price, Product
from .selectors import available_products, plan_version_available_to_user, price_for_reader
from .serializers import ProductSerializer


def _general_prices(results: Any) -> Any:
    for product in results:
        for plan in product["plans"]:
            version = plan.get("current_version")
            if version:
                version["prices"] = [p for p in version["prices"] if not p["eligibility"]]
    return results


def _prices_for_reader(*, products: list[Product], results: Any, user: Any) -> Any:
    """Narrow each plan to the one price this reader would pay, and say if they can.

    The submission path re-checks all of it; this only keeps the screen from
    offering a price or a plan the server would refuse.
    """

    # Imported here: payments reads catalog models, so a module-level import in
    # this direction would close the loop.
    from apps.entitlements.free_access import free_access_ends_at
    from apps.payments.installments import installments_available
    from apps.payments.manual_services import price_eligibilities, purchase_block_reason
    from apps.payments.questions_upgrades import questions_upgrade_for_price
    from apps.subscriptions.selectors import current_subscription_for_user

    now = timezone.now()
    free_access_active = free_access_ends_at(user, at=now) is not None
    eligibilities = price_eligibilities(user=user)
    subscription = current_subscription_for_user(user=user)
    prices_by_plan: dict[str, list[Price]] = {}
    for product in products:
        for plan in product.plans.all():
            version = plan.current_version
            if version is None:
                continue
            prices = list(version.prices.all())
            for price in prices:
                price.plan_version = version
            prices_by_plan[str(plan.id)] = prices
    for product_data in results:
        for plan_data in product_data["plans"]:
            version_data = plan_data.get("current_version")
            if not version_data:
                continue
            candidate_prices = prices_by_plan.get(str(plan_data["id"]), [])
            if candidate_prices and not plan_version_available_to_user(
                version=candidate_prices[0].plan_version, user=user
            ):
                version_data["prices"] = []
                continue
            chosen = price_for_reader(
                prices=candidate_prices,
                eligibilities=eligibilities,
            )
            if chosen is None:
                version_data["prices"] = []
                continue
            upgrade = questions_upgrade_for_price(subscription=subscription, price=chosen, now=now)
            blocked_reason = (
                "Your program is free for now, so no payment is needed."
                if free_access_active
                else purchase_block_reason(subscription=subscription, price=chosen, now=now)
            )
            version_data["prices"] = [
                {
                    **price_data,
                    **(
                        {
                            "upgrade_offer": {
                                "already_paid_minor": upgrade.already_paid_minor,
                                "full_price_minor": upgrade.full_price_minor,
                            }
                        }
                        if upgrade
                        else {}
                    ),
                    "purchase_blocked_reason": blocked_reason,
                    "installments_available": installments_available(price=chosen, now=now),
                }
                for price_data in version_data["prices"]
                if price_data["id"] == str(chosen.id)
            ]
    return results


class ProductCatalogView(APIView):
    def get(self, request: Request) -> Response:
        region = request.query_params.get("region", "")[:2]
        products = list(available_products(region_code=region))
        has_used_first_offer = False
        results = ProductSerializer(products, many=True).data
        if request.user.is_authenticated:
            from apps.payments.models import PARTIAL_COLLECTION_FAILURE_CODE, Payment

            has_used_first_offer = (
                Payment.objects.filter(
                    account__primary_user=request.user,
                    status=Payment.Status.SUCCEEDED,
                )
                .exclude(failure_code=PARTIAL_COLLECTION_FAILURE_CODE)
                .exists()
            )
            results = _prices_for_reader(products=products, results=results, user=request.user)
        else:
            results = _general_prices(results)
        # Hide legacy trial plans from student catalog offers.
        for product_data in results:
            product_data["plans"] = [
                plan_data
                for plan_data in product_data.get("plans", [])
                if plan_data.get("code") != settings.DEFAULT_TRIAL_PLAN_CODE
            ]
        # The guided checkout explicitly accepts the published 2026.10 policy
        # before every purchase. The payment endpoint checks its activation
        # whenever the user has accepted that policy, even if the deployment
        # still carries an older ACCOUNT_POLICY_VERSION value. A catalogue
        # based only on the setting would advertise a checkout it then rejects.
        activation = policy_effective_at()
        policy_pending = activation is None or activation > timezone.now()
        return Response(
            {
                "results": results,
                "checkout_available": settings.PAYMENT_PROVIDER != "none",
                "first_subscription_offer_eligible": not has_used_first_offer,
                "manual_payment_available": not policy_pending
                and Price.objects.filter(status=Price.Status.ACTIVE, currency="LYD").exists(),
                "manual_payment_unavailable_reason": (
                    "policy_activation_pending" if policy_pending else None
                ),
            }
        )
