from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status

from app.auth.dependencies import AuthenticatedUser, get_authenticated_user
from app.models.anomaly import AnomalyReportRequest, AnomalyReportResponse
from app.services.anomaly_report import AnomalyReportService, get_anomaly_report_service
from app.services.user_scope import is_scope_permitted

router = APIRouter(prefix="/api", tags=["anomalies"])


@router.post("/anomalies/report", response_model=AnomalyReportResponse)
async def get_anomaly_report(
    request: AnomalyReportRequest,
    report_service: Annotated[AnomalyReportService, Depends(get_anomaly_report_service)],
    authenticated_user: Annotated[AuthenticatedUser, Depends(get_authenticated_user)],
) -> AnomalyReportResponse:
    """Return the published Snowflake anomaly report for the authenticated caller."""
    scope = request.scope
    if not is_scope_permitted(scope.level, scope.value, authenticated_user.profile.allowed_markets):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="This reporting scope is outside your authorized markets.",
        )
    return await report_service.get_report(request)