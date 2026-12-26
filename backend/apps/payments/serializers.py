from drf_spectacular.utils import extend_schema_field
from rest_framework import serializers

from platform_core.api.serializers import StrictSerializer

from .models import LockinCodeRedemption, ManualRechargeSubmission, Payment


class ManualRechargeSubmissionSerializer(serializers.ModelSerializer[ManualRechargeSubmission]):
    recharge_codes_masked = serializers.SerializerMethodField()

    class Meta:
        model = ManualRechargeSubmission
        fields = (
            "id",
            "payment_id",
            "status",
            "recharge_codes_masked",
            "submitted_at",
            "reviewed_at",
            "rejection_reason",
            "subscription_period_started_at",
            "subscription_period_ends_at",
        )
        read_only_fields = fields

    def get_recharge_codes_masked(self, submission: ManualRechargeSubmission) -> list[str]:
        codes = list(submission.recharge_codes.all())
        if not codes:
            return [f"•••• {submission.recharge_code_last4}"]
        return [f"•••• {code.last4}" for code in codes]


class PaymentSerializer(serializers.ModelSerializer[Payment]):
    manual_submission = serializers.SerializerMethodField()

    class Meta:
        model = Payment
        fields = (
            "id",
            "subscription_id",
            "amount_minor",
            "currency",
            "currency_exponent",
            "refunded_amount_minor",
            "method",
            "status",
            "price_snapshot",
            "failure_code",
            "initiated_at",
            "succeeded_at",
            "failed_at",
            "created_at",
            "manual_submission",
        )

    @extend_schema_field(ManualRechargeSubmissionSerializer(allow_null=True))
    def get_manual_submission(self, payment: Payment) -> dict[str, object] | None:
        try:
            submission = payment.manual_submission
        except ManualRechargeSubmission.DoesNotExist:
            return None
        return ManualRechargeSubmissionSerializer(submission).data


def _recharge_codes_field() -> serializers.ListField:
    return serializers.ListField(
        child=serializers.RegexField(r"^[0-9]{13}$"),
        min_length=1,
        max_length=5,
        write_only=True,
    )


class ManualRechargeRequestSerializer(StrictSerializer):
    plan_id = serializers.UUIDField()
    recharge_codes = _recharge_codes_field()
    pay_in_installments = serializers.BooleanField(required=False, default=False)
    lockin_code = serializers.CharField(max_length=40, required=False, allow_blank=True, default="")


class LockinCodePreviewRequestSerializer(StrictSerializer):
    code = serializers.CharField(max_length=40)
    plan_id = serializers.UUIDField(required=False, allow_null=True, default=None)


class LockinCodeRedeemRequestSerializer(StrictSerializer):
    code = serializers.CharField(max_length=40)


class LockinCodeRedemptionSerializer(serializers.ModelSerializer[LockinCodeRedemption]):
    code = serializers.CharField(source="lockin_code.code", read_only=True)
    kind = serializers.CharField(source="lockin_code.kind", read_only=True)
    plan_title = serializers.SerializerMethodField()
    duration_days = serializers.IntegerField(
        source="lockin_code.duration_days", read_only=True, allow_null=True
    )

    class Meta:
        model = LockinCodeRedemption
        fields = (
            "id",
            "code",
            "kind",
            "status",
            "discount_percent",
            "original_amount_minor",
            "discount_amount_minor",
            "final_amount_minor",
            "plan_title",
            "duration_days",
            "payment_id",
            "subscription_id",
            "redeemed_at",
            "released_at",
        )
        read_only_fields = fields

    def get_plan_title(self, redemption: LockinCodeRedemption) -> str:
        if redemption.subscription and redemption.subscription.plan_version:
            return redemption.subscription.plan_version.title
        if redemption.lockin_code.plan and redemption.lockin_code.plan.current_version:
            return redemption.lockin_code.plan.current_version.title
        return ""


class ManualInstallmentRequestSerializer(StrictSerializer):
    agreement_id = serializers.UUIDField()
    recharge_codes = _recharge_codes_field()


class PaymentIntentSerializer(serializers.Serializer[dict[str, object]]):
    price_id = serializers.UUIDField()

    def validate(self, attrs: dict[str, object]) -> dict[str, object]:
        unexpected = set(self.initial_data) - {"price_id"}
        if unexpected:
            raise serializers.ValidationError(
                {
                    field: ["This client-owned payment field is not accepted."]
                    for field in unexpected
                }
            )
        return attrs
