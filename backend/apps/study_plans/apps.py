from django.apps import AppConfig


class StudyPlansConfig(AppConfig):
    default_auto_field = "django.db.models.BigAutoField"
    name = "apps.study_plans"
    verbose_name = "Study Plans"

    def ready(self) -> None:
        from django.core.signals import request_finished, request_started
        from django.db.models.signals import post_delete, post_save

        from .integrations_v3 import register_learning_subscribers
        from .v3_models import CohortRolloutRule, PlannerConfigVersion
        from .v3_services import bump_v3_config_cache_epoch

        register_learning_subscribers()
        for model in (CohortRolloutRule, PlannerConfigVersion):
            post_save.connect(
                bump_v3_config_cache_epoch,
                sender=model,
                dispatch_uid=f"study-plans-v3-cfg-save-{model.__name__}",
            )
            post_delete.connect(
                bump_v3_config_cache_epoch,
                sender=model,
                dispatch_uid=f"study-plans-v3-cfg-delete-{model.__name__}",
            )
        request_started.connect(
            bump_v3_config_cache_epoch,
            dispatch_uid="study-plans-v3-cfg-request-started",
        )
        request_finished.connect(
            bump_v3_config_cache_epoch,
            dispatch_uid="study-plans-v3-cfg-request-finished",
        )
