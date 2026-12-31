"""Loopback-only ChatGPT test server with a disposable database. Run from backend/."""

import os
import sys
from pathlib import Path
from tempfile import TemporaryDirectory
from wsgiref.simple_server import WSGIRequestHandler, make_server

os.environ.update(
    DJANGO_SETTINGS_MODULE="config.settings.test",
    LOCKIN_TEST_USE_SQLITE="1",
)
sys.path.insert(0, str(Path.cwd()))

import django
from django.conf import settings
from django.core.management import call_command
from django.core.wsgi import get_wsgi_application
from django.db import connections
from django.test import Client, override_settings
from django.utils import timezone


def seed():
    from apps.accounts.models import User
    from apps.content.models import (
        CatalogSubject,
        LearningObject,
        LearningObjectVersion,
    )
    from apps.education.models import AcademicProgram, EducationNode, StudentCohort

    owner = User.objects.create_user(
        email="fixture@example.test", full_name="MCP fixture"
    )
    program = AcademicProgram.objects.create(
        code="demo-dentistry", name_en="Demo Dentistry", name_ar="طب الأسنان التجريبي"
    )
    cohort = StudentCohort.objects.create(
        program=program, code="demo-year", name_en="Year one", name_ar="السنة الأولى"
    )
    node = EducationNode.objects.create(
        path="demo-dental-anatomy",
        kind="subject",
        title="Dental Anatomy",
        slug="demo-dental-anatomy",
        status="published",
    )
    CatalogSubject.objects.create(
        cohort=cohort,
        source_node=node,
        title=node.title,
        slug=node.slug,
        material_slug=node.slug,
        is_active=True,
    )
    sheet = LearningObject.objects.create(
        owner=owner, workflow_status="published", published_at=timezone.now()
    )
    version = LearningObjectVersion.objects.create(
        learning_object=sheet,
        version_number=1,
        academic_node=node,
        content_type="pdf",
        title="Tooth morphology (demo)",
        language="en",
        created_by=owner,
    )
    sheet.published_version = version
    sheet.save(update_fields=["published_version"])
    return str(sheet.pk)


def smoke(sheet_id):
    from apps.public_site.mcp_apps import URI

    client = Client()

    def rpc(method, **params):
        response = client.post(
            "/mcp",
            {"jsonrpc": "2.0", "id": 1, "method": method, "params": params},
            content_type="application/json",
        )
        if response.status_code != 200:
            raise RuntimeError(f"{method} returned {response.status_code}")
        return response.json()["result"]

    names = {tool["name"] for tool in rpc("tools/list")["tools"]}
    cases = {
        "search_public_content": {"query": "Tooth"},
        "list_academic_programs": {},
        "list_subjects": {"query": "Dental"},
        "list_available_sheets": {"query": "Tooth"},
        "get_public_sheet_metadata": {"sheet_id": sheet_id},
        "get_platform_features": {},
        "get_access_policy": {},
        "search_help_center": {"query": "Lock-in", "language": "en"},
    }
    if names != cases.keys():
        raise RuntimeError("Unexpected tools")
    data = {
        name: rpc("tools/call", name=name, arguments=args)["structuredContent"]
        for name, args in cases.items()
    }
    widget = rpc("resources/read", uri=URI)["contents"][0]
    if (
        "ui/notifications/tool-result" not in widget["text"]
        or "__LOCKIN_ORIGIN__" in widget["text"]
        or not data["search_help_center"]["results"]
        or not data["get_public_sheet_metadata"]["found"]
        or not data["list_available_sheets"]["sheets"]
    ):
        raise RuntimeError("Missing demo content or bundled assets")
    with override_settings(DEPLOYMENT_ENVIRONMENT="production"):
        if "get_access_policy" in {t["name"] for t in rpc("tools/list")["tools"]}:
            raise RuntimeError("Preview leaked into production profile")
    print(
        "MCP image smoke passed: 8 tools, help JSON, HTML widget, production isolation",
        flush=True,
    )


class QuietHandler(WSGIRequestHandler):
    def log_message(self, *args):
        pass


def serve():
    app = get_wsgi_application()

    def only_mcp(environ, start_response):
        if environ["PATH_INFO"] != "/mcp" or environ["REQUEST_METHOD"] not in (
            "POST",
            "OPTIONS",
        ):
            start_response("404 Not Found", [])
            return [b""]
        environ.pop("HTTP_COOKIE", None)
        environ.pop("HTTP_AUTHORIZATION", None)
        environ["HTTP_HOST"] = "127.0.0.1"
        environ["QUERY_STRING"] = ""
        return app(environ, start_response)

    with make_server(
        "127.0.0.1", 18767, only_mcp, handler_class=QuietHandler
    ) as server:
        print("Synthetic MCP ready on http://127.0.0.1:18767/mcp", flush=True)
        server.serve_forever()


if __name__ == "__main__":
    with TemporaryDirectory(prefix="lockin-mcp-") as temp:
        db = str(Path(temp) / "synthetic.sqlite3")
        os.environ.update(LOCKIN_TEST_SQLITE_PATH=db, LOCKIN_TEST_MEDIA_ROOT=temp)
        django.setup()
        if (
            settings.ENVIRONMENT != "testing"
            or connections["default"].settings_dict["NAME"] != db
        ):
            raise RuntimeError("Refusing to use an existing database")
        settings.DEPLOYMENT_ENVIRONMENT = "staging"
        settings.PUBLIC_APP_URL = "https://staging.lockin.ly"
        try:
            call_command("migrate", interactive=False, verbosity=0)
            smoke(seed())
            if sys.argv[1:] != ["--smoke"]:
                serve()
        finally:
            connections.close_all()
