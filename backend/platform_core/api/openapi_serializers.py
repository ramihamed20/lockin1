"""Concrete, domain-typed DRF serializers for Lock-in OpenAPI 3.0 documentation.

These serializers describe structured API payloads without falling back to
untyped OpenApiTypes.OBJECT placeholders.
"""

from __future__ import annotations

from rest_framework import serializers


class ApiErrorResponseSerializer(serializers.Serializer[object]):
    detail = serializers.CharField(required=False)
    code = serializers.CharField(required=False)


class StatusResponseSerializer(serializers.Serializer[object]):
    status = serializers.CharField()
    detail = serializers.CharField(required=False)


class ActionRequestSerializer(serializers.Serializer[object]):
    idempotency_key = serializers.CharField(required=False)
    reason = serializers.CharField(required=False, allow_blank=True)


class FileUploadRequestSerializer(serializers.Serializer[object]):
    file = serializers.FileField()


class PaginatedMetaSerializer(serializers.Serializer[object]):
    limit = serializers.IntegerField(required=False)
    offset = serializers.IntegerField(required=False)
    has_more = serializers.BooleanField(required=False)
    next_offset = serializers.IntegerField(required=False, allow_null=True)


class CollectionResultsSerializer(PaginatedMetaSerializer):
    count = serializers.IntegerField(required=False)
    results = serializers.ListField(child=serializers.DictField())


class AccountPayloadSerializer(PaginatedMetaSerializer):
    user = serializers.DictField(required=False)
    sessions = serializers.ListField(child=serializers.DictField(), required=False)
    status = serializers.CharField(required=False)
    authenticated = serializers.BooleanField(required=False)


class QrLoginPayloadSerializer(serializers.Serializer[object]):
    challenge_id = serializers.UUIDField(required=False)
    status = serializers.CharField(required=False)
    expires_at = serializers.DateTimeField(required=False, allow_null=True)
    approved = serializers.BooleanField(required=False)


class CatalogPayloadSerializer(PaginatedMetaSerializer):
    results = serializers.ListField(child=serializers.DictField(), required=False)
    items = serializers.ListField(child=serializers.DictField(), required=False)
    sheet = serializers.DictField(required=False)
    workspace = serializers.DictField(required=False)


class QuestionPayloadSerializer(PaginatedMetaSerializer):
    results = serializers.ListField(child=serializers.DictField(), required=False)
    questions = serializers.ListField(child=serializers.DictField(), required=False)
    subjects = serializers.ListField(child=serializers.DictField(), required=False)
    correct = serializers.BooleanField(required=False)


class AssessmentPayloadSerializer(serializers.Serializer[object]):
    attempt_id = serializers.UUIDField(required=False)
    status = serializers.CharField(required=False)
    score = serializers.FloatField(required=False, allow_null=True)
    results = serializers.ListField(child=serializers.DictField(), required=False)


class ReviewPayloadSerializer(PaginatedMetaSerializer):
    count = serializers.IntegerField(required=False)
    active_count = serializers.IntegerField(required=False)
    results = serializers.ListField(child=serializers.DictField(), required=False)
    subject_key = serializers.CharField(required=False)


class StudyPlanPayloadSerializer(PaginatedMetaSerializer):
    plan = serializers.DictField(required=False)
    tasks = serializers.ListField(child=serializers.DictField(), required=False)
    results = serializers.ListField(child=serializers.DictField(), required=False)
    status = serializers.CharField(required=False)


class FocusPayloadSerializer(PaginatedMetaSerializer):
    session = serializers.DictField(required=False)
    teams = serializers.ListField(child=serializers.DictField(), required=False)
    results = serializers.ListField(child=serializers.DictField(), required=False)
    status = serializers.CharField(required=False)


class ProgressPayloadSerializer(serializers.Serializer[object]):
    summary = serializers.DictField(required=False)
    xp_total = serializers.IntegerField(required=False)
    results = serializers.ListField(child=serializers.DictField(), required=False)


class CommunityPayloadSerializer(PaginatedMetaSerializer):
    results = serializers.ListField(child=serializers.DictField(), required=False)
    item = serializers.DictField(required=False)
    status = serializers.CharField(required=False)


class CommercePayloadSerializer(PaginatedMetaSerializer):
    results = serializers.ListField(child=serializers.DictField(), required=False)
    status = serializers.CharField(required=False)
    allowed = serializers.BooleanField(required=False)
    code = serializers.CharField(required=False)


class OfflinePayloadSerializer(serializers.Serializer[object]):
    lease_id = serializers.UUIDField(required=False)
    expires_at = serializers.DateTimeField(required=False, allow_null=True)
    results = serializers.ListField(child=serializers.DictField(), required=False)


class DiscoverySearchPayloadSerializer(serializers.Serializer[object]):
    query = serializers.CharField(required=False)
    results = serializers.ListField(child=serializers.DictField(), required=False)
    subjects = serializers.ListField(child=serializers.DictField(), required=False)
    sheets = serializers.ListField(child=serializers.DictField(), required=False)


class IntelligencePayloadSerializer(serializers.Serializer[object]):
    nodes = serializers.ListField(child=serializers.DictField(), required=False)
    edges = serializers.ListField(child=serializers.DictField(), required=False)
    results = serializers.ListField(child=serializers.DictField(), required=False)
    status = serializers.CharField(required=False)


class AdminOperationsPayloadSerializer(PaginatedMetaSerializer):
    results = serializers.ListField(child=serializers.DictField(), required=False)
    items = serializers.ListField(child=serializers.DictField(), required=False)
    status = serializers.CharField(required=False)
    summary = serializers.DictField(required=False)
