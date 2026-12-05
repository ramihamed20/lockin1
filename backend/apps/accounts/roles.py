from enum import StrEnum

from django.contrib.auth.models import Group
from django.db import transaction
from django.db.models.signals import m2m_changed

from platform_core.events import publish_after_commit

from .events import UserRolesChanged
from .models import AccountSecurityEvent, User


class Role(StrEnum):
    STUDENT = "student"
    MODERATOR = "moderator"
    CREATOR = "creator"
    ADMINISTRATOR = "administrator"


MANAGED_ROLES = frozenset({Role.MODERATOR, Role.CREATOR, Role.ADMINISTRATOR})


class RoleChangeError(ValueError):
    pass


def _clear_group_names_cache(sender: object, instance: object, **kwargs: object) -> None:
    del sender, kwargs
    if isinstance(instance, User) and hasattr(instance, "_lockin_group_names_cache"):
        delattr(instance, "_lockin_group_names_cache")


m2m_changed.connect(_clear_group_names_cache, sender=User.groups.through, weak=False)


def _user_group_names(user: User) -> frozenset[str]:
    prefetched = getattr(user, "_prefetched_objects_cache", None)
    if isinstance(prefetched, dict) and "groups" in prefetched:
        return frozenset(group.name for group in user.groups.all())
    cached = getattr(user, "_lockin_group_names_cache", None)
    if isinstance(cached, frozenset):
        return cached
    names = frozenset(user.groups.values_list("name", flat=True))
    user._lockin_group_names_cache = names  # type: ignore[attr-defined]
    return names


def get_user_roles(user: User) -> tuple[str, ...]:
    roles: set[str] = {Role.STUDENT.value}
    managed_values = {role.value for role in MANAGED_ROLES}
    roles.update(name for name in _user_group_names(user) if name in managed_values)
    if user.is_superuser:
        roles.add(Role.ADMINISTRATOR.value)
    return tuple(role.value for role in Role if role.value in roles)


def user_has_role(user: User, role: Role) -> bool:
    if role is Role.STUDENT:
        return True
    if role is Role.ADMINISTRATOR and user.is_superuser:
        return True
    return role.value in _user_group_names(user)


def is_subscription_exempt(user: User) -> bool:
    """Whether an official Founder/Administrator is exempt from paid access gates.

    This deliberately does not grant any role or operational capability.  It
    only prevents subscription state from denying an already-authorized
    administrator access to entitlement-protected product areas.
    """

    return user_has_role(user, Role.ADMINISTRATOR)


@transaction.atomic
def replace_managed_roles(*, target: User, actor: User, roles: set[Role]) -> tuple[str, ...]:
    if not roles.issubset(MANAGED_ROLES):
        raise RoleChangeError("Only managed roles can be assigned.")
    if target.is_superuser and Role.ADMINISTRATOR not in roles:
        raise RoleChangeError("A superuser's administrator role cannot be removed here.")

    target = User.objects.select_for_update().get(id=target.id)
    removing_administrator = user_has_role(target, Role.ADMINISTRATOR) and (
        Role.ADMINISTRATOR not in roles
    )
    if removing_administrator:
        other_admin_exists = (
            User.objects.filter(
                status=User.Status.ACTIVE,
                groups__name=Role.ADMINISTRATOR.value,
            )
            .exclude(id=target.id)
            .exists()
            or User.objects.filter(
                status=User.Status.ACTIVE,
                is_superuser=True,
            )
            .exclude(id=target.id)
            .exists()
        )
        if not other_admin_exists:
            raise RoleChangeError("The final active administrator cannot be removed.")

    groups = {
        group.name: group for group in Group.objects.filter(name__in=[r.value for r in roles])
    }
    if len(groups) != len(roles):
        raise RoleChangeError("Role groups are not initialized.")

    existing_managed = list(target.groups.filter(name__in=[r.value for r in MANAGED_ROLES]))
    target.groups.remove(*existing_managed)
    target.groups.add(*(groups[role.value] for role in roles))
    assigned = get_user_roles(target)
    AccountSecurityEvent.objects.create(
        user=target,
        actor=actor,
        event_type=AccountSecurityEvent.EventType.ROLE_CHANGED,
        metadata={"roles": list(assigned)},
    )
    publish_after_commit(UserRolesChanged(user_id=target.id, roles=assigned, actor_id=actor.id))
    return assigned
