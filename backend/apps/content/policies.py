from datetime import datetime

from django.conf import settings
from django.db.models import F, Q
from django.utils import timezone

from apps.accounts.models import User
from apps.education.policies import ancestor_paths, can_create_content, is_content_administrator
from apps.files.models import ManagedFile

from .models import LearningObject, LearningObjectAsset, LearningObjectVersion


def _normalized_prefix(path: str) -> str:
    return path if path.endswith("/") else f"{path}/"


def viewable_content_node_paths(*, user: User) -> tuple[str, ...] | None:
    """Return canonical academic-node path prefixes this user may view.

    Returns ``None`` when no cohort restriction applies (enforcement disabled or
    content administrator). Returns ``()`` when the user cannot view any
    cohort-scoped content. Demo users are always strictly isolated to their
    demo cohort's content nodes regardless of COHORT_CONTENT_ENFORCEMENT.
    """

    if not getattr(user, "is_authenticated", False):
        return ()
    is_demo_user = bool(getattr(user, "is_demo", False))
    if not is_demo_user and not getattr(settings, "COHORT_CONTENT_ENFORCEMENT", False):
        return None
    if not is_demo_user and is_content_administrator(user):
        return None
    cohort = user.cohort
    if cohort is None or not cohort.is_active:
        return ()
    if is_demo_user and not cohort.is_demo:
        return ()
    paths = [
        _normalized_prefix(path)
        for path in cohort.content_nodes.values_list("path", flat=True)
        if path
    ]
    if not is_demo_user:
        from .added_subjects import added_subjects, can_add_subjects

        if can_add_subjects(user):
            paths.extend(
                _normalized_prefix(path)
                for path in added_subjects(user).values_list("source_node__path", flat=True)
                if path
            )
    return tuple(dict.fromkeys(paths))


def viewable_academic_node_q(
    *, user: User, path_field: str = "published_version__academic_node__path"
) -> Q | None:
    """Return a SQL ``Q`` filter restricting a queryset to viewable node paths.

    Returns ``None`` when no additional restriction is required.
    """
    from platform_core.demo_environment import DEMO_ROOT_PATH_PREFIX

    paths = viewable_content_node_paths(user=user)
    if paths is None:
        if not bool(getattr(user, "is_demo", False)) and not is_content_administrator(user):
            return ~Q(**{f"{path_field}__startswith": DEMO_ROOT_PATH_PREFIX})
        return None
    if not paths:
        return Q(pk__in=[])
    condition = Q()
    for path in paths:
        condition |= Q(**{f"{path_field}__startswith": path})
    return condition


def is_version_available(version: LearningObjectVersion, *, at: datetime | None = None) -> bool:
    now = at or timezone.now()
    if version.available_from is not None and version.available_from > now:
        return False
    return version.available_until is None or version.available_until > now


def can_view_learning_object(*, user: User, learning_object: LearningObject) -> bool:
    from platform_core.demo_environment import DEMO_ROOT_PATH_PREFIX

    version = learning_object.published_version
    baseline = bool(
        user.is_authenticated
        and learning_object.archived_at is None
        and version is not None
        and version.academic_node.is_discoverable
        and is_version_available(version)
    )
    if not baseline or version is None:
        return False
    is_demo_user = bool(getattr(user, "is_demo", False))
    if not is_demo_user and not getattr(settings, "COHORT_CONTENT_ENFORCEMENT", False):
        return is_content_administrator(user) or not version.academic_node.path.startswith(
            DEMO_ROOT_PATH_PREFIX
        )
    # Founders and operators who can manage content retain their intentional
    # cross-cohort operational access. Every ordinary reader is evaluated
    # against a database relationship, never a frontend catalogue or label.
    if not is_demo_user and is_content_administrator(user):
        return True
    cohort = user.cohort
    if cohort is None or not cohort.is_active:
        return False
    if is_demo_user and not cohort.is_demo:
        return False
    paths = ancestor_paths(version.academic_node.path)
    if cohort.content_nodes.filter(path__in=paths).exists():
        return True
    if is_demo_user:
        return False
    # A First Year subject a Second Year student added to their own list.
    from .added_subjects import added_subjects

    return added_subjects(user).filter(source_node__path__in=paths).exists()


def can_edit_learning_object(*, user: User, learning_object: LearningObject) -> bool:
    version = learning_object.current_version
    if version is None:
        return False
    return is_content_administrator(user) or (
        learning_object.owner_id == user.id
        and can_create_content(user=user, node=version.academic_node)
    )


def can_access_managed_file(*, user: User, managed_file: ManagedFile, download: bool) -> bool:
    if managed_file.kind == ManagedFile.Kind.AVATAR:
        return user.is_authenticated and not download
    if managed_file.kind == ManagedFile.Kind.WORKSPACE_MEDIA:
        # Only the clips and covers of enabled Lo-Fi scenes are visible to
        # students; administrators may also preview any upload of this kind.
        from apps.focus.lofi_scenes import is_published_media

        if download or not user.is_authenticated:
            return False
        return is_content_administrator(user) or is_published_media(managed_file.id)
    if managed_file.kind == ManagedFile.Kind.PRACTICE_IMAGE:
        # A slide image is shown inline only: students see the images of
        # published sets in their own cohort, administrators see every upload.
        from apps.content.practice_sets import can_view_practice_image

        if download or not user.is_authenticated:
            return False
        return is_content_administrator(user) or can_view_practice_image(
            user=user, managed_file_id=managed_file.id
        )
    if is_content_administrator(user):
        return True
    if not download and managed_file.personal_sheets.filter(owner=user).exists():
        # A copy of another student's marks points at the catalog file; its owner
        # keeps reading it after the catalog publishes a newer edition.
        return True
    if (
        download
        and LearningObjectAsset.objects.filter(
            managed_file=managed_file,
            version__learning_object__block_file_export=True,
            version__learning_object__published_version_id=F("version_id"),
        ).exists()
    ):
        # The same PDF may be shared by multiple editions or sheets. Deny a
        # direct /download URL if any published sheet prohibits copying it,
        # even when another catalog reference would otherwise allow it.
        return False
    if managed_file.owner_id == user.id:
        return True
    assets = LearningObjectAsset.objects.filter(
        managed_file=managed_file,
        version__learning_object__archived_at__isnull=True,
        version__learning_object__published_version__isnull=False,
        version_id=F("version__learning_object__published_version_id"),
        version__academic_node__is_discoverable=True,
    ).select_related("version__academic_node", "version__learning_object")
    for asset in assets:
        version = asset.version
        learning_object = version.learning_object
        # The query already requires this asset to belong to the published
        # version. Reuse that row and its academic node in the access check.
        learning_object.published_version = version
        if (
            is_version_available(version)
            and can_view_learning_object(user=user, learning_object=learning_object)
            and (not download or (version.allow_download and not learning_object.block_file_export))
        ):
            return True
    return False
