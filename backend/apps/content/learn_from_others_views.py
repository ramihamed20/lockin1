from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.accounts.models import User

from .learn_from_others import available_pilot_cohorts


class LearnFromOthersOptionsView(APIView):
    """Discover available pilot cohorts, without changing access or enrollment."""

    def get(self, request: Request) -> Response:
        user = request.user
        cohorts = available_pilot_cohorts(user) if isinstance(user, User) else []
        return Response({
            "results": [
                {
                    "id": str(cohort.id),
                    "program_code": cohort.program.code,
                    "program_name_ar": cohort.program.name_ar,
                    "program_name_en": cohort.program.name_en,
                    "cohort_code": cohort.code,
                }
                for cohort in cohorts
            ],
        })
