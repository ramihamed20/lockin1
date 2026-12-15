from datetime import datetime, timedelta
from datetime import timezone as dt_timezone

from django.utils import timezone

TRIPOLI = dt_timezone(timedelta(hours=2))

# Tripoli Human Medicine batches 60 and 61 have full access through February 2027.
# All other cohorts use their normal subscription or the first-sheet free tier.
FREE_ACCESS_PROGRAM_CODES = frozenset({"human-medicine"})
FREE_ACCESS_COHORT_CODES = frozenset({"60", "61"})
FREE_ACCESS_ENDS_AT = datetime(2027, 2, 28, 23, 59, 59, 999999, tzinfo=TRIPOLI)


def free_access_ends_at(user: object, at: datetime | None = None) -> datetime | None:
    """Return the end of the active cohort-specific full-access window, if any."""

    current = at or timezone.now()
    if current > FREE_ACCESS_ENDS_AT:
        return None

    cohort = getattr(user, "cohort", None)
    program = getattr(cohort, "program", None)
    if (
        getattr(program, "code", None) in FREE_ACCESS_PROGRAM_CODES
        and getattr(cohort, "code", None) in FREE_ACCESS_COHORT_CODES
    ):
        return FREE_ACCESS_ENDS_AT
    return None
