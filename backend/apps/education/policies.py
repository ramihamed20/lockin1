from typing import TypeVar

from django.conf import settings
from django.db.models import Model, Q, QuerySet

from apps.accounts.models import User
from apps.accounts.roles import Role, user_has_role
from apps.administration.catalog import Capability
from apps.administration.permissions import has_operational_capability

from .models import CreatorScope, EducationNode

_ModelT = TypeVar("_ModelT", bound=Model)


def ancestor_paths(path: str) -> tuple[str, ...]:
    segments = [segment for segment in path.split("/") if segment]
    return tuple("/" + "/".join(segments[:index]) + "/" for index in range(1, len(segments) + 1))


def is_administrator(user: User) -> bool:
    """Existing product-administrator check, kept for non-operational policies."""
    return user_has_role(user, Role.ADMINISTRATOR)


def is_content_administrator(user: User) -> bool:
    return is_administrator(user) or has_operational_capability(user, Capability.CONTENT_MANAGE)


def is_assessment_administrator(user: User) -> bool:
    return is_administrator(user) or has_operational_capability(user, Capability.ASSESSMENTS_MANAGE)


_COHORT_PATHS_CACHE_EPOCH = 0
_USER_COHORT_PATHS_ATTR = "_lockin_allowed_cohort_paths_cache"


def bump_cohort_paths_cache_epoch(*_args: object, **_kwargs: object) -> None:
    """Invalidate per-User cohort path caches after cohort/added-subject writes."""
    global _COHORT_PATHS_CACHE_EPOCH
    _COHORT_PATHS_CACHE_EPOCH += 1


def allowed_cohort_node_paths(*, user: User) -> tuple[str, ...] | None:
    """Return allowed cohort academic node path prefixes, or None when unrestricted.

    Returns an empty tuple (fail-closed) when cohort enforcement is active and the user has
    no active cohort or no mapped content nodes. Demo users are always strictly
    isolated to their demo cohort's content nodes.
    """
    is_demo_user = bool(getattr(user, "is_demo", False))
    enforced = bool(getattr(settings, "COHORT_CONTENT_ENFORCEMENT", False)) or is_demo_user
    if not enforced:
        return None
    if not bool(getattr(user, "is_authenticated", False)):
        return ()
    if not is_demo_user and (is_content_administrator(user) or is_assessment_administrator(user)):
        return None
    cache_key = (_COHORT_PATHS_CACHE_EPOCH, user.cohort_id, is_demo_user)
    cached = user.__dict__.get(_USER_COHORT_PATHS_ATTR)
    if cached is not None and cached[0] == cache_key:
        result: tuple[str, ...] | None = cached[1]
        return result
    cohort = user.cohort
    if cohort is None or not cohort.is_active:
        user.__dict__[_USER_COHORT_PATHS_ATTR] = (cache_key, ())
        return ()
    if is_demo_user and not cohort.is_demo:
        user.__dict__[_USER_COHORT_PATHS_ATTR] = (cache_key, ())
        return ()
    cohort_paths = list(cohort.content_nodes.values_list("path", flat=True))
    if is_demo_user:
        resolved = tuple(dict.fromkeys(cohort_paths))
    else:
        from apps.content.added_subjects import added_subjects

        added_paths = list(added_subjects(user).values_list("source_node__path", flat=True))
        resolved = tuple(dict.fromkeys([*cohort_paths, *added_paths]))
    user.__dict__[_USER_COHORT_PATHS_ATTR] = (cache_key, resolved)
    return resolved


def can_view_academic_path(*, user: User, academic_path: str) -> bool:
    allowed = allowed_cohort_node_paths(user=user)
    if allowed is None:
        return True
    if not allowed:
        return False
    ancestors = set(ancestor_paths(academic_path))
    return any(prefix in ancestors for prefix in allowed)


def can_view_academic_node(*, user: User, node: EducationNode) -> bool:
    if not bool(getattr(user, "is_authenticated", False)) or not node.is_discoverable:
        return False
    return can_view_academic_path(user=user, academic_path=node.path)


def filter_queryset_by_cohort_path(
    queryset: QuerySet[_ModelT],
    *,
    user: User,
    path_field: str,
) -> QuerySet[_ModelT]:
    allowed = allowed_cohort_node_paths(user=user)
    if allowed is None:
        return queryset
    if not allowed:
        return queryset.none()
    condition = Q()
    for prefix in allowed:
        condition |= Q(**{f"{path_field}__startswith": prefix})
    return queryset.filter(condition)


def _scopes_for_node(*, user: User, node: EducationNode) -> QuerySet[CreatorScope]:
    return CreatorScope.objects.filter(user=user, node__path__in=ancestor_paths(node.path))


def can_manage_hierarchy(*, user: User, node: EducationNode | None) -> bool:
    if is_content_administrator(user):
        return True
    if node is None:
        return False
    return _scopes_for_node(user=user, node=node).filter(can_manage_hierarchy=True).exists()


def can_create_content(*, user: User, node: EducationNode) -> bool:
    if is_content_administrator(user):
        return True
    return _scopes_for_node(user=user, node=node).filter(can_create_content=True).exists()


def can_review_content(*, user: User, node: EducationNode) -> bool:
    if is_content_administrator(user):
        return True
    return _scopes_for_node(user=user, node=node).filter(can_review_content=True).exists()


def can_publish_content(*, user: User, node: EducationNode) -> bool:
    if is_content_administrator(user):
        return True
    return _scopes_for_node(user=user, node=node).filter(can_publish_content=True).exists()


def can_create_assessments(*, user: User, node: EducationNode) -> bool:
    if is_assessment_administrator(user):
        return True
    return _scopes_for_node(user=user, node=node).filter(can_create_assessments=True).exists()


def can_review_assessments(*, user: User, node: EducationNode) -> bool:
    if is_assessment_administrator(user):
        return True
    return _scopes_for_node(user=user, node=node).filter(can_review_assessments=True).exists()


def can_publish_assessments(*, user: User, node: EducationNode) -> bool:
    if is_assessment_administrator(user):
        return True
    return _scopes_for_node(user=user, node=node).filter(can_publish_assessments=True).exists()
