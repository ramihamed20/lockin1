"""Cross-cohort grants scoped to a configured route, feature flag, and student opt-in."""

from uuid import UUID

from django.conf import settings
from django.db import OperationalError, ProgrammingError
from django.db.models import Q, QuerySet
from rest_framework.exceptions import NotFound

from apps.accounts.models import User
from apps.system_configuration.models import ConfigurationEntry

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


def is_curriculum_discovery_enabled() -> bool:
    """Independent server-authoritative flag for other-colleges curriculum discovery."""
    setting_value = bool(getattr(settings, "CURRICULUM_DISCOVERY_ENABLED", False))
    try:
        entry = (
            ConfigurationEntry.objects.filter(key="feature.curriculum_discovery_enabled")
            .only("value")
            .first()
        )
    except (OperationalError, ProgrammingError):
        return setting_value
    if entry is not None and isinstance(entry.value, bool):
        return entry.value
    return setting_value


def available_routes(user: User) -> QuerySet[LearnFromOthersRoute]:
    routes = LearnFromOthersRoute.objects.all()
    if not is_curriculum_discovery_enabled():
        return routes.none()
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


def selected_route_ids(user: User) -> set[int]:
    """Return all currently selected route primary keys for an enabled preference."""
    preference = (
        LearnFromOthersPreference.objects.filter(user=user, enabled=True)
        .prefetch_related("selected_routes")
        .first()
    )
    if preference is None:
        return set()
    ids = set(preference.selected_routes.values_list("pk", flat=True))
    if not ids and preference.route_id:
        ids.add(preference.route_id)
    return ids


def selected_route(user: User, destination_id: UUID, content_type: str) -> LearnFromOthersRoute:
    field = "sheets" if content_type == "sheets" else QUESTION_SOURCES.get(content_type)
    if field is not None:
        route_ids = selected_route_ids(user)
        if route_ids:
            route = (
                available_routes(user)
                .filter(
                    Q(pk__in=route_ids),
                    destination_id=destination_id,
                    **{field: True},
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
