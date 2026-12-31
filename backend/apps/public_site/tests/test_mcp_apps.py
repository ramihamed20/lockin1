import json
from dataclasses import asdict
from pathlib import Path

import pytest
from django.db import DatabaseError
from django.test import Client

from apps.content.models import CatalogDocument
from apps.files.models import ManagedFile
from apps.public_site import mcp_apps, mcp_preview
from apps.public_site.agent_search import _load_help_center_entries
from apps.public_site.tests.test_agent_readiness import _seed_academic_catalog

pytestmark = pytest.mark.django_db


@pytest.fixture
def staging(settings):
    settings.ENVIRONMENT = "production"
    settings.DEPLOYMENT_ENVIRONMENT = "staging"
    settings.PUBLIC_APP_URL = "https://staging.lockin.ly"
    return Client()


def rpc(client, method, params=None, **headers):
    return client.post(
        "/mcp",
        {"jsonrpc": "2.0", "id": 1, "method": method, "params": params or {}},
        content_type="application/json",
        **headers,
    )


def call(client, name, **arguments):
    response = rpc(
        client,
        "tools/call",
        {"name": name, "arguments": arguments, "_meta": {"openai/locale": "ar-LY"}},
    )
    assert response.status_code == 200
    data = response.json()["result"]
    assert not data["isError"]
    assert json.loads(data["content"][0]["text"]) == data["structuredContent"]
    return data["structuredContent"]


def test_discovery_and_resource(staging, settings):
    for path in ["/.well-known/mcp.json", "/.well-known/mcp/server-card.json"]:
        card = staging.get(path).json()
        assert card["remotes"][0]["url"] == "https://staging.lockin.ly/mcp"
        assert card["capabilities"]["resources"]["subscribe"] is False
    tools = rpc(staging, "tools/list").json()["result"]["tools"]
    assert len(tools) == 8
    for tool in tools:
        assert tool["securitySchemes"] == tool["_meta"]["securitySchemes"] == [{"type": "noauth"}]
        assert tool["annotations"]["readOnlyHint"] and tool["outputSchema"]["required"]
        assert ("ui" in tool["_meta"]) == (tool["name"] in mcp_apps.CARD_TOOLS)
    resource = rpc(staging, "resources/read", {"uri": mcp_apps.URI}).json()["result"]["contents"][0]
    assert resource["mimeType"] == "text/html;profile=mcp-app"
    assert "ui/notifications/tool-result" in resource["text"]
    assert resource["_meta"]["ui"]["csp"]["connectDomains"] == []
    assert (
        rpc(staging, "resources/read", {"uri": "file:///private"}).json()["error"]["code"] == -32002
    )
    settings.DEPLOYMENT_ENVIRONMENT = "production"
    assert rpc(staging, "resources/list").json()["error"]["code"] == -32601


def test_stateless_version_and_headers(staging):
    version = mcp_preview.MODERN
    meta = {
        "io.modelcontextprotocol/protocolVersion": version,
        "io.modelcontextprotocol/clientInfo": {"name": "test", "version": "1"},
        "io.modelcontextprotocol/clientCapabilities": {},
    }
    headers = {"HTTP_MCP_PROTOCOL_VERSION": version, "HTTP_MCP_METHOD": "server/discover"}
    result = rpc(staging, "server/discover", {"_meta": meta}, **headers).json()["result"]
    assert result["resultType"] == "complete" and version in result["supportedVersions"]
    params = {"_meta": meta, "name": "list_subjects"}
    assert rpc(staging, "tools/call", params, **headers).json()["error"]["code"] == -32020
    headers.update(HTTP_MCP_METHOD="tools/call", HTTP_MCP_NAME="list_subjects")
    assert rpc(staging, "tools/call", params, **headers).json()["result"]["isError"] is False
    assert (
        rpc(staging, "ping", HTTP_MCP_PROTOCOL_VERSION="2099-01-01").json()["error"]["code"]
        == -32022
    )


def test_public_catalog_and_access(staging, django_assert_num_queries):
    program, cohort, subject, sheet, draft = _seed_academic_catalog()
    file = ManagedFile.objects.create(
        owner=sheet.owner, kind="pdf", size_bytes=5, blob="private.pdf"
    )
    alias = CatalogDocument.objects.create(
        version=sheet.published_version,
        managed_file=file,
        material_slug=subject.material_slug,
        sheet_slug="tooth",
    )
    with django_assert_num_queries(1):
        rows = mcp_preview._tool_list_available_sheets(
            {"cohort_code": cohort.code, "query": "Tooth"}
        )
    assert rows["count"] == 1 and rows["sheets"][0]["url"].endswith("/sheets/tooth")
    subjects = call(staging, "list_subjects", query="Dental", program_code=program.code)
    assert subjects["language"] == "ar" and subjects["count"] == 1
    public = call(staging, "get_public_sheet_metadata", sheet_id=str(sheet.pk))
    assert public["sheet"]["url"] == rows["sheets"][0]["url"]
    assert "private.pdf" not in str(public) and "SECRET" not in str(public)
    staging.force_login(sheet.owner)
    assert call(staging, "get_public_sheet_metadata", sheet_id=str(sheet.pk)) == public
    assert not call(staging, "get_public_sheet_metadata", sheet_id=str(draft.pk))["found"]
    alias.is_active = False
    alias.save()
    assert (
        call(staging, "list_available_sheets", query="Tooth")["sheets"][0]["url"]
        == subjects["subjects"][0]["url"]
    )
    node = subject.source_node
    node.status = "archived"
    node.save()
    assert not call(staging, "get_public_sheet_metadata", sheet_id=str(sheet.pk))["found"]
    assert not call(staging, "list_available_sheets", query="Tooth")["sheets"]
    assert "Tooth Morphology" not in str(call(staging, "search_public_content", query="Tooth"))


def test_information_and_help(staging):
    assert call(staging, "get_platform_features", language="en")["features"]
    assert call(staging, "get_access_policy")["personalized"] is False
    assert "programs" in call(staging, "list_academic_programs")
    for lang, query in [("ar", "منصة"), ("en", "Lock-in")]:
        results = call(staging, "search_help_center", language=lang, query=query)["results"]
        assert results and all("/help/" in item["url"] for item in results)


def test_help_snapshot():
    snapshot = Path(mcp_apps.__file__).with_name("mcp_help.json")
    assert json.loads(snapshot.read_text(encoding="utf8")) == [
        asdict(x) for x in _load_help_center_entries()
    ]


def test_errors(staging, monkeypatch, caplog):
    for name, args in [
        ("list_subjects", {"limit": True}),
        ("get_public_sheet_metadata", {"sheet_id": "x"}),
        ("get_student_plan", {}),
        ("write_progress", {}),
        ("list_available_sheets", {"student_id": "secret"}),
    ]:
        response = rpc(staging, "tools/call", {"name": name, "arguments": args})
        assert response.json()["error"]["code"] == -32602
    assert rpc(staging, "ping", HTTP_ORIGIN="https://[").status_code == 403
    assert staging.post("/mcp", b"{", content_type="application/json").status_code == 400
    assert staging.post("/mcp", b"x" * 33000, content_type="application/json").status_code == 413

    def fail(*args, **kwargs):
        raise DatabaseError("secret")

    monkeypatch.setitem(mcp_preview._TOOL_HANDLERS, "list_subjects", fail)
    response = rpc(
        staging, "tools/call", {"name": "list_subjects", "arguments": {"query": "secret"}}
    )
    assert response.json()["result"]["isError"]
    assert "secret" not in caplog.text + str(response.content)
    monkeypatch.setattr(mcp_preview, "auth_attempt_is_limited", fail)
    assert rpc(staging, "ping").status_code == 429


def test_no_commerce_or_personal_tools(staging, settings, monkeypatch):
    from apps.public_site import agent_search, mcp_server

    def forbidden(*args, **kwargs):
        pytest.fail("No pricing or general CMS lookup in ChatGPT")

    monkeypatch.setattr(agent_search, "_public_pricing_entries", forbidden)
    monkeypatch.setattr(agent_search, "_public_page_entries", forbidden)
    monkeypatch.setattr(mcp_server, "public_pricing", forbidden)
    tools = rpc(staging, "tools/list").json()["result"]["tools"]
    names = {tool["name"] for tool in tools}
    assert names == set(mcp_apps.OUTPUTS)
    assert "get_access_policy" in names and "get_subscription_information" not in names
    assert "pricing" not in json.dumps(tools).lower()
    for method in ["get_subscription_information", "checkout", "get_student_progress"]:
        assert rpc(staging, "tools/call", {"name": method}).json()["error"]["code"] == -32602
    for lang in ("ar", "en"):
        for method in [
            "get_access_policy",
            "get_platform_features",
            "search_public_content",
            "search_help_center",
        ]:
            extra = (
                {"query": "pricing 50 LYD checkout اشتراك"} if method.startswith("search") else {}
            )
            data = call(staging, method, language=lang, **extra)
            rendered = json.dumps(data, ensure_ascii=False).lower()
            for word in (
                "checkout",
                "pricing",
                " lyd",
                "/upgrade",
                "/plans",
                "offers",
                "amount",
                "اشتر الآن",
            ):
                assert word not in rendered
    settings.DEPLOYMENT_ENVIRONMENT = "production"
    legacy = rpc(staging, "tools/list").json()["result"]["tools"]
    assert legacy == list(mcp_server.MCP_TOOLS)
    assert "get_subscription_information" in {t["name"] for t in legacy}
    assert "resources" not in staging.get("/.well-known/mcp.json").json()["capabilities"]
    assert rpc(staging, "resources/read", {"uri": mcp_apps.URI}).json()["error"]["code"] == -32601
