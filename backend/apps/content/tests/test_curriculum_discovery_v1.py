"""Tests for Curriculum Discovery multi-college selection, flag gating, and cohort isolation."""

from uuid import uuid4

import pytest
from django.test import override_settings

from apps.accounts.tests.helpers import create_user
from apps.content.models import (
    LearnFromOthersCampaign,
    LearnFromOthersPreference,
    LearnFromOthersRoute,
)
from apps.education.models import AcademicProgram, StudentCohort

from .test_catalog_questions import _client, _year_fixture

OPTIONS = "/api/v1/catalog/learn-from-others/options"
pytestmark = pytest.mark.django_db


def test_curriculum_discovery_feature_flag_closed_fails_closed():
    fixture = _year_fixture()
    first, second = (fixture["years"][year] for year in ("year-1", "year-2"))
    student = create_user(email="curr-flag@example.com", cohort=first["student"].cohort)
    route = LearnFromOthersRoute.objects.create(
        source=student.cohort,
        destination=second["student"].cohort,
        enabled=True,
        normal_questions=True,
        sheets=True,
    )
    LearnFromOthersCampaign.objects.update_or_create(id=1, defaults={"enabled": True})
    LearnFromOthersPreference.objects.create(user=student, route=route, enabled=True)

    client = _client(student)
    with override_settings(CURRICULUM_DISCOVERY_ENABLED=False):
        res = client.get(OPTIONS)
        assert res.status_code == 200
        assert res.json() == {"results": [], "selected": None}
        assert (
            client.get(
                f"/api/v1/catalog/learn-from-others/{route.destination_id}/sheets"
            ).status_code
            == 404
        )


@override_settings(COHORT_CONTENT_ENFORCEMENT=True, CURRICULUM_DISCOVERY_ENABLED=True)
def test_curriculum_discovery_multi_college_selection_hide_and_cohort_preservation():
    fixture = _year_fixture()
    first, second = (fixture["years"][year] for year in ("year-1", "year-2"))
    student = create_user(email="curr-multi@example.com", cohort=first["student"].cohort)

    # Create a second authorized same-specialty college cohort
    other_program = AcademicProgram.objects.create(
        code="dentistry-misrata-test",
        name_en="Misrata Dentistry",
        name_ar="طب الأسنان — مصراتة",
        is_active=True,
    )
    other_cohort = StudentCohort.objects.create(
        program=other_program,
        code="year-2",
        is_active=True,
    )
    # Create an unauthorized different-specialty cohort (no route!)
    pharmacy_program = AcademicProgram.objects.create(
        code="pharmacy-tripoli-test",
        name_en="Tripoli Pharmacy",
        name_ar="الصيدلة — طرابلس",
        is_active=True,
    )
    pharmacy_cohort = StudentCohort.objects.create(
        program=pharmacy_program,
        code="year-1",
        is_active=True,
    )

    LearnFromOthersCampaign.objects.update_or_create(id=1, defaults={"enabled": True})
    r1 = LearnFromOthersRoute.objects.create(
        source=student.cohort,
        destination=second["student"].cohort,
        enabled=True,
        normal_questions=True,
        sheets=True,
    )
    r2 = LearnFromOthersRoute.objects.create(
        source=student.cohort,
        destination=other_cohort,
        enabled=True,
        normal_questions=True,
        sheets=True,
    )

    client = _client(student)
    opts = client.get(OPTIONS)
    assert opts.status_code == 200
    data = opts.json()
    assert len(data["results"]) == 2
    assert all("year_label_ar" in item and "year_label_en" in item for item in data["results"])

    # Reject mismatched/unauthorized specialty destination
    bad = client.put(
        OPTIONS,
        {"enabled": True, "destination_ids": [str(pharmacy_cohort.id)]},
        format="json",
    )
    assert bad.status_code == 400
    assert (
        client.put(
            OPTIONS, {"enabled": True, "destination_ids": [str(uuid4())]}, format="json"
        ).status_code
        == 400
    )

    # Select BOTH authorized colleges simultaneously
    multi = client.put(
        OPTIONS,
        {"enabled": True, "destination_ids": [str(r1.destination_id), str(r2.destination_id)]},
        format="json",
    )
    assert multi.status_code == 200
    assert set(multi.json()["selected_ids"]) == {str(r1.destination_id), str(r2.destination_id)}

    # Student's primary cohort is NEVER mutated
    student.refresh_from_db()
    assert student.cohort_id == first["student"].cohort_id

    # Hide one curriculum while keeping the other active
    hide_one = client.put(
        OPTIONS,
        {"enabled": True, "destination_ids": [str(r1.destination_id)]},
        format="json",
    )
    assert hide_one.status_code == 200
    assert hide_one.json()["selected_ids"] == [str(r1.destination_id)]
    assert (
        client.get(f"/api/v1/catalog/learn-from-others/{r2.destination_id}/sheets").status_code
        == 404
    )

    # Disable completely
    disabled = client.put(OPTIONS, {"enabled": False, "destination_ids": []}, format="json")
    assert disabled.status_code == 200
    assert disabled.json()["enabled"] is False
    assert disabled.json()["selected_ids"] == []
    assert (
        client.get(f"/api/v1/catalog/learn-from-others/{r1.destination_id}/sheets").status_code
        == 404
    )
