"""Agent Skills Discovery RFC v0.2.0 (/.well-known/agent-skills/index.json).

Serves an immutable, allowlisted set of Lock-in SKILL.md files with dynamically
computed SHA-256 digests so every published digest matches the exact served bytes.
"""

from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path
from typing import Any

from django.http import HttpRequest, HttpResponse
from django.views.decorators.http import require_http_methods

from .agent_headers import (
    apply_discovery_link_headers,
    apply_public_discovery_cors,
)
from .content import ORIGIN
from .views import NOINDEX, is_indexable_host

AGENT_SKILLS_SCHEMA_URI = "https://schemas.agentskills.io/discovery/0.2.0/schema.json"
SKILLS_DIR = Path(__file__).resolve().with_name("agent_skills")

SKILL_SLUGS: tuple[str, ...] = (
    "discover-lockin",
    "search-public-materials",
    "academic-programs",
    "subscriptions-access",
    "study-tools",
    "active-recall",
    "study-planning",
    "platform-terminology",
)


@dataclass(frozen=True)
class LoadedSkill:
    slug: str
    name: str
    description: str
    raw_bytes: bytes
    sha256_hex: str


def _parse_front_matter(text: str) -> dict[str, str]:
    lines = text.splitlines()
    if len(lines) < 3 or lines[0].strip() != "---":
        return {}
    meta: dict[str, str] = {}
    for line in lines[1:]:
        if line.strip() == "---":
            break
        key, sep, value = line.partition(":")
        if sep:
            meta[key.strip()] = value.strip().strip('"').strip("'")
    return meta


@lru_cache(maxsize=1)
def load_agent_skills() -> dict[str, LoadedSkill]:
    loaded: dict[str, LoadedSkill] = {}
    for slug in SKILL_SLUGS:
        skill_path = SKILLS_DIR / slug / "SKILL.md"
        if not skill_path.is_file():
            continue
        text = skill_path.read_text(encoding="utf-8").replace("\r\n", "\n")
        raw_bytes = text.encode("utf-8")
        meta = _parse_front_matter(text)
        loaded[slug] = LoadedSkill(
            slug=slug,
            name=meta.get("name", slug),
            description=meta.get("description", ""),
            raw_bytes=raw_bytes,
            sha256_hex=hashlib.sha256(raw_bytes).hexdigest(),
        )
    return loaded


@require_http_methods(["GET", "HEAD", "OPTIONS"])
def agent_skills_index(request: HttpRequest) -> HttpResponse:
    """Serve /.well-known/agent-skills/index.json per Agent Skills Discovery v0.2.0."""
    if request.method == "OPTIONS":
        response = HttpResponse(status=204)
        apply_public_discovery_cors(response)
        response.headers["Cache-Control"] = "public, max-age=3600"
        return response

    skills = load_agent_skills()
    entries: list[dict[str, Any]] = [
        {
            "name": skill.name,
            "type": "skill-md",
            "description": skill.description,
            "url": f"{ORIGIN}/.well-known/agent-skills/{skill.slug}/SKILL.md",
            "digest": f"sha256:{skill.sha256_hex}",
        }
        for skill in skills.values()
    ]
    payload: dict[str, Any] = {
        "$schema": AGENT_SKILLS_SCHEMA_URI,
        "skills": entries,
    }
    body = json.dumps(payload, ensure_ascii=False, indent=2) + "\n"
    response = HttpResponse(body, content_type="application/json; charset=utf-8")
    response.headers["X-Robots-Tag"] = "noindex, follow" if is_indexable_host(request) else NOINDEX
    response.headers["Cache-Control"] = (
        "public, max-age=3600" if is_indexable_host(request) else "private, no-store"
    )
    apply_public_discovery_cors(response)
    apply_discovery_link_headers(response)
    return response


@require_http_methods(["GET", "HEAD", "OPTIONS"])
def agent_skill_document(request: HttpRequest, slug: str) -> HttpResponse:
    """Serve an allowlisted SKILL.md artifact with exact bytes matching index.json digest."""
    if request.method == "OPTIONS":
        response = HttpResponse(status=204)
        apply_public_discovery_cors(response)
        response.headers["Cache-Control"] = "public, max-age=3600"
        return response

    skill = load_agent_skills().get(slug)
    if skill is None:
        response = HttpResponse(
            "Skill not found.\n", status=404, content_type="text/plain; charset=utf-8"
        )
        response.headers["X-Robots-Tag"] = NOINDEX
        response.headers["Cache-Control"] = "private, no-store"
        return response

    response = HttpResponse(skill.raw_bytes, content_type="text/markdown; charset=utf-8")
    response.headers["ETag"] = f'"{skill.sha256_hex}"'
    response.headers["X-Robots-Tag"] = "noindex, follow" if is_indexable_host(request) else NOINDEX
    response.headers["Cache-Control"] = (
        "public, max-age=3600" if is_indexable_host(request) else "private, no-store"
    )
    apply_public_discovery_cors(response)
    apply_discovery_link_headers(response)
    return response
