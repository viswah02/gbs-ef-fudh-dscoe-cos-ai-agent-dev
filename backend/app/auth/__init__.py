"""Authentication dependencies for backend API requests."""

from typing import Annotated

from fastapi import Depends

from app.auth.dependencies import AuthenticatedUser, get_authenticated_user
from app.models.user import UserProfile


async def get_current_user(
    authenticated_user: Annotated[AuthenticatedUser, Depends(get_authenticated_user)],
) -> UserProfile:
    """Return the profile derived from the validated Entra ID API token."""
    return authenticated_user.profile
