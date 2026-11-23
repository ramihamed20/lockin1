from datetime import datetime, timedelta
from datetime import timezone as dt_timezone

from django.utils import timezone

TRIPOLI = dt_timezone(timedelta(hours=2))

# Human Medicine is not on a paid plan yet; its students studied free until
# the end of 23 October 2026 (Tripoli) while pricing was arranged.
FREE_ACCESS_PROGRAM_CODES = frozenset({"human-medicine"})
FREE_ACCESS_ENDS_AT = datetime(2026, 10, 23, 23, 59, 59, tzinfo=TRIPOLI)

# Temporary promotion for *all* Benghazi Dentistry students (years 1 and 2).
# This is based on the student's current program, so accounts created after
# deployment qualify automatically, without per-user subscription changes.
BENGHAZI_FREE_ACCESS_ENDS_AT = datetime(
    2026, 12, 25, 23, 59, 59, 999999, tzinfo=TRIPOLI
)


def free_access_ends_at(user: object, at: datetime | None = None) -> datetime | None:
    """Return the end of an active program-wide free window, if any."""

    current = at or timezone.now()

    # Skip relationship lookups once every free window has expired.
    if current > BENGHAZI_FREE_ACCESS_ENDS_AT:
        return None

    cohort = getattr(user, "cohort", None)
    program = getattr(cohort, "program", None)
    program_code = getattr(program, "code", None)

    if program_code == "dentistry-benghazi":
        return BENGHAZI_FREE_ACCESS_ENDS_AT
    if current <= FREE_ACCESS_ENDS_AT and program_code in FREE_ACCESS_PROGRAM_CODES:
        return FREE_ACCESS_ENDS_AT
    return None
