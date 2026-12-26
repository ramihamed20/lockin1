import hashlib
import json
from datetime import timedelta

import pytest
from django.test import Client
from django.utils import timezone

from apps.accounts.models import User
from apps.content.models import CatalogSubject, LearningObject, LearningObjectVersion
from apps.education.models import AcademicProgram, EducationNode, StudentCohort
from apps.public_site.agent_skills import SKILL_SLUGS

pytestmark = pytest.mark.django_db


def _prod_client(settings) -> Client:
    settings.ENVIRONMENT = "production"
    settings.PUBLIC_APP_URL = "https://lockin.ly"
    settings.ALLOWED_HOSTS = ["lockin.ly", "staging.lockin.ly", "testserver"]
    return Client(HTTP_HOST="lockin.ly", secure=True)


def _seed_academic_catalog():
    owner = User.objects.create_user(
        email="catalog-owner@example.test",
        full_name="Catalog Owner",
        password="test-password-2026",
    )
    program = AcademicProgram.objects.create(
        code="dentistry-tripoli-agent-test",
        name_en="Dentistry Tripoli",
        name_ar="طب الأسنان طرابلس",
        is_active=True,
    )
    cohort = StudentCohort.objects.create(
        program=program,
        code="year-1-agent-test",
        name_en="Year 1",
        name_ar="السنة الأولى",
        is_active=True,
    )
    node = EducationNode.objects.create(
        kind=EducationNode.Kind.SUBJECT,
        title="Dental Anatomy",
        slug="dental-anatomy-agent-test",
        status=EducationNode.Status.PUBLISHED,
    )
    subject = CatalogSubject.objects.create(
        cohort=cohort,
        source_node=node,
        title="Dental Anatomy",
        slug="dental-anatomy-agent-test",
        material_slug="dentistry-tripoli-year-1-dental-anatomy-agent-test",
        is_active=True,
    )

    published_sheet = LearningObject.objects.create(
        owner=owner,
        workflow_status=LearningObject.WorkflowStatus.PUBLISHED,
        published_at=timezone.now(),
        exam_classification="midterm",
    )
    pub_version = LearningObjectVersion.objects.create(
        learning_object=published_sheet,
        version_number=1,
        academic_node=node,
        content_type=LearningObjectVersion.ContentType.PDF,
        title="Sheet 1: Tooth Morphology",
        summary="SECRET PAID SUMMARY THAT MUST NEVER LEAK",
        language="en",
        page_count=18,
        created_by=owner,
    )
    published_sheet.current_version = pub_version
    published_sheet.published_version = pub_version
    published_sheet.save(update_fields=["current_version", "published_version"])

    draft_sheet = LearningObject.objects.create(
        owner=owner,
        workflow_status=LearningObject.WorkflowStatus.DRAFT,
    )
    draft_version = LearningObjectVersion.objects.create(
        learning_object=draft_sheet,
        version_number=1,
        academic_node=node,
        content_type=LearningObjectVersion.ContentType.PDF,
        title="UNPUBLISHED DRAFT CONFIDENTIAL SHEET",
        language="en",
        created_by=owner,
    )
    draft_sheet.current_version = draft_version
    draft_sheet.save(update_fields=["current_version"])

    return program, cohort, subject, published_sheet, draft_sheet


def test_rfc8288_link_headers_and_markdown_content_negotiation(settings):
    client = _prod_client(settings)

    # Browser default stays HTML (or redirect on /)
    html_res = client.get("/en/features/", HTTP_ACCEPT="text/html,application/xhtml+xml,*/*;q=0.8")
    assert html_res.status_code == 200
    assert html_res["Content-Type"].startswith("text/html")
    assert "Accept" in html_res["Vary"]
    assert 'rel="api-catalog"' in html_res["Link"]
    assert 'rel="ai-catalog"' in html_res["Link"]
    html_text = html_res.content.decode("utf-8")
    assert 'name="agent:endpoint"' in html_text
    assert 'rel="api-catalog"' in html_text

    # Explicit HTML preference beats lower-q Markdown
    prefer_html = client.get(
        "/en/features/",
        HTTP_ACCEPT="text/html;q=1.0, text/markdown;q=0.5",
    )
    assert prefer_html["Content-Type"].startswith("text/html")

    # Explicit Accept: text/markdown returns clean Markdown with YAML front matter
    md_res = client.get("/en/features/", HTTP_ACCEPT="text/markdown")
    assert md_res.status_code == 200
    assert md_res["Content-Type"] == "text/markdown; charset=utf-8"
    assert "Accept" in md_res["Vary"]
    assert 'rel="canonical"' in md_res["Link"]
    md_text = md_res.content.decode("utf-8")
    assert md_text.startswith("---\n")
    assert 'canonical: "https://lockin.ly/en/features/"' in md_text
    assert 'agent_search_endpoint: "https://lockin.ly/.well-known/search?q={query}"' in md_text
    assert "<nav" not in md_text
    assert "<footer" not in md_text

    # Root / with Accept: text/markdown returns Arabic home Markdown
    root_md = client.get("/", HTTP_ACCEPT="text/markdown")
    assert root_md.status_code == 200
    assert root_md["Content-Type"] == "text/markdown; charset=utf-8"
    assert 'language: "ar"' in root_md.content.decode("utf-8")

    # Held features still return 404 even when requesting Markdown
    held_md = client.get("/study-tools/lock-in/", HTTP_ACCEPT="text/markdown")
    assert held_md.status_code == 404

    # Staging host never emits public Cache-Control
    staging_md = client.get(
        "/en/features/", HTTP_HOST="staging.lockin.ly", HTTP_ACCEPT="text/markdown"
    )
    assert staging_md.status_code == 200
    assert staging_md["Cache-Control"] == "private, no-store"
    assert staging_md["X-Robots-Tag"].startswith("noindex")


def test_api_catalog_public_openapi_and_ard_ai_catalog(settings):
    client = _prod_client(settings)

    # RFC 9727 / RFC 9264 API Catalog
    cat = client.get("/.well-known/api-catalog")
    assert cat.status_code == 200
    assert cat["Content-Type"] == "application/linkset+json; charset=utf-8"
    assert cat["Access-Control-Allow-Origin"] == "*"
    cat_json = cat.json()
    assert "linkset" in cat_json and len(cat_json["linkset"]) >= 2
    anchors = {entry["anchor"] for entry in cat_json["linkset"]}
    assert "https://lockin.ly/api/v1/public/" in anchors
    assert "https://lockin.ly/mcp" in anchors

    # Allowlisted Public OpenAPI schema via DRF Spectacular
    schema_res = client.get("/api/v1/public/openapi.json")
    assert schema_res.status_code == 200
    assert schema_res["Content-Type"] == "application/vnd.oai.openapi+json; charset=utf-8"
    assert schema_res["Cache-Control"] == "public, max-age=3600"
    schema = schema_res.json()
    assert schema["openapi"].startswith("3.")
    paths = set(schema["paths"].keys())
    assert "/api/v1/health/ready" in paths
    assert "/api/v1/auth/cohorts" in paths
    assert "/.well-known/search" in paths
    # Strictly exclude admin, wallet, payment, and private student paths
    for forbidden in ("/admin", "/operations", "/wallet", "/payments", "/questions", "/files"):
        assert not any(forbidden in p for p in paths), (
            f"Forbidden path leaked into public OpenAPI: {paths}"
        )

    # Agentic Resource Discovery (ARD) ai-catalog.json and ard.json alias
    for path in ("/.well-known/ai-catalog.json", "/.well-known/ard.json"):
        ard = client.get(path)
        assert ard.status_code == 200
        assert ard["Content-Type"] == "application/ai-catalog+json; charset=utf-8"
        assert ard["Access-Control-Allow-Origin"] == "*"
        ard_json = ard.json()
        assert ard_json["specVersion"]
        assert ard_json["host"]["domain"] == "lockin.ly"
        ids = {entry["id"] for entry in ard_json["entries"]}
        assert "urn:air:lockin.ly:mcp:public" in ids
        assert "urn:air:lockin.ly:search:public" in ids
        assert "urn:air:lockin.ly:api:public" in ids
        assert "urn:air:lockin.ly:skills:public" in ids


def test_agent_skills_discovery_index_and_sha256_digests(settings):
    client = _prod_client(settings)
    res = client.get("/.well-known/agent-skills/index.json")
    assert res.status_code == 200
    assert res["Content-Type"] == "application/json; charset=utf-8"
    assert res["Access-Control-Allow-Origin"] == "*"
    data = res.json()
    assert data["$schema"] == "https://schemas.agentskills.io/discovery/0.2.0/schema.json"
    skills = data["skills"]
    assert len(skills) == len(SKILL_SLUGS)

    for skill in skills:
        assert skill["type"] == "skill-md"
        assert skill["digest"].startswith("sha256:")
        expected_hex = skill["digest"].split(":", 1)[1]
        rel_path = skill["url"].removeprefix("https://lockin.ly")
        doc_res = client.get(rel_path)
        assert doc_res.status_code == 200
        assert doc_res["Content-Type"] == "text/markdown; charset=utf-8"
        actual_hex = hashlib.sha256(doc_res.content).hexdigest()
        assert actual_hex == expected_hex

    # Unknown skill slug returns 404
    assert client.get("/.well-known/agent-skills/does-not-exist/SKILL.md").status_code == 404


def test_search_for_agents_get_query_bilingual_and_security_isolation(settings):
    client = _prod_client(settings)
    _seed_academic_catalog()

    # English GET search
    res_en = client.get("/.well-known/search?q=Morphology&lang=en")
    assert res_en.status_code == 200
    assert res_en["Content-Type"] == "text/markdown; charset=utf-8"
    assert res_en["Accept-Query"] == '"text/plain", "application/json"'
    assert "Accept" in res_en["Vary"]
    body_en = res_en.content.decode("utf-8")
    assert "Sheet 1: Tooth Morphology" in body_en
    # Drafts and paid summaries must NEVER leak
    assert "UNPUBLISHED DRAFT CONFIDENTIAL SHEET" not in body_en
    assert "SECRET PAID SUMMARY" not in body_en

    # Arabic GET search
    res_ar = client.get("/.well-known/search?q=طب+الأسنان&lang=ar")
    assert res_ar.status_code == 200
    assert "طب الأسنان" in res_ar.content.decode("utf-8")

    # RFC 10008 QUERY with text/plain
    res_q_text = client.generic(
        "QUERY", "/.well-known/search", b"Morphology", content_type="text/plain"
    )
    assert res_q_text.status_code == 200
    assert "Sheet 1: Tooth Morphology" in res_q_text.content.decode("utf-8")

    # RFC 10008 QUERY with application/json
    res_q_json = client.generic(
        "QUERY",
        "/.well-known/search",
        json.dumps({"q": "Morphology", "lang": "en", "limit": 5}).encode("utf-8"),
        content_type="application/json",
    )
    assert res_q_json.status_code == 200
    assert "Sheet 1: Tooth Morphology" in res_q_json.content.decode("utf-8")

    # Input validation & error handling
    assert client.get("/.well-known/search").status_code == 400
    assert client.get("/.well-known/search?q=" + ("a" * 201)).status_code == 400
    assert client.get("/.well-known/search?q=test&lang=fr").status_code == 400
    assert (
        client.generic(
            "QUERY", "/.well-known/search", b"x", content_type="application/xml"
        ).status_code
        == 415
    )
    assert client.post("/.well-known/search").status_code == 405

    # Draft search returns zero confidential drafts
    draft_res = client.get("/.well-known/search?q=CONFIDENTIAL")
    assert "UNPUBLISHED DRAFT CONFIDENTIAL SHEET" not in draft_res.content.decode("utf-8")


def test_mcp_server_card_and_streamable_http_tools(settings):
    client = _prod_client(settings)
    _, _, subject, published_sheet, draft_sheet = _seed_academic_catalog()

    # MCP Server Card (SEP-2127 + mcp.json alias)
    card_res = client.get("/.well-known/mcp/server-card.json")
    assert card_res.status_code == 200
    assert card_res["Content-Type"] == "application/mcp-server-card+json; charset=utf-8"
    assert card_res["Access-Control-Allow-Origin"] == "*"
    card = card_res.json()
    assert card["remotes"][0]["type"] == "streamable-http"
    assert card["remotes"][0]["url"] == "https://lockin.ly/mcp"
    assert card["authentication"]["required"] is False
    assert client.get("/.well-known/mcp.json").status_code == 200

    # MCP initialize
    init_res = client.post(
        "/mcp",
        data=json.dumps(
            {
                "jsonrpc": "2.0",
                "id": 1,
                "method": "initialize",
                "params": {"protocolVersion": "2025-11-25"},
            }
        ),
        content_type="application/json",
    )
    assert init_res.status_code == 200
    assert init_res["MCP-Protocol-Version"] == "2025-11-25"
    assert init_res.json()["result"]["protocolVersion"] == "2025-11-25"

    # notifications/initialized -> 202
    notif_res = client.post(
        "/mcp",
        data=json.dumps({"jsonrpc": "2.0", "method": "notifications/initialized"}),
        content_type="application/json",
    )
    assert notif_res.status_code == 202

    # tools/list -> 8 read-only tools
    list_res = client.post(
        "/mcp",
        data=json.dumps({"jsonrpc": "2.0", "id": 2, "method": "tools/list"}),
        content_type="application/json",
    )
    tools = list_res.json()["result"]["tools"]
    tool_names = {t["name"] for t in tools}
    assert tool_names == {
        "search_public_content",
        "list_academic_programs",
        "list_subjects",
        "list_available_sheets",
        "get_public_sheet_metadata",
        "get_platform_features",
        "get_subscription_information",
        "search_help_center",
    }
    assert all(t["annotations"]["readOnlyHint"] is True for t in tools)

    # Call list_available_sheets -> returns published sheet, excludes draft & paid summary
    sheets_res = client.post(
        "/mcp",
        data=json.dumps(
            {
                "jsonrpc": "2.0",
                "id": 3,
                "method": "tools/call",
                "params": {
                    "name": "list_available_sheets",
                    "arguments": {"material_slug": subject.material_slug},
                },
            }
        ),
        content_type="application/json",
    )
    sheets_payload = sheets_res.json()["result"]["structuredContent"]
    assert sheets_payload["count"] == 1
    assert sheets_payload["sheets"][0]["sheet_id"] == str(published_sheet.id)
    assert "SECRET PAID SUMMARY" not in json.dumps(sheets_payload)

    # Call get_public_sheet_metadata on published vs draft
    pub_meta = client.post(
        "/mcp",
        data=json.dumps(
            {
                "jsonrpc": "2.0",
                "id": 4,
                "method": "tools/call",
                "params": {
                    "name": "get_public_sheet_metadata",
                    "arguments": {"sheet_id": str(published_sheet.id)},
                },
            }
        ),
        content_type="application/json",
    ).json()["result"]["structuredContent"]
    assert pub_meta["found"] is True
    assert pub_meta["sheet"]["title"] == "Sheet 1: Tooth Morphology"

    draft_meta = client.post(
        "/mcp",
        data=json.dumps(
            {
                "jsonrpc": "2.0",
                "id": 5,
                "method": "tools/call",
                "params": {
                    "name": "get_public_sheet_metadata",
                    "arguments": {"sheet_id": str(draft_sheet.id)},
                },
            }
        ),
        content_type="application/json",
    ).json()["result"]["structuredContent"]
    assert draft_meta["found"] is False

    # Call get_platform_features -> never includes held features
    feat_res = client.post(
        "/mcp",
        data=json.dumps(
            {
                "jsonrpc": "2.0",
                "id": 6,
                "method": "tools/call",
                "params": {"name": "get_platform_features", "arguments": {"language": "en"}},
            }
        ),
        content_type="application/json",
    ).json()["result"]["structuredContent"]
    feat_keys = {f["key"] for f in feat_res["features"]}
    assert "tool-lock-in" not in feat_keys
    assert "tool-active" in feat_keys

    # Security checks on /mcp
    assert client.get("/mcp").status_code == 405
    assert (
        client.post(
            "/mcp",
            data=json.dumps({"jsonrpc": "2.0", "id": 7, "method": "ping"}),
            content_type="application/json",
            HTTP_ORIGIN="http://evil.example",
        ).status_code
        == 403
    )
    bad_arg = client.post(
        "/mcp",
        data=json.dumps(
            {
                "jsonrpc": "2.0",
                "id": 8,
                "method": "tools/call",
                "params": {"name": "list_subjects", "arguments": {"unexpected": True}},
            }
        ),
        content_type="application/json",
    ).json()
    assert bad_arg["error"]["code"] == -32602


def test_honest_auth_md_and_no_fake_oauth_server_metadata(settings):
    client = _prod_client(settings)

    auth_res = client.get("/auth.md")
    assert auth_res.status_code == 200
    assert auth_res["Content-Type"] == "text/markdown; charset=utf-8"
    assert (
        "does **not** currently operate a public OAuth 2.1 Authorization Server"
        in auth_res.content.decode("utf-8")
    )

    # Must NOT publish fake OAuth Authorization Server or OIDC Provider metadata
    assert client.get("/.well-known/oauth-authorization-server").status_code == 404
    assert client.get("/.well-known/openid-configuration").status_code == 404


def test_rate_limiting_on_agent_search_and_mcp(settings):
    client = _prod_client(settings)
    settings.AGENT_SEARCH_RATE_LIMIT = 2
    settings.AGENT_MCP_RATE_LIMIT = 2

    assert client.get("/.well-known/search?q=Active").status_code == 200
    assert client.get("/.well-known/search?q=Active").status_code == 200
    limited_search = client.get("/.well-known/search?q=Active")
    assert limited_search.status_code == 429
    assert "Retry-After" in limited_search

    ping_body = json.dumps({"jsonrpc": "2.0", "id": 1, "method": "ping"})
    assert client.post("/mcp", data=ping_body, content_type="application/json").status_code == 200
    assert client.post("/mcp", data=ping_body, content_type="application/json").status_code == 200
    limited_mcp = client.post("/mcp", data=ping_body, content_type="application/json")
    assert limited_mcp.status_code == 429
    assert "Retry-After" in limited_mcp


def test_future_available_sheet_is_not_exposed_in_mcp(settings):
    client = _prod_client(settings)
    _, _, subject, published_sheet, _ = _seed_academic_catalog()
    version = published_sheet.published_version
    assert version is not None
    version.available_from = timezone.now() + timedelta(days=7)
    version.save(update_fields=["available_from"])

    res = client.post(
        "/mcp",
        data=json.dumps(
            {
                "jsonrpc": "2.0",
                "id": 10,
                "method": "tools/call",
                "params": {
                    "name": "list_available_sheets",
                    "arguments": {"material_slug": subject.material_slug},
                },
            }
        ),
        content_type="application/json",
    ).json()["result"]["structuredContent"]
    assert res["count"] == 0


def test_mcp_origin_validation_rejects_malformed_and_enforces_optional_allowlist(settings):
    client = _prod_client(settings)
    ping_body = json.dumps({"jsonrpc": "2.0", "id": 1, "method": "ping"})

    for bad_origin in (
        "null",
        "http://evil.example",
        "https://lockin.ly@evil.example",
        "https://lockin.ly/some-path",
        "https://lockin.ly?foo=bar",
        "https://lockin.ly#frag",
        "javascript:alert(1)",
    ):
        resp = client.post(
            "/mcp",
            data=ping_body,
            content_type="application/json",
            HTTP_ORIGIN=bad_origin,
        )
        assert resp.status_code == 403, f"Expected 403 for Origin={bad_origin!r}"

    for ok_origin in ("https://lockin.ly", "http://localhost:5173", "http://127.0.0.1:8000"):
        resp = client.post(
            "/mcp",
            data=ping_body,
            content_type="application/json",
            HTTP_ORIGIN=ok_origin,
        )
        assert resp.status_code == 200, f"Expected 200 for Origin={ok_origin!r}"

    settings.AGENT_MCP_ALLOWED_ORIGINS = ["https://lockin.ly"]
    assert (
        client.post(
            "/mcp",
            data=ping_body,
            content_type="application/json",
            HTTP_ORIGIN="https://lockin.ly",
        ).status_code
        == 200
    )
    assert (
        client.post(
            "/mcp",
            data=ping_body,
            content_type="application/json",
            HTTP_ORIGIN="https://other.example",
        ).status_code
        == 403
    )


def test_security_txt_rfc9116_endpoint(settings):
    client = _prod_client(settings)
    resp = client.get("/.well-known/security.txt")
    assert resp.status_code == 200
    assert resp["Content-Type"] == "text/plain; charset=utf-8"
    text = resp.content.decode("utf-8")
    assert "Contact: mailto:" in text
    assert "Expires:" in text
    assert "Canonical: https://lockin.ly/.well-known/security.txt" in text
    assert "public, max-age=3600" in resp["Cache-Control"]

