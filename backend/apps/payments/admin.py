from django.contrib import admin

from platform_core.admin import ReadOnlyAdmin

from .models import (
    LockinCode,
    LockinCodeRedemption,
    ManualRechargeSubmission,
    Payment,
    PaymentTransition,
)

admin.site.register(Payment, ReadOnlyAdmin)
admin.site.register(PaymentTransition, ReadOnlyAdmin)
admin.site.register(ManualRechargeSubmission, ReadOnlyAdmin)
admin.site.register(LockinCode, ReadOnlyAdmin)
admin.site.register(LockinCodeRedemption, ReadOnlyAdmin)
