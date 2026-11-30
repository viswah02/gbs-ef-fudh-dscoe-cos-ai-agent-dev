from typing import Annotated

import httpx
from fastapi import Depends, HTTPException, status

from app.auth.dependencies import AuthenticatedUser, get_authenticated_user
from app.config import Settings, settings

# DEFERRED: delegated Snowflake External OAuth is not used by the PoC. The active
# design invokes the Cortex Agent as the service account and asserts the
# server-derived NTID as an immutable session attribute for row-access policy
# enforcement (see docs/cortex-agent-session-attribute-rls.md). This module is
# retained, unwired, for the higher-assurance delegated-identity upgrade documented
# in docs/delegated-snowflake-identity-validation.md.
ON_BEHALF_OF_GRANT_TYPE = "urn:ietf:params:oauth:grant-type:jwt-bearer"
ON_BEHALF_OF_TOKEN_USE = "on_behalf_of"


async def exchange_snowflake_token(app_settings: Settings, subject_token: str) -> str:
    """Exchange a validated API token for a short-lived Snowflake user token."""
    required_values = (
        app_settings.snowflake_exchange_token_endpoint,
        app_settings.snowflake_exchange_client_id,
        app_settings.snowflake_exchange_client_secret,
        app_settings.snowflake_exchange_scope,
        subject_token,
    )
    if not all(required_values):
        raise RuntimeError("Delegated Snowflake identity is not configured.")

    try:
        async with httpx.AsyncClient(timeout=10.0) as client:
            response = await client.post(
                app_settings.snowflake_exchange_token_endpoint,
                data={
                    "grant_type": ON_BEHALF_OF_GRANT_TYPE,
                    "client_id": app_settings.snowflake_exchange_client_id,
                    "client_secret": app_settings.snowflake_exchange_client_secret,
                    "assertion": subject_token,
                    "requested_token_use": ON_BEHALF_OF_TOKEN_USE,
                    "scope": app_settings.snowflake_exchange_scope,
                },
            )
            response.raise_for_status()
    except httpx.HTTPError as error:
        raise RuntimeError("Delegated Snowflake identity exchange failed.") from error

    try:
        access_token = response.json().get("access_token")
    except ValueError as error:
        raise RuntimeError(
            "Delegated Snowflake identity exchange returned an invalid response."
        ) from error
    if not isinstance(access_token, str) or not access_token.strip():
        raise RuntimeError("Delegated Snowflake identity exchange returned no access token.")
    return access_token


async def get_delegated_snowflake_token(
    authenticated_user: Annotated[AuthenticatedUser, Depends(get_authenticated_user)],
) -> str:
    """Provide a Snowflake-scoped user token for the authenticated API caller."""
    if not settings.snowflake_external_oauth_enabled:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Delegated Snowflake identity is unavailable.",
        )
    try:
        return await exchange_snowflake_token(settings, authenticated_user.access_token)
    except RuntimeError as error:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Delegated Snowflake identity is unavailable.",
        ) from error