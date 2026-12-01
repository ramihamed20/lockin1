from typing import cast

from django.contrib import admin
from django.db.models import Count, OuterRef, QuerySet, Subquery
from django.db.models.functions import Coalesce
from django.http import HttpRequest

from .models import (
    LearnFromOthersAnswer,
    LearnFromOthersCampaign,
    LearnFromOthersPreference,
    LearnFromOthersRoute,
    LearningObject,
    LearningObjectAsset,
    LearningObjectVersion,
)


class LearningObjectVersionInline(admin.TabularInline):  # type: ignore[type-arg]
    model = LearningObjectVersion
    extra = 0
    can_delete = False
    readonly_fields = (
        "version_number",
        "academic_node",
        "content_type",
        "title",
        "summary",
        "language",
        "created_by",
        "created_at",
    )


@admin.register(LearningObject)
class LearningObjectAdmin(admin.ModelAdmin):  # type: ignore[type-arg]
    list_display = ("id", "owner", "workflow_status", "revision", "published_at")
    list_filter = ("workflow_status",)
    list_select_related = ("owner", "current_version", "published_version")
    readonly_fields = ("current_version", "published_version", "revision")
    inlines = (LearningObjectVersionInline,)


@admin.register(LearningObjectAsset)
class LearningObjectAssetAdmin(admin.ModelAdmin):  # type: ignore[type-arg]
    list_display = ("version", "role", "managed_file", "position")
    list_select_related = ("version", "managed_file")


@admin.register(LearnFromOthersCampaign)
class LearnFromOthersCampaignAdmin(admin.ModelAdmin):  # type: ignore[type-arg]
    list_display = ("__str__", "enabled")

    def has_add_permission(self, request: HttpRequest) -> bool:
        return super().has_add_permission(request) and not self.model.objects.exists()


@admin.register(LearnFromOthersRoute)
class LearnFromOthersRouteAdmin(admin.ModelAdmin):  # type: ignore[type-arg]
    list_display = (
        "source_label",
        "destination_label",
        "enabled",
        "active_students",
        "practice_answers",
    )
    list_filter = ("enabled", "sheets", "normal_questions", "past_exam_questions", "lab_questions")
    list_select_related = ("source__program", "destination__program")

    def get_queryset(self, request: HttpRequest) -> QuerySet[LearnFromOthersRoute]:
        opted_in = (
            LearnFromOthersPreference.objects.filter(route_id=OuterRef("pk"), enabled=True)
            .values("route_id")
            .annotate(total=Count("pk"))
            .values("total")
        )
        answers = (
            LearnFromOthersAnswer.objects.filter(route_id=OuterRef("pk"))
            .values("route_id")
            .annotate(total=Count("pk"))
            .values("total")
        )
        queryset = cast(QuerySet[LearnFromOthersRoute], super().get_queryset(request))
        return queryset.annotate(
            active_count=Coalesce(Subquery(opted_in), 0),
            answer_count=Coalesce(Subquery(answers), 0),
        )

    @admin.display(description="Source cohort")
    def source_label(self, route: LearnFromOthersRoute) -> str:
        return f"{route.source.program} · {route.source}"

    @admin.display(description="Destination cohort")
    def destination_label(self, route: LearnFromOthersRoute) -> str:
        return f"{route.destination.program} · {route.destination}"

    @admin.display(description="Opted-in students", ordering="active_count")
    def active_students(self, route: LearnFromOthersRoute) -> int:
        return int(getattr(route, "active_count", 0))

    @admin.display(description="Graded questions", ordering="answer_count")
    def practice_answers(self, route: LearnFromOthersRoute) -> int:
        return int(getattr(route, "answer_count", 0))
