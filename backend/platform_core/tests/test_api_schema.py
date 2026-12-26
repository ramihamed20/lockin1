from __future__ import annotations

from drf_spectacular.drainage import GENERATOR_STATS
from drf_spectacular.generators import SchemaGenerator


def test_openapi_schema_has_zero_warnings() -> None:
    """Guard enum naming, operationId uniqueness, and serializer field typing."""
    GENERATOR_STATS.reset()
    generator = SchemaGenerator()
    schema = generator.get_schema(request=None, public=True)
    assert schema is not None
    assert schema["info"]["title"] == "Lock-in API"
    assert len(GENERATOR_STATS._warn_cache) == 0, sorted(GENERATOR_STATS._warn_cache)
