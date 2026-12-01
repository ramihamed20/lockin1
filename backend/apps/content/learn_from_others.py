"""Cross-cohort grants scoped to a configured route and a student's opt-in."""

from uuid import UUID

from django.db.models import QuerySet
from rest_framework.exceptions import NotFound

from apps.accounts.models import User

from .models import (
    CatalogSubject,
    LearnFromOthersCampaign,
    LearnFromOthersPreference,
    LearnFromOthersRoute,
)

QUESTION_SOURCES = {
    "ai-sheet": "normal_questions",
    "exam": "past_exam_questions",
    "lab": "lab_questions",
}


def available_routes(user: User) -> QuerySet[LearnFromOthersRoute]:
    routes = LearnFromOthersRoute.objects.all()
    if not user.is_authenticated or not user.is_active or not user.cohort_id:
        return routes.none()
    if not LearnFromOthersCampaign.objects.filter(enabled=True).exists():
        return routes.none()
    return routes.filter(
        source_id=user.cohort_id,
        source__is_active=True,
        source__program__is_active=True,
        destination__is_active=True,
        destination__program__is_active=True,
        enabled=True,
    ).select_related("destination__program")


def question_sources(route: LearnFromOthersRoute) -> list[str]:
    return [source for source, field in QUESTION_SOURCES.items() if getattr(route, field)]


def selected_route(user: User, destination_id: UUID, content_type: str) -> LearnFromOthersRoute:
    field = "sheets" if content_type == "sheets" else QUESTION_SOURCES.get(content_type)
    if field is not None:
        preference = LearnFromOthersPreference.objects.filter(user=user, enabled=True)
        route = (
            available_routes(user)
            .filter(
                pk__in=preference.values("route_id"), destination_id=destination_id, **{field: True}
            )
            .first()
        )
        if route is not None:
            return route
    raise NotFound("This curriculum is unavailable.")


def destination_subjects(route: LearnFromOthersRoute) -> list[CatalogSubject]:
    return list(
        CatalogSubject.objects.filter(
            cohort_id=route.destination_id,
            is_active=True,
            source_node__is_discoverable=True,
        )
        .select_related("source_node")
        .order_by("position", "title", "id")
    )
