"""Short-lived server-side correlation for Cortex Agent response feedback."""

from hashlib import sha256
from time import monotonic


class FeedbackCorrelationStore:
    """Associate an authenticated conversation with its Snowflake request ID."""

    def __init__(self, ttl_seconds: int = 3_600) -> None:
        self._ttl_seconds = ttl_seconds
        self._request_ids: dict[tuple[str, str], tuple[str, float]] = {}

    def record(self, conversation_id: str, ntid: str, request_id: str | None) -> None:
        """Retain a Snowflake request ID only when it can support response feedback."""
        self._expire()
        if request_id:
            self._request_ids[(conversation_id, self._identity_key(ntid))] = (
                request_id,
                monotonic() + self._ttl_seconds,
            )

    def get(self, conversation_id: str, ntid: str) -> str | None:
        """Return the request ID only for the user who ran the conversation."""
        self._expire()
        entry = self._request_ids.get((conversation_id, self._identity_key(ntid)))
        return entry[0] if entry else None

    def _expire(self) -> None:
        now = monotonic()
        self._request_ids = {
            key: entry for key, entry in self._request_ids.items() if entry[1] > now
        }

    @staticmethod
    def _identity_key(ntid: str) -> str:
        return sha256(ntid.encode("utf-8")).hexdigest()


feedback_correlation_store = FeedbackCorrelationStore()