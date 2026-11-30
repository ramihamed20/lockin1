from types import SimpleNamespace

import pytest
from django.test import override_settings

from apps.content.learn_from_others import available_pilot_cohorts
from apps.education.models import AcademicProgram, StudentCohort


def _reader(program_code, year="year-2", active=True):
    return SimpleNamespace(
        is_authenticated=True,
        is_active=True,
        cohort_id="test-cohort",
        cohort=SimpleNamespace(
            is_active=active, code=year,
            program=SimpleNamespace(code=program_code, is_active=True),
        ),
    )


@override_settings(LEARN_FROM_OTHERS_ENABLED=False)
def test_pilot_disabled_without_querying_database():
    assert available_pilot_cohorts(_reader("dentistry-tripoli")) == []


@override_settings(LEARN_FROM_OTHERS_ENABLED=True)
@pytest.mark.parametrize("program,year,active", [
    ("dentistry-tripoli", "year-1", True),
    ("dentistry-tripoli", "year-2", False),
    ("dentistry-benghazi", "year-2", True),
    ("human-medicine", "year-2", True),
    ("dentistry-zawiya", "year-2", True),
])
def test_ineligible_cohorts_never_receive_destinations(program, year, active):
    assert available_pilot_cohorts(_reader(program, year, active)) == []


@pytest.mark.django_db
@override_settings(LEARN_FROM_OTHERS_ENABLED=True)
def test_tripoli_year_two_only_receives_active_benghazi_year_two():
    program, _ = AcademicProgram.objects.get_or_create(
        code="dentistry-benghazi",
        defaults={"name_en": "Benghazi Dentistry", "name_ar": "طب أسنان بنغازي"},
    )
    program.is_active = True
    program.save(update_fields=["is_active"])
    target, _ = StudentCohort.objects.get_or_create(
        program=program, code="year-2",
        defaults={"name_en": "Second Year", "name_ar": "السنة الثانية"},
    )
    target.is_active = True
    target.save(update_fields=["is_active"])
    reader = _reader("dentistry-tripoli")
    assert [cohort.id for cohort in available_pilot_cohorts(reader)] == [target.id]
    target.is_active = False
    target.save(update_fields=["is_active"])
    assert available_pilot_cohorts(reader) == []
