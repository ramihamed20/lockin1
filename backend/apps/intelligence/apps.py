from django.apps import AppConfig


class IntelligenceConfig(AppConfig):
    default_auto_field = "django.db.models.BigAutoField"
    name = "apps.intelligence"
    verbose_name = "Lock-in Intelligence"

    def ready(self) -> None:
        from django.db.models.signals import post_delete, post_save

        from apps.system_configuration.models import ConfigurationEntry

        from .flags import clear_flag_cache

        post_save.connect(
            clear_flag_cache,
            sender=ConfigurationEntry,
            dispatch_uid="intelligence_clear_flag_cache_save",
        )
        post_delete.connect(
            clear_flag_cache,
            sender=ConfigurationEntry,
            dispatch_uid="intelligence_clear_flag_cache_delete",
        )
