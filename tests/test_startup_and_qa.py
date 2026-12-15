"""Tests for startup validation, grounded citations, and not-covered behavior."""

from fastapi.testclient import TestClient
import pytest

from backend.config import Settings, StartupConfigError, validate_startup_config
from backend.llm import MockLLMService
from backend.main import create_app
from backend.rag.qa import (
    GENERATION_ERROR_MESSAGE,
    NOT_COVERED_MESSAGE,
    QAGenerationError,
    answer_question,
)
from backend.retrieval.retriever import RetrievedChunk


def test_refuses_startup_when_mock_or_missing_key() -> None:
    with pytest.raises(StartupConfigError, match="mock"):
        validate_startup_config(
            Settings(LLM_PROVIDER="mock", LLM_API_KEY="abc", LLM_MODEL="m")
        )

    with pytest.raises(StartupConfigError, match="LLM_PROVIDER"):
        validate_startup_config(
            Settings(LLM_PROVIDER="", LLM_API_KEY="", LLM_MODEL="")
        )

    with pytest.raises(StartupConfigError, match="LLM_API_KEY"):
        validate_startup_config(
            Settings(LLM_PROVIDER="openai", LLM_API_KEY="", LLM_MODEL="gpt-4o-mini")
        )


def _sample_chunks() -> list[RetrievedChunk]:
    return [
        RetrievedChunk(
            chunk_id="internal_chunk_1",
            page_slug="lang_createindex",
            page_title="CREATE INDEX",
            heading_path="1. Syntax",
            source_url="https://www.sqlite.org/lang_createindex.html#syntax",
            dialect="sqlite",
            topic_tag="indexes",
            text="The CREATE INDEX command creates a new index on a table.",
            weight=1.0,
            vector_score=0.82,
            bm25_score=5.4,
            final_score=0.03,
        ),
        RetrievedChunk(
            chunk_id="internal_chunk_2",
            page_slug="lang_createindex",
            page_title="CREATE INDEX",
            heading_path="1. Syntax",
            source_url="https://www.sqlite.org/lang_createindex.html#syntax",
            dialect="sqlite",
            topic_tag="indexes",
            text="Unique indexes enforce uniqueness across indexed columns.",
            weight=1.0,
            vector_score=0.79,
            bm25_score=4.1,
            final_score=0.02,
        ),
        RetrievedChunk(
            chunk_id="internal_chunk_3",
            page_slug="queryplanner",
            page_title="Query Planning",
            heading_path="1.1. Binary Search",
            source_url="https://www.sqlite.org/queryplanner.html#searching",
            dialect="sqlite",
            topic_tag="indexes",
            text="An index allows SQLite to locate matching rows with binary search.",
            weight=1.0,
            vector_score=0.76,
            bm25_score=3.8,
            final_score=0.015,
        ),
    ]


def test_deduplicates_citations_and_hides_internal_ids() -> None:
    llm = MockLLMService(
        responder=lambda _s, _u: (
            '{"covered": true, "answer": "Use CREATE INDEX on a table [1] [2] '
            'to enable binary search [3]. \U0001F680", "used_indices": [1, 2, 3]}'
        )
    )
    result = answer_question("What are indexes?", _sample_chunks(), llm)
    assert result.covered is True
    assert "\U0001F680" not in result.answer
    # Chunks 1 and 2 share (CREATE INDEX, 1. Syntax), so they collapse into [1], and chunk 3 becomes [2].
    assert len(result.citations) == 2
    assert result.citations[0].index == 1
    assert result.citations[1].index == 2
    assert "[1]" in result.answer and "[2]" in result.answer and "[3]" not in result.answer
    labels = [c.label for c in result.citations]
    assert len(labels) == len(set(labels))
    assert "internal_chunk" not in result.answer


def test_expands_comma_separated_citation_brackets() -> None:
    llm = MockLLMService(
        responder=lambda _s, _u: (
            '{"covered": true, "answer": "The CREATE INDEX command creates an index to locate rows with binary search [1, 3, 9].", "used_indices": [1, 3]}'
        )
    )
    result = answer_question("What are indexes?", _sample_chunks(), llm)
    assert result.covered is True
    assert "[1] [2]" in result.answer
    assert "[3]" not in result.answer and "[9]" not in result.answer
    assert len(result.citations) == 2


def test_collapses_duplicate_consecutive_citation_markers() -> None:
    llm = MockLLMService(
        responder=lambda _s, _u: (
            '{"covered": true, "answer": "CREATE INDEX creates an index [1] [1] [2] and enables binary search [3] [3].", "used_indices": [1, 2, 3]}'
        )
    )
    result = answer_question("What are indexes?", _sample_chunks(), llm)
    assert result.covered is True
    assert "[1] [1]" not in result.answer
    assert "[2] [2]" not in result.answer
    assert "an index [1] and enables binary search [2]." in result.answer


def test_citation_excerpt_equals_full_chunk_text() -> None:
    """excerpt must equal the full chunk text — no truncation, no ellipsis."""
    long_text = (
        "ROLLBACK reverts all changes to the database since the last committed transaction. "
        "It can be issued with or without a TO clause. "
        "Without TO, it cancels the entire transaction and empties the transaction stack. "
        "With a TO clause, it reverts state to just after the named SAVEPOINT without cancelling the transaction. "
        "This string is deliberately longer than four hundred and twenty characters to prove that the backend "
        "no longer truncates it before sending it to the client."
    )
    assert len(long_text) > 420, "Precondition: test string must exceed old 420-char cap"

    chunk = RetrievedChunk(
        chunk_id="test_long",
        page_slug="lang_transaction",
        page_title="Transaction",
        heading_path="2. Transactions",
        source_url="https://www.sqlite.org/lang_transaction.html#transactions",
        dialect="sqlite",
        topic_tag="transactions",
        text=long_text,
        weight=1.0,
        vector_score=0.90,
        bm25_score=6.0,
        final_score=0.04,
    )
    llm = MockLLMService(
        responder=lambda _s, _u: (
            '{"covered": true, "answer": "ROLLBACK reverts changes [1].", "used_indices": [1]}'
        )
    )
    result = answer_question("How do I roll back?", [chunk], llm)
    assert result.covered is True
    assert len(result.citations) == 1
    cit = result.citations[0]
    # The excerpt must equal the full stripped chunk text — no ellipsis, no truncation.
    assert cit.excerpt == long_text.strip(), (
        f"Expected full chunk text ({len(long_text)} chars), "
        f"got {len(cit.excerpt)} chars ending with: ...{cit.excerpt[-30:]!r}"
    )


def test_not_covered_returns_short_message_and_no_citations() -> None:
    llm = MockLLMService(
        responder=lambda _s, _u: (
            '{"covered": false, "answer": "Not covered.", "used_indices": []}'
        )
    )
    result = answer_question("What is a good pizza topping?", _sample_chunks(), llm)
    assert result.covered is False
    assert result.answer == NOT_COVERED_MESSAGE
    assert result.citations == []


class _FakeRetriever:
    def retrieve(self, query: str, dialect: str = "sqlite", top_k: int = 6, mode: str = "hybrid"):
        return _sample_chunks()

    def list_ingested_pages(self):
        return [
            {
                "page_slug": "lang_createindex",
                "page_title": "CREATE INDEX",
                "topic_tag": "indexes",
                "dialect": "sqlite",
                "chunk_count": 2,
            }
        ]


def test_parse_qa_json_preserves_embedded_sql_code_fence() -> None:
    llm = MockLLMService(
        responder=lambda _s, _u: (
            '```json\n'
            '{\n'
            '  "covered": true,\n'
            '  "answer": "Create an index [1]:\\n```sql\\nCREATE INDEX idx ON t(a);\\n```",\n'
            '  "used_indices": [1]\n'
            '}\n'
            '```'
        )
    )
    res = answer_question("What are indexes?", _sample_chunks(), llm)
    assert res.covered is True
    assert "CREATE INDEX idx ON t(a);" in res.answer
    assert len(res.citations) == 1


def test_parse_failure_retries_once_then_succeeds() -> None:
    calls = {"n": 0}

    def responder(_sys: str, _user: str) -> str:
        calls["n"] += 1
        if calls["n"] == 1:
            return "Here is an unformatted non-JSON answer that fails parsing."
        return '{"covered": true, "answer": "CREATE INDEX creates a new index on a table [1].", "used_indices": [1]}'

    res = answer_question("What are indexes?", _sample_chunks(), MockLLMService(responder=responder))
    assert calls["n"] == 2
    assert res.covered is True
    assert len(res.citations) == 1


def test_parse_failure_after_retry_raises_distinct_error_and_502_not_not_covered() -> None:
    calls = {"n": 0}

    def always_bad(_sys: str, _user: str) -> str:
        calls["n"] += 1
        return "Malformed non-JSON response {broken"

    llm = MockLLMService(responder=always_bad)
    with pytest.raises(QAGenerationError, match="Something went wrong generating the answer"):
        answer_question("What are indexes?", _sample_chunks(), llm)
    assert calls["n"] == 2

    app = create_app(
        settings_override=Settings(LLM_PROVIDER="mock", LLM_API_KEY="test", LLM_MODEL="test"),
        llm_override=MockLLMService(responder=lambda _s, _u: "still not json"),
        retriever_override=_FakeRetriever(),
        skip_startup_validation=True,
    )
    with TestClient(app) as client:
        resp = client.post("/ask", json={"question": "What are indexes?", "dialect": "sqlite"})
        assert resp.status_code == 502
        detail = resp.json()["detail"]
        assert detail == GENERATION_ERROR_MESSAGE
        assert detail != NOT_COVERED_MESSAGE


def test_ask_endpoint_with_test_overrides() -> None:
    llm = MockLLMService(
        responder=lambda _s, _u: (
            '{"covered": true, "answer": "The CREATE INDEX command creates a new index on a table [1].", "used_indices": [1]}'
        )
    )
    app = create_app(
        settings_override=Settings(LLM_PROVIDER="mock", LLM_API_KEY="test", LLM_MODEL="test"),
        llm_override=llm,
        retriever_override=_FakeRetriever(),
        skip_startup_validation=True,
    )
    with TestClient(app) as client:
        resp = client.post("/ask", json={"question": "What are indexes?", "dialect": "sqlite"})
        assert resp.status_code == 200
        data = resp.json()
        assert data["covered"] is True
        assert len(data["citations"]) == 1
        assert "chunk_id" not in data["citations"][0]
