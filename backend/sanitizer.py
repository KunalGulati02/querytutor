"""Emoji detection and sanitization utilities that preserve SQL and code blocks."""

import re
from typing import List, Tuple

# Unicode ranges covering emoji, pictographs, dingbats, variation selectors, and keycaps.
EMOJI_PATTERN = re.compile(
    "["
    "\U0001F300-\U0001F5FF"  # Misc Symbols and Pictographs
    "\U0001F600-\U0001F64F"  # Emoticons
    "\U0001F680-\U0001F6FF"  # Transport and Map
    "\U0001F700-\U0001F77F"  # Alchemical Symbols
    "\U0001F780-\U0001F7FF"  # Geometric Shapes Extended
    "\U0001F800-\U0001F8FF"  # Supplemental Arrows-C
    "\U0001F900-\U0001F9FF"  # Supplemental Symbols and Pictographs
    "\U0001FA00-\U0001FA6F"  # Chess Symbols
    "\U0001FA70-\U0001FAFF"  # Symbols and Pictographs Extended-A
    "\U00002600-\U000026FF"  # Misc Symbols
    "\U00002700-\U000027BF"  # Dingbats
    "\U0001F1E6-\U0001F1FF"  # Regional Indicator Symbols
    "\U0000FE0E-\U0000FE0F"  # Variation Selectors
    "\U0000200D"             # Zero-Width Joiner
    "]+|[\u0023\u002A\u0030-\u0039]\uFE0F?\u20E3",
    flags=re.UNICODE,
)

# Match fenced code blocks (```...```) or inline code spans (`...`).
CODE_SEGMENT_PATTERN = re.compile(r"(```[\s\S]*?```|`[^`\n]*`)")
# Match LaTeX math spans ($...$ or $$...$$) containing letters or TeX commands (not currency like $100).
LATEX_DISPLAY_MATH_RE = re.compile(r"\$\$([^$\n]+?)\$\$")
LATEX_INLINE_MATH_RE = re.compile(r"\$(?!\s*\d+(?:[.,]\d+)?(?:\s|$))([^$\n]+?)\$")


def _clean_latex_expr(expr: str) -> str:
    cleaned = expr.strip()
    cleaned = re.sub(r"\\([a-zA-Z]+)", r"\1", cleaned)
    cleaned = re.sub(r"\s+", " ", cleaned)
    return cleaned


def strip_latex_math_outside_code(text: str) -> str:
    """Convert $...$ / $$...$$ LaTeX math to plain text outside SQL and code blocks."""
    if not text:
        return text

    parts = CODE_SEGMENT_PATTERN.split(text)
    cleaned_parts: List[str] = []
    for idx, part in enumerate(parts):
        if idx % 2 == 1:
            cleaned_parts.append(part)
        else:
            cleaned = LATEX_DISPLAY_MATH_RE.sub(lambda m: _clean_latex_expr(m.group(1)), part)
            cleaned = LATEX_INLINE_MATH_RE.sub(lambda m: _clean_latex_expr(m.group(1)), cleaned)
            cleaned_parts.append(cleaned)

    return "".join(cleaned_parts)


def contains_emoji(text: str) -> bool:
    """Return True if text contains any emoji-style Unicode symbol."""
    return bool(EMOJI_PATTERN.search(text))


def find_emojis(text: str) -> List[Tuple[int, str]]:
    """Return list of (index, match) for emoji characters in text."""
    return [(m.start(), m.group(0)) for m in EMOJI_PATTERN.finditer(text)]


def strip_emojis_outside_code(text: str) -> str:
    """Strip emoji characters from prose while preserving SQL and markdown code blocks."""
    if not text:
        return text

    parts = CODE_SEGMENT_PATTERN.split(text)
    cleaned_parts: List[str] = []
    for idx, part in enumerate(parts):
        # Odd indices are captured code segments (`...` or ```...```).
        if idx % 2 == 1:
            cleaned_parts.append(part)
        else:
            cleaned = EMOJI_PATTERN.sub("", part)
            # Collapse accidental double spaces left behind by removed emojis (keep newlines).
            cleaned = re.sub(r"[ \t]{2,}", " ", cleaned)
            cleaned_parts.append(cleaned)

    return "".join(cleaned_parts)
