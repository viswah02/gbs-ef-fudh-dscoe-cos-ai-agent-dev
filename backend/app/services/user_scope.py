"""Governed market scope for a verified NTID, read from the Snowflake RLS tables.

The row-access policy `COS_AI_RAP_MARKET_ACCESS` remains the authorization boundary.
This service reads the same governed tables only so the UI can present the caller's
own scope and refuse to request data it is not entitled to.
"""

from __future__ import annotations

import asyncio
import logging
from dataclasses import dataclass
from functools import lru_cache
from time import monotonic
from typing import Literal

from app.config import Settings, settings
from app.services.snowflake_client import SnowflakeClient

logger = logging.getLogger(__name__)

# The governed PoC market codes, mapped to the names used by the report UI.
MARKET_NAMES_BY_CODE: dict[str, str] = {
    "8107": "Argentina",
    "8114": "Uruguay",
    "8126": "Paraguay",
    "8248": "France",
}

CLUSTER_MARKETS: dict[str, tuple[str, ...]] = {
    "EUROPE": ("France",),
    "LATAM": ("Argentina", "Uruguay", "Paraguay"),
}

CLUSTER_LABELS: dict[str, str] = {"EUROPE": "Europe cluster", "LATAM": "LATAM cluster"}

ALL_MARKETS: tuple[str, ...] = tuple(MARKET_NAMES_BY_CODE.values())

_SCOPE_QUERY = """
SELECT profile_assignment.profile_code,
       profile_scope.scope_mode,
       profile_scope.market_code
FROM COS_AI_USER_PROFILE_ASSIGNMENT AS profile_assignment
JOIN COS_AI_PROFILE_MARKET_SCOPE AS profile_scope
  ON profile_scope.profile_code = profile_assignment.profile_code
WHERE profile_assignment.ntid = %s
  AND profile_assignment.assignment_status = 'ACTIVE'
  AND profile_assignment.effective_from <= CURRENT_TIMESTAMP()
  AND (profile_assignment.effective_to IS NULL
       OR profile_assignment.effective_to > CURRENT_TIMESTAMP())
  AND profile_scope.is_active
  AND profile_scope.effective_from <= CURRENT_TIMESTAMP()
  AND (profile_scope.effective_to IS NULL
       OR profile_scope.effective_to > CURRENT_TIMESTAMP())
"""


@dataclass(frozen=True)
class UserScope:
    """The effective CoS AI profile and market entitlement of one NTID."""

    profile_code: str | None
    markets: tuple[str, ...]

    @property
    def label(self) -> str | None:
        """A short, user-facing description of the entitlement."""
        if not self.markets:
            return None
        if len(self.markets) == 1:
            return self.markets[0]
        if set(self.markets) == set(ALL_MARKETS):
            return "Global · all markets"
        for cluster, cluster_markets in CLUSTER_MARKETS.items():
            if set(self.markets) == set(cluster_markets):
                return CLUSTER_LABELS[cluster]
        return " · ".join(self.markets)


UNRESOLVED_SCOPE = UserScope(profile_code=None, markets=())


class UserScopeDirectory:
    """Resolves, and briefly caches, the governed market scope of an NTID."""

    def __init__(
        self,
        app_settings: Settings,
        client: SnowflakeClient | None = None,
        cache_seconds: float = 300.0,
    ) -> None:
        self._client = client or SnowflakeClient(app_settings)
        self._cache_seconds = cache_seconds
        self._cache: dict[str, tuple[float, UserScope]] = {}
        self._lock = asyncio.Lock()

    async def resolve(self, ntid: str) -> UserScope:
        """Return the caller's scope, or an unresolved scope when the lookup fails."""
        if not ntid:
            return UNRESOLVED_SCOPE
        cached = self._cache.get(ntid)
        if cached is not None and monotonic() < cached[0]:
            return cached[1]
        async with self._lock:
            cached = self._cache.get(ntid)
            if cached is not None and monotonic() < cached[0]:
                return cached[1]
            scope = await self._read_scope(ntid)
            if scope is not UNRESOLVED_SCOPE:
                self._cache[ntid] = (monotonic() + self._cache_seconds, scope)
            return scope

    async def _read_scope(self, ntid: str) -> UserScope:
        try:
            result = await self._client.execute_query(_SCOPE_QUERY, (ntid,))
        except Exception as error:
            # Fail closed: the caller is treated as having no presentable scope.
            # The NTID is never logged; only why the governed lookup was unavailable.
            logger.warning(
                "Market scope lookup failed against Snowflake: %s: %s",
                type(error).__name__,
                error,
            )
            return UNRESOLVED_SCOPE
        if not result.rows:
            logger.info("Market scope lookup returned no active profile assignment.")
        return _scope_from_rows(result.rows)


def _scope_from_rows(rows: list[tuple[object, ...]]) -> UserScope:
    profile_code: str | None = None
    markets: list[str] = []
    for row in rows:
        code, scope_mode, market_code = str(row[0]), str(row[1]), row[2]
        profile_code = code
        if scope_mode == "ALL_IN_SCOPE":
            markets = list(ALL_MARKETS)
            break
        market_name = MARKET_NAMES_BY_CODE.get(str(market_code))
        if market_name is not None and market_name not in markets:
            markets.append(market_name)
    if profile_code is None:
        return UNRESOLVED_SCOPE
    ordered = [market for market in ALL_MARKETS if market in markets]
    return UserScope(profile_code=profile_code, markets=tuple(ordered))


def requested_scope_markets(
    level: Literal["global", "cluster", "market"],
    value: str | None,
) -> tuple[str, ...]:
    """Expand a requested report scope into the markets it would read."""
    if level == "global":
        return ALL_MARKETS
    if level == "cluster":
        return CLUSTER_MARKETS.get((value or "").upper(), ())
    return (value,) if value else ()


def is_scope_permitted(
    level: Literal["global", "cluster", "market"],
    value: str | None,
    allowed_markets: list[str],
) -> bool:
    """Report whether every market behind the requested scope is entitled to the caller."""
    requested = requested_scope_markets(level, value)
    if not requested:
        return False
    return set(requested) <= set(allowed_markets)


@lru_cache
def get_user_scope_directory() -> UserScopeDirectory:
    """Provide the shared directory so its cache is reused between requests."""
    return UserScopeDirectory(settings)
