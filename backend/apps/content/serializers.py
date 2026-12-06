from typing import Any

from rest_framework import serializers

from platform_core.api.serializers import StrictSerializer

from .models import LearningObject, LearningObjectAsset, LearningObjectVersion


class LearningObjectAssetSerializer(serializers.ModelSerializer[LearningObjectAsset]):
    file_id = serializers.UUIDField(source="managed_file.id", read_only=True)
    original_name = serializers.CharField(source="managed_file.original_name", read_only=True)
    content_type = serializers.CharField(source="managed_file.content_type", read_only=True)
    size_bytes = serializers.IntegerField(source="managed_file.size_bytes", read_only=True)
    view_url = serializers.SerializerMethodField()
    download_url = serializers.SerializerMethodField()

    class Meta:
        model = LearningObjectAsset
        fields = (
            "id",
            "file_id",
            "role",
            "position",
            "original_name",
            "content_type",
            "size_bytes",
            "view_url",
            "download_url",
        )
        read_only_fields = fields

    def get_view_url(self, asset: LearningObjectAsset) -> str:
        return f"/api/v1/files/{asset.managed_file_id}/view"

    def get_download_url(self, asset: LearningObjectAsset) -> str | None:
        block_export = self.context.get("block_file_export")
        if block_export is None:
            block_export = asset.version.learning_object.block_file_export
        return (
            f"/api/v1/files/{asset.managed_file_id}/download"
            if asset.version.allow_download and not block_export
            else None
        )


class LearningObjectVersionSerializer(serializers.ModelSerializer[LearningObjectVersion]):
    academic_node_id = serializers.UUIDField(read_only=True)
    academic_node_title = serializers.CharField(source="academic_node.title", read_only=True)
    assets = LearningObjectAssetSerializer(many=True, read_only=True)
    focus_context = serializers.SerializerMethodField()

    class Meta:
        model = LearningObjectVersion
        fields = (
            "id",
            "version_number",
            "academic_node_id",
            "academic_node_title",
            "content_type",
            "title",
            "summary",
            "language",
            "allow_download",
            "metadata",
            "available_from",
            "available_until",
            "assets",
            "focus_context",
            "created_at",
        )
        read_only_fields = fields

    def get_focus_context(self, version: LearningObjectVersion) -> dict[str, str] | None:
        if version.content_type != LearningObjectVersion.ContentType.PDF:
            return None
        return {"context_type": "study", "context_id": str(version.id)}


_ISO_DATETIME = serializers.DateTimeField()


def _serialize_version_fast(
    version: LearningObjectVersion, *, block_file_export: bool
) -> dict[str, Any]:
    """Serialize a prefetched LearningObjectVersion without per-row DRF serializer churn."""
    allow_export = version.allow_download and not block_file_export
    assets = [
        {
            "id": str(asset.id),
            "file_id": str(asset.managed_file_id),
            "role": asset.role,
            "position": asset.position,
            "original_name": asset.managed_file.original_name,
            "content_type": asset.managed_file.content_type,
            "size_bytes": asset.managed_file.size_bytes,
            "view_url": f"/api/v1/files/{asset.managed_file_id}/view",
            "download_url": (
                f"/api/v1/files/{asset.managed_file_id}/download" if allow_export else None
            ),
        }
        for asset in version.assets.all()
    ]
    return {
        "id": str(version.id),
        "version_number": version.version_number,
        "academic_node_id": str(version.academic_node_id),
        "academic_node_title": version.academic_node.title,
        "content_type": version.content_type,
        "title": version.title,
        "summary": version.summary,
        "language": version.language,
        "allow_download": version.allow_download,
        "metadata": version.metadata,
        "available_from": (
            _ISO_DATETIME.to_representation(version.available_from)
            if version.available_from is not None
            else None
        ),
        "available_until": (
            _ISO_DATETIME.to_representation(version.available_until)
            if version.available_until is not None
            else None
        ),
        "assets": assets,
        "focus_context": (
            {"context_type": "study", "context_id": str(version.id)}
            if version.content_type == LearningObjectVersion.ContentType.PDF
            else None
        ),
        "created_at": _ISO_DATETIME.to_representation(version.created_at),
    }


class PublicLearningObjectSerializer(serializers.ModelSerializer[LearningObject]):
    version = serializers.SerializerMethodField()
    is_bookmarked = serializers.SerializerMethodField()
    progress = serializers.SerializerMethodField()

    class Meta:
        model = LearningObject
        fields = ("id", "version", "published_at", "is_bookmarked", "progress")
        read_only_fields = fields

    def get_version(self, learning_object: LearningObject) -> dict[str, Any] | None:
        version = learning_object.published_version
        if version is None:
            return None
        return _serialize_version_fast(
            version,
            block_file_export=learning_object.block_file_export,
        )

    def get_is_bookmarked(self, learning_object: LearningObject) -> bool:
        bookmarked_ids = self.context.get("bookmarked_ids", set())
        return learning_object.id in bookmarked_ids

    def get_progress(self, learning_object: LearningObject) -> dict[str, Any] | None:
        progress_by_content = self.context.get("progress_by_content", {})
        progress = progress_by_content.get(learning_object.id)
        if progress is None:
            return None
        return {
            "status": progress.status,
            "completion_percent": progress.completion_percent,
            "position": progress.position,
            "revision": progress.revision,
            "updated_at": progress.updated_at,
        }


class ManagementLearningObjectSerializer(serializers.ModelSerializer[LearningObject]):
    owner_name = serializers.CharField(source="owner.full_name", read_only=True)
    owner_email = serializers.EmailField(source="owner.email", read_only=True)
    current_version = LearningObjectVersionSerializer(read_only=True)
    published_version_id = serializers.UUIDField(read_only=True, allow_null=True)

    class Meta:
        model = LearningObject
        fields = (
            "id",
            "owner",
            "owner_name",
            "owner_email",
            "current_version",
            "published_version_id",
            "workflow_status",
            "position",
            "review_note",
            "revision",
            "published_at",
            "archived_at",
            "updated_at",
        )
        read_only_fields = fields


class LearningObjectWriteSerializer(StrictSerializer):
    academic_node_id = serializers.UUIDField()
    content_type = serializers.ChoiceField(choices=LearningObjectVersion.ContentType.choices)
    title = serializers.CharField(max_length=220, trim_whitespace=True)
    summary = serializers.CharField(max_length=6000, trim_whitespace=True, required=False)
    language = serializers.CharField(max_length=12, default="en")
    allow_download = serializers.BooleanField(default=False)
    metadata = serializers.JSONField(required=False, default=dict)
    available_from = serializers.DateTimeField(allow_null=True, required=False)
    available_until = serializers.DateTimeField(allow_null=True, required=False)
    primary_file_id = serializers.UUIDField(allow_null=True, required=False)
    position = serializers.IntegerField(min_value=0, max_value=1_000_000, default=0)


class LearningObjectUpdateSerializer(LearningObjectWriteSerializer):
    expected_revision = serializers.IntegerField(min_value=1)


class RevisionActionSerializer(StrictSerializer):
    expected_revision = serializers.IntegerField(min_value=1)


class RejectActionSerializer(RevisionActionSerializer):
    review_note = serializers.CharField(max_length=4000, trim_whitespace=True)


class TransferActionSerializer(RevisionActionSerializer):
    owner_id = serializers.UUIDField()
