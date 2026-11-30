"""Snowflake-backed published anomaly-report snapshots."""

import asyncio
from collections.abc import Callable
from typing import Any

import snowflake.connector

from app.config import Settings, settings
from app.models.anomaly import AnomalyReportRequest, AnomalyReportResponse
from app.services.published_report_snapshot import PublishedReportSnapshotReader
from app.services.snowflake_client import SnowflakeClient


class AnomalyReportService(PublishedReportSnapshotReader):
    """Read published anomaly-report snapshots through the service account."""

    def __init__(
        self,
        app_settings: Settings,
        connection_factory: Callable[..., Any] | None = None,
    ) -> None:
        self._connection_factory = connection_factory or snowflake.connector.connect
        self._service_account_client = SnowflakeClient(
            app_settings,
            connect=self._connection_factory,
        )

    async def get_report(self, request: AnomalyReportRequest) -> AnomalyReportResponse:
        """Read a published report without blocking FastAPI's event loop."""
        connection_parameters = await self._service_account_client._connection_kwargs()
        return await asyncio.to_thread(self._get_report, request, connection_parameters)


def get_anomaly_report_service() -> AnomalyReportService:
    """Provide the Snowflake-backed published report reader."""
    return AnomalyReportService(settings)