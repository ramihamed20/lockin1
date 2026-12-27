import re
from typing import Any
from uuid import UUID

from django.conf import settings
from django.core.files.uploadedfile import UploadedFile
from django.http import HttpResponse, StreamingHttpResponse
from django.http.response import HttpResponseBase
from django.shortcuts import get_object_or_404
from django.utils.decorators import method_decorator
from django.utils.http import content_disposition_header
from django.views.decorators.clickjacking import xframe_options_sameorigin
from rest_framework import status
from rest_framework.exceptions import NotFound, PermissionDenied, ValidationError
from rest_framework.parsers import FormParser, MultiPartParser
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.accounts.models import User
from apps.administration.catalog import Capability
from apps.administration.permissions import HasOperationalCapability
from apps.content.policies import can_access_managed_file
from apps.education.permissions import IsCreatorOrAdministrator
from apps.entitlements.access_permissions import (
    require_subscription_access,
    subscription_access_decision,
)
from platform_core.storage import ManagedObjectUnavailable, open_managed_object

from .models import ManagedFile
from .serializers import (
    FileScanDecisionSerializer,
    FileUploadSerializer,
    ManagedFileSerializer,
)
from .services import (
    FileValidationError,
    ScanDecisionError,
    create_managed_file,
    record_operator_scan_decision,
)


class ManagedFileUploadView(APIView):
    permission_classes = [IsCreatorOrAdministrator]
    parser_classes = [MultiPartParser, FormParser]

    def post(self, request: Request) -> Response:
        serializer = FileUploadSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        user = request.user
        if not isinstance(user, User):
            raise ValidationError("An authenticated account is required.")
        upload = serializer.validated_data["file"]
        if not isinstance(upload, UploadedFile):
            raise ValidationError({"file": ["A valid uploaded file is required."]})
        try:
            managed_file = create_managed_file(
                owner=user,
                upload=upload,
                kind=str(serializer.validated_data["kind"]),
            )
        except FileValidationError as error:
            raise ValidationError({"file": [str(error)]}) from error
        return Response(ManagedFileSerializer(managed_file).data, status=status.HTTP_201_CREATED)


class ManagedFileScanDecisionView(APIView):
    permission_classes = [HasOperationalCapability]
    required_capability = Capability.CONTENT_MANAGE

    def post(self, request: Request, file_id: UUID) -> Response:
        serializer = FileScanDecisionSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        actor = request.user
        if not isinstance(actor, User):
            raise PermissionDenied()
        try:
            managed_file = record_operator_scan_decision(
                actor=actor,
                managed_file_id=file_id,
                decision=str(serializer.validated_data["decision"]),  # type: ignore[arg-type]
                reason=str(serializer.validated_data["reason"]),
            )
        except ManagedFile.DoesNotExist as error:
            raise NotFound("File not found.") from error
        except ScanDecisionError as error:
            raise ValidationError({"decision": [str(error)]}) from error
        return Response(ManagedFileSerializer(managed_file).data)


RANGE_PATTERN = re.compile(r"bytes=(\d*)-(\d*)$")
STREAM_CHUNK_SIZE = 64 * 1024
WORKSPACE_MEDIA_CACHE_CONTROL = "private, max-age=31536000, immutable"
IMMUTABLE_IMAGE_CACHE_CONTROL = "private, max-age=86400"


def _byte_range(value: str, size: int) -> tuple[int, int] | None:
    match = RANGE_PATTERN.fullmatch(value.strip())
    if match is None:
        return None
    start_text, end_text = match.groups()
    # Oversized decimal headers must yield 416 rather than Python's integer
    # conversion limit raising an uncaught ValueError.
    if len(start_text) > 20 or len(end_text) > 20:
        return None
    if not start_text and not end_text:
        return None
    if start_text:
        start = int(start_text)
        end = int(end_text) if end_text else size - 1
    else:
        suffix_length = int(end_text)
        if suffix_length <= 0:
            return None
        start = max(0, size - suffix_length)
        end = size - 1
    if start >= size or start > end:
        return None
    return start, min(end, size - 1)


@method_decorator(xframe_options_sameorigin, name="dispatch")
class ManagedFileDeliveryView(APIView):
    def get(self, request: Request, file_id: UUID, disposition: str) -> HttpResponseBase:
        if disposition not in {"view", "download"}:
            raise NotFound("File not found.")
        managed_file = get_object_or_404(ManagedFile, id=file_id)
        user = request.user
        if not isinstance(user, User):
            raise PermissionDenied()
        is_download = disposition == "download"
        if not can_access_managed_file(
            user=user,
            managed_file=managed_file,
            download=is_download,
        ):
            raise NotFound("File not found.")
        # This route is exempt from the app-wide subscription gate because it
        # serves avatars as well as study material, so it applies that gate here
        # against the object it actually resolved. An avatar is readable by any
        # authenticated account -- which is what can_access_managed_file above
        # already decided -- and everything else still needs the entitlement.
        if managed_file.kind != ManagedFile.Kind.AVATAR:
            if is_download:
                require_subscription_access(user=user, entitlement_code="files.download")
            elif not subscription_access_decision(
                user=user, entitlement_code="content.premium"
            ).allowed:
                from apps.content.models import LearningObjectAsset, PracticeSlide
                from apps.entitlements.free_access_policy import (
                    can_access_sheet,
                    has_question_bank_access,
                    is_free_access_v1_enabled,
                )

                allowed_free = False
                if (
                    managed_file.kind == ManagedFile.Kind.PRACTICE_IMAGE
                    and has_question_bank_access(user)
                ):
                    allowed_free = True
                elif is_free_access_v1_enabled():
                    if managed_file.kind == ManagedFile.Kind.PRACTICE_IMAGE:
                        from apps.content.practice_views import _free_practice_set_ids

                        slides = list(
                            PracticeSlide.objects.select_related(
                                "practice_set__subject__source_node"
                            ).filter(managed_file=managed_file, practice_set__is_published=True)
                        )
                        subjects = [s.practice_set.subject for s in slides]
                        free_set_ids = _free_practice_set_ids(subjects)
                        allowed_free = any(
                            slide.practice_set_id in free_set_ids for slide in slides
                        )
                    else:
                        assets = LearningObjectAsset.objects.select_related(
                            "version__learning_object__published_version__academic_node"
                        ).filter(managed_file=managed_file)
                        for asset in assets:
                            lo = asset.version.learning_object
                            if (
                                lo.published_version_id == asset.version_id
                                and can_access_sheet(
                                    user=user, learning_object=lo, action="view"
                                ).allowed
                            ):
                                allowed_free = True
                                break
                if not allowed_free:
                    detail: Any = {
                        "message": "An active subscription is required to view this file.",
                        "code": "subscription_required",
                        "entitlement": "content.premium",
                        "locked": True,
                    }
                    raise PermissionDenied(detail)
        return self.deliver(request, managed_file=managed_file, is_download=is_download)

    @staticmethod
    def deliver(
        request: Request, *, managed_file: ManagedFile, is_download: bool
    ) -> HttpResponseBase:
        """Stream a managed file after the calling view authorizes this request."""
        if managed_file.validation_status != ManagedFile.ValidationStatus.READY:
            raise NotFound("File not found.")
        blocked_scan_states = {
            ManagedFile.ScanStatus.QUARANTINED,
            ManagedFile.ScanStatus.FAILED,
        }
        if managed_file.scan_status in blocked_scan_states or (
            settings.CONTENT_REQUIRE_CLEAN_SCAN
            and managed_file.scan_status != ManagedFile.ScanStatus.CLEAN
        ):
            raise NotFound("File not found.")
        # Lo-Fi clips loop for a whole study session, and UUID-keyed avatars /
        # practice images are immutable under their id. ``private`` keeps
        # Cloudflare and any shared proxy from storing them.
        cache_control: str
        if managed_file.kind == ManagedFile.Kind.WORKSPACE_MEDIA:
            cache_control = WORKSPACE_MEDIA_CACHE_CONTROL
        elif managed_file.kind in {
            ManagedFile.Kind.AVATAR,
            ManagedFile.Kind.PRACTICE_IMAGE,
        }:
            cache_control = IMMUTABLE_IMAGE_CACHE_CONTROL
        else:
            cache_control = "private, no-store"
        cacheable = cache_control != "private, no-store"
        resumable_pdf = managed_file.content_type == "application/pdf"
        etag: str | None
        if cacheable:
            etag = f'"{managed_file.id}"'
        elif resumable_pdf and managed_file.checksum_sha256:
            etag = f'"{managed_file.id}:{managed_file.checksum_sha256[:16]}"'
        elif resumable_pdf:
            etag = f'"{managed_file.id}"'
        else:
            etag = None
        if cacheable and etag is not None and etag in request.headers.get("If-None-Match", ""):
            not_modified = HttpResponse(status=status.HTTP_304_NOT_MODIFIED)
            not_modified["ETag"] = etag
            not_modified["Cache-Control"] = cache_control
            return not_modified

        if_range_header = request.headers.get("If-Range", "").strip()
        # RFC 9110 §13.1.5: if If-Range is sent and does not match the current
        # strong entity tag, ignore Range and return the complete updated 200.
        range_permitted = not if_range_header or (etag is not None and if_range_header == etag)

        if getattr(settings, "FILES_X_ACCEL_REDIRECT_ENABLED", False) and range_permitted:
            from platform_core import object_cache

            cache_key = object_cache.cached_key_if_present(managed_file.blob.name)
            if cache_key is not None:
                prefix = str(
                    getattr(settings, "FILES_X_ACCEL_INTERNAL_PREFIX", "/_internal/object-cache/")
                ).rstrip("/")
                accel_response = HttpResponse(
                    status=status.HTTP_200_OK,
                    content_type=managed_file.content_type,
                )
                accel_response["X-Accel-Redirect"] = f"{prefix}/{cache_key}"
                accel_response["Accept-Ranges"] = "bytes"
                if etag is not None:
                    accel_response["ETag"] = etag
                accel_response["X-Content-Type-Options"] = "nosniff"
                accel_response["Cache-Control"] = cache_control
                content_disposition = content_disposition_header(
                    as_attachment=is_download,
                    filename=managed_file.original_name,
                )
                if content_disposition is not None:
                    accel_response["Content-Disposition"] = content_disposition
                from django.db import connection

                if not connection.in_atomic_block:
                    connection.close()
                return accel_response

        try:
            # Every check above has passed, so a shared local copy may answer.
            stored_object = open_managed_object(managed_file.blob, cache=True)
        except ManagedObjectUnavailable as error:
            raise NotFound("File not found.") from error

        # The object store is authoritative. Database metadata can lag after a
        # migration or interrupted replacement and must never shape HTTP ranges.
        size = stored_object.size
        range_header = request.headers.get("Range")
        response: HttpResponseBase
        if range_header and not is_download and range_permitted:
            selected_range = _byte_range(range_header, size)
            if selected_range is None:
                stored_object.close()
                response = HttpResponse(status=status.HTTP_416_REQUESTED_RANGE_NOT_SATISFIABLE)
                response["Content-Range"] = f"bytes */{size}"
                return response
            start, end = selected_range
            length = end - start + 1
            # ``stream`` issues the provider request now, so an unreadable object
            # is answered here rather than as a 200 that dies mid-body.
            try:
                content = stored_object.stream(
                    start=start, length=length, chunk_size=STREAM_CHUNK_SIZE
                )
            except ManagedObjectUnavailable as error:
                raise NotFound("File not found.") from error
            response = StreamingHttpResponse(
                content,
                status=status.HTTP_206_PARTIAL_CONTENT,
                content_type=managed_file.content_type,
            )
            response["Content-Range"] = f"bytes {start}-{end}/{size}"
            response["Content-Length"] = str(length)
        else:
            # Streaming the whole object keeps object storage from staging a
            # complete copy in the container before the first byte is sent.
            try:
                content = stored_object.stream(chunk_size=STREAM_CHUNK_SIZE)
            except ManagedObjectUnavailable as error:
                raise NotFound("File not found.") from error
            response = StreamingHttpResponse(
                content,
                content_type=managed_file.content_type,
            )
            response["Content-Length"] = str(size)
        response["Accept-Ranges"] = "bytes"
        if etag is not None:
            response["ETag"] = etag
        response["X-Content-Type-Options"] = "nosniff"
        response["Cache-Control"] = cache_control
        content_disposition = content_disposition_header(
            as_attachment=is_download,
            filename=managed_file.original_name,
        )
        if content_disposition is not None:
            response["Content-Disposition"] = content_disposition
        from django.db import connection

        # Release the PostgreSQL slot before streaming potentially large PDF/audio
        # bytes to slow mobile clients. Skip inside atomic blocks (e.g. test cases).
        if not connection.in_atomic_block:
            connection.close()
        return response
