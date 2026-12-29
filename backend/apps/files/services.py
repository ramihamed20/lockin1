import hashlib
from dataclasses import dataclass
from datetime import timedelta
from pathlib import Path
from typing import Literal
from uuid import UUID

from botocore.exceptions import BotoCoreError, ClientError
from django.conf import settings
from django.core.files.uploadedfile import UploadedFile
from django.db import transaction
from django.utils import timezone
from pypdf import PdfReader
from pypdf.errors import PdfReadError

from apps.accounts.models import User
from apps.audit.services import record_audit
from platform_core.storage import (
    ManagedObjectUnavailable,
    open_managed_object,
)

from .media_probe import MediaProbeError, probe_video
from .models import ManagedFile


class FileValidationError(ValueError):
    pass


@dataclass(frozen=True, slots=True)
class PdfObjectInspection:
    page_count: int | None
    stored_size: int | None
    error: str | None = None


def inspect_managed_pdf(managed_file: ManagedFile) -> PdfObjectInspection:
    """Read operator-owned PDF metadata without changing the stored object."""

    if managed_file.kind != ManagedFile.Kind.PDF:
        return PdfObjectInspection(None, None, "not_pdf")
    handle = None
    try:
        stored_size = int(managed_file.blob.storage.size(managed_file.blob.name))
    except (BotoCoreError, ClientError, OSError, TypeError, ValueError):
        return PdfObjectInspection(None, None, "missing_object")
    try:
        handle = managed_file.blob.storage.open(managed_file.blob.name, "rb")
        count = len(PdfReader(handle, strict=False).pages)
    except (BotoCoreError, ClientError, PdfReadError, OSError, TypeError, ValueError):
        return PdfObjectInspection(None, stored_size, "unreadable_pdf")
    finally:
        if handle is not None:
            handle.close()
    return PdfObjectInspection(count if count > 0 else None, stored_size)


def managed_file_delivery_ready(managed_file: ManagedFile) -> bool:
    """Return whether persisted file state permits delivery without touching storage."""

    if managed_file.validation_status != ManagedFile.ValidationStatus.READY:
        return False
    if managed_file.scan_status in {
        ManagedFile.ScanStatus.QUARANTINED,
        ManagedFile.ScanStatus.FAILED,
    }:
        return False
    if (
        settings.CONTENT_REQUIRE_CLEAN_SCAN
        and managed_file.scan_status != ManagedFile.ScanStatus.CLEAN
    ):
        return False
    return bool(managed_file.blob.name and managed_file.size_bytes > 0)


def managed_file_delivery_size(managed_file: ManagedFile) -> int | None:
    """Return the current stored size only when the file can be delivered."""

    if not managed_file_delivery_ready(managed_file):
        return None
    try:
        stored = open_managed_object(managed_file.blob)
        size = stored.size
        stored.close()
    except ManagedObjectUnavailable:
        return None
    return size if size > 0 else None


@dataclass(frozen=True, slots=True)
class ValidatedUpload:
    kind: str
    content_type: str
    size_bytes: int
    checksum_sha256: str
    pdf_page_count: int | None
    duration_ms: int | None = None


PDF_SIGNATURE = b"%PDF-"
AUDIO_TYPES = {
    "audio/mpeg": {".mp3"},
    "audio/wav": {".wav"},
    "audio/x-wav": {".wav"},
    "audio/ogg": {".ogg", ".oga"},
    "audio/mp4": {".m4a", ".mp4"},
}
IMAGE_TYPES = {
    "image/jpeg": {".jpg", ".jpeg"},
    "image/png": {".png"},
    "image/webp": {".webp"},
}
# The Paper Workspace background: a looping video, or a still / animated image.
WORKSPACE_VIDEO_TYPES = {
    "video/mp4": {".mp4", ".m4v"},
    "video/webm": {".webm"},
}
WORKSPACE_IMAGE_TYPES = {**IMAGE_TYPES, "image/gif": {".gif"}}


def _audio_signature_matches(content_type: str, head: bytes) -> bool:
    if content_type == "audio/mpeg":
        return head.startswith(b"ID3") or (
            len(head) >= 2 and head[0] == 0xFF and head[1] & 0xE0 == 0xE0
        )
    if content_type in {"audio/wav", "audio/x-wav"}:
        return len(head) >= 12 and head.startswith(b"RIFF") and head[8:12] == b"WAVE"
    if content_type == "audio/ogg":
        return head.startswith(b"OggS")
    if content_type == "audio/mp4":
        return len(head) >= 12 and head[4:8] == b"ftyp"
    return False


def _image_signature_matches(content_type: str, head: bytes) -> bool:
    if content_type == "image/jpeg":
        return head.startswith(b"\xff\xd8\xff")
    if content_type == "image/png":
        return head.startswith(b"\x89PNG\r\n\x1a\n") and head[12:16] == b"IHDR"
    if content_type == "image/webp":
        return len(head) >= 12 and head.startswith(b"RIFF") and head[8:12] == b"WEBP"
    return False


def _workspace_media_signature_matches(content_type: str, head: bytes) -> bool:
    if content_type == "video/mp4":
        return len(head) >= 12 and head[4:8] == b"ftyp"
    if content_type == "video/webm":
        return head.startswith(bytes.fromhex("1a45dfa3"))
    if content_type == "image/gif":
        return head.startswith((b"GIF87a", b"GIF89a"))
    return _image_signature_matches(content_type, head)


MAX_UPLOAD_IMAGE_DIMENSION = 8192
MAX_UPLOAD_IMAGE_PIXELS = 25_000_000


def _validate_image_dimensions(upload: UploadedFile) -> None:
    """Validate image header dimensions without decoding pixels to block decompression bombs."""
    import struct

    from PIL import Image, UnidentifiedImageError

    pos = upload.tell() if hasattr(upload, "tell") else 0
    width: int | None = None
    height: int | None = None
    try:
        upload.seek(0)
        head = upload.read(24)
        upload.seek(0)
        try:
            with Image.open(upload) as img:
                width, height = img.size
        except Image.DecompressionBombError as exc:
            raise FileValidationError(
                "Image dimensions exceed the maximum allowed resolution."
            ) from exc
        except (UnidentifiedImageError, OSError, ValueError):
            # Fall back to raw PNG IHDR header inspection when minimal stubs or
            # partial headers are supplied.
            if len(head) >= 24 and head.startswith(b"\x89PNG\r\n\x1a\n") and head[12:16] == b"IHDR":
                width, height = struct.unpack(">II", head[16:24])
    finally:
        upload.seek(pos)
    if (
        width is not None
        and height is not None
        and (
            width > MAX_UPLOAD_IMAGE_DIMENSION
            or height > MAX_UPLOAD_IMAGE_DIMENSION
            or (width * height) > MAX_UPLOAD_IMAGE_PIXELS
        )
    ):
        raise FileValidationError(
            f"Image dimensions ({width}x{height}) exceed the maximum allowed resolution."
        )


def _checksum(upload: UploadedFile) -> str:
    digest = hashlib.sha256()
    upload.seek(0)
    for chunk in upload.chunks():
        digest.update(chunk)
    upload.seek(0)
    return digest.hexdigest()


def _pdf_page_count(upload: UploadedFile) -> int | None:
    upload.seek(0)
    try:
        count = len(PdfReader(upload, strict=False).pages)
    except (PdfReadError, OSError, TypeError, ValueError):
        count = 0
    finally:
        upload.seek(0)
    return count if count > 0 else None


def validate_upload(*, upload: UploadedFile, kind: str) -> ValidatedUpload:
    if upload.size is None or upload.size <= 0:
        raise FileValidationError("The selected file is empty.")
    upload_name = upload.name
    if not upload_name:
        raise FileValidationError("The file name is not valid.")
    filename = Path(upload_name).name
    if filename != upload.name or filename in {".", ".."}:
        raise FileValidationError("The file name is not valid.")
    suffix = Path(filename).suffix.lower()
    supplied_type = (upload.content_type or "").lower()
    upload.seek(0)
    head = upload.read(32)
    upload.seek(0)
    duration_ms: int | None = None

    if kind == ManagedFile.Kind.PDF:
        max_bytes = int(settings.CONTENT_MAX_PDF_BYTES)
        if (
            suffix != ".pdf"
            or supplied_type != "application/pdf"
            or not head.startswith(PDF_SIGNATURE)
        ):
            raise FileValidationError("The file is not a valid PDF document.")
        canonical_type = "application/pdf"
    elif kind == ManagedFile.Kind.AUDIO:
        max_bytes = int(settings.CONTENT_MAX_AUDIO_BYTES)
        if suffix not in AUDIO_TYPES.get(supplied_type, set()) or not _audio_signature_matches(
            supplied_type, head
        ):
            raise FileValidationError("The audio type does not match the uploaded file.")
        canonical_type = supplied_type
    elif kind == ManagedFile.Kind.AVATAR:
        max_bytes = int(settings.PROFILE_AVATAR_MAX_BYTES)
        if suffix not in IMAGE_TYPES.get(supplied_type, set()) or not _image_signature_matches(
            supplied_type, head
        ):
            raise FileValidationError("Choose a valid JPEG, PNG, or WebP image.")
        _validate_image_dimensions(upload)
        canonical_type = supplied_type
    elif kind == ManagedFile.Kind.PRACTICE_IMAGE:
        max_bytes = int(settings.PRACTICE_IMAGE_MAX_BYTES)
        if suffix not in IMAGE_TYPES.get(supplied_type, set()) or not _image_signature_matches(
            supplied_type, head
        ):
            raise FileValidationError("Choose a valid JPEG, PNG, or WebP image.")
        _validate_image_dimensions(upload)
        canonical_type = supplied_type
    elif kind == ManagedFile.Kind.WORKSPACE_MEDIA:
        max_bytes = int(settings.PAPER_WORKSPACE_MEDIA_MAX_BYTES)
        allowed = {**WORKSPACE_VIDEO_TYPES, **WORKSPACE_IMAGE_TYPES}
        if suffix not in allowed.get(supplied_type, set()) or not (
            _workspace_media_signature_matches(supplied_type, head)
        ):
            raise FileValidationError("Choose an MP4 or WebM video, or a JPEG, PNG, WebP or GIF.")
        canonical_type = supplied_type
        if upload.size > max_bytes:
            raise FileValidationError(
                f"The file is {upload.size // (1024 * 1024)} MB; the limit is "
                f"{max_bytes // (1024 * 1024)} MB. Upload a short clip: the player loops it."
            )
        if supplied_type in WORKSPACE_VIDEO_TYPES:
            duration_ms = _workspace_video_duration(upload, supplied_type)
        elif supplied_type in WORKSPACE_IMAGE_TYPES:
            _validate_image_dimensions(upload)
    else:
        raise FileValidationError("This file type is not supported.")
    if upload.size > max_bytes:
        raise FileValidationError("The selected file exceeds the configured size limit.")
    return ValidatedUpload(
        kind=kind,
        content_type=canonical_type,
        size_bytes=upload.size,
        checksum_sha256=_checksum(upload),
        pdf_page_count=_pdf_page_count(upload) if kind == ManagedFile.Kind.PDF else None,
        duration_ms=duration_ms,
    )


def _workspace_video_duration(upload: UploadedFile, content_type: str) -> int:
    """The clip's length, refusing broken files and anything outside the loop range."""

    try:
        duration_ms = probe_video(upload, content_type).duration_ms
    except MediaProbeError as error:
        raise FileValidationError(str(error)) from error
    minimum = int(settings.LOFI_VIDEO_MIN_SECONDS)
    maximum = int(settings.LOFI_VIDEO_MAX_SECONDS)
    seconds = duration_ms / 1000
    if seconds < minimum:
        raise FileValidationError(
            f"The video is {seconds:.1f} s long; a loop must be at least {minimum} s."
        )
    if seconds > maximum:
        raise FileValidationError(
            f"The video is {seconds / 60:.1f} min long; the limit is {maximum // 60} min. "
            "Upload a short clip: the player repeats it for the whole session."
        )
    return duration_ms


def create_managed_file(*, owner: User, upload: UploadedFile, kind: str) -> ManagedFile:
    # Keep validation (SHA-256, PDF/video probing) and object-storage PUT outside
    # an explicit DB transaction so slow/large uploads never hold a PostgreSQL
    # connection open or trip idle_in_transaction_session_timeout.
    validated = validate_upload(upload=upload, kind=kind)
    return store_validated_upload(owner=owner, upload=upload, validated=validated)


def store_validated_upload(
    *, owner: User, upload: UploadedFile, validated: ValidatedUpload
) -> ManagedFile:
    scan_required = bool(settings.CONTENT_REQUIRE_CLEAN_SCAN)
    now = timezone.now()
    return ManagedFile.objects.create(
        owner=owner,
        kind=validated.kind,
        blob=upload,
        original_name=Path(upload.name or "upload").name[:255],
        content_type=validated.content_type,
        size_bytes=validated.size_bytes,
        checksum_sha256=validated.checksum_sha256,
        pdf_page_count=validated.pdf_page_count,
        duration_ms=validated.duration_ms,
        validation_status=ManagedFile.ValidationStatus.READY,
        scan_status=(
            ManagedFile.ScanStatus.PENDING
            if scan_required
            else ManagedFile.ScanStatus.NOT_CONFIGURED
        ),
        scan_requested_at=now if scan_required else None,
        scan_next_attempt_at=now if scan_required else None,
    )


class ScanDecisionError(ValueError):
    pass


OperatorScanDecision = Literal["clean", "quarantined", "failed"]


@transaction.atomic
def record_operator_scan_decision(
    *,
    actor: User,
    managed_file_id: UUID,
    decision: OperatorScanDecision,
    reason: str,
) -> ManagedFile:
    """Apply a capability-gated manual decision with owner/operator separation."""

    normalized_reason = reason.strip()
    if len(normalized_reason) < 10:
        raise ScanDecisionError("A specific reason of at least 10 characters is required.")
    if decision not in {
        ManagedFile.ScanStatus.CLEAN,
        ManagedFile.ScanStatus.QUARANTINED,
        ManagedFile.ScanStatus.FAILED,
    }:
        raise ScanDecisionError("This scan decision is not supported.")
    managed_file = ManagedFile.objects.select_for_update().get(id=managed_file_id)
    if decision == "clean" and managed_file.owner_id == actor.id:
        raise ScanDecisionError("A file owner cannot approve their own upload.")
    previous = managed_file.scan_status
    if previous == decision:
        return managed_file
    now = timezone.now()
    managed_file.scan_status = decision
    managed_file.scan_completed_at = now
    managed_file.scan_next_attempt_at = None
    managed_file.scan_error_code = "operator_rejected" if decision != "clean" else ""
    managed_file.scan_engine = "operator-override"
    managed_file.scan_signature = ""
    managed_file.save(
        update_fields=(
            "scan_status",
            "scan_completed_at",
            "scan_next_attempt_at",
            "scan_error_code",
            "scan_engine",
            "scan_signature",
        )
    )
    record_audit(
        actor=actor,
        action=f"file.scan.{decision}",
        domain="files",
        target_type="files.managed_file",
        target_id=str(managed_file.id),
        reason=normalized_reason,
        source="operations.file_scan_decision",
        previous_state={"scan_status": previous},
        new_state={"scan_status": decision, "engine": "operator-override"},
        metadata={"owner_id": str(managed_file.owner_id)},
    )
    return managed_file


def scan_retry_delay(attempt: int) -> timedelta:
    base = max(1, int(getattr(settings, "FILE_SCAN_RETRY_BASE_SECONDS", 30)))
    maximum = max(base, int(getattr(settings, "FILE_SCAN_RETRY_MAX_SECONDS", 900)))
    return timedelta(seconds=min(maximum, base * (2 ** max(0, attempt - 1))))
