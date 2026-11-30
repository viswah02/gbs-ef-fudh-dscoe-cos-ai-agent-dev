import pytest

from app.config import settings


@pytest.fixture(autouse=True, scope="session")
def never_write_the_conversation_log_from_tests() -> None:
    """Keep the test suite from inserting rows into the real Snowflake UAT log."""
    settings.conversation_logging_enabled = False
