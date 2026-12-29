from typing import TypeVar

from django.db.models import Model, QuerySet
from rest_framework.pagination import PageNumberPagination
from rest_framework.request import Request

_M = TypeVar("_M", bound=Model)


class LockinPagination(PageNumberPagination):
    page_size = 25
    page_size_query_param = "page_size"
    max_page_size = 100


def parse_limit_offset(
    request: Request,
    *,
    default_limit: int,
    max_limit: int,
    limit_param: str = "limit",
    offset_param: str = "offset",
) -> tuple[int, int]:
    """Parse bounded ?limit=&offset= query parameters safely."""
    raw_limit = request.query_params.get(limit_param)
    raw_offset = request.query_params.get(offset_param)
    try:
        limit = int(raw_limit) if raw_limit is not None else default_limit
    except (TypeError, ValueError):
        limit = default_limit
    try:
        offset = int(raw_offset) if raw_offset is not None else 0
    except (TypeError, ValueError):
        offset = 0
    return max(1, min(limit, max_limit)), max(0, offset)


def paginate_queryset(
    queryset: QuerySet[_M],
    *,
    limit: int,
    offset: int,
) -> tuple[list[_M], dict[str, int | bool | None]]:
    """Fetch limit+1 rows to compute deterministic continuation metadata without COUNT(*)."""
    page_rows = list(queryset[offset : offset + limit + 1])
    has_more = len(page_rows) > limit
    items = page_rows[:limit]
    meta: dict[str, int | bool | None] = {
        "limit": limit,
        "offset": offset,
        "has_more": has_more,
        "next_offset": offset + len(items) if has_more else None,
    }
    return items, meta
