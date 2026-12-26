from __future__ import annotations

import re
from typing import Any

from drf_spectacular.openapi import AutoSchema
from drf_spectacular.types import OpenApiTypes

_PARAM_RE = re.compile(r"\{([^}]+)\}")


class LockinAutoSchema(AutoSchema):
    """OpenAPI schema generator tailored to Lock-in's service-backed APIView layer.

    - Preserves every explicit ``serializer_class``, ``get_serializer_class()``,
      and ``@extend_schema(...)`` declaration verbatim.
    - Provides a valid ``OpenApiTypes.OBJECT`` JSON schema for service-layer
      ``APIView`` endpoints that return structured dicts without a DRF
      ``ModelSerializer``, rather than dropping them from the OpenAPI spec.
    - Disambiguates collection vs. detail/action ``operationId`` values using
      route path parameters so REST endpoints never collide on numeral suffixes.
    """

    def get_request_serializer(self) -> Any:
        if self._has_declared_serializer():
            return super().get_request_serializer()
        if self.method in ("POST", "PUT", "PATCH"):
            return OpenApiTypes.OBJECT
        return None

    def get_response_serializers(self) -> Any:
        if self._has_declared_serializer():
            return super().get_response_serializers()
        return OpenApiTypes.OBJECT

    def _has_declared_serializer(self) -> bool:
        return bool(
            getattr(self.view, "serializer_class", None) is not None
            or hasattr(self.view, "get_serializer_class")
            or hasattr(self.view, "get_serializer")
        )

    def get_operation_id(self) -> str:
        base_id = super().get_operation_id()
        path = self.path.rstrip("/")
        # Disambiguate legacy curriculum-study alias routes from managed-active-study.
        if "/focus/curriculum-study/" in self.path and not base_id.startswith("curriculum_study_"):
            return f"curriculum_study_{base_id}"
        # Disambiguate parameterized detail/action endpoints from collection endpoints
        # when both share the same HTTP verb and base prefix.
        params = _PARAM_RE.findall(path)
        if params and path.endswith("}"):
            suffix = "_".join(params[-2:])
            if not base_id.endswith(f"_{suffix}"):
                return f"{base_id}_by_{suffix}"
        return base_id
