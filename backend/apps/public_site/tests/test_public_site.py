import json
import re
from datetime import UTC, datetime, timedelta
from pathlib import Path
from types import SimpleNamespace
from xml.etree import ElementTree

import pytest
from django.db import DatabaseError
from django.test import Client
from django.urls import reverse
from django.utils import timezone

from apps.accounts.models import User
from apps.audit.models import AuditRecord
from apps.education.models import AcademicProgram, StudentCohort
from apps.product_catalog.models import Plan, Price
from apps.public_site.content import (
    FOUNDER_LINKEDIN,
    LANGUAGES,
    feature_registry,
    held_page_keys,
    is_held_page,
    page_path,
    pages,
)
from apps.public_site.models import PublicPage

pytestmark = pytest.mark.django_db
EDITOR = "/api/v1/operations/admin/public-site/"
REPO_ROOT = Path(__file__).resolve().parents[4]


def production(settings):
    settings.ENVIRONMENT = "production"
    settings.PUBLIC_APP_URL = "https://lockin.ly"
    settings.ALLOWED_HOSTS = ["lockin.ly", "staging.lockin.ly", "testserver"]
    return Client(HTTP_HOST="lockin.ly", secure=True)


def test_every_edition_has_unique_server_rendered_content_and_metadata(settings):
    client = production(settings)
    settings.PUBLIC_SITE_GOOGLE_VERIFICATION = "google-test-verification"
    settings.PUBLIC_SITE_BING_VERIFICATION = "bing-test-verification"
    titles, descriptions = set(), set()
    published_count = 0
    for language in LANGUAGES:
        for key in pages(language):
            path = page_path(key, language)
            response = client.get(path)
            if is_held_page(key):
                assert response.status_code == 404
                assert response["X-Robots-Tag"].startswith("noindex")
                continue
            published_count += 1
            assert response.status_code == 200
            assert response["X-Robots-Tag"].startswith("index, follow")
            assert "Set-Cookie" not in response
            html = response.content.decode()
            assert f'<html lang="{language}" dir="' in html
            assert html.count("<h1>") == 1
            assert f'<link rel="canonical" href="https://lockin.ly{path}">' in html
            for other in LANGUAGES:
                assert f'hreflang="{other}" href="https://lockin.ly{page_path(key, other)}"' in html
            assert 'property="og:image:width"' in html
            assert 'property="og:locale:alternate"' in html
            assert 'name="twitter:card"' in html
            assert 'rel="icon" href="/favicon.ico"' in html
            assert 'property="og:site_name" content="Lock-in"' in html
            schema = json.loads(
                re.search(r'<script type="application/ld\+json">(.*?)</script>', html)[1]
            )
            assert {"Organization", "WebSite"} <= {
                item["@type"] for item in schema["@graph"] if isinstance(item["@type"], str)
            }
            titles.add(re.search(r"<title>(.*?)</title>", html)[1])
            descriptions.add(re.search(r'<meta name="description" content="(.*?)">', html)[1])
    assert published_count > 0
    assert len(titles) == len(descriptions) == published_count
    assert "google-test-verification" in client.get("/home/").content.decode()
    assert "bing-test-verification" in client.get("/en/home/").content.decode()
    assert 'id="official-facts"' in client.get("/about/").content.decode()
    assert 'id="official-facts"' in client.get("/en/about/").content.decode()


def test_search_identity_and_educational_links_match_in_both_languages(settings):
    client = production(settings)
    for language in LANGUAGES:
        home_path = page_path("home", language)
        html = client.get(home_path).content.decode()
        schema = json.loads(
            re.search(r'<script type="application/ld\+json">(.*?)</script>', html)[1]
        )
        organization, website, webpage, app = schema["@graph"]
        assert organization["@id"] == "https://lockin.ly/#organization"
        assert organization["name"] == website["name"] == app["name"] == "Lock-in"
        assert organization["logo"] == "https://lockin.ly/icons/lockin-gold-512-v3.png"
        assert website["url"] == app["url"] == "https://lockin.ly/"
        assert website["publisher"] == app["publisher"] == {"@id": organization["@id"]}
        assert webpage["mainEntity"] == {"@id": "https://lockin.ly/#application"}
        assert app["applicationCategory"] == "EducationalApplication"
        assert "nosnippet" not in html
        for key in ("about", "features", "study-tools", "universities", "pricing"):
            assert f'href="{page_path(key, language)}"' in html


def test_feature_registry_holds_unreleased_tools_from_public_site_and_db_overrides(settings):
    client = production(settings)
    registry = feature_registry()
    assert held_page_keys() == {
        "tool-lock-in",
        "tool-friends",
        "tool-flashcards",
        "tool-ai",
        "tool-rescue",
    }
    for entry in registry.values():
        assert entry["evidence_paths"]
        for rel_path in entry["evidence_paths"]:
            assert (REPO_ROOT / rel_path).exists(), f"Missing evidence path: {rel_path}"

    # Even if a database row forces visible=True, the registry gate keeps held routes 404/noindex.
    for key in held_page_keys():
        PublicPage.objects.create(key=key, language="ar", visible=True)
        PublicPage.objects.create(key=key, language="en", visible=True)
        for language in LANGUAGES:
            path = page_path(key, language)
            assert client.get(path).status_code == 404
            assert client.get(path)["X-Robots-Tag"].startswith("noindex")
            assert client.get(path.rstrip("/")).status_code == 404

    study_tools_html = client.get("/study-tools/").content.decode()
    for key in held_page_keys():
        assert page_path(key, "ar") not in study_tools_html

    root = ElementTree.fromstring(client.get("/sitemap.xml").content)  # noqa: S314
    urls = {item.text for item in root.findall("{*}url/{*}loc")}
    for key in held_page_keys():
        assert f"https://lockin.ly{page_path(key, 'ar')}" not in urls
        assert f"https://lockin.ly{page_path(key, 'en')}" not in urls

    owner = User.objects.create_superuser(
        email="registry-owner@example.test", full_name="Owner", password="owner-test-2026"
    )
    client.force_login(owner)
    held_publish = client.patch(
        EDITOR + "ar/tool-lock-in",
        {"action": "publish", "revision": 0},
        content_type="application/json",
    )
    assert held_publish.status_code == 400
    assert client.get(EDITOR + "ar/tool-lock-in/preview").status_code == 200
    assert client.get(EDITOR + "ar/tool-lock-in/preview")["X-Robots-Tag"].startswith("noindex")


def test_status_redirects_sitemap_and_host_indexing(settings):
    client = production(settings)
    assert client.get("/pricing?src=qr").status_code == 308
    assert client.get("/pricing?src=qr")["Location"] == "/pricing/?src=qr"
    # Preserve repeated, encoded, and Arabic query params byte-for-byte on GET and HEAD.
    complex_qs = "a=1&a=2&q=%D8%B7%D8%A8&next=%2Fmaterials"
    assert client.get(f"/pricing?{complex_qs}")["Location"] == f"/pricing/?{complex_qs}"
    head_redirect = client.head(f"/pricing?{complex_qs}")
    assert head_redirect.status_code == 308
    assert head_redirect["Location"] == f"/pricing/?{complex_qs}"
    assert client.get("/en/features/index.html")["Location"] == "/en/features/"
    assert client.get("/study-tools/unknown/").status_code == 404
    assert client.get("/unknown/")["X-Robots-Tag"].startswith("noindex")
    assert client.get("/pricing/", HTTP_HOST="staging.lockin.ly")["X-Robots-Tag"].startswith(
        "noindex"
    )
    assert client.get("/sitemap.xml", HTTP_HOST="staging.lockin.ly").status_code == 404
    PublicPage.objects.create(key="pricing", language="en", visible=False)
    assert client.get("/en/pricing/").status_code == 404
    assert b'hreflang="en"' not in client.get("/pricing/").content.split(b"</head>")[0]
    sitemap_bytes = client.get("/sitemap.xml").content
    assert b'hreflang="x-default"' in sitemap_bytes
    root = ElementTree.fromstring(sitemap_bytes)  # noqa: S314
    urls = [item.text for item in root.findall("{*}url/{*}loc")]
    assert len(urls) == len(set(urls))
    assert "https://lockin.ly/" not in urls
    assert "https://lockin.ly/home/" in urls
    assert "https://lockin.ly/en/home/" in urls
    assert "https://lockin.ly/card/" not in urls
    assert "https://lockin.ly/en/card/" not in urls
    assert client.get("/?oauth=1")["Location"] == "/index.html?oauth=1"
    assert client.get("/en/")["Location"] == "/en/home/"
    assert "https://lockin.ly/help/" in urls
    assert "https://lockin.ly/en/pricing/" not in urls
    assert not any("/api/" in url or "/index.html" in url for url in urls)
    by_url = {item.findtext("{*}loc"): item for item in root.findall("{*}url")}
    for route in ("/help/", "/help/start-active-study/", "/features/active-study/"):
        ar_url = "https://lockin.ly" + route
        en_url = "https://lockin.ly/en" + route
        for url in (ar_url, en_url):
            assert {
                link.get("hreflang"): link.get("href") for link in by_url[url].findall("{*}link")
            } == {"ar": ar_url, "en": en_url, "x-default": ar_url}


def test_live_cohorts_and_only_eligible_date_windows_are_rendered(settings, monkeypatch):
    client = production(settings)
    now = datetime(2026, 11, 27, tzinfo=UTC)
    monkeypatch.setattr(timezone, "now", lambda: now)
    settings.USER_POLICY_EFFECTIVE_AT = "2026-10-01T00:00:00+00:00"
    from apps.public_site.catalog import public_pricing

    plan = Plan.objects.get(code="tripoli_y2_questions_pre")
    price = plan.current_version.prices.get()
    Price.objects.filter(pk=price.pk).update(
        published_at=now - timedelta(days=1), amount_minor=17325
    )
    Plan.objects.filter(pk=plan.pk).update(status=Plan.Status.ACTIVE)
    type(plan.current_version).objects.filter(pk=plan.current_version_id).update(
        published_at=now - timedelta(days=1)
    )
    data = public_pricing("en")
    offered = next(offer for offer in data["offers"] if offer["amount"] == "17.325")
    assert offered["questions"]
    assert any("Tripoli" in label for label in offered["scope"])
    assert b"17.325" in client.get("/en/pricing/").content
    Price.objects.filter(pk=price.pk).update(valid_until=now)
    assert b"17.325" not in client.get("/en/pricing/").content
    Price.objects.filter(pk=price.pk).update(valid_until=None, valid_from=now + timedelta(days=1))
    assert b"17.325" not in client.get("/en/pricing/").content
    Price.objects.filter(pk=price.pk).update(
        valid_from=None, eligibility=Price.Eligibility.LOYALTY_2026
    )
    assert b"17.325" not in client.get("/en/pricing/").content

    program = AcademicProgram.objects.create(
        code="new-program", name_en="New university", name_ar="جامعة جديدة"
    )
    cohort = StudentCohort.objects.create(
        program=program, code="current", name_en="Current intake", name_ar="دفعة جديدة"
    )
    assert b"Current intake" in client.get("/en/universities/").content
    cohort.is_active = False
    cohort.save(update_fields=["is_active"])
    assert b"Current intake" not in client.get("/en/universities/").content


def test_editor_permissions_csrf_draft_preview_publication_and_stale_write(settings):
    client = production(settings)
    path = EDITOR + "en/faq"
    preview = path + "/preview"
    assert client.get(EDITOR).status_code == 403
    assert client.get(preview).status_code == 403
    student = User.objects.create_user(
        email="student@example.test", full_name="Student User", password="subject-test-2026"
    )
    client.force_login(student)
    assert client.get(preview).status_code == 403
    assert client.patch(path, {}, content_type="application/json").status_code == 403

    owner = User.objects.create_superuser(
        email="operator@example.test", full_name="Operator User", password="owner-test-2026"
    )
    client.force_login(owner)
    assert client.get(EDITOR).status_code == 200
    guarded = Client(enforce_csrf_checks=True, HTTP_HOST="lockin.ly", secure=True)
    guarded.force_login(owner)
    assert guarded.patch(path, {}, content_type="application/json").status_code == 403

    draft = client.get(path).json()["draft"]
    draft["heading"] = "Unpublished copy <example>"
    draft["blocks"] = [{"heading": "New answer", "text": "</script><script>text</script>"}]
    edit = {"action": "save", "revision": 0, "draft": draft}
    unsafe = {**edit, "draft": {**draft, "image": "/api/v1/files/private"}}
    assert client.patch(path, unsafe, content_type="application/json").status_code == 400
    result = client.patch(path, edit, content_type="application/json")
    assert result.status_code == 200
    assert result.json()["revision"] == 1
    assert result.json()["has_draft"]
    assert b"Unpublished copy" not in client.get("/en/faq/").content
    preview_result = client.get(preview)
    assert preview_result.status_code == 200
    assert b"Unpublished copy &lt;example&gt;" in preview_result.content
    assert "no-store" in preview_result["Cache-Control"]
    assert preview_result["X-Robots-Tag"].startswith("noindex")
    assert client.patch(path, edit, content_type="application/json").status_code == 409
    assert (
        client.patch(
            path, {"action": "publish", "revision": 1}, content_type="application/json"
        ).status_code
        == 200
    )
    rendered = client.get("/en/faq/").content
    assert b"Unpublished copy &lt;example&gt;" in rendered
    assert b"</script><script>text</script>" not in rendered
    assert AuditRecord.objects.filter(action="public_site.publish", actor=owner).exists()
    assert (
        client.patch(
            path, {"action": "withdraw", "revision": 2}, content_type="application/json"
        ).status_code
        == 200
    )
    assert client.get("/en/faq/").status_code == 404
    assert client.get(reverse("public-home")).status_code == 200


def test_public_pricing_is_non_personalized_and_handles_db_errors_safely(settings, monkeypatch):
    anon = production(settings)
    anon_get = anon.get("/pricing/")
    anon_head = anon.head("/pricing/")
    assert anon_get.status_code == 200
    assert anon_head.status_code == 200
    assert "Set-Cookie" not in anon_get
    assert "Set-Cookie" not in anon_head

    student = User.objects.create_user(
        email="pricing-student@example.test",
        full_name="Pricing Student",
        password="subject-test-2026",
    )
    authed = production(settings)
    authed.force_login(student)
    authed_get = authed.get("/pricing/")
    assert authed_get.status_code == 200
    assert "Set-Cookie" not in authed_get
    assert authed_get.content == anon_get.content

    def fail_db(*args, **kwargs):
        raise DatabaseError("simulated transient outage")

    monkeypatch.setattr("apps.public_site.catalog.available_products", fail_db)
    degraded = anon.get("/en/pricing/")
    assert degraded.status_code == 200
    assert b"temporarily unavailable" in degraded.content
    assert b"Traceback" not in degraded.content
    assert "no-store" in degraded["Cache-Control"]


def test_universities_distinguishes_catalog_failure_from_empty_availability(settings, monkeypatch):
    client = production(settings)
    cohorts = [
        SimpleNamespace(
            program=SimpleNamespace(name_en="Test Programme", name_ar="مسار تجريبي"),
            name_en="New Cohort",
            name_ar="دفعة تجريبية",
        )
    ]
    monkeypatch.setattr("apps.public_site.catalog.selectable_cohorts", lambda: cohorts)
    assert b"New Cohort" in client.get("/en/universities/").content

    cohorts.clear()
    empty = client.get("/en/universities/")
    assert b"no cohorts open" in empty.content
    assert b"New Cohort" not in empty.content

    def fail_db():
        raise DatabaseError("simulated transient outage")

    monkeypatch.setattr("apps.public_site.catalog.selectable_cohorts", fail_db)
    unavailable = client.get("/en/universities/")
    assert unavailable.status_code == 200
    assert b"temporarily unavailable" in unavailable.content
    assert b"no cohorts open" not in unavailable.content
    assert "no-store" in unavailable["Cache-Control"]


def test_product_documentation_exports_match_public_editions(settings):
    client = production(settings)
    full = client.get("/llms-full.txt")
    assert full.status_code == 200
    assert full["Content-Type"].startswith("text/plain")
    assert full["X-Robots-Tag"] == "noindex, follow"
    assert "Set-Cookie" not in full
    corpus = full.content.decode()
    for language in LANGUAGES:
        for key, entry in feature_registry().items():
            canonical = page_path(key, language)
            markdown_path = canonical.rstrip("/") + ".md"
            response = client.get(markdown_path)
            if not entry["public_indexable"]:
                assert response.status_code == 404
                assert "https://lockin.ly" + canonical not in corpus
                continue
            assert response.status_code == 200
            assert response["Content-Type"].startswith("text/markdown")
            assert response["Content-Language"] == language
            assert response["Link"] == f'<https://lockin.ly{canonical}>; rel="canonical"'
            assert response["X-Robots-Tag"] == "noindex, follow"
            assert "Set-Cookie" not in response
            markdown = response.content.decode()
            assert markdown in corpus
            assert pages(language)[key]["heading"] in markdown
            html = client.get(canonical).content.decode()
            assert f'href="{markdown_path}"' in html
            assert 'id="section-1"' in html
            for block in pages(language)[key]["blocks"]:
                assert block["text"] in markdown
    assert client.get("/study-tools/unknown.md").status_code == 404
    assert client.head("/llms-full.txt").status_code == 200
    assert client.post("/llms-full.txt").status_code in (403, 405)
    staging = client.get("/llms-full.txt", HTTP_HOST="staging.lockin.ly")
    assert staging["X-Robots-Tag"].startswith("noindex, nofollow")
    assert "no-store" in staging["Cache-Control"]


def test_product_documentation_exports_exclude_hidden_and_draft_content(settings):
    client = production(settings)
    key = "tool-active"
    page = PublicPage.objects.create(
        key=key,
        language="ar",
        draft={"lead": "PRIVATE_DRAFT_DO_NOT_EXPORT"},
        published={"lead": "PUBLIC_PUBLISHED_EDITION"},
        visible=True,
    )
    for path in ("/study-tools/active/", "/study-tools/active.md", "/llms-full.txt"):
        content = client.get(path).content.decode()
        assert "PUBLIC_PUBLISHED_EDITION" in content
        assert "PRIVATE_DRAFT_DO_NOT_EXPORT" not in content
    page.visible = False
    page.save(update_fields=["visible"])
    assert client.get("/study-tools/active/").status_code == 404
    assert client.get("/study-tools/active.md").status_code == 404
    corpus = client.get("/llms-full.txt").content.decode()
    assert "PUBLIC_PUBLISHED_EDITION" not in corpus
    assert "https://lockin.ly/study-tools/active/" not in corpus
    assert "https://lockin.ly/en/study-tools/active/" in corpus


def test_learning_hub_articles_are_public_bilingual_and_cited(settings):
    client = production(settings)
    root = ElementTree.fromstring(client.get("/sitemap.xml").content)  # noqa: S314
    sitemap_urls = {item.text for item in root.findall("{*}url/{*}loc")}
    for language in LANGUAGES:
        hub = page_path("learn", language)
        hub_html = client.get(hub).content.decode()
        assert 'id="learning-list"' in hub_html
        assert "https://lockin.ly" + hub in sitemap_urls
        articles = [key for key in pages(language) if key.startswith("learn-")]
        assert len(articles) >= 10
        for key in articles:
            path = page_path(key, language)
            article = client.get(path)
            assert article.status_code == 200
            assert article["X-Robots-Tag"].startswith("index, follow")
            assert "Set-Cookie" not in article
            assert f'href="{path}"' in hub_html
            assert "https://lockin.ly" + path in sitemap_urls
            html = article.content.decode()
            assert 'id="references-title"' in html
            assert 'id="section-1"' in html
            schema = json.loads(
                re.search(r'<script type="application/ld\+json">(.*?)</script>', html)[1]
            )
            assert any(item["@type"] == "Article" for item in schema["@graph"])
            md_path = path.rstrip("/") + ".md"
            md = client.get(md_path)
            assert md.status_code == 200
            assert md["Content-Type"].startswith("text/markdown")
            assert md["X-Robots-Tag"] == "noindex, follow"
            assert md["Link"] == f'<https://lockin.ly{path}>; rel="canonical"'
            for source in pages(language)[key]["sources"]:
                assert source["url"] in md.content.decode()
                assert source["label"] in html or source["url"].split("?")[0] in html
            assert client.get(path.rstrip("/") + "?src=test")["Location"] == path + "?src=test"
            assert client.get(path + "index.html")["Location"] == path
            assert client.get(path, HTTP_HOST="staging.lockin.ly")["X-Robots-Tag"].startswith(
                "noindex"
            )
        assert client.get(hub + "unknown/").status_code == 404
        assert client.get(hub + "unknown.md").status_code == 404


def test_learning_article_visibility_and_draft_isolation(settings):
    client = production(settings)
    key = "learn-active-recall"
    path = page_path(key)
    page = PublicPage.objects.create(
        key=key,
        language="ar",
        draft={"lead": "PRIVATE_LEARNING_DRAFT"},
        published={"lead": "PUBLISHED_LEARNING_ARTICLE"},
        visible=True,
    )
    assert b"PUBLISHED_LEARNING_ARTICLE" in client.get(path).content
    assert b"PRIVATE_LEARNING_DRAFT" not in client.get(path.rstrip("/") + ".md").content
    page.visible = False
    page.save(update_fields=["visible"])
    assert client.get(path).status_code == 404
    assert client.get(path.rstrip("/") + ".md").status_code == 404
    assert f'href="{path}"' not in client.get("/learn/").content.decode()
    assert ("https://lockin.ly" + path).encode() not in client.get("/sitemap.xml").content
    assert client.get("/en/learn/active-recall/").status_code == 200


def test_expanded_feature_guides_are_discoverable(settings):
    client = production(settings)
    for language in LANGUAGES:
        for slug, parent in (
            ("annotations", "study-tools"),
            ("editions", "study-tools"),
            ("weekly-recall", "features"),
        ):
            key = "tool-" + slug
            canonical = page_path(key, language)
            response = client.get(canonical)
            assert response.status_code == 200
            assert f'href="{canonical}"' in client.get(page_path(parent, language)).content.decode()
            assert canonical in client.get("/llms-full.txt").content.decode()
            assert client.get(canonical.rstrip("/") + ".md").status_code == 200
        assert len([key for key in pages(language) if key.startswith("learn-")]) >= 20


def test_llms_index_and_full_follow_public_visibility(settings):
    client = production(settings)
    for path in ("/llms.txt", "/llms-full.txt"):
        response = client.get(path)
        assert response.status_code == 200
        assert response["Content-Type"].startswith("text/plain")
        assert "Set-Cookie" not in response
        text = response.content.decode()
        for language in LANGUAGES:
            assert "https://lockin.ly" + page_path("updates", language) in text
            for key in pages(language):
                if key.startswith(("tool-", "learn-")):
                    canonical = "https://lockin.ly" + page_path(key, language)
                    if is_held_page(key):
                        assert canonical not in text
                    else:
                        assert canonical in text
        staging = client.get(path, HTTP_HOST="staging.lockin.ly")
        assert staging["X-Robots-Tag"].startswith("noindex, nofollow")
        assert "no-store" in staging["Cache-Control"]
    page = PublicPage.objects.create(
        key="learn-verify-ai",
        language="ar",
        visible=True,
        draft={"lead": "PRIVATE_DRAFT_INDEX_MARKER"},
        published={"lead": "PUBLISHED_INDEX_MARKER"},
    )
    for path in ("/llms.txt", "/llms-full.txt"):
        text = client.get(path).content.decode()
        assert "PUBLISHED_INDEX_MARKER" in text
        assert "PRIVATE_DRAFT_INDEX_MARKER" not in text
    page.visible = False
    page.save(update_fields=["visible"])
    for path in ("/llms.txt", "/llms-full.txt"):
        text = client.get(path).content.decode()
        assert "https://lockin.ly/learn/verify-ai/" not in text
        assert "https://lockin.ly/en/learn/verify-ai/" in text
        assert "PUBLISHED_INDEX_MARKER" not in text
    assert "0.1.6" in client.get("/llms-full.txt").content.decode()
    PublicPage.objects.create(key="updates", language="ar", visible=False)
    for path in ("/llms.txt", "/llms-full.txt"):
        text = client.get(path).content.decode()
        assert "https://lockin.ly/updates/" not in text
        assert "https://lockin.ly/en/updates/" in text
    assert "https://lockin.ly/en/pricing/" in client.get("/llms-full.txt").content.decode()
    PublicPage.objects.create(key="pricing", language="ar", visible=False)
    for path in ("/llms.txt", "/llms-full.txt"):
        text = client.get(path).content.decode()
        assert "https://lockin.ly/pricing/" not in text
        assert "https://lockin.ly/en/pricing/" in text


def test_public_feature_names_are_stable_across_representations(settings):
    client = production(settings)
    for language in LANGUAGES:
        for key, page in pages(language).items():
            if key == "updates" or is_held_page(key):
                continue
            copy = json.dumps(page, ensure_ascii=False)
            assert not re.search(
                r"(?:Study Plan|Written Questions|Written Exams|"
                r"الخطة الدراسية|الأسئلة الكتابية)\s+\d+\.\d+",
                copy,
                re.I,
            )
    row = PublicPage.objects.create(
        key="tool-plan",
        language="en",
        visible=True,
        published={
            "heading": "Study Plan 3.0",
            "lead": "Use Study Plan 3.0 in a 2.5 hour session.",
        },
    )
    for path in ("/en/study-tools/plan/", "/en/study-tools/plan.md", "/llms.txt", "/llms-full.txt"):
        body = client.get(path).content.decode()
        assert "Study Plan 3.0" not in body
        assert "2.5 hour session" in body
    row.refresh_from_db()
    assert row.published["heading"] == "Study Plan 3.0"
    assert "0.1.6" in client.get("/updates/").content.decode()
    assert "0.1.6" in client.get("/en/updates/").content.decode()


def test_public_listing_names_and_hidden_navigation(settings):
    client = production(settings)
    PublicPage.objects.create(
        key="tool-plan",
        language="en",
        visible=True,
        published={"lead": "Study Plan 3.0 with Lock-in Intelligence P1/P2. Study for 2.5 hours."},
    )
    listing = client.get("/en/study-tools/").content.decode()
    assert "Study Plan 3.0" not in listing
    assert "Lock-in Intelligence P1/P2" not in listing
    assert "Study for 2.5 hours." in listing
    PublicPage.objects.create(key="learn", language="en", visible=False)
    missing = client.get("/en/study-tools/unknown/")
    assert missing.status_code == 404
    assert 'href="/en/learn/"' not in missing.content.decode()
    assert "no-store" in missing["Cache-Control"]
    assert (
        "no-store"
        in client.get("/en/study-tools/plan/", HTTP_HOST="staging.lockin.ly")["Cache-Control"]
    )


def test_founder_profile_identity_and_discovery(settings):
    client = production(settings)
    for language, name in (("ar", "رامي وائل أحمد حمد"), ("en", "Rami Wael Ahmed Hamad")):
        path = page_path("founder", language)
        profile = client.get(path)
        assert profile.status_code == 200
        assert "Set-Cookie" not in profile
        body = profile.content.decode()
        assert name in body
        assert f'href="{path}"' in client.get(page_path("about", language)).content.decode()
        graph = json.loads(
            re.search(r'<script type="application/ld\+json">(.*?)</script>', body)[1]
        )["@graph"]
        person = next(node for node in graph if node["@type"] == "Person")
        organization = next(node for node in graph if node["@type"] == "Organization")
        webpage = next(node for node in graph if node["@type"] == "ProfilePage")
        assert person["name"] == name
        assert person["@id"] == "https://lockin.ly/founder/#person"
        assert webpage["mainEntity"] == organization["founder"] == {"@id": person["@id"]}
        assert person["worksFor"] == {"@id": organization["@id"]}
        assert person["sameAs"] == [FOUNDER_LINKEDIN]
        assert "image" not in person
        assert FOUNDER_LINKEDIN not in organization["sameAs"]
        assert f'href="{FOUNDER_LINKEDIN}"' in body
        assert 'rel="me noopener noreferrer"' in body
        assert "utm_source" not in person["sameAs"][0]
        assert FOUNDER_LINKEDIN in client.get("/llms.txt").content.decode()
        assert FOUNDER_LINKEDIN in client.get("/llms-full.txt").content.decode()
        assert FOUNDER_LINKEDIN not in client.get("/contact/").content.decode()
        assert "https://lockin.ly" + path in client.get("/llms.txt").content.decode()
        assert "https://lockin.ly" + path in client.get("/llms-full.txt").content.decode()
        assert ("https://lockin.ly" + path).encode() in client.get("/sitemap.xml").content
        assert client.get(path.rstrip("/") + "?src=test")["Location"] == path + "?src=test"
        assert client.get(path, HTTP_HOST="staging.lockin.ly")["X-Robots-Tag"].startswith("noindex")
    PublicPage.objects.create(key="founder", language="ar", visible=False)
    assert client.get("/founder/").status_code == 404
    assert client.get("/en/founder/").status_code == 200
    assert 'href="/founder/"' not in client.get("/about/").content.decode()
    assert "https://lockin.ly/founder/" not in client.get("/llms.txt").content.decode()
    assert "https://lockin.ly/founder/" not in client.get("/llms-full.txt").content.decode()


def test_founder_profile_withdrawal_removes_social_link(settings):
    client = production(settings)
    for language in LANGUAGES:
        PublicPage.objects.create(key="founder", language=language, visible=False)
        assert FOUNDER_LINKEDIN not in client.get(page_path("founder", language)).content.decode()
        assert FOUNDER_LINKEDIN not in client.get(page_path("about", language)).content.decode()
    for path in ("/llms.txt", "/llms-full.txt"):
        assert FOUNDER_LINKEDIN not in client.get(path).content.decode()


def test_release_seo_dates_and_page_aware_companion(settings):
    client = production(settings)
    root = ElementTree.fromstring(client.get("/sitemap.xml").content)  # noqa: S314
    dates = {
        item.findtext("{*}loc"): item.findtext("{*}lastmod") for item in root.findall("{*}url")
    }
    for prefix in ("", "/en"):
        assert dates[f"https://lockin.ly{prefix}/updates/"] == "2026-12-16"
        assert dates[f"https://lockin.ly{prefix}/study-tools/companion/"] == "2026-12-16"
        assert dates[f"https://lockin.ly{prefix}/home/"] is None
        response = client.get(f"{prefix}/study-tools/companion/")
        assert response.status_code == 200
        assert b"Starmo" in response.content and b"Starsea" in response.content
    PublicPage.objects.create(
        key="updates",
        language="en",
        published={"heading": "Editorial release notes"},
        published_at=datetime(2026, 12, 17, tzinfo=UTC),
    )
    root = ElementTree.fromstring(client.get("/sitemap.xml").content)  # noqa: S314
    dates = {
        item.findtext("{*}loc"): item.findtext("{*}lastmod") for item in root.findall("{*}url")
    }
    assert dates["https://lockin.ly/en/updates/"] == "2026-12-17"


def test_public_pricing_does_not_advertise_disabled_legacy_trial(settings, monkeypatch):
    client = production(settings)
    from apps.public_site.catalog import public_pricing

    now = datetime(2026, 12, 16, tzinfo=UTC)
    monkeypatch.setattr(timezone, "now", lambda: now)
    plan = Plan.objects.get(code=settings.DEFAULT_TRIAL_PLAN_CODE)
    Plan.objects.filter(pk=plan.pk).update(status=Plan.Status.ACTIVE)
    type(plan.current_version).objects.filter(pk=plan.current_version_id).update(
        trial_days=7, published_at=now - timedelta(days=1)
    )
    settings.FREE_TRIAL_CREATION_ENABLED = False
    assert public_pricing("en")["trial_days"] == 0
    assert b"Free trial for eligible accounts" not in client.get("/en/pricing/").content
    settings.FREE_TRIAL_CREATION_ENABLED = True
    assert public_pricing("en")["trial_days"] == 7
