from typing import Any

from django.core.exceptions import RequestDataTooBig
from rest_framework import status
from rest_framework.exceptions import APIException, PermissionDenied
from rest_framework.response import Response
from rest_framework.views import exception_handler

from .parsers import PayloadTooLarge


class RequestRejected(APIException):
    status_code = status.HTTP_400_BAD_REQUEST
    default_detail = "The request could not be completed."
    default_code = "request_rejected"

    def __init__(self, detail: str, *, code: str = "request_rejected") -> None:
        super().__init__(detail=detail, code=code)


def rule_error_to_api_exception(
    error: Exception, rejected_cls: type[APIException]
) -> APIException:
    message = str(error)
    lowered = message.lower()
    if lowered.startswith("you cannot") or lowered.startswith("only administrators"):
        return PermissionDenied(message)
    return rejected_cls(message)


def lockin_exception_handler(exc: Exception, context: dict[str, Any]) -> Response | None:
    # CSRF can inspect DRF's POST facade after a parser refused the body. Keep
    # Django's size rejection in the same safe API envelope as the JSON limit.
    if isinstance(exc, RequestDataTooBig):
        exc = PayloadTooLarge()
    response = exception_handler(exc, context)
    if response is None:
        return None

    request = context.get("request")
    request_meta = getattr(request, "META", {})
    request_id = request_meta.get("LOCKIN_REQUEST_ID")
    detail = response.data
    code = "request_failed"
    message = "The request could not be completed."
    fields: Any = None
    field_codes: Any = None

    if isinstance(exc, APIException):
        code_value = exc.get_codes()
        if isinstance(code_value, str):
            code = code_value
        elif isinstance(exc.default_code, str):
            code = exc.default_code

    if isinstance(detail, dict):
        raw_detail = detail.get("detail")
        if raw_detail is not None:
            message = str(raw_detail)
        fields = {key: value for key, value in detail.items() if key != "detail"} or None
        if fields and isinstance(exc, APIException):
            codes = exc.get_codes()
            if isinstance(codes, dict):
                field_codes = {key: value for key, value in codes.items() if key != "detail"}
    elif isinstance(detail, list):
        fields = {"non_field_errors": detail}
        if isinstance(exc, APIException):
            field_codes = {"non_field_errors": exc.get_codes()}
    elif detail:
        message = str(detail)

    response.data = {
        "error": {
            "code": code,
            "message": message,
            "fields": fields,
            "request_id": request_id,
        }
    }
    if field_codes:
        response.data["error"]["field_codes"] = field_codes
    return response
