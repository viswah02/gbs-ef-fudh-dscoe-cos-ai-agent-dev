import asyncio

import pytest
from fastapi import HTTPException

from app.services.rate_limiter import RateLimiter, _client_ip


class _FakeClient:
    def __init__(self, host: str) -> None:
        self.host = host


class _FakeRequest:
    def __init__(self, host: str | None, forwarded_for: str | None = None) -> None:
        self.client = _FakeClient(host) if host else None
        self.headers = {"X-Forwarded-For": forwarded_for} if forwarded_for else {}


def test_allows_requests_within_the_budget() -> None:
    limiter = RateLimiter(max_requests=2, window_seconds=60)
    asyncio.run(limiter.check("same-key"))
    asyncio.run(limiter.check("same-key"))


def test_rejects_the_request_that_exceeds_the_budget() -> None:
    limiter = RateLimiter(max_requests=1, window_seconds=60)
    asyncio.run(limiter.check("same-key"))
    with pytest.raises(HTTPException) as error:
        asyncio.run(limiter.check("same-key"))

    assert error.value.status_code == 429


def test_tracks_each_key_independently() -> None:
    limiter = RateLimiter(max_requests=1, window_seconds=60)
    asyncio.run(limiter.check("key-a"))
    asyncio.run(limiter.check("key-b"))


def test_allows_a_new_request_once_the_window_elapses() -> None:
    limiter = RateLimiter(max_requests=1, window_seconds=0.05)
    asyncio.run(limiter.check("same-key"))
    asyncio.run(asyncio.sleep(0.1))
    asyncio.run(limiter.check("same-key"))


def test_client_ip_prefers_the_forwarded_header_over_the_direct_peer() -> None:
    request = _FakeRequest(host="10.0.0.5", forwarded_for="203.0.113.7, 10.0.0.5")
    assert _client_ip(request) == "203.0.113.7"


def test_client_ip_falls_back_to_the_direct_peer() -> None:
    request = _FakeRequest(host="10.0.0.5")
    assert _client_ip(request) == "10.0.0.5"


def test_client_ip_falls_back_to_unknown_without_a_peer() -> None:
    request = _FakeRequest(host=None)
    assert _client_ip(request) == "unknown"
