"""Eligibility for the cross-university dentistry pilot.

Discovery is intentionally separate from content authorization. Never change
the user's real cohort or use these options as a blanket access grant.
"""
from django.conf import settings

from apps.accounts.models import User
from apps.education.models import StudentCohort


def available_pilot_cohorts(user: User) -> list[StudentCohort]:
    """Return only the explicitly enabled, active second-year destinations."""
    if not getattr(settings, "LEARN_FROM_OTHERS_ENABLED", False):
        return []
    if not user.is_authenticated or not user.is_active or not user.cohort_id:
        return []
    cohort = user.cohort
    if cohort is None or not cohort.is_active or not cohort.program.is_active:
        return []
    if cohort.code != "year-2" or cohort.program.code != "dentistry-tripoli":
        return []
    return list(
        StudentCohort.objects.filter(
            is_active=True,
            code="year-2",
            program__is_active=True,
            program__code="dentistry-benghazi",
        ).select_related("program")
    )
