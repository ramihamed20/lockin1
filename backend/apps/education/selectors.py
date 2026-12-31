from django.db.models import QuerySet

from .models import StudentCohort


def selectable_cohorts() -> QuerySet[StudentCohort]:
    # Year 3 is a legacy record without a configured signup branch.
    # Demo cohorts are isolated to the dedicated demo provisioning flow.
    return (
        StudentCohort.objects.filter(is_active=True, is_demo=False, program__is_active=True)
        .exclude(code="year-3")
        .select_related("program")
    )
