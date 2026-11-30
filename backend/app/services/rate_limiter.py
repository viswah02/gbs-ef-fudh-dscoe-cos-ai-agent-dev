"""In-memory fixed-window rate limiting for the PoC's single-process backend.

A shared environment with multiple replicas requires an approved server-side
store (for example Redis); this module is the local proof, matching the
session store's documented single-process pattern (see app/auth/session_store.py).
"""

from __future__ import annotations

import asyncio
from collections.abc import Awaitable, Callable
from time import monotonic
from typing import Annotated

from fastapi import Depends, HTTPException, Request, status

from app.auth.dependencies import AuthenticatedUser, get_authenticated_user


class RateLimiter:
    """Caps how many requests a single key may make within a rolling window."""

    def __init__(self, max_requests: int, window_seconds: float) -> None:
        self._max_requests = max_requests
        self._window_seconds = window_seconds
        self._hits: dict[str, list[float]] = {}
        self._lock = asyncio.Lock()

    async def check(self, key: str) -> None:
        """Raise 429 once `key` has exceeded its budget for the current window."""
        async with self._lock:
            now = monotonic()
            window_start = now - self._window_seconds
            hits = [hit for hit in self._hits.get(key, []) if hit > window_start]
            if len(hits) >= self._max_requests:
                raise HTTPException(
                    status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                    detail="Too many requests. Please try again shortly.",
                )
            hits.append(now)
            self._hits[key] = hits


def rate_limit_by_client_ip(limiter: RateLimiter) -> Callable[[Request], Awaitable[None]]:
    """Build a dependency that limits by caller address, for routes with no identity yet."""

    async def _dependency(request: Request) -> None:
        await limiter.check(_client_ip(request))

    return _dependency


def rate_limit_by_ntid(limiter: RateLimiter) -> Callable[..., Awaitable[None]]:
    """Build a dependency that limits by the authenticated caller's NTID.

    Depends on `get_authenticated_user`, which FastAPI resolves once per request,
    so this does not incur a second token/session validation.
    """

    async def _dependency(
        authenticated_user: Annotated[AuthenticatedUser, Depends(get_authenticated_user)],
    ) -> None:
        await limiter.check(authenticated_user.profile.ntid)

    return _dependency


def _client_ip(request: Request) -> str:
    """Prefer the nginx-forwarded client address; fall back to the direct peer."""
    forwarded_for = request.headers.get("X-Forwarded-For")
    if forwarded_for:
        return forwarded_for.split(",")[0].strip()
    return request.client.host if request.client else "unknown"
