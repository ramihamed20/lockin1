"""Route only explicitly isolated staging requests to the ChatGPT preview."""

from django.http import HttpRequest, HttpResponse
from django.views.decorators.csrf import csrf_exempt

from . import mcp_server
from .agent_headers import mcp_preview_enabled


@csrf_exempt
def mcp_endpoint(request: HttpRequest) -> HttpResponse:
    if mcp_preview_enabled():
        from . import mcp_preview

        return mcp_preview.mcp_endpoint(request)
    return mcp_server.mcp_endpoint(request)


def mcp_server_card(request: HttpRequest) -> HttpResponse:
    if mcp_preview_enabled():
        from . import mcp_preview

        return mcp_preview.mcp_server_card(request)
    return mcp_server.mcp_server_card(request)
