"""Tests validating curriculum structure, mapped index sections, lesson generation & caching."""

import json
from pathlib import Path
import pickle
import re
import time
from fastapi.testclient import TestClient
import pytest

from backend.config import Settings, get_settings
from backend.curriculum.lesson_service import (
    FORBIDDEN_READER_RE,
    LESSON_GENERATION_ERROR_MESSAGE,
    LOWERCASE_SQL_KEYWORDS_RE,
    MAX_LESSON_WORDS,
    MIN_LESSON_SECTIONS,
    MIN_LESSON_WORDS,
    PROCESSING_OPENER_RE,
    _extract_first_sentence,
    _strip_code_and_backticks,
    generate_or_get_lesson,
)
from backend.curriculum.loader import load_curriculum, load_chunks_for_topic
from backend.llm import LLMProviderError, MockLLMService, create_llm_service
from backend.main import create_app
from backend.rag.qa import NOT_COVERED_MESSAGE, QAGenerationError

EXPECTED_ORDER = [
    "select",
    "where",
    "order-limit",
    "aggregates",
    "group-by-having",
    "joins",
    "subqueries",
    "dml",
    "indexes",
    "transactions",
]


def test_curriculum_order_and_valid_prerequisites() -> None:
    topics = load_curriculum()
    assert [t.id for t in topics] == EXPECTED_ORDER
    assert [t.order for t in topics] == list(range(1, 11))
    assert topics[6].title == "Subqueries and CTEs"

    order_by_id = {t.id: t.order for t in topics}
    for topic in topics:
        assert topic.sections, f"Topic {topic.id} must map at least one section"
        for prereq in topic.prerequisites:
            assert prereq in order_by_id, f"Unknown prerequisite '{prereq}' in {topic.id}"
            assert order_by_id[prereq] < topic.order, (
                f"Prerequisite '{prereq}' must precede '{topic.id}'"
            )


def test_every_mapped_curriculum_section_exists_in_current_index() -> None:
    settings = get_settings()
    bm25_path = settings.resolve_path(settings.bm25_index_path)
    if not bm25_path.exists():
        pytest.fail(f"Persisted index missing at {bm25_path}; cannot validate curriculum sections.")

    with bm25_path.open("rb") as f:
        records = pickle.load(f).get("records", [])

    indexed_sections = {(r["page_slug"], r["page_title"], r["heading_path"]) for r in records}
    topics = load_curriculum()

    for topic in topics:
        for sec in topic.sections:
            key = (sec.page_slug, sec.page_title, sec.heading_path)
            assert key in indexed_sections, (
                f"Curriculum topic '{topic.id}' references missing section {key}"
            )
        assert len(topic.sections) >= 3, (
            f"Curriculum topic '{topic.id}' should map at least 3 documentation sections"
        )
        chunks = load_chunks_for_topic(topic, settings)
        assert len(chunks) > 0, f"Topic '{topic.id}' resolved 0 chunks"
        represented = {(c.page_slug, c.heading_path) for c in chunks}
        for sec in topic.sections:
            assert (sec.page_slug, sec.heading_path) in represented, (
                f"Section '{sec.heading_path}' of topic '{topic.id}' omitted from loaded chunks"
            )


def _make_valid_mock_lesson_json() -> str:
    # ~165 words spanning 3 distinct section indices with intentional LaTeX & [1] [1] for cleanup checks.
    step1 = (
        "1. The SELECT statement queries the database and returns zero or more rows of structured tabular data "
        "without altering any stored records, providing the primary mechanism for reading persistent tables or views in SQLite "
        "with deterministic column lists and consistent transactional visibility across every single statement execution "
        "$N \\\\log N$ [1] [1]."
    )
    step2 = (
        "2. Input rows come from one or more tables listed after the FROM keyword, where expressions determine the columns returned "
        "in the result set, including wildcard column selection or computed expressions evaluated across each matched row before final output "
        "formatting or alias resolution takes effect in the query [2]."
    )
    step3 = (
        "3. A WHERE clause evaluates a boolean condition against each candidate input row so only rows evaluating to true continue, "
        "while SELECT DISTINCT compares result rows using IS DISTINCT FROM semantics to remove duplicate rows cleanly before returning results to callers "
        "and downstream statements across both simple and compound queries in standard SQLite usage without altering underlying table state [3]."
    )
    body = f"### Intro\\n{step1}\\n{step2}\\n{step3}"
    return json.dumps({"answer": body, "used_indices": [1, 2, 3]})


def test_lesson_generation_caches_by_topic_index_and_prompt_and_cleans_output(tmp_path: Path) -> None:
    settings = get_settings()
    cache_file = tmp_path / "lessons_cache.json"
    test_settings = Settings(
        LLM_PROVIDER="mock",
        LLM_API_KEY="test",
        LLM_MODEL="test-model",
        LESSONS_CACHE_PATH=str(cache_file),
        BM25_INDEX_PATH=str(settings.resolve_path(settings.bm25_index_path)),
    )
    topics = load_curriculum()
    select_topic = topics[0]
    calls = {"n": 0}

    def responder(_sys: str, _user: str) -> str:
        calls["n"] += 1
        return _make_valid_mock_lesson_json()

    llm = MockLLMService(responder=responder)
    first = generate_or_get_lesson(select_topic, test_settings, llm, variant="standard")
    assert first.cached is False
    assert calls["n"] == 1
    assert "###" not in first.content
    assert "$" not in first.content
    assert "[1] [1]" not in first.content
    assert MIN_LESSON_WORDS <= len(first.content.split()) <= MAX_LESSON_WORDS
    assert len({(c.page_title, c.heading_path) for c in first.citations}) >= MIN_LESSON_SECTIONS

    # Repeated call uses disk cache with zero LLM calls.
    second = generate_or_get_lesson(select_topic, test_settings, llm, variant="standard")
    assert second.cached is True
    assert calls["n"] == 1

    # Different variant ("alternative") misses standard cache and generates once.
    alt = generate_or_get_lesson(select_topic, test_settings, llm, variant="alternative")
    assert alt.cached is False
    assert calls["n"] == 2

    # Different index version misses cache and regenerates.
    rebuilt = generate_or_get_lesson(
        select_topic, test_settings, llm, variant="standard", index_version_override="new-idx-v2"
    )
    assert rebuilt.cached is False
    assert calls["n"] == 3


def test_curriculum_and_lesson_endpoints_return_error_never_not_covered(tmp_path: Path) -> None:
    settings = get_settings()
    app = create_app(
        settings_override=Settings(
            LLM_PROVIDER="mock",
            LLM_API_KEY="test",
            LLM_MODEL="test",
            LESSONS_CACHE_PATH=str(tmp_path / "api_lessons.json"),
            BM25_INDEX_PATH=str(settings.resolve_path(settings.bm25_index_path)),
        ),
        llm_override=MockLLMService(responder=lambda _s, _u: "not valid json"),
        skip_startup_validation=True,
    )
    with TestClient(app) as client:
        cur_resp = client.get("/curriculum")
        assert cur_resp.status_code == 200
        assert len(cur_resp.json()) == 10

        missing_resp = client.post("/lessons/unknown-topic", json={"variant": "standard", "dialect": "sqlite"})
        assert missing_resp.status_code == 404

        err_resp = client.post("/lessons/select", json={"variant": "standard", "dialect": "sqlite"})
        assert err_resp.status_code == 502
        detail = err_resp.json()["detail"]
        assert detail == LESSON_GENERATION_ERROR_MESSAGE
        assert detail != NOT_COVERED_MESSAGE


def test_lesson_validation_retries_once_with_shortfall_and_fails_cleanly(tmp_path: Path) -> None:
    settings = get_settings()
    topics = load_curriculum()
    select_topic = topics[0]

    # Case 1: Initial attempt fails word count, section count, and reader wording -> retry includes shortfall and succeeds.
    cache_ok = tmp_path / "retry_ok.json"
    prompts_seen: list[str] = []

    def retry_then_pass(_sys: str, user: str) -> str:
        prompts_seen.append(user)
        if len(prompts_seen) == 1:
            return json.dumps(
                {
                    "answer": "1. Generating results involves FROM clause processing [1].\n2. A beginner uses group by and null values [2].",
                    "used_indices": [1, 2],
                }
            )
        return _make_valid_mock_lesson_json()

    ok_settings = Settings(
        LLM_PROVIDER="mock",
        LLM_API_KEY="test",
        LLM_MODEL="test-model",
        LESSONS_CACHE_PATH=str(cache_ok),
        BM25_INDEX_PATH=str(settings.resolve_path(settings.bm25_index_path)),
    )
    res = generate_or_get_lesson(select_topic, ok_settings, MockLLMService(responder=retry_then_pass))
    assert len(prompts_seen) == 2
    assert "below the 150-250 word requirement" in prompts_seen[1]
    assert "fewer than the required 3 distinct section(s)" in prompts_seen[1]
    assert "forbidden reader reference" in prompts_seen[1]
    assert "internal processing stage/rule" in prompts_seen[1]
    assert "must be UPPERCASE in prose" in prompts_seen[1]
    assert res.cached is False

    # Case 2: Retry still violates constraints -> raises QAGenerationError and never caches.
    cache_fail = tmp_path / "retry_fail.json"
    fail_settings = Settings(
        LLM_PROVIDER="mock",
        LLM_API_KEY="test",
        LLM_MODEL="test-model",
        LESSONS_CACHE_PATH=str(cache_fail),
        BM25_INDEX_PATH=str(settings.resolve_path(settings.bm25_index_path)),
    )
    always_short = MockLLMService(
        responder=lambda _s, _u: json.dumps(
            {"answer": "1. Too short for a lesson [1].", "used_indices": [1]}
        )
    )
    with pytest.raises(QAGenerationError, match="Something went wrong"):
        generate_or_get_lesson(select_topic, fail_settings, always_short)
    assert not cache_fail.exists()


def test_cached_lessons_have_no_beginner_and_meet_depth_and_sections() -> None:
    """Fail if any persisted cached lesson mentions 'beginner' or fails depth/section checks."""
    settings = get_settings()
    cache_path = settings.get_lessons_cache_path()
    if cache_path is None or not cache_path.exists():
        pytest.skip("No persisted lessons cache on disk")

    raw = json.loads(cache_path.read_text(encoding="utf-8"))
    entries = [v for v in raw.values() if isinstance(v, dict)]
    assert entries, "Lessons cache file exists but contains no lesson entries"
    for rec in entries:
        tid = rec.get("topic_id", "<unknown>")
        content = str(rec.get("content", ""))
        assert not re.search(r"\bbeginner\b", content, re.IGNORECASE), (
            f"Cached lesson '{tid}' contains forbidden word 'beginner'"
        )
        assert not FORBIDDEN_READER_RE.search(content), (
            f"Cached lesson '{tid}' contains forbidden reader reference"
        )
        opener = _extract_first_sentence(content)
        assert not PROCESSING_OPENER_RE.search(opener), (
            f"Cached lesson '{tid}' Step 1 opener mentions processing stages/rules: {opener!r}"
        )
        prose = _strip_code_and_backticks(content)
        kw_match = LOWERCASE_SQL_KEYWORDS_RE.search(prose)
        assert not kw_match, (
            f"Cached lesson '{tid}' has lowercase SQL keyword {kw_match.group(0)!r} in prose"
        )
        wc = len(content.split())
        assert MIN_LESSON_WORDS <= wc <= MAX_LESSON_WORDS, (
            f"Cached lesson '{tid}' word count {wc} outside {MIN_LESSON_WORDS}-{MAX_LESSON_WORDS}"
        )
        distinct_secs = {
            (c.get("page_title", ""), c.get("heading_path", ""))
            for c in rec.get("citations", [])
        }
        assert len(distinct_secs) >= MIN_LESSON_SECTIONS, (
            f"Cached lesson '{tid}' cites only {len(distinct_secs)} distinct sections"
        )


@pytest.mark.live_llm
def test_live_all_curriculum_topics_load_grounded_lessons() -> None:
    settings = get_settings()
    provider = settings.llm_provider.strip().lower()
    if not provider or provider == "mock" or not settings.llm_api_key.strip():
        pytest.skip("Live LLM provider not configured")

    topics = load_curriculum()
    llm = create_llm_service(settings)
    for topic in topics:
        res = None
        for attempt in range(2):
            try:
                res = generate_or_get_lesson(topic, settings, llm, variant="standard")
                break
            except LLMProviderError as exc:
                if "429" in str(exc) and attempt == 0:
                    time.sleep(50.0)
                    continue
                raise
        assert res is not None and res.content
        if not res.cached:
            time.sleep(4.2)
        assert not FORBIDDEN_READER_RE.search(res.content)
        assert not PROCESSING_OPENER_RE.search(_extract_first_sentence(res.content))
        assert not LOWERCASE_SQL_KEYWORDS_RE.search(_strip_code_and_backticks(res.content))
        assert MIN_LESSON_WORDS <= len(res.content.split()) <= MAX_LESSON_WORDS
        assert len({(c.page_title, c.heading_path) for c in res.citations}) >= MIN_LESSON_SECTIONS
        assert "not covered" not in res.content.lower()

