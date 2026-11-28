"""Unit tests for emoji detection and prose-only emoji sanitization."""

from backend.sanitizer import (
    contains_emoji,
    strip_emojis_outside_code,
    strip_latex_math_outside_code,
)


def test_strips_emojis_from_prose() -> None:
    text = "Great job! \U0001F389 Indexes speed up lookups \u2705."
    cleaned = strip_emojis_outside_code(text)
    assert not contains_emoji(cleaned)
    assert "Great job!" in cleaned
    assert "Indexes speed up lookups" in cleaned


def test_preserves_symbols_inside_inline_code_and_fenced_sql() -> None:
    text = (
        "Here is a tip \U0001F4A1 using `SELECT '\U0001F680' AS icon`:\n"
        "```sql\n"
        "SELECT name, '\u2705' AS status FROM users WHERE name != '\U0001F525';\n"
        "```\n"
        "Done! \U0001F44D"
    )
    cleaned = strip_emojis_outside_code(text)
    assert "`SELECT '\U0001F680' AS icon`" in cleaned
    assert "SELECT name, '\u2705' AS status FROM users WHERE name != '\U0001F525';" in cleaned
    assert "\U0001F4A1" not in cleaned
    assert "\U0001F44D" not in cleaned


def test_preserves_sql_operators_and_punctuation() -> None:
    text = "Use `a <> b`, `a || b`, `>=`, `<=`, and `SELECT 1 + 2;`."
    assert strip_emojis_outside_code(text) == text


def test_strips_latex_math_outside_code_but_preserves_sql_and_currency() -> None:
    text = (
        "Lookup takes $N$ steps without an index or $\\log N$ with one, "
        "and sorting takes $$K \\log K$$. Costs $100.\n"
        "Use `SELECT '$N$' AS val` or:\n"
        "```sql\n"
        "SELECT '$\\log N$' FROM t WHERE price = '$100';\n"
        "```"
    )
    cleaned = strip_latex_math_outside_code(text)
    assert "takes N steps" in cleaned
    assert "or log N with one" in cleaned
    assert "K log K." in cleaned
    assert "$100" in cleaned
    assert "`SELECT '$N$' AS val`" in cleaned
    assert "SELECT '$\\log N$' FROM t WHERE price = '$100';" in cleaned
