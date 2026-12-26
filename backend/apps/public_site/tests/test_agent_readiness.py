"""Regression tests for AI Agent Readiness, RFC 9116 security.txt, and read-only MCP."""

from __future__ import annotations

import hashlib
import json

import pytest
from django.test import Client

from apps.public_site.models import PublicPage


@pytest.mark.django_db
def test_security_txt_rfc9116_contract() -> None:
    client = Client()
    response = client.get("/.well-known/security.txt")
    assert response.status_code == 200
    assert response["Content-Type"].startswith("text/plain")
    body = response.content.decode("utf-8")
    assert "Contact:" in body
    assert "Expires:" in body
    assert "Preferred-Languages: ar, en" in body
    assert "Canonical: https://lockin.ly/.well-known/security.txt" in body


@pytest.mark.django_db
def test_well_known_discovery_documents_are_public_only() -> None:
    client = Client()

    catalog = client.get("/.well-known/api-catalog")
    assert catalog.status_code == 200
    assert "application/linkset+json" in catalog["Content-Type"]
    catalog_data = json.loads(catalog.content)
    anchors = [entry["anchor"] for entry in catalog_data["linkset"]]
    assert "https://lockin.ly/api/v1/public/search" in anchors
    assert "https://lockin.ly/mcp" in anchors
    assert not any("admin" in a or "wallet" in a for a in anchors)

    skills_resp = client.get("/.well-known/agent-skills/index.json")
    assert skills_resp.status_code == 200
    skills_data = skills_resp.json()
    assert len(skills_data["skills"]) == 1
    skill = skills_data["skills"][0]
    skill_doc = client.get("/.well-known/agent-skills/lockin-public-knowledge/SKILL.md")
    assert skill_doc.status_code == 200
    expected_digest = "sha256:" + hashlib.sha256(skill_doc.content).hexdigest()
    assert skill["digest"] == expected_digest

    card = client.get("/.well-known/mcp/server-card.json")
    assert card.status_code == 200
    card_data = card.json()
    assert card_data["transport"]["endpoint"] == "https://lockin.ly/mcp"
    assert card_data["authentication"]["required"] is False
    for tool in card_data["tools"]:
        assert tool["annotations"]["readOnlyHint"] is True
        assert tool["annotations"]["destructiveHint"] is False

    ai_cat = client.get("/.well-known/ai-catalog.json")
    assert ai_cat.status_code == 200
    ai_data = ai_cat.json()
    assert ai_data["privacy_boundary"]["public_only"] is True
    assert ai_data["privacy_boundary"]["private_user_data_exposed"] is False
    assert ai_data["privacy_boundary"]["admin_or_financial_exposed"] is False

    for path in ("/auth.md", "/.well-known/auth.md"):
        auth_resp = client.get(path)
        assert auth_resp.status_code == 200
        assert "text/markdown" in auth_resp["Content-Type"]
        assert "Public (No Authentication Required)" in auth_resp.content.decode("utf-8")


@pytest.mark.django_db
def test_markdown_negotiation_and_link_headers() -> None:
    client = Client()

    html_resp = client.get("/en/home/", HTTP_ACCEPT="text/html,application/xhtml+xml")
    assert html_resp.status_code == 200
    assert "text/html" in html_resp["Content-Type"]
    assert "Vary" in html_resp and "Accept" in html_resp["Vary"]
    assert 'rel="api-catalog"' in html_resp["Link"]
    assert 'rel="describedby"' in html_resp["Link"]
    assert "/public-site/webmcp.js" in html_resp.content.decode("utf-8")

    md_resp = client.get("/en/home/", HTTP_ACCEPT="text/markdown, text/html;q=0.5")
    assert md_resp.status_code == 200
    assert md_resp["Content-Type"].startswith("text/markdown")
    assert "Vary" in md_resp and "Accept" in md_resp["Vary"]
    assert int(md_resp["x-markdown-tokens"]) > 0
    assert md_resp.content.decode("utf-8").startswith("# ")


@pytest.mark.django_db
def test_public_search_excludes_hidden_and_draft_content() -> None:
    PublicPage.objects.create(
        key="about",
        language="en",
        visible=False,
        published={"lead": "Should not appear when hidden"},
        draft={"lead": "SECRET_DRAFT_TOKEN_999"},
    )
    client = Client()
    resp = client.get("/api/v1/public/search", {"q": "Lock-in", "lang": "en", "limit": "20"})
    assert resp.status_code == 200
    data = resp.json()
    keys = [item["key"] for item in data["results"]]
    assert "about" not in keys
    assert "SECRET_DRAFT_TOKEN_999" not in resp.content.decode("utf-8")


@pytest.mark.django_db
def test_mcp_server_read_only_tools_and_authorization_boundaries() -> None:
    client = Client()

    init_resp = client.post(
        "/mcp",
        data=json.dumps({"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {}}),
        content_type="application/json",
    )
    assert init_resp.status_code == 200
    assert init_resp.json()["result"]["serverInfo"]["name"] == "lockin-public-knowledge"

    list_resp = client.post(
        "/mcp",
        data=json.dumps({"jsonrpc": "2.0", "id": 2, "method": "tools/list", "params": {}}),
        content_type="application/json",
    )
    assert list_resp.status_code == 200
    tool_names = {t["name"] for t in list_resp.json()["result"]["tools"]}
    assert tool_names == {
        "search_public_docs",
        "get_public_page",
        "list_public_cohorts_and_pricing",
    }

    call_resp = client.post(
        "/mcp",
        data=json.dumps(
            {
                "jsonrpc": "2.0",
                "id": 3,
                "method": "tools/call",
                "params": {
                    "name": "get_public_page",
                    "arguments": {"key": "home", "language": "en"},
                },
            }
        ),
        content_type="application/json",
    )
    assert call_resp.status_code == 200
    assert call_resp.json()["result"]["isError"] is False

    # Unauthorized / unknown tool rejection
    bad_tool = client.post(
        "/mcp",
        data=json.dumps(
            {
                "jsonrpc": "2.0",
                "id": 4,
                "method": "tools/call",
                "params": {"name": "admin_delete_user", "arguments": {"user_id": 1}},
            }
        ),
        content_type="application/json",
    )
    assert bad_tool.status_code == 200
    assert bad_tool.json()["error"]["code"] == -32602

    # Path traversal / invalid key rejection
    traversal = client.post(
        "/mcp",
        data=json.dumps(
            {
                "jsonrpc": "2.0",
                "id": 5,
                "method": "tools/call",
                "params": {"name": "get_public_page", "arguments": {"key": "../settings"}},
            }
        ),
        content_type="application/json",
    )
    assert traversal.status_code == 200
    assert traversal.json()["error"]["code"] == -32602

    # Oversized payload rejection
    oversized = client.post(
        "/mcp",
        data="x" * 20_000,
        content_type="application/json",
    )
    assert oversized.status_code == 413

    # Unknown JSON-RPC method rejection
    bad_method = client.post(
        "/mcp",
        data=json.dumps({"jsonrpc": "2.0", "id": 6, "method": "resources/write", "params": {}}),
        content_type="application/json",
    )
    assert bad_method.status_code == 200
    assert bad_method.json()["error"]["code"] == -32601
