from django.contrib import admin

from .models import BotCohort, Bulletin, Syllabus


@admin.register(BotCohort)
class BotCohortAdmin(admin.ModelAdmin):  # type: ignore[type-arg]
    list_display = ("cohort", "university", "is_listed")
    list_filter = ("is_listed", "university")
    autocomplete_fields = ("cohort",)


@admin.register(Syllabus)
class SyllabusAdmin(admin.ModelAdmin):  # type: ignore[type-arg]
    list_display = ("subject", "is_confirmed")
    list_filter = ("is_confirmed",)
    list_select_related = ("subject__cohort",)
    search_fields = ("subject__title", "subject__material_slug")


@admin.register(Bulletin)
class BulletinAdmin(admin.ModelAdmin):  # type: ignore[type-arg]
    list_display = ("title", "kind", "cohort", "published_at", "target_date")
    list_filter = ("kind", "published_at")
    list_select_related = ("cohort__cohort",)
    search_fields = ("title", "body")
