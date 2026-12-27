from django.apps import AppConfig


class EducationConfig(AppConfig):
    default_auto_field = "django.db.models.BigAutoField"
    name = "apps.education"

    def ready(self) -> None:
        from django.db.models.signals import m2m_changed, post_delete, post_save

        from apps.content.models import AddedCatalogSubject

        from .models import StudentCohort
        from .policies import bump_cohort_paths_cache_epoch

        for model in (StudentCohort, AddedCatalogSubject):
            post_save.connect(
                bump_cohort_paths_cache_epoch,
                sender=model,
                dispatch_uid=f"education-cohort-paths-save-{model.__name__}",
            )
            post_delete.connect(
                bump_cohort_paths_cache_epoch,
                sender=model,
                dispatch_uid=f"education-cohort-paths-delete-{model.__name__}",
            )
        m2m_changed.connect(
            bump_cohort_paths_cache_epoch,
            sender=StudentCohort.content_nodes.through,
            dispatch_uid="education-cohort-paths-m2m",
        )
