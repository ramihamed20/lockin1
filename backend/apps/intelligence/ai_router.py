"""Authoritative Model Registry Seeding & Smart Model Router.

All 11 Google AI Studio Free Tier candidate models are registered with observed
dashboard limits (configurable in Admin 3.0) and remain `free_tier_verified=False` /
`is_enabled=False` until verified via authenticated model discovery or explicit admin action.
Existing Cloudflare Workers AI for Written Questions is preserved intact.
"""

from __future__ import annotations

from datetime import timedelta
from typing import Any

from django.utils import timezone

from .ai_models import AIModelRegistry
from .ai_quota import get_model_quota_snapshot

CIRCUIT_COOLDOWN_SECONDS = 90

# Official verified Google AI Studio model IDs (2026) + existing Cloudflare Written model.
DEFAULT_MODEL_SPECS: tuple[dict[str, Any], ...] = (
    {
        "provider": AIModelRegistry.Provider.GOOGLE_AI,
        "model_id": "gemma-4-31b-it",
        "display_name": "Gemma 4 31B",
        "capabilities": ["text_generation"],
        "task_roles": ["starmo_chat", "educational_explanation"],
        "rpm_limit": 30,
        "tpm_limit": 16000,
        "rpd_limit": 14400,
        "max_input_tokens": 32768,
        "max_output_tokens": 4096,
        "quality_score": 0.86,
        "notes": (
            "High-RPD (14,400/day) Free Tier open model for eligible text generation "
            "(live VPS verified: 3137 ms, 0 thinking tokens with MINIMAL; "
            "structured_output gated pending live compatibility probe)."
        ),
    },
    {
        "provider": AIModelRegistry.Provider.GOOGLE_AI,
        "model_id": "gemma-4-26b-a4b-it",
        "display_name": "Gemma 4 26B",
        "capabilities": ["text_generation"],
        "task_roles": ["starmo_chat", "educational_explanation"],
        "rpm_limit": 30,
        "tpm_limit": 16000,
        "rpd_limit": 14400,
        "max_input_tokens": 32768,
        "max_output_tokens": 4096,
        "quality_score": 0.80,
        "notes": (
            "MoE Gemma 4 secondary high-RPD text model "
            "(live VPS probe returned HTTP 503; structured_output disabled)."
        ),
    },
    {
        "provider": AIModelRegistry.Provider.GOOGLE_AI,
        "model_id": "gemini-3.5-flash-lite",
        "display_name": "Gemini 3.5 Flash Lite",
        "capabilities": ["text_generation", "structured_output"],
        "task_roles": [
            "starmo_chat",
            "educational_explanation",
            "structured_generation",
            "personal_sheet",
            "personal_question",
            "personal_flashcard",
            "study_plan_suggestion",
        ],
        "rpm_limit": 15,
        "tpm_limit": 250000,
        "rpd_limit": 500,
        "max_input_tokens": 1000000,
        "max_output_tokens": 8192,
        "quality_score": 0.92,
        "notes": (
            "Provisional primary model (live VPS verified: 1028 ms, 0 thinking tokens, "
            "bilingual EN/AR PASS, structured JSON PASS)."
        ),
    },
    {
        "provider": AIModelRegistry.Provider.GOOGLE_AI,
        "model_id": "gemini-3.1-flash-lite",
        "display_name": "Gemini 3.1 Flash Lite",
        "capabilities": ["text_generation", "structured_output"],
        "task_roles": [
            "starmo_chat",
            "educational_explanation",
            "structured_generation",
            "personal_sheet",
            "personal_question",
            "personal_flashcard",
            "study_plan_suggestion",
        ],
        "rpm_limit": 15,
        "tpm_limit": 250000,
        "rpd_limit": 500,
        "max_input_tokens": 1000000,
        "max_output_tokens": 8192,
        "quality_score": 0.88,
        "notes": (
            "Primary fallback Flash Lite model with independent 500 RPD pool "
            "(live VPS verified: 1389 ms, 0 thinking tokens)."
        ),
    },
    {
        "provider": AIModelRegistry.Provider.GOOGLE_AI,
        "model_id": "gemini-4-hydrogen",
        "display_name": "Gemini 4 Hydrogen",
        "capabilities": ["text_generation", "structured_output"],
        "task_roles": ["complex_analysis", "structured_generation"],
        "rpm_limit": 5,
        "tpm_limit": 250000,
        "rpd_limit": 20,
        "max_input_tokens": 1000000,
        "max_output_tokens": 8192,
        "quality_score": 0.95,
        "notes": (
            "High-reasoning low-RPD (20/day) reserve model; requires >=2048 maxOutputTokens "
            "because LOW thinking consumed 512 tokens with 0 visible output at 512 cap."
        ),
    },
    {
        "provider": AIModelRegistry.Provider.GOOGLE_AI,
        "model_id": "gemini-3.8-flash",
        "display_name": "Gemini 3.8 Flash",
        "capabilities": ["text_generation", "structured_output"],
        "task_roles": ["complex_analysis"],
        "rpm_limit": 5,
        "tpm_limit": 250000,
        "rpd_limit": 20,
        "max_input_tokens": 1000000,
        "max_output_tokens": 8192,
        "quality_score": 0.91,
        "notes": "Reserve Flash reasoning model (20 RPD; live VPS probe returned HTTP 503).",
    },
    {
        "provider": AIModelRegistry.Provider.GOOGLE_AI,
        "model_id": "gemini-3.6-flash",
        "display_name": "Gemini 3.6 Flash",
        "capabilities": ["text_generation", "structured_output"],
        "task_roles": ["complex_analysis"],
        "rpm_limit": 5,
        "tpm_limit": 250000,
        "rpd_limit": 20,
        "max_input_tokens": 1000000,
        "max_output_tokens": 8192,
        "quality_score": 0.89,
        "notes": "Reserve Flash model (20 RPD; live VPS verified: 4586 ms, 0 thinking tokens).",
    },
    {
        "provider": AIModelRegistry.Provider.GOOGLE_AI,
        "model_id": "gemini-3-flash-preview",
        "display_name": "Gemini 3 Flash",
        "capabilities": ["text_generation", "structured_output"],
        "task_roles": ["complex_analysis"],
        "rpm_limit": 5,
        "tpm_limit": 250000,
        "rpd_limit": 20,
        "max_input_tokens": 1000000,
        "max_output_tokens": 8192,
        "quality_score": 0.87,
        "notes": "Preview Flash model (20 RPD; live VPS verified: 1466 ms, 0 thinking tokens).",
    },
    {
        "provider": AIModelRegistry.Provider.GOOGLE_AI,
        "model_id": "gemini-2.5-flash-lite",
        "display_name": "Gemini 2.5 Flash Lite",
        "capabilities": ["text_generation", "structured_output"],
        "task_roles": ["structured_generation"],
        "rpm_limit": 10,
        "tpm_limit": 250000,
        "rpd_limit": 20,
        "max_input_tokens": 1000000,
        "max_output_tokens": 8192,
        "quality_score": 0.78,
        "is_deprecated": True,
        "notes": (
            "Legacy 2.5 model (live VPS returned HTTP 404 on lookin-yt; deprecated by default)."
        ),
    },
    {
        "provider": AIModelRegistry.Provider.GOOGLE_AI,
        "model_id": "gemini-decision-1",
        "display_name": "Gemini Decision 1",
        "capabilities": ["decisions"],
        "task_roles": ["decision_classification", "mapping_suggestion", "duplicate_detection"],
        "rpm_limit": 200,
        "tpm_limit": 50000,
        "rpd_limit": 10000,
        "max_input_tokens": 262144,
        "max_output_tokens": 0,
        "quality_score": 0.92,
        "notes": (
            "Calibrated Decisions API (live VPS discovery confirmed; 0 output tokens; "
            "uses official questions map with noul/choice/score)."
        ),
    },
    {
        "provider": AIModelRegistry.Provider.GOOGLE_AI,
        "model_id": "gemini-embedding-2",
        "display_name": "Gemini Embedding 2",
        "capabilities": ["embeddings"],
        "task_roles": ["semantic_embedding", "smart_search"],
        "rpm_limit": 100,
        "tpm_limit": 30000,
        "rpd_limit": 1000,
        "max_input_tokens": 8192,
        "max_output_tokens": 0,
        "quality_score": 0.90,
        "notes": (
            "Multimodal semantic embedding model (live VPS verified: 3072 dims, "
            "related=0.9512 vs unrelated=0.6085)."
        ),
    },
    {
        "provider": AIModelRegistry.Provider.CLOUDFLARE_WORKERS_AI,
        "model_id": "@cf/google/gemma-4-26b-a4b-it",
        "display_name": "Cloudflare Gemma 4 26B (Written Questions)",
        "capabilities": ["written_grading", "structured_output"],
        "task_roles": ["written_grading"],
        "rpm_limit": 60,
        "tpm_limit": 60000,
        "rpd_limit": 300,
        "max_input_tokens": 32768,
        "max_output_tokens": 2048,
        "quality_score": 0.85,
        "notes": "Existing Cloudflare Workers AI Written Questions provider (preserved intact).",
    },
)

TASK_REQUIRED_CAPABILITY: dict[str, str] = {
    "starmo_chat": "text_generation",
    "educational_explanation": "text_generation",
    "personal_sheet": "structured_output",
    "personal_question": "structured_output",
    "personal_flashcard": "structured_output",
    "structured_generation": "structured_output",
    "study_plan_suggestion": "structured_output",
    "decision_classification": "decisions",
    "mapping_suggestion": "decisions",
    "duplicate_detection": "decisions",
    "semantic_embedding": "embeddings",
    "smart_search": "embeddings",
    "written_grading": "written_grading",
}


def ensure_default_models_seeded() -> list[AIModelRegistry]:
    """Idempotently seed all candidate models (Google models default disabled/unverified)."""
    rows: list[AIModelRegistry] = []
    for spec in DEFAULT_MODEL_SPECS:
        obj, _ = AIModelRegistry.objects.get_or_create(
            model_id=spec["model_id"],
            defaults={
                "provider": spec["provider"],
                "display_name": spec["display_name"],
                "capabilities": list(spec["capabilities"]),
                "task_roles": list(spec["task_roles"]),
                "rpm_limit": spec["rpm_limit"],
                "tpm_limit": spec["tpm_limit"],
                "rpd_limit": spec["rpd_limit"],
                "max_input_tokens": spec["max_input_tokens"],
                "max_output_tokens": spec["max_output_tokens"],
                "quality_score": spec["quality_score"],
                "is_deprecated": bool(spec.get("is_deprecated", False)),
                "notes": spec["notes"],
                "free_tier_verified": (
                    spec["provider"] == AIModelRegistry.Provider.CLOUDFLARE_WORKERS_AI
                ),
                "is_enabled": (spec["provider"] == AIModelRegistry.Provider.CLOUDFLARE_WORKERS_AI),
            },
        )
        rows.append(obj)
    return rows


def is_circuit_healthy(model: AIModelRegistry) -> bool:
    if model.circuit_state == AIModelRegistry.CircuitState.CLOSED:
        return True
    if model.circuit_state == AIModelRegistry.CircuitState.HALF_OPEN:
        return True
    if model.circuit_opened_at is None:
        return True
    if timezone.now() >= model.circuit_opened_at + timedelta(seconds=CIRCUIT_COOLDOWN_SECONDS):
        model.circuit_state = AIModelRegistry.CircuitState.HALF_OPEN
        model.save(update_fields=["circuit_state", "updated_at"])
        return True
    return False


def select_candidate_models(
    *,
    task_type: str,
    estimated_input_tokens: int,
    provider: str = AIModelRegistry.Provider.GOOGLE_AI,
    preferred_model_id: str | None = None,
) -> list[AIModelRegistry]:
    """Smart Model Router: return ordered verified, enabled, healthy, quota-eligible models.

    Quota-aware routing maximizes verified independent free-tier allocations:
    - Models with >=20% remaining RPD headroom are prioritized ahead of nearly-exhausted pools.
    - Within healthy pools, routes by preference -> role match -> quality_score -> remaining RPD
      -> lower observed latency.
    """
    ensure_default_models_seeded()
    req_cap = TASK_REQUIRED_CAPABILITY.get(task_type, "text_generation")
    qs = AIModelRegistry.objects.filter(
        provider=provider,
        is_enabled=True,
        free_tier_verified=True,
        is_deprecated=False,
        max_input_tokens__gte=max(1, estimated_input_tokens),
    )

    scored: list[tuple[tuple[int, int, int, float, int, float], AIModelRegistry]] = []
    for model in qs:
        caps = set(model.capabilities or [])
        if req_cap not in caps:
            continue
        if not is_circuit_healthy(model):
            continue
        snap = get_model_quota_snapshot(model)
        if snap["rpm_remaining_local"] <= 0 or snap["rpd_remaining_local"] <= 0:
            continue
        if snap["tpm_remaining_local"] < estimated_input_tokens:
            continue
        rpd_cap = max(1, int(snap.get("rpd_effective_cap") or model.rpd_limit or 1))
        rpd_headroom_ok = 1 if (snap["rpd_remaining_local"] / rpd_cap) >= 0.20 else 0
        is_preferred = 1 if (preferred_model_id and model.model_id == preferred_model_id) else 0
        role_match = 1 if task_type in (model.task_roles or []) else 0
        # Sort: preference -> role -> RPD headroom (>=20%) -> quality -> remaining RPD -> speed
        sort_key = (
            is_preferred,
            role_match,
            rpd_headroom_ok,
            float(model.quality_score or 0.0),
            int(snap["rpd_remaining_local"]),
            -float(model.avg_latency_ms or 0.0),
        )
        scored.append((sort_key, model))

    scored.sort(key=lambda item: item[0], reverse=True)
    return [m for _, m in scored]
