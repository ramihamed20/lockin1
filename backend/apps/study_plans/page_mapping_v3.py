"""PDF per-page text + visual fingerprinting and strict 1-to-1 VersionPageMap (SP23)."""

from __future__ import annotations

import hashlib
import re
from io import BytesIO
from typing import Any

from django.db import transaction

from apps.content.models import LearningObjectVersion
from apps.files.models import ManagedFile

from .v3_models import PdfPageFingerprint, PlanScope, StudyPlan, VersionPageMap

_WHITESPACE_RE = re.compile(r"\s+")


def _normalize_text(raw: str) -> str:
    return _WHITESPACE_RE.sub(" ", (raw or "").strip().lower())


def _extract_page_signatures(pdf_bytes: bytes) -> list[dict[str, Any]]:
    """Extract normalized text SHA-256 and content/image structure SHA-256 per page."""
    from pypdf import PdfReader

    reader = PdfReader(BytesIO(pdf_bytes))
    signatures: list[dict[str, Any]] = []
    for idx, page in enumerate(reader.pages, start=1):
        norm_text = _normalize_text(page.extract_text() or "")
        text_hash = hashlib.sha256(norm_text.encode("utf-8")).hexdigest()

        # Structural/visual digest combines page media box, content stream bytes, and image count.
        try:
            content_obj = page.get_contents()
            raw_stream = content_obj.get_data() if content_obj is not None else b""
        except Exception:  # noqa: BLE001
            raw_stream = b""
        try:
            images = list(getattr(page, "images", []))
            img_count = len(images)
            img_sizes = ",".join(str(len(img.data)) for img in images)
        except Exception:  # noqa: BLE001
            img_count = 0
            img_sizes = ""
        box = str(getattr(page, "mediabox", ""))
        visual_payload = f"{box}|imgs:{img_count}:{img_sizes}|".encode() + raw_stream
        visual_hash = hashlib.sha256(visual_payload).hexdigest()

        signatures.append(
            {
                "page_number": idx,
                "text_sha256": text_hash,
                "visual_structure_sha256": visual_hash,
                "text_char_count": len(norm_text),
                "image_count": min(32767, img_count),
            }
        )
    return signatures


@transaction.atomic
def fingerprint_pdf_bytes(managed_file: ManagedFile, pdf_bytes: bytes) -> list[PdfPageFingerprint]:
    """Extract and persist per-page fingerprints for `managed_file` idempotently."""
    sigs = _extract_page_signatures(pdf_bytes)
    rows: list[PdfPageFingerprint] = []
    for sig in sigs:
        obj, _ = PdfPageFingerprint.objects.update_or_create(
            managed_file=managed_file,
            page_number=sig["page_number"],
            defaults={
                "text_sha256": sig["text_sha256"],
                "visual_structure_sha256": sig["visual_structure_sha256"],
                "text_char_count": sig["text_char_count"],
                "image_count": sig["image_count"],
            },
        )
        rows.append(obj)
    return rows


@transaction.atomic
def build_strict_version_page_map(
    *,
    old_version: LearningObjectVersion,
    new_version: LearningObjectVersion,
    old_file: ManagedFile,
    new_file: ManagedFile,
    edition: str = "university",
) -> dict[str, Any]:
    """Compute strict 1-to-1 VersionPageMap between old and new PDF fingerprints.

    - Only auto-verifies a mapping when BOTH `text_sha256` AND `visual_structure_sha256`
      match uniquely (1-to-1) between old and new versions!
    - Duplicate/ambiguous pages or visually altered pages (changed figure/diagram) are stored
      with `verified=False` and `match_method=UNVERIFIED_AMBIGUOUS` requiring confirmation.
    """
    old_fps = list(PdfPageFingerprint.objects.filter(managed_file=old_file).order_by("page_number"))
    new_fps = list(PdfPageFingerprint.objects.filter(managed_file=new_file).order_by("page_number"))

    old_by_pair: dict[tuple[str, str], list[int]] = {}
    for fp in old_fps:
        old_by_pair.setdefault((fp.text_sha256, fp.visual_structure_sha256), []).append(
            fp.page_number
        )
    new_by_pair: dict[tuple[str, str], list[int]] = {}
    for fp in new_fps:
        new_by_pair.setdefault((fp.text_sha256, fp.visual_structure_sha256), []).append(
            fp.page_number
        )

    verified_count = 0
    ambiguous_count = 0
    mappings: list[dict[str, Any]] = []

    for fp in old_fps:
        pair = (fp.text_sha256, fp.visual_structure_sha256)
        old_matches = old_by_pair.get(pair, [])
        new_matches = new_by_pair.get(pair, [])
        if len(old_matches) == 1 and len(new_matches) == 1:
            target_page: int | None = new_matches[0]
            method = VersionPageMap.MatchMethod.EXACT_TEXT_AND_VISUAL
            verified = True
            confidence = 1.0
            verified_count += 1
        else:
            target_page = None
            method = VersionPageMap.MatchMethod.UNVERIFIED_AMBIGUOUS
            verified = False
            confidence = 0.0
            ambiguous_count += 1

        VersionPageMap.objects.update_or_create(
            old_version=old_version,
            new_version=new_version,
            edition=edition,
            old_page=fp.page_number,
            defaults={
                "new_page": target_page,
                "match_method": method,
                "verified": verified,
                "confidence": confidence,
            },
        )
        mappings.append(
            {
                "old_page": fp.page_number,
                "new_page": target_page,
                "verified": verified,
                "match_method": method,
            }
        )

    return {
        "old_version_id": str(old_version.pk),
        "new_version_id": str(new_version.pk),
        "verified_count": verified_count,
        "ambiguous_count": ambiguous_count,
        "requires_confirmation": ambiguous_count > 0,
        "mappings": mappings,
    }


def plans_requiring_new_sheet(catalog_subject_id: Any) -> list[StudyPlan]:
    """Return active plans subscribed to `catalog_subject_id` with `include_future_sheets=True`."""
    plan_ids = PlanScope.objects.filter(
        catalog_subject_id=catalog_subject_id,
        include_future_sheets=True,
        plan__status__in=(StudyPlan.Status.ACTIVE, StudyPlan.Status.RESCUE_ACTIVE),
    ).values_list("plan_id", flat=True)
    return list(StudyPlan.objects.filter(pk__in=plan_ids))
