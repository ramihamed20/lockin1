from typing import Any

from rest_framework import serializers

from .models import CosmeticEquipment, CosmeticOwnership, CosmeticProduct


class CosmeticProductSerializer(serializers.ModelSerializer[CosmeticProduct]):
    class Meta:
        model = CosmeticProduct
        fields: tuple[str, ...] = (
            "id",
            "code",
            "kind",
            "status",
            "title_en",
            "title_ar",
            "description_en",
            "description_ar",
        )
        read_only_fields: tuple[str, ...] = fields


class CosmeticCatalogSerializer(CosmeticProductSerializer):
    owned = serializers.BooleanField(read_only=True)

    class Meta(CosmeticProductSerializer.Meta):
        fields = (*CosmeticProductSerializer.Meta.fields, "owned")
        read_only_fields = fields


class CosmeticOwnershipSerializer(serializers.ModelSerializer[CosmeticOwnership]):
    product = CosmeticProductSerializer(read_only=True)

    class Meta:
        model = CosmeticOwnership
        fields = ("id", "product", "granted_at")
        read_only_fields = fields


class CosmeticEquipmentSerializer(serializers.ModelSerializer[CosmeticEquipment]):
    ownership = CosmeticOwnershipSerializer(read_only=True)

    class Meta:
        model = CosmeticEquipment
        fields = ("slot", "ownership", "updated_at")
        read_only_fields = fields


class EquipmentStateSerializer(serializers.Serializer[Any]):
    results = CosmeticEquipmentSerializer(many=True, read_only=True)


class EquipmentChangeSerializer(serializers.Serializer[Any]):
    slot = serializers.ChoiceField(choices=CosmeticProduct.Kind.choices)
    ownership_id = serializers.UUIDField(allow_null=True)

    def to_internal_value(self, data: Any) -> Any:
        if not isinstance(data, dict) or set(data) != {"slot", "ownership_id"}:
            raise serializers.ValidationError(
                {
                    "non_field_errors": [
                        "Supply exactly slot and ownership_id; use null to reset the slot."
                    ]
                }
            )
        return super().to_internal_value(data)
