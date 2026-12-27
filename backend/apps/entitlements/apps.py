from django.apps import AppConfig


class EntitlementsConfig(AppConfig):
    default_auto_field = "django.db.models.BigAutoField"
    name = "apps.entitlements"

    def ready(self) -> None:
        from django.core.signals import request_finished, request_started
        from django.db.models.signals import post_delete, post_save

        from apps.subscriptions.models import Subscription

        from .models import EntitlementGrant
        from .services import bump_entitlement_cache_epoch

        for model in (EntitlementGrant, Subscription):
            post_save.connect(
                bump_entitlement_cache_epoch,
                sender=model,
                dispatch_uid=f"entitlements-cache-bump-save-{model.__name__}",
            )
            post_delete.connect(
                bump_entitlement_cache_epoch,
                sender=model,
                dispatch_uid=f"entitlements-cache-bump-delete-{model.__name__}",
            )
        request_started.connect(
            bump_entitlement_cache_epoch,
            dispatch_uid="entitlements-cache-bump-request-started",
        )
        request_finished.connect(
            bump_entitlement_cache_epoch,
            dispatch_uid="entitlements-cache-bump-request-finished",
        )
