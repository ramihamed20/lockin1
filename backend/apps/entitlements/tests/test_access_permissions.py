import pytest
from django.test import override_settings
from rest_framework.test import APIClient

from apps.accounts.tests.helpers import create_user

pytestmark = pytest.mark.django_db


@pytest.mark.parametrize("segment", ("admin", "operations"))
def test_user_controlled_subject_path_cannot_bypass_subscription(segment: str) -> None:
    user = create_user(email=f"blocked-{segment}@example.com", verified=False)
    client = APIClient()
    client.force_authenticate(user)

    with override_settings(FREE_ACCESS_V1_ENABLED=False):
        response = client.get(f"/api/v1/review-bank/subjects/course/{segment}/private")
    assert response.status_code == 403

    # Under Free Access v1, review-bank is intentionally allowed for own study history,
    # while paid-only endpoints remain strictly 403 regardless of path segments.
    with override_settings(FREE_ACCESS_V1_ENABLED=True):
        paid_response = client.get("/api/v1/biweekly/progress")
    assert paid_response.status_code == 403
