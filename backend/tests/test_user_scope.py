import asyncio

from app.services.snowflake_client import QueryResult
from app.services.user_scope import (
    UNRESOLVED_SCOPE,
    UserScopeDirectory,
    is_scope_permitted,
)


class StubSnowflakeClient:
    def __init__(
        self,
        rows: list[tuple[object, ...]] | None = None,
        error: Exception | None = None,
    ):
        self._rows = rows or []
        self._error = error
        self.calls: list[tuple[str, object]] = []

    async def execute_query(self, statement: str, parameters: object = None) -> QueryResult:
        self.calls.append((statement, parameters))
        if self._error is not None:
            raise self._error
        return QueryResult(
            columns=["PROFILE_CODE", "SCOPE_MODE", "MARKET_CODE"],
            rows=self._rows,
        )


def directory(client: StubSnowflakeClient) -> UserScopeDirectory:
    return UserScopeDirectory(app_settings=None, client=client)  # type: ignore[arg-type]


def test_explicit_market_profile_resolves_its_governed_markets() -> None:
    client = StubSnowflakeClient(
        rows=[
            ("LATAM", "EXPLICIT_MARKET", "8114"),
            ("LATAM", "EXPLICIT_MARKET", "8107"),
            ("LATAM", "EXPLICIT_MARKET", "8126"),
        ]
    )

    scope = asyncio.run(directory(client).resolve("MONGEM07"))

    assert scope.profile_code == "LATAM"
    assert scope.markets == ("Argentina", "Uruguay", "Paraguay")
    assert scope.label == "LATAM cluster"
    assert client.calls[0][1] == ("MONGEM07",)


def test_all_in_scope_profile_resolves_every_governed_market() -> None:
    client = StubSnowflakeClient(rows=[("DSCOE", "ALL_IN_SCOPE", None)])

    scope = asyncio.run(directory(client).resolve("UAT-USER"))

    assert scope.markets == ("Argentina", "Uruguay", "Paraguay", "France")
    assert scope.label == "Global · all markets"


def test_france_profile_labels_its_single_market() -> None:
    client = StubSnowflakeClient(rows=[("FRANCE", "EXPLICIT_MARKET", "8248")])

    scope = asyncio.run(directory(client).resolve("GILLEB05"))

    assert scope.markets == ("France",)
    assert scope.label == "France"


def test_an_unassigned_ntid_resolves_to_no_scope() -> None:
    client = StubSnowflakeClient(rows=[])

    assert asyncio.run(directory(client).resolve("NOBODY")) is UNRESOLVED_SCOPE


def test_a_failed_lookup_fails_closed_and_is_not_cached() -> None:
    client = StubSnowflakeClient(error=RuntimeError("Snowflake is unavailable."))
    scope_directory = directory(client)

    assert asyncio.run(scope_directory.resolve("POZZOA")) is UNRESOLVED_SCOPE
    assert asyncio.run(scope_directory.resolve("POZZOA")) is UNRESOLVED_SCOPE
    assert len(client.calls) == 2


def test_a_resolved_scope_is_cached() -> None:
    client = StubSnowflakeClient(rows=[("FRANCE", "EXPLICIT_MARKET", "8248")])
    scope_directory = directory(client)

    asyncio.run(scope_directory.resolve("GILLEB05"))
    asyncio.run(scope_directory.resolve("GILLEB05"))

    assert len(client.calls) == 1


def test_scope_permission_requires_every_requested_market() -> None:
    france = ["France"]
    global_scope = ["Argentina", "Uruguay", "Paraguay", "France"]

    assert is_scope_permitted("market", "France", france)
    assert is_scope_permitted("cluster", "EUROPE", france)
    assert not is_scope_permitted("cluster", "LATAM", france)
    assert not is_scope_permitted("global", None, france)
    assert not is_scope_permitted("market", "Argentina", france)
    assert not is_scope_permitted("market", "Germany", global_scope)
    assert not is_scope_permitted("global", None, [])
    assert is_scope_permitted("global", None, global_scope)
