"""Server-side approval of specific PDF bytes for Google AI page chat."""

import re

from django.conf import settings
from django.db.models import F

from apps.system_configuration.models import ConfigurationEntry

from .models import LearningObjectAsset

PDF_APPROVAL_PREFIX = "starmo.pdf."


def approval_key(checksum: str) -> str:
    return PDF_APPROVAL_PREFIX + checksum.lower()


def valid_checksum(checksum: str) -> bool:
    return bool(re.fullmatch(r"[0-9a-fA-F]{64}", checksum))


def pdf_approved(checksum: str) -> bool:
    if not valid_checksum(checksum):
        return False
    stored = ConfigurationEntry.objects.filter(key=approval_key(checksum)).first()
    if stored is not None:
        return stored.value is True
    return checksum.lower() in settings.STARMO_APPROVED_PDF_CHECKSUMS


def pdf_export_restricted(checksum: str) -> bool:
    """An export restriction on any published reference to these bytes wins."""
    return LearningObjectAsset.objects.filter(
        managed_file__checksum_sha256__iexact=checksum,
        version__learning_object__published_version_id=F("version_id"),
        version__learning_object__block_file_export=True,
    ).exists()
