"""Validation helpers for the local service-account RLS probe."""

from dataclasses import dataclass
from typing import Any


@dataclass(frozen=True)
class RlsProbeResult:
    """The safe, aggregate outcome of a service-account RLS probe."""

    passed: bool
    reason: str


def observed_markets(response: dict[str, Any], markets: tuple[str, ...]) -> tuple[str, ...]:
    """Return only known market names found in an Agent response."""
    response_text = _flatten_text(response).casefold()
    return tuple(market for market in markets if market.casefold() in response_text)


def validate_market_scope(
    response: dict[str, Any],
    expected_market: str,
    forbidden_markets: tuple[str, ...],
) -> RlsProbeResult:
    """Verify an Agent response contains only the expected market scope.

    The probe intentionally reports only the pass/fail reason. It does not echo
    response content, identifiers, query text, or configured identity values.
    """
    detected_markets = observed_markets(response, (expected_market, *forbidden_markets))

    if expected_market not in detected_markets:
        return RlsProbeResult(False, "The expected market was not returned.")
    if any(market in detected_markets for market in forbidden_markets):
        return RlsProbeResult(False, "A market outside the expected scope was returned.")
    return RlsProbeResult(True, "The returned market scope matches the expected profile.")


def _flatten_text(value: object) -> str:
    if isinstance(value, str):
        return value
    if isinstance(value, list):
        return " ".join(_flatten_text(item) for item in value)
    if isinstance(value, dict):
        return " ".join(_flatten_text(item) for item in value.values())
    if value is None:
        return ""
    return str(value)