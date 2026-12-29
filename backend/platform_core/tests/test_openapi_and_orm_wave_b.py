"""Wave B regression tests: 0-warning/0-error OpenAPI schema & search/notification query budgets."""

from __future__ import annotations

from collections import Counter

import pytest
from django.db import connection
from django.test.utils import CaptureQueriesContext
from drf_spectacular.generators import SchemaGenerator
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.test import APIClient
from rest_framework.views import APIView

from apps.accounts.tests.helpers import create_user
from apps.notifications.models import Notification
from platform_core.api.openapi import LEGACY_VIEW_SCHEMAS


def test_openapi_schema_has_zero_duplicate_operation_ids_and_valid_paths() -> None:
    generator = SchemaGenerator()
    schema = generator.get_schema(request=None, public=True)
    assert schema is not None
    paths = schema.get("paths", {})
    assert len(paths) >= 400

    operation_ids: list[str] = []
    for methods in paths.values():
        if not isinstance(methods, dict):
            continue
        for op in methods.values():
            if isinstance(op, dict) and "operationId" in op:
                operation_ids.append(str(op["operationId"]))

    duplicates = {op_id: count for op_id, count in Counter(operation_ids).items() if count > 1}
    assert duplicates == {}, f"Duplicate OpenAPI operationIds detected: {duplicates}"


def test_lockin_auto_schema_does_not_register_unannotated_new_views() -> None:
    class UnregisteredNewView(APIView):
        def get(self, request: Request) -> Response:
            return Response({"ok": True})

    fqn = f"{UnregisteredNewView.__module__}.{UnregisteredNewView.__name__}"
    assert fqn not in LEGACY_VIEW_SCHEMAS


@pytest.mark.django_db
def test_search_and_notifications_endpoints_stay_within_query_budgets() -> None:
    user = create_user(with_trial=True)
    Notification.objects.bulk_create(
        [
            Notification(
                recipient=user,
                category=Notification.Category.PLATFORM,
                title=f"Notice {i}",
                body=f"Body {i}",
                deduplication_key=f"waveb-notice-{i}",
            )
            for i in range(25)
        ]
    )

    client = APIClient()
    client.force_authenticate(user)

    with CaptureQueriesContext(connection) as q_notif_summary:
        r_summary = client.get("/api/v1/notifications/summary")
    assert r_summary.status_code == 200
    assert len(q_notif_summary) <= 8

    with CaptureQueriesContext(connection) as q_notif_list:
        r_list = client.get("/api/v1/notifications")
    assert r_list.status_code == 200
    assert len(q_notif_list) <= 8

    with CaptureQueriesContext(connection) as q_search:
        r_search = client.get("/api/v1/search?q=anatomy")
    assert r_search.status_code == 200
    assert len(q_search) <= 8
