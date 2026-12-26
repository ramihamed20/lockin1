from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import extend_schema
from rest_framework import status
from rest_framework.exceptions import NotFound, ValidationError
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.accounts.models import User
from apps.accounts.permissions import IsAdministrator
from platform_core.api.pagination import paginate_queryset, parse_limit_offset

from .selectors import active_grants_for_user
from .serializers import EntitlementGrantSerializer, ManualGrantSerializer
from .services import entitlement_decision, grant_manual_entitlement


class MyEntitlementsView(APIView):
    DEFAULT_PAGE_SIZE = 100
    MAX_PAGE_SIZE = 200

    @extend_schema(operation_id="entitlements_me_list", responses={200: OpenApiTypes.OBJECT})
    def get(self, request: Request) -> Response:
        user = request.user
        if not isinstance(user, User):
            raise NotFound()
        limit, offset = parse_limit_offset(
            request, default_limit=self.DEFAULT_PAGE_SIZE, max_limit=self.MAX_PAGE_SIZE
        )
        qs = active_grants_for_user(user=user).order_by("-starts_at", "-granted_at", "-id")
        grants, page_meta = paginate_queryset(qs, limit=limit, offset=offset)
        return Response(
            {
                "results": EntitlementGrantSerializer(grants, many=True).data,
                **page_meta,
            }
        )


class MyEntitlementDecisionView(APIView):
    @extend_schema(operation_id="entitlements_me_retrieve", responses={200: OpenApiTypes.OBJECT})
    def get(self, request: Request, entitlement_code: str) -> Response:
        user = request.user
        if not isinstance(user, User):
            raise NotFound()
        try:
            decision = entitlement_decision(user=user, entitlement_code=entitlement_code)
        except ValueError as error:
            raise NotFound() from error
        return Response(
            {
                "code": decision.code,
                "allowed": decision.allowed,
                "reason": decision.reason,
                "expires_at": decision.expires_at,
                "quantity_limit": decision.quantity_limit,
                "configuration": decision.configuration or {},
            }
        )


class AdminManualEntitlementView(APIView):
    permission_classes = [IsAdministrator]

    def post(self, request: Request) -> Response:
        serializer = ManualGrantSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        actor = request.user
        if not isinstance(actor, User):
            raise NotFound()
        try:
            user = User.objects.get(id=serializer.validated_data["user_id"])
            grant, created = grant_manual_entitlement(
                user=user,
                entitlement_code=str(serializer.validated_data["entitlement_code"]),
                source_id=serializer.validated_data["source_id"],
                starts_at=serializer.validated_data["starts_at"],
                ends_at=serializer.validated_data.get("ends_at"),
                actor=actor,
                reason_code=str(serializer.validated_data["reason_code"]),
            )
        except (User.DoesNotExist, ValueError) as error:
            raise ValidationError({"grant": [str(error)]}) from error
        return Response(
            EntitlementGrantSerializer(grant).data,
            status=status.HTTP_201_CREATED if created else status.HTTP_200_OK,
        )


class PaywallOpenedEventView(APIView):
    def post(self, request: Request) -> Response:
        from uuid import UUID

        from django.utils import timezone

        from apps.content.models import CatalogSubject, LearningObject

        from .free_access_policy import record_free_access_event
        from .models import FreeAccessEvent

        user = request.user
        if not isinstance(user, User):
            raise NotFound()
        data = request.data if isinstance(request.data, dict) else {}
        resource_id = str(data.get("resource_id") or "")[:64]
        surface = str(data.get("surface") or "unknown")[:48]
        subject = None
        learning_object = None
        if data.get("subject_id"):
            try:
                subject = CatalogSubject.objects.filter(pk=UUID(str(data["subject_id"]))).first()
            except ValueError:
                subject = None
        if data.get("learning_object_id"):
            try:
                learning_object = LearningObject.objects.filter(
                    pk=UUID(str(data["learning_object_id"]))
                ).first()
            except ValueError:
                learning_object = None
        record_free_access_event(
            event_type=FreeAccessEvent.EventType.PAYWALL_OPENED,
            user=user,
            subject=subject,
            learning_object=learning_object,
            dedupe_key=f"paywall:{user.id}:{surface}:{resource_id}:{timezone.now().strftime('%Y%m%d%H')}",
            metadata={"surface": surface, "resource_id": resource_id},
        )
        return Response({"recorded": True}, status=status.HTTP_200_OK)
