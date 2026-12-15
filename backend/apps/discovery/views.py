from rest_framework.exceptions import ValidationError
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.accounts.models import User

from .result_service import global_search


class SearchView(APIView):
    """Student-facing, normalized search results for global type-ahead."""

    def get(self, request: Request) -> Response:
        query = request.query_params.get("q", "")[:120]
        kinds = tuple(filter(None, request.query_params.get("kinds", "").split(",")))
        content_types = tuple(
            filter(None, request.query_params.get("content_types", "").split(","))
        )
        academic_path = request.query_params.get("academic_path") or None
        raw_limit = (
            request.query_params.get("limit") or request.query_params.get("page_size") or "12"
        )
        try:
            limit = int(raw_limit)
        except ValueError as error:
            raise ValidationError({"limit": "Enter a whole number."}) from error
        if not isinstance(request.user, User):
            # The project default permission already handles this. This guard
            # keeps the user-specific review query robust if permissions are
            # ever composed differently for this view.
            return Response({"count": 0, "next": None, "previous": None, "results": []})

        results = global_search(
            user=request.user,
            query=query,
            resource_kinds=kinds,
            content_types=content_types,
            academic_path=academic_path,
            limit=limit,
        )
        from apps.content.models import CatalogSubject
        from apps.entitlements.free_access_policy import (
            has_full_study_access,
            resolve_free_sheet_ids_for_subjects,
        )

        full_access = has_full_study_access(request.user)
        if not full_access and results:
            subjects = list(
                CatalogSubject.objects.select_related("source_node").filter(is_active=True)
            )
            free_sheet_ids: set[str] = set()
            for id_set in resolve_free_sheet_ids_for_subjects(subjects).values():
                free_sheet_ids.update(str(item) for item in id_set)
            payload_results: list[dict[str, object]] = []
            for item in results:
                entry: dict[str, object] = dict(item)
                kind = str(entry.get("kind") or entry.get("resource_kind") or "")
                resource_id = str(entry.get("learning_object_id") or entry.get("id") or "")
                is_free = resource_id in free_sheet_ids
                is_locked = (
                    kind in {"sheet", "document", "learning_object", "question", "quiz"}
                    and not is_free
                )
                entry["is_free"] = is_free
                entry["is_locked"] = is_locked
                if is_locked:
                    entry.pop("snippet", None)
                    entry.pop("body", None)
                    entry.pop("summary", None)
                    entry.pop("excerpt", None)
                payload_results.append(entry)
        else:
            payload_results = [
                {**dict(item), "is_free": False, "is_locked": False} for item in results
            ]
        return Response(
            {
                "count": len(payload_results),
                "next": None,
                "previous": None,
                "results": payload_results,
            }
        )
