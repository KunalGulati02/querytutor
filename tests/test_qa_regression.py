"""Regression tests for expected-answer, expected-refuse, and live-LLM QA cases."""

import time
import pytest

from backend.config import get_settings
from backend.llm import LLMProviderError, MockLLMService, create_llm_service
from backend.rag.qa import NOT_COVERED_MESSAGE, QA_SYSTEM_PROMPT, answer_question
from backend.retrieval.retriever import HybridRetriever, RetrievedChunk, tokenize_for_bm25

SHOULD_ANSWER_QUESTIONS = [
    "how do I sort results",
    "how do I limit the number of rows",
    "how do I delete a table",
    "how do I drop an index",
    "what is a primary key",
    "difference between WHERE and HAVING",
    "what does HAVING do",
    "how do I remove duplicate rows",
    "how can I make my query faster",
    "what is the difference between INNER JOIN and LEFT JOIN",
    "what are indexes",
]

SHOULD_REFUSE_QUESTIONS = [
    "how do I set up Postgres replication",
    "what is a good pizza topping",
    "how do I write a stored procedure in sqlite",
    "how do I connect to SQLite from Python",
    "how do I install SQLite on Windows",
]


def _indexes_present() -> bool:
    settings = get_settings()
    return (
        settings.resolve_path(settings.chroma_persist_dir).exists()
        and settings.resolve_path(settings.bm25_index_path).exists()
    )


def _has_live_llm_key() -> bool:
    settings = get_settings()
    provider = settings.llm_provider.strip().lower()
    return bool(provider and provider != "mock" and settings.llm_api_key.strip() and settings.llm_model.strip())


def test_bm25_tokenizer_strips_filler_but_keeps_sql_keywords() -> None:
    tokens = tokenize_for_bm25("difference between WHERE and HAVING")
    assert "difference" not in tokens
    assert "between" in tokens
    assert "where" in tokens
    assert "and" in tokens
    assert "having" in tokens


def test_qa_prompt_instructs_multi_chunk_synthesis_and_plain_math() -> None:
    prompt_lower = QA_SYSTEM_PROMPT.lower()
    assert "synthesize" in prompt_lower or "combine" in prompt_lower
    assert "comparison" in prompt_lower
    assert "never use latex" in prompt_lower
    assert "at most 120 words" in prompt_lower
    assert "do not use markdown headings" in prompt_lower


def test_answer_strips_markdown_headings_without_api_key() -> None:
    chunks = [
        RetrievedChunk(
            chunk_id="c1",
            page_slug="lang_droptable",
            page_title="DROP TABLE",
            heading_path="1. Overview",
            source_url="https://www.sqlite.org/lang_droptable.html",
            dialect="sqlite",
            topic_tag="ddl",
            text="DROP TABLE removes a table added with CREATE TABLE.",
            weight=1.0,
            page_type="reference",
            vector_score=0.80,
            bm25_score=5.0,
            final_score=0.03,
        )
    ]
    llm = MockLLMService(
        responder=lambda _s, _u: (
            '{"covered": true, "answer": "### Basic Usage\\nUse `DROP TABLE` to remove a table [1].", "used_indices": [1]}'
        )
    )
    res = answer_question("how do I delete a table", chunks, llm)
    assert res.covered is True
    assert "###" not in res.answer
    assert len(res.answer.split()) <= 120


@pytest.mark.skipif(not _indexes_present(), reason="Local Chroma/BM25 indexes not built")
@pytest.mark.parametrize("question", SHOULD_ANSWER_QUESTIONS)
def test_should_answer_questions_retrieve_sufficient_context(question: str) -> None:
    """Verify real hybrid retrieval surfaces relevant chunks above floor for all expected-answer queries."""
    settings = get_settings()
    retriever = HybridRetriever(settings)
    chunks = retriever.retrieve(question, dialect="sqlite", top_k=settings.retrieval_top_k, mode="hybrid")
    assert len(chunks) > 0
    assert max(c.vector_score for c in chunks) >= 0.28 or max(c.bm25_score for c in chunks) > 0.0

    combined_text = "\n".join(c.text for c in chunks).lower()
    if question == "how do I sort results":
        assert any(c.page_slug == "lang_select" and "order by" in c.heading_path.lower() for c in chunks)
    elif question == "how do I limit the number of rows":
        assert "limit" in combined_text
    elif question == "how do I delete a table":
        assert "drop table" in combined_text
    elif question == "how do I drop an index":
        assert "drop index" in combined_text
    elif question == "what is a primary key":
        assert "primary key" in combined_text
    elif question == "difference between WHERE and HAVING":
        assert "where" in combined_text and "having" in combined_text
    elif question == "what does HAVING do":
        assert "having" in combined_text
    elif question == "how do I remove duplicate rows":
        assert "distinct" in combined_text
    elif question == "what is the difference between INNER JOIN and LEFT JOIN":
        assert "inner join" in combined_text and "left join" in combined_text


@pytest.mark.parametrize("question", SHOULD_ANSWER_QUESTIONS)
def test_should_answer_pipeline_returns_covered_with_citations(question: str) -> None:
    """Verify answer_question returns covered=True and citations without an API key."""
    chunks = [
        RetrievedChunk(
            chunk_id="c1",
            page_slug="lang_select",
            page_title="SELECT",
            heading_path="2.3. WHERE clause filtering.",
            source_url="https://www.sqlite.org/lang_select.html#whereclause",
            dialect="sqlite",
            topic_tag="select",
            text="WHERE filters input rows before grouping.",
            weight=1.0,
            page_type="reference",
            vector_score=0.70,
            bm25_score=5.0,
            final_score=0.03,
        ),
        RetrievedChunk(
            chunk_id="c2",
            page_slug="lang_select",
            page_title="SELECT",
            heading_path="2.4. Generation of the set of result rows",
            source_url="https://www.sqlite.org/lang_select.html#resultset",
            dialect="sqlite",
            topic_tag="select",
            text="HAVING is evaluated once for each group of rows and discards false groups.",
            weight=1.0,
            page_type="reference",
            vector_score=0.68,
            bm25_score=4.5,
            final_score=0.028,
        ),
    ]
    llm = MockLLMService(
        responder=lambda _s, _u: (
            '{"covered": true, "answer": "Grounded synthesis [1] [2].", "used_indices": [1, 2]}'
        )
    )
    res = answer_question(question, chunks, llm)
    assert res.covered is True
    assert len(res.citations) == 2


def test_filter_citations_deduplicates_non_adjacent_repeats_in_run() -> None:
    """Collapse '[1] [2] [1]' -> '[1] [2]' after same-section chunks renumber to the same index."""
    chunks = [
        RetrievedChunk("c1", "queryplanner", "Query Planning", "1.3. Lookup By Index", "u1", "sqlite", "indexes", "a", 1.0, vector_score=0.70, bm25_score=5.0),
        RetrievedChunk("c2", "queryplanner", "Query Planning", "1.7. Covering Indexes", "u2", "sqlite", "indexes", "b", 1.0, vector_score=0.68, bm25_score=4.5),
        RetrievedChunk("c3", "queryplanner", "Query Planning", "1.3. Lookup By Index", "u1", "sqlite", "indexes", "c", 1.0, vector_score=0.65, bm25_score=4.0),
    ]
    llm = MockLLMService(
        responder=lambda _s, _u: '{"covered": true, "answer": "Indexes use B-trees [1] [2] [3].", "used_indices": [1, 2, 3]}'
    )
    res = answer_question("what are indexes", chunks, llm)
    assert res.covered is True
    assert res.answer == "Indexes use B-trees [1] [2]."
    assert [c.index for c in res.citations] == [1, 2]


@pytest.mark.parametrize("question", SHOULD_REFUSE_QUESTIONS + ["what is ILIKE"])
def test_should_refuse_questions_return_not_covered(question: str) -> None:
    """Verify answer_question refuses out-of-scope questions with NOT_COVERED_MESSAGE and no citations."""
    chunks = [
        RetrievedChunk(
            chunk_id="c1",
            page_slug="lang_select",
            page_title="SELECT",
            heading_path="1. Overview",
            source_url="https://www.sqlite.org/lang_select.html",
            dialect="sqlite",
            topic_tag="select",
            text="The SELECT statement is used to query the database.",
            weight=1.0,
            page_type="reference",
            vector_score=0.35,
            bm25_score=0.5,
            final_score=0.01,
        )
    ]
    llm = MockLLMService(
        responder=lambda _s, _u: (
            '{"covered": false, "answer": "Not covered.", "used_indices": []}'
        )
    )
    res = answer_question(question, chunks, llm)
    assert res.covered is False
    assert res.answer == NOT_COVERED_MESSAGE
    assert res.citations == []


def _answer_with_rate_limit_retry(question: str):
    settings = get_settings()
    retriever = HybridRetriever(settings)
    llm = create_llm_service(settings)
    chunks = retriever.retrieve(question, dialect="sqlite", top_k=settings.retrieval_top_k, mode="hybrid")
    for attempt in range(3):
        try:
            time.sleep(4.2)  # Respect 15 RPM free-tier limit across parametrized live tests.
            return answer_question(question, chunks, llm)
        except LLMProviderError as exc:
            msg = str(exc)
            if ("429" in msg or "503" in msg) and attempt < 2:
                time.sleep(50.0 if "429" in msg else 20.0 * (attempt + 1))
                continue
            raise


@pytest.mark.live_llm
@pytest.mark.skipif(
    not (_indexes_present() and _has_live_llm_key()),
    reason="Requires built indexes and live LLM_API_KEY configured in .env",
)
@pytest.mark.parametrize("question", SHOULD_ANSWER_QUESTIONS)
def test_live_llm_should_answer(question: str) -> None:
    """End-to-end live LLM test: expected-answer questions must be covered, cited, no dollar math, and concise."""
    res = _answer_with_rate_limit_retry(question)
    assert res.covered is True, f"Expected covered=True for {question!r}, got {res.answer!r}"
    assert len(res.citations) >= 1
    assert "$" not in res.answer
    word_count = len(res.answer.split())
    assert word_count <= 150, f"Answer too long ({word_count} words) for {question!r}: {res.answer!r}"


@pytest.mark.live_llm
@pytest.mark.skipif(
    not (_indexes_present() and _has_live_llm_key()),
    reason="Requires built indexes and live LLM_API_KEY configured in .env",
)
@pytest.mark.parametrize("question", SHOULD_REFUSE_QUESTIONS)
def test_live_llm_should_refuse(question: str) -> None:
    """End-to-end live LLM test: expected-refuse questions must return covered=False."""
    res = _answer_with_rate_limit_retry(question)
    assert res.covered is False, f"Expected covered=False for {question!r}, got {res.answer!r}"
    assert res.citations == []
