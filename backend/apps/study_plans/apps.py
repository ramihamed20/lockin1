from django.apps import AppConfig


class StudyPlansConfig(AppConfig):
    default_auto_field = "django.db.models.BigAutoField"
    name = "apps.study_plans"
    verbose_name = "Study Plans"

    def ready(self) -> None:
        from .integrations_v3 import register_learning_subscribers

        register_learning_subscribers()
