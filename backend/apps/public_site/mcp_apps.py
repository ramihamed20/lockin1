"""Public tool contracts and the self-contained staging MCP Apps resource."""

from functools import cache
from pathlib import Path
from typing import Any

from django.conf import settings

from .agent_headers import mcp_origin

URI = "ui://widget/lockin-catalog-v1.html"
RESOURCE = {"uri": URI, "name": "Lock-in catalog", "mimeType": "text/html;profile=mcp-app"}
CARD_TOOLS = {"list_subjects", "list_available_sheets", "get_public_sheet_metadata"}
NO_AUTH = [{"type": "noauth"}]
AR = {
    "search_public_content": "ابحث في المعلومات العامة للمنصة.",
    "list_academic_programs": "اعرض التخصصات والسنوات والدفعات المتاحة.",
    "list_subjects": "ابحث عن مادة بالاسم أو التخصص أو السنة.",
    "list_available_sheets": "ابحث عن شيتات منشورة بالعنوان أو المادة.",
    "get_public_sheet_metadata": "اعرض معلومات الشيت ورابطه في المنصة.",
    "get_platform_features": "اعرض ميزات الدراسة المتاحة.",
    "get_subscription_information": "اعرض الأسعار العامة دون بيانات الحساب.",
    "search_help_center": "ابحث في إرشادات مركز المساعدة.",
}


def enabled() -> bool:
    return (
        getattr(settings, "DEPLOYMENT_ENVIRONMENT", "") == "staging"
        or settings.ENVIRONMENT == "testing"
    )


def obj(**properties: Any) -> dict[str, Any]:
    return {"type": "object", "properties": properties, "required": list(properties)}


def array(items: dict[str, Any]) -> dict[str, Any]:
    return {"type": "array", "items": items}


S = {"type": "string"}
N = {"type": "integer"}
B = {"type": "boolean"}
LABEL = dict(code=S, name=S, name_ar=S, name_en=S)
ITEM = dict(title=S, material_slug=S, program_code=S, cohort_code=S, url=S)
SHEET = obj(
    **ITEM,
    sheet_id=S,
    subject_title=S,
    content_type=S,
    language=S,
    page_count={"anyOf": [N, {"type": "null"}]},
    exam_classification=S,
    published_at={"anyOf": [S, {"type": "null"}]},
)
HIT = dict(title=S, language=S, summary=S, url=S, score={"type": "number"})
OUTPUTS = {
    "list_subjects": obj(
        language=S,
        count=N,
        subjects=array(
            obj(
                **ITEM,
                slug=S,
                cohort_name_ar=S,
                cohort_name_en=S,
                program_name_ar=S,
                program_name_en=S,
            )
        ),
    ),
    "list_available_sheets": obj(language=S, count=N, sheets=array(SHEET)),
    "get_public_sheet_metadata": obj(
        language=S, found=B, sheet={"anyOf": [SHEET, {"type": "null"}]}
    ),
    "list_academic_programs": obj(
        language=S, programs=array(obj(**LABEL, cohorts=array(obj(**LABEL))))
    ),
    "search_public_content": obj(query=S, total=N, results=array(obj(**HIT, type=S))),
    "search_help_center": obj(query=S, total=N, results=array(obj(**HIT))),
    "get_platform_features": obj(
        language=S, count=N, features=array(obj(key=S, name=S, summary=S, url=S, markdown_url=S))
    ),
    "get_subscription_information": obj(
        language=S,
        unavailable=B,
        canonical_url=S,
        free_access_policy=S,
        offers=array(
            obj(
                title=S,
                amount=S,
                currency=S,
                interval_count=N,
                interval=S,
                scope=array(S),
                questions_only=B,
                introductory=B,
                fixed_period_ends_on={"anyOf": [S, {"type": "null"}]},
            )
        ),
    ),
}


def describe(tool: dict[str, Any]) -> dict[str, Any]:
    name = tool["name"]
    meta: dict[str, Any] = {"securitySchemes": NO_AUTH}
    if name in CARD_TOOLS:
        meta.update({"ui": {"resourceUri": URI}, "openai/outputTemplate": URI})
    return {
        **tool,
        "description": f"{tool['description']} {AR[name]}",
        "securitySchemes": NO_AUTH,
        "_meta": meta,
        "outputSchema": OUTPUTS[name],
    }


@cache
def _html() -> str:
    return Path(__file__).with_name("mcp_catalog.html").read_text(encoding="utf-8")


def resource() -> dict[str, Any]:
    origin = mcp_origin()
    return {
        **RESOURCE,
        "text": _html().replace("__LOCKIN_ORIGIN__", origin),
        "_meta": {
            "ui": {
                "prefersBorder": True,
                "domain": origin,
                "csp": {"connectDomains": [], "resourceDomains": [], "redirectDomains": [origin]},
            },
            "openai/widgetDescription": "Published Lock-in subjects and sheets with catalog links.",
        },
    }
