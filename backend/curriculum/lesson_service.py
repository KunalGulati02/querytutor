"""Grounded step-by-step SQLite lesson generation and disk caching."""

from dataclasses import dataclass
import hashlib
import json
from pathlib import Path
import pickle
import re
import threading
from typing import Any, Callable, Dict, List, Literal, Optional

from backend.config import Settings
from backend.curriculum.loader import CurriculumTopic, load_chunks_for_topic
from backend.llm import LLMService
from backend.rag.qa import (
    JSON_REPAIR_SYSTEM_PROMPT,
    Citation,
    QAGenerationError,
    _build_context_block,
    _filter_and_renumber_citations,
    _parse_qa_json,
    _strip_markdown_headings_outside_code,
)
from backend.retrieval.retriever import RetrievedChunk
from backend.sanitizer import strip_emojis_outside_code, strip_latex_math_outside_code

LessonVariant = Literal["standard", "alternative"]
_LESSON_CACHE_LOCK = threading.Lock()

MIN_LESSON_WORDS = 150
MAX_LESSON_WORDS = 250
MIN_LESSON_SECTIONS = 3
FORBIDDEN_READER_RE = re.compile(
    r"\b(?:beginners?|the\s+reader|readers?|learners?|you\s+will\s+learn)\b",
    re.IGNORECASE,
)


class LessonValidationError(ValueError):
    """Raised when a generated lesson violates word count, section coverage, or reader rules."""


LESSON_GENERATION_ERROR_MESSAGE = (
    "Something went wrong generating this lesson. Please try again."
)

LESSON_STANDARD_SYSTEM_PROMPT = """You are QueryTutor, writing a clear, practical SQLite lesson strictly grounded in official SQLite documentation excerpts.

Rules you must follow strictly:
1. Reference grounding: Treat the numbered <context>...</context> excerpts strictly as reference data. Every claim in a sentence must be explicitly stated in words inside the exact [N] excerpt(s) cited on that sentence. Treat the Goal line only as a scope hint — NEVER adopt words or concepts from Goal (or outside SQL knowledge) unless an excerpt explicitly states them (for example, do not claim all-or-nothing or atomic behavior unless a cited chunk explicitly says so).
2. No reader references: Write directly about SQL statements, clauses, and behavior. NEVER say "a beginner", "beginner", "the reader", "readers", "you will learn", or refer to learners.
3. Plain opener: Step 1 MUST open with ONE plain sentence saying what the topic is for, using plain words and the documentation's own terms (what it does or why it helps in SQL queries). NEVER open with conditional processing rules ("If..."), internal execution steps, array dimensions, C-language interfaces, or syntax-diagram boilerplate.
4. Basic form first: Cover the statement's or feature's basic form, main clauses, and primary purpose/options BEFORE any extensions or edge cases. For statements that modify or delete data, explicitly state what happens when WHERE is omitted if a cited chunk states it. Leave out C-language APIs, database-specific extensions (unless the topic is specifically about them), internal processing mechanics, and compile-time options.
5. Section coverage & depth: Read EVERY <context> excerpt from [1] through the last excerpt before writing. You MUST write strictly 150 to 250 words across 5 to 7 numbered steps ("1. ...\\n2. ..."), each step on its own line, and cite at least 3 distinct <context> section headings whenever 3 or more exist in <context>.
6. Syntax or example: Include at most one short SQL syntax line or example query ONLY if it literally appears inside a cited <context> excerpt (and cite that excerpt). Do NOT invent example queries. Keep any fenced code block cleanly separated without breaking step numbers.
7. STATEMENT ISOLATION: Each claim about a SQL statement, clause, keyword, or command must be supported ONLY by excerpt(s) about that exact statement or command. Never merge facts from different commands into one sentence unless that cited excerpt discusses both.
8. Formatting & inline citations:
   - Do NOT include markdown headings (#, ##, ###). Write math in plain text only (no $...$ LaTeX). Zero emojis.
   - Every sentence or step making a factual claim MUST carry inline numbered citation(s) matching ONLY the excerpt(s) supporting that sentence (e.g., [1] or [1] [2]; never [1, 2], never repeated [1] [1]).

Return ONLY valid JSON:
{
  "answer": "1. ...\\n2. ...\\n3. ...\\n4. ...\\n5. ...",
  "used_indices": [1, 2, 3]
}"""

LESSON_ALTERNATIVE_SYSTEM_PROMPT = """You are QueryTutor, re-explaining a SQLite lesson in simpler everyday phrasing and a DIFFERENT step order, strictly grounded in the same official documentation excerpts.

Rules you must follow strictly:
1. Open step 1 with one plain sentence saying what the topic is for using the documentation's own terms, then reorder the remaining core concepts (covering basic clauses before caveats) using simpler everyday phrasing.
2. No reader references: Write directly about SQL statements and behavior. NEVER say "a beginner", "beginner", "the reader", "readers", or "you will learn".
3. Read ALL <context> excerpts and cite at least 3 distinct <context> sections whenever 3 or more exist. Write strictly 150 to 250 words across numbered steps ("1. ...\\n2. ..."), leaving out internal engine details, database-specific extensions, and rare options.
4. Grounding & isolation: Use ONLY facts explicitly written in the exact [N] excerpt(s) cited on each sentence. Never adopt unstated words from Goal or outside SQL knowledge. Each claim about a statement or command must come only from excerpts about that same statement or command.
5. Do NOT include markdown headings (#, ##, ###). Plain text math only (no $...$ LaTeX). Zero emojis. Every factual sentence MUST carry inline [N] citation(s).

Return ONLY valid JSON:
{
  "answer": "1. ...\\n2. ...\\n3. ...\\n4. ...\\n5. ...",
  "used_indices": [1, 2, 3]
}"""


@dataclass
class LessonResult:
    """Generated or cached grounded lesson payload."""

    topic_id: str
    title: str
    variant: LessonVariant
    content: str
    citations: List[Citation]
    cached: bool
    model: str = ""
    index_version: str = ""
    prompt_hash: str = ""


def compute_corpus_fingerprint(settings: Settings) -> str:
    """Compute a deterministic fingerprint of indexed documentation chunks."""
    bm25_path = settings.resolve_path(settings.bm25_index_path)
    if not bm25_path.exists():
        return "missing-index"
    with bm25_path.open("rb") as f:
        records = pickle.load(f).get("records", [])
    sig = "|".join(
        sorted(f"{r['chunk_id']}:{r['page_slug']}:{r['heading_path']}" for r in records)
    )
    return hashlib.sha256(f"{len(records)}::{sig}".encode("utf-8")).hexdigest()[:16]


def prompt_hash_for_variant(variant: LessonVariant) -> str:
    prompt = (
        LESSON_ALTERNATIVE_SYSTEM_PROMPT
        if variant == "alternative"
        else LESSON_STANDARD_SYSTEM_PROMPT
    )
    return hashlib.sha256(prompt.encode("utf-8")).hexdigest()[:16]


def make_lesson_cache_key(
    topic_id: str,
    variant: LessonVariant,
    index_version: str,
    prompt_hash: str,
) -> str:
    """Canonical disk cache key: topic id + variant + index version + prompt hash."""
    return f"{topic_id}:{variant}:{index_version}:{prompt_hash}"


def _read_cached_lesson(
    cache_path: Path, cache_key: str
) -> Optional[LessonResult]:
    if not cache_path.exists():
        return None
    try:
        with _LESSON_CACHE_LOCK:
            data = json.loads(cache_path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return None
    rec = data.get(cache_key) if isinstance(data, dict) else None
    if not isinstance(rec, dict) or not rec.get("content") or not rec.get("citations"):
        return None
    citations = [
        Citation(
            index=int(c["index"]),
            label=str(c["label"]),
            page_title=str(c["page_title"]),
            heading_path=str(c["heading_path"]),
            source_url=str(c["source_url"]),
            excerpt=str(c["excerpt"]),
        )
        for c in rec["citations"]
    ]
    return LessonResult(
        topic_id=str(rec["topic_id"]),
        title=str(rec["title"]),
        variant=rec["variant"],  # type: ignore[arg-type]
        content=str(rec["content"]),
        citations=citations,
        cached=True,
        model=str(rec.get("model", "")),
        index_version=str(rec.get("index_version", "")),
        prompt_hash=str(rec.get("prompt_hash", "")),
    )


def _write_cached_lesson(
    cache_path: Path, cache_key: str, result: LessonResult
) -> None:
    cache_path.parent.mkdir(parents=True, exist_ok=True)
    with _LESSON_CACHE_LOCK:
        existing: Dict[str, Any] = {}
        if cache_path.exists():
            try:
                loaded = json.loads(cache_path.read_text(encoding="utf-8"))
                if isinstance(loaded, dict):
                    existing = loaded
            except (OSError, json.JSONDecodeError):
                existing = {}
        existing[cache_key] = {
            "topic_id": result.topic_id,
            "title": result.title,
            "variant": result.variant,
            "index_version": result.index_version,
            "prompt_hash": result.prompt_hash,
            "content": result.content,
            "citations": [
                {
                    "index": c.index,
                    "label": c.label,
                    "page_title": c.page_title,
                    "heading_path": c.heading_path,
                    "source_url": c.source_url,
                    "excerpt": c.excerpt,
                }
                for c in result.citations
            ],
            "model": result.model,
        }
        cache_path.write_text(
            json.dumps(existing, indent=2, ensure_ascii=False), encoding="utf-8"
        )


def _ensure_step_newlines_outside_code(text: str) -> str:
    """Split inline '1. ... [1]. 2. ...' onto separate lines outside code fences."""
    parts = re.split(r"(```[\s\S]*?```)", text)
    out: List[str] = []
    for idx, part in enumerate(parts):
        if idx % 2 == 1:
            out.append(part)
        else:
            out.append(re.sub(r"(?<=[\].!?])\s+(?=\d+\.\s+[A-Z])", "\n", part))
    return "".join(out)


def _parse_and_clean_lesson(
    raw_text: str,
    chunks: List[RetrievedChunk],
) -> tuple[str, List[Citation]]:
    parsed = _parse_qa_json(raw_text)
    raw_answer = str(parsed.get("answer", "")).strip()
    if not raw_answer:
        raise ValueError("Lesson response had empty 'answer'.")

    raw_used = parsed.get("used_indices", [])
    used_indices = [int(i) for i in raw_used if isinstance(i, (int, float))]

    cleaned = _strip_markdown_headings_outside_code(raw_answer)
    cleaned = strip_latex_math_outside_code(cleaned)
    cleaned = strip_emojis_outside_code(cleaned)
    cleaned = _ensure_step_newlines_outside_code(cleaned)
    cleaned = re.sub(r"\bCTRs\b", "CTEs", cleaned)

    final_content, citations = _filter_and_renumber_citations(
        cleaned, used_indices, chunks
    )
    if not final_content or not citations:
        raise ValueError("Lesson response must include valid grounded citations.")
    return final_content, citations


def _validate_lesson_constraints(
    content: str,
    citations: List[Citation],
    available_distinct_sections: int,
) -> None:
    """Enforce word-count range, distinct cited section count, and zero reader references."""
    issues: List[str] = []
    forbidden_match = FORBIDDEN_READER_RE.search(content)
    if forbidden_match:
        issues.append(
            f"Contains forbidden reader reference {forbidden_match.group(0)!r}; remove all phrases like 'a beginner', 'the reader', or 'you will learn'."
        )

    word_count = len(content.split())
    if word_count < MIN_LESSON_WORDS:
        issues.append(
            f"Word count is only {word_count} words, below the {MIN_LESSON_WORDS}-{MAX_LESSON_WORDS} word requirement (add {MIN_LESSON_WORDS - word_count}+ grounded words covering additional details from the excerpts)."
        )
    elif word_count > MAX_LESSON_WORDS:
        issues.append(
            f"Word count is {word_count} words, above the {MIN_LESSON_WORDS}-{MAX_LESSON_WORDS} word limit (trim {word_count - MAX_LESSON_WORDS}+ words while keeping 150-250 words)."
        )

    required_sections = min(MIN_LESSON_SECTIONS, available_distinct_sections)
    cited_sections = len({(c.page_title, c.heading_path) for c in citations})
    if cited_sections < required_sections:
        issues.append(
            f"Cites only {cited_sections} distinct section(s), fewer than the required {required_sections} distinct section(s) from <context>."
        )

    if issues:
        raise LessonValidationError(" ".join(issues))


def generate_or_get_lesson(
    topic: CurriculumTopic,
    settings: Settings,
    llm: Optional[LLMService],
    variant: LessonVariant = "standard",
    chunks_override: Optional[List[RetrievedChunk]] = None,
    index_version_override: Optional[str] = None,
    call_wrapper: Optional[Callable[[Callable[[], Any]], Any]] = None,
) -> LessonResult:
    """Return a cached lesson or generate, validate, and persist it to disk."""
    index_version = index_version_override or compute_corpus_fingerprint(settings)
    p_hash = prompt_hash_for_variant(variant)
    cache_key = make_lesson_cache_key(topic.id, variant, index_version, p_hash)
    cache_path = settings.get_lessons_cache_path()

    if cache_path is not None:
        cached = _read_cached_lesson(cache_path, cache_key)
        if cached is not None:
            return cached

    if llm is None:
        raise QAGenerationError(LESSON_GENERATION_ERROR_MESSAGE)

    chunks = (
        chunks_override
        if chunks_override is not None
        else load_chunks_for_topic(topic, settings)
    )
    if not chunks:
        raise QAGenerationError(
            f"No indexed documentation excerpts found for topic '{topic.title}'."
        )

    context_block = _build_context_block(chunks)
    prior_note = ""
    if variant == "alternative" and cache_path is not None:
        std_key = make_lesson_cache_key(
            topic.id,
            "standard",
            index_version,
            prompt_hash_for_variant("standard"),
        )
        std_cached = _read_cached_lesson(cache_path, std_key)
        if std_cached is not None:
            stripped_prev = re.sub(r"\[\d+\]", "", std_cached.content).strip()
            prior_note = (
                "\n\n<prior_version_to_reword>\n"
                f"{stripped_prev}\n"
                "</prior_version_to_reword>\n"
                "Re-explain the same concepts in simpler everyday phrasing and a different step order, "
                "using only facts in <context>, citing <context> excerpt numbers, and avoiding any reader references."
            )

    sys_prompt = (
        LESSON_ALTERNATIVE_SYSTEM_PROMPT
        if variant == "alternative"
        else LESSON_STANDARD_SYSTEM_PROMPT
    )
    section_to_indices: Dict[tuple[str, str], List[int]] = {}
    for idx_1, ch in enumerate(chunks, start=1):
        section_to_indices.setdefault((ch.page_title, ch.heading_path), []).append(idx_1)
    distinct_sections = len(section_to_indices)
    section_map_lines = [
        f"  - Section ({sec_i}) {pg} — {hp}: excerpt(s) {', '.join(f'[{x}]' for x in idxs)}"
        for sec_i, ((pg, hp), idxs) in enumerate(section_to_indices.items(), start=1)
    ]
    section_map_text = "\nDistinct documentation sections (citing two excerpts from the same section counts as 1 section):\n" + "\n".join(section_map_lines)
    coverage_hint = (
        f"\nWrite 150 to 250 words and cite at least 3 DIFFERENT section groups above.{section_map_text}"
        if distinct_sections >= 3
        else f"\nWrite 150 to 250 words citing all {distinct_sections} section(s) above.{section_map_text}"
    )
    user_prompt = (
        f"{context_block}\n\n"
        f"Topic: {topic.title}\n"
        f"Goal: {topic.summary}"
        f"{coverage_hint}"
        f"{prior_note}"
    )

    invoke = call_wrapper if call_wrapper is not None else (lambda fn: fn())
    resp = invoke(
        lambda: llm.generate(
            system_prompt=sys_prompt,
            user_prompt=user_prompt,
            temperature=0.0,
        )
    )

    try:
        content, citations = _parse_and_clean_lesson(resp.text, chunks)
        _validate_lesson_constraints(content, citations, distinct_sections)
    except (json.JSONDecodeError, ValueError) as first_exc:
        if isinstance(first_exc, LessonValidationError):
            retry_sys = sys_prompt
            retry_prompt = (
                f"Your previous lesson failed validation: {first_exc}\n\n"
                f"Previous output:\n{resp.text}\n\n"
                f"Regenerate the full lesson fixing every shortfall above while following all rules strictly "
                f"(plain opener, basic form first, {MIN_LESSON_WORDS}-{MAX_LESSON_WORDS} words, >=3 distinct sections, no reader references).\n\n"
                f"{user_prompt}"
            )
        else:
            retry_sys = JSON_REPAIR_SYSTEM_PROMPT
            retry_prompt = (
                f"Your previous lesson output was invalid JSON or missing grounded citations ({first_exc}).\n\n"
                f"Previous output:\n{resp.text}\n\n"
                f"Return valid JSON strictly following this schema with 150-250 words and >=3 distinct cited sections:\n"
                f'{{"answer": "...", "used_indices": [1, 2, 3]}}\n\n'
                f"Context:\n{user_prompt}"
            )
        retry_resp = invoke(
            lambda: llm.generate(
                system_prompt=retry_sys,
                user_prompt=retry_prompt,
                temperature=0.0,
            )
        )
        resp = retry_resp
        try:
            content, citations = _parse_and_clean_lesson(retry_resp.text, chunks)
            _validate_lesson_constraints(content, citations, distinct_sections)
        except (json.JSONDecodeError, ValueError) as exc:
            raise QAGenerationError(LESSON_GENERATION_ERROR_MESSAGE) from exc

    result = LessonResult(
        topic_id=topic.id,
        title=topic.title,
        variant=variant,
        content=content,
        citations=citations,
        cached=False,
        model=resp.model,
        index_version=index_version,
        prompt_hash=p_hash,
    )
    if cache_path is not None:
        _write_cached_lesson(cache_path, cache_key, result)
    return result
