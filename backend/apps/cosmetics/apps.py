from django.apps import AppConfig


class CosmeticsConfig(AppConfig):
    default_auto_field = "django.db.models.BigAutoField"
    name = "apps.cosmetics"
    verbose_name = "Lock-in cosmetics"

    def ready(self) -> None:
        from .reward_subscribers import register_reward_subscribers

        register_reward_subscribers()
