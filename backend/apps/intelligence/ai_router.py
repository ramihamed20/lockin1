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
from .ai_quota import get_models_quota_snapshots

CIRCUIT_COOLDOWN_SECONDS = 90

# Official verified Google AI Studio model IDs (2026) + existing Cloudflare Written model.
DEFAULT_MODEL_SPECS: tuple[dict[str, Any], ...] = (
    {
        "provider": AIModelRegistry.Provider.GOOGLE_AI,
        "model_id": "gemma-4-31b-it",
        "display_name": "Gemma 4 31B",
        "capabilities": ["text_generation", "async_only"],
        "task_roles": ["starmo_chat", "educational_explanation"],
        "rpm_limit": 30,
        "tpm_limit": 16000,
        "rpd_limit": 14400,
        "max_input_tokens": 32768,
        "max_output_tokens": 4096,
        "quality_score": 0.86,
        "avg_latency_ms": 24000.0,
        "notes": (
            "Restricted to asynchronous text workloads ONLY (live VPS benchmark: 21-28s latency, "
            "intermittent HTTP 503, structured JSON probe 503)."
        ),
    },
    {
        "provider": AIModelRegistry.Provider.GOOGLE_AI,
        "model_id": "gemma-4-26b-a4b-it",
        "display_name": "Gemma 4 26B",
        "capabilities": ["text_generation", "async_only"],
        "task_roles": ["starmo_chat", "educational_explanation"],
        "rpm_limit": 30,
        "tpm_limit": 16000,
        "rpd_limit": 14400,
        "max_input_tokens": 32768,
        "max_output_tokens": 4096,
        "quality_score": 0.80,
        "circuit_state": AIModelRegistry.CircuitState.OPEN,
        "last_error": "quarantined_repeated_http_503",
        "notes": (
            "Quarantined due to repeated live VPS HTTP 503; requires controlled recovery probe."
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
        "avg_latency_ms": 1100.0,
        "notes": (
            "Primary interactive & structured model (live VPS verified: ~1.1s, 0 thinking tokens, "
            "bilingual scientific PASS, structured JSON PASS)."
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
        "avg_latency_ms": 3500.0,
        "notes": (
            "Fallback #1 Flash Lite model with independent 500 RPD pool "
            "(live VPS verified: scientific & structured JSON PASS; variable latency)."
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
        "circuit_state": AIModelRegistry.CircuitState.OPEN,
        "last_error": "quarantined_repeated_http_503",
        "notes": (
            "Quarantined (live VPS HTTP 503 & prior 512-thought empty output); "
            "requires controlled recovery probe."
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
        "circuit_state": AIModelRegistry.CircuitState.OPEN,
        "last_error": "quarantined_repeated_http_503",
        "notes": "Quarantined due to repeated live VPS HTTP 503; requires recovery probe.",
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
        "avg_latency_ms": 4600.0,
        "notes": "Reserve Flash model (20 RPD; live VPS basic bilingual PASS).",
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
        "avg_latency_ms": 1500.0,
        "notes": "Preview Flash model (20 RPD; live VPS basic bilingual PASS).",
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
        "avg_latency_ms": 451.0,
        "notes": (
            "Calibrated Decisions API (live VPS verified: HTTP 200, 451ms, 0 output tokens; "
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
            "42,144 serialized bytes/vector, top-2 retrieval PASS; supports outputDimensionality)."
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
    spec_ids = [spec["model_id"] for spec in DEFAULT_MODEL_SPECS]
    existing = {m.model_id: m for m in AIModelRegistry.objects.filter(model_id__in=spec_ids)}
    rows: list[AIModelRegistry] = []
    for spec in DEFAULT_MODEL_SPECS:
        obj = existing.get(spec["model_id"])
        if obj is None:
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
                    "avg_latency_ms": float(spec.get("avg_latency_ms", 0.0)),
                    "circuit_state": spec.get("circuit_state", AIModelRegistry.CircuitState.CLOSED),
                    "last_error": str(spec.get("last_error", "")),
                    "is_deprecated": bool(spec.get("is_deprecated", False)),
                    "notes": spec["notes"],
                    "free_tier_verified": (
                        spec["provider"] == AIModelRegistry.Provider.CLOUDFLARE_WORKERS_AI
                    ),
                    "is_enabled": (
                        spec["provider"] == AIModelRegistry.Provider.CLOUDFLARE_WORKERS_AI
                    ),
                },
            )
        rows.append(obj)
    return rows


def is_circuit_healthy(model: AIModelRegistry) -> bool:
    if model.circuit_state == AIModelRegistry.CircuitState.CLOSED:
        return True
    if model.circuit_state == AIModelRegistry.CircuitState.HALF_OPEN:
        return True
    # Models explicitly quarantined for repeated 503s require a controlled recovery probe
    if str(model.last_error or "").startswith("quarantined_"):
        return False
    if model.circuit_opened_at is None:
        return False
    if timezone.now() >= model.circuit_opened_at + timedelta(seconds=CIRCUIT_COOLDOWN_SECONDS):
        model.circuit_state = AIModelRegistry.CircuitState.HALF_OPEN
        model.save(update_fields=["circuit_state", "updated_at"])
        return True
    return False


def _latency_tier(avg_latency_ms: float) -> int:
    """Latency tier: 2=fast (<=3s), 1=moderate (<=10s), 0=slow (>10s)."""
    if avg_latency_ms <= 0.0 or avg_latency_ms <= 3000.0:
        return 2
    if avg_latency_ms <= 10000.0:
        return 1
    return 0


def select_candidate_models(
    *,
    task_type: str,
    estimated_input_tokens: int,
    provider: str = AIModelRegistry.Provider.GOOGLE_AI,
    preferred_model_id: str | None = None,
    execution_mode: str = "interactive",  # "interactive" | "async_background"
) -> list[AIModelRegistry]:
    """Capability-, quota-, latency-, and health-aware Smart Model Router.

    - Interactive requests exclude `async_only` models (e.g., Gemma 4 31B at 21-28s).
    - Quarantined unreliable models remain excluded until a controlled recovery probe passes.
    - Healthy models with >=20% RPD headroom and fast latency tier are prioritized.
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

    models = list(qs)
    quota_snapshots = get_models_quota_snapshots(models)
    scored: list[tuple[tuple[int, int, int, int, int, float, int, float], AIModelRegistry]] = []
    for model in models:
        caps = set(model.capabilities or [])
        if req_cap not in caps:
            continue
        if execution_mode == "interactive" and "async_only" in caps:
            continue
        if not is_circuit_healthy(model):
            continue
        snap = quota_snapshots[model.model_id]
        if snap["rpm_remaining_local"] <= 0 or snap["rpd_remaining_local"] <= 0:
            continue
        if snap["tpm_remaining_local"] < estimated_input_tokens:
            continue
        rpd_cap = max(1, int(snap.get("rpd_effective_cap") or model.rpd_limit or 1))
        rpd_headroom_ok = 1 if (snap["rpd_remaining_local"] / rpd_cap) >= 0.20 else 0
        health_ok = (
            1
            if (
                model.circuit_state == AIModelRegistry.CircuitState.CLOSED
                and int(model.consecutive_failures or 0) == 0
            )
            else 0
        )
        lat_ms = float(model.avg_latency_ms or 0.0)
        is_preferred = 1 if (preferred_model_id and model.model_id == preferred_model_id) else 0
        role_match = 1 if task_type in (model.task_roles or []) else 0
        # Sort: preference -> role -> health -> RPD headroom -> latency tier -> quality -> RPD
        sort_key = (
            is_preferred,
            role_match,
            health_ok,
            rpd_headroom_ok,
            _latency_tier(lat_ms),
            float(model.quality_score or 0.0),
            int(snap["rpd_remaining_local"]),
            -lat_ms,
        )
        scored.append((sort_key, model))

    scored.sort(key=lambda item: item[0], reverse=True)
    return [m for _, m in scored]
