"""Tests for header-only image dimension and decompression-bomb upload guards."""

from __future__ import annotations

import io
import struct
import zlib

import pytest
from django.core.files.uploadedfile import SimpleUploadedFile
from PIL import Image

from apps.files.models import ManagedFile
from apps.files.services import FileValidationError, validate_upload


def _make_png_bytes(width: int, height: int) -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (width, height), color=(12, 34, 56)).save(buf, format="PNG")
    return buf.getvalue()


def _make_crafted_ihdr_png(width: int, height: int) -> bytes:
    """Create a tiny valid-header PNG claiming huge dimensions (decompression bomb)."""
    ihdr_data = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    ihdr_crc = zlib.crc32(b"IHDR" + ihdr_data) & 0xFFFFFFFF
    ihdr_chunk = (
        struct.pack(">I", len(ihdr_data)) + b"IHDR" + ihdr_data + struct.pack(">I", ihdr_crc)
    )
    iend_crc = zlib.crc32(b"IEND") & 0xFFFFFFFF
    iend_chunk = struct.pack(">I", 0) + b"IEND" + struct.pack(">I", iend_crc)
    return b"\x89PNG\r\n\x1a\n" + ihdr_chunk + iend_chunk


def test_validate_upload_accepts_normal_avatar_dimensions() -> None:
    upload = SimpleUploadedFile("avatar.png", _make_png_bytes(256, 256), content_type="image/png")
    validated = validate_upload(upload=upload, kind=ManagedFile.Kind.AVATAR)
    assert validated.content_type == "image/png"
    assert validated.size_bytes > 0


def test_validate_upload_rejects_decompression_bomb_dimensions() -> None:
    bomb = SimpleUploadedFile(
        "bomb.png", _make_crafted_ihdr_png(20_000, 20_000), content_type="image/png"
    )
    with pytest.raises(FileValidationError):
        validate_upload(upload=bomb, kind=ManagedFile.Kind.AVATAR)
