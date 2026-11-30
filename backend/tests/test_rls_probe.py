from app.services.rls_probe import observed_markets, validate_market_scope


def test_observed_markets_returns_only_known_market_names() -> None:
    markets = observed_markets(
        {"summary": "Your available market is France."},
        ("France", "Argentina", "Uruguay", "Paraguay"),
    )

    assert markets == ("France",)


def test_validate_market_scope_accepts_only_the_expected_market() -> None:
    result = validate_market_scope(
        {"summary": "Your available market is France."},
        "France",
        ("Argentina", "Uruguay", "Paraguay"),
    )

    assert result.passed is True


def test_validate_market_scope_rejects_a_missing_expected_market() -> None:
    result = validate_market_scope(
        {"summary": "No market context was returned."},
        "France",
        ("Argentina", "Uruguay", "Paraguay"),
    )

    assert result.passed is False
    assert result.reason == "The expected market was not returned."


def test_validate_market_scope_rejects_a_market_outside_the_expected_scope() -> None:
    result = validate_market_scope(
        {"summary": "Your available markets are France and Argentina."},
        "France",
        ("Argentina", "Uruguay", "Paraguay"),
    )

    assert result.passed is False
    assert result.reason == "A market outside the expected scope was returned."