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


def test_qa_prompt_treats_user_names_as_examples_without_test_specific_rules() -> None:
    prompt_lower = QA_SYSTEM_PROMPT.lower()
    assert "user's own examples" in prompt_lower
    assert "sql operations needed" in prompt_lower
    for forbidden in ("students", "gpa", "graph-traversal", "ctrs", "compound select"):
        assert forbidden not in prompt_lower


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


def test_unsupported_feature_answered_only_when_chunk_states_it() -> None:
    """An omitted-feature excerpt allows stating what is unsupported; unmentioned features stay refused."""
    omitted_chunk = RetrievedChunk(
        chunk_id="om1",
        page_slug="omitted",
        page_title="SQL Features That SQLite Does Not Implement",
        heading_path="SQL Features That SQLite Does Not Implement",
        source_url="https://www.sqlite.org/omitted.html",
        dialect="sqlite",
        topic_tag="overview",
        text="GRANT and REVOKE commands commonly found on client/server RDBMSes are not implemented.",
        weight=1.0,
        page_type="overview",
        vector_score=0.72,
        bm25_score=5.0,
        final_score=0.03,
    )
    llm_yes = MockLLMService(
        responder=lambda _s, _u: (
            '{"covered": true, "answer": "SQLite does not implement GRANT and REVOKE [1].", "used_indices": [1]}'
        )
    )
    res_supported_lim = answer_question("does SQLite support GRANT and REVOKE", [omitted_chunk], llm_yes)
    assert res_supported_lim.covered is True
    assert len(res_supported_lim.citations) == 1

    llm_no = MockLLMService(
        responder=lambda _s, _u: '{"covered": false, "answer": "Not covered.", "used_indices": []}'
    )
    res_absent = answer_question("does SQLite support stored procedures", [omitted_chunk], llm_no)
    assert res_absent.covered is False
    assert res_absent.answer == NOT_COVERED_MESSAGE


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
            '{"covered": true, "answer": "WHERE filters input rows before grouping [1], while HAVING is evaluated for each group [2].", "used_indices": [1, 2]}'
        )
    )
    res = answer_question(question, chunks, llm)
    assert res.covered is True
    assert len(res.citations) == 2


def test_filter_citations_deduplicates_non_adjacent_repeats_in_run() -> None:
    """Collapse '[1] [2] [1]' -> '[1] [2]' after same-section chunks renumber to the same index."""
    chunks = [
        RetrievedChunk("c1", "queryplanner", "Query Planning", "1.3. Lookup By Index", "u1", "sqlite", "indexes", "Indexes use binary B-trees for fast search.", 1.0, vector_score=0.70, bm25_score=5.0),
        RetrievedChunk("c2", "queryplanner", "Query Planning", "1.7. Covering Indexes", "u2", "sqlite", "indexes", "Covering indexes use binary B-trees without table lookups.", 1.0, vector_score=0.68, bm25_score=4.5),
        RetrievedChunk("c3", "queryplanner", "Query Planning", "1.3. Lookup By Index", "u1", "sqlite", "indexes", "Indexes use binary B-trees for lookup.", 1.0, vector_score=0.65, bm25_score=4.0),
    ]
    llm = MockLLMService(
        responder=lambda _s, _u: '{"covered": true, "answer": "Indexes use B-trees [1] [2] [3].", "used_indices": [1, 2, 3]}'
    )
    res = answer_question("what are indexes", chunks, llm)
    assert res.covered is True
    assert res.answer == "Indexes use B-trees [1] [2]."
    assert [c.index for c in res.citations] == [1, 2]


def test_citation_support_prunes_unsupported_citations_and_sentences() -> None:
    """Drop unsupported citations from a >2 run, renumber used citations, and drop unsupported sentences."""
    from backend.rag.qa import Citation, verify_and_prune_citation_support

    cits = [
        Citation(1, "SELECT — 1. Overview", "SELECT", "1. Overview", "u1", "The SELECT statement queries the database and returns zero or more rows."),
        Citation(2, "Appropriate Uses For SQLite — 1. Situations", "Appropriate Uses For SQLite", "1. Situations", "u2", "SQLite works well for embedded devices and application file formats."),
        Citation(3, "Query Planning — Overview", "Query Planning", "Overview", "u3", "The best feature of SQL is that it is a declarative language, not a procedural language. You tell the system what you want to compute, not how to compute it."),
        Citation(4, "SQL Language Expressions — 14. Boolean Expressions", "SQL Language Expressions", "14. Boolean Expressions", "u4", "The SQL language features several contexts where an expression is evaluated and converted to a boolean value: WHERE, HAVING, and ON clauses."),
    ]
    answer = (
        "SQL is a declarative language where you tell the system what you want to compute rather than how to compute it [1] [2] [3].\n\n"
        "- SQL features contexts where expressions are evaluated and converted to boolean values, such as WHERE, HAVING, and ON clauses [4].\n"
        "- Unrelated invented claim about stored triggers [2]."
    )
    pruned_text, pruned_cits = verify_and_prune_citation_support(answer, cits)
    assert [c.label for c in pruned_cits] == [
        "Query Planning — Overview",
        "SQL Language Expressions — 14. Boolean Expressions",
    ]
    assert "[1]." in pruned_text and "[2]." in pruned_text
    assert "[3]" not in pruned_text and "[4]" not in pruned_text
    assert "invented claim" not in pruned_text


def test_citation_support_returns_not_covered_when_nothing_supported_remains() -> None:
    """When all claims fail citation support, answer_question must return NOT_COVERED_MESSAGE."""
    chunks = [
        RetrievedChunk(
            chunk_id="c1",
            page_slug="lang_select",
            page_title="SELECT",
            heading_path="1. Overview",
            source_url="https://www.sqlite.org/lang_select.html",
            dialect="sqlite",
            topic_tag="select",
            text="The SELECT statement queries the database without modifying data.",
            weight=1.0,
            page_type="reference",
            vector_score=0.70,
            bm25_score=5.0,
            final_score=0.03,
        )
    ]
    llm = MockLLMService(
        responder=lambda _s, _u: (
            '{"covered": true, "answer": "PostgreSQL supports streaming replication across replicas [1].", "used_indices": [1]}'
        )
    )
    res = answer_question("What is replication?", chunks, llm)
    assert res.covered is False
    assert res.answer == NOT_COVERED_MESSAGE
    assert res.citations == []


def test_rewrite_cache_key_normalizes_case_whitespace_and_punctuation() -> None:
    from backend.retrieval.query_rewriter import _cache_key

    assert _cache_key("what are indexes", "gemini-3.5-flash-lite", 2) == _cache_key(
        "  What   are indexes?! ", "gemini-3.5-flash-lite", 2
    )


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


def test_citation_runs_sorted_and_deduplicated() -> None:
    from backend.rag.qa import Citation, _filter_and_renumber_citations, verify_and_prune_citation_support
    from backend.retrieval.retriever import RetrievedChunk

    chunks = [
        RetrievedChunk(
            chunk_id="c1",
            page_slug="lang_select",
            page_title="SELECT",
            heading_path="1. Overview",
            source_url="https://www.sqlite.org/lang_select.html",
            dialect="sqlite",
            topic_tag="select",
            text="The SELECT statement queries rows from tables in SQLite.",
            weight=1.0,
            vector_score=0.9,
            bm25_score=5.0,
        ),
        RetrievedChunk(
            chunk_id="c2",
            page_slug="lang_select",
            page_title="SELECT",
            heading_path="2. JOIN",
            source_url="https://www.sqlite.org/lang_select.html#join",
            dialect="sqlite",
            topic_tag="select",
            text="JOIN combines columns from multiple tables using ON or USING.",
            weight=1.0,
            vector_score=0.85,
            bm25_score=4.5,
        ),
    ]
    ans, cits = _filter_and_renumber_citations(
        "SELECT queries rows [1]. JOIN combines columns from multiple tables [2] [1] [2].",
        [1, 2],
        chunks,
    )
    assert "[1] [2]." in ans
    assert "[2] [1]" not in ans
    assert len(cits) == 2

    pruned, pruned_cits = verify_and_prune_citation_support(
        "SELECT queries rows from tables [1]. JOIN combines columns from tables [2] [1] [2].",
        [
            Citation(
                index=1,
                label="SELECT — 1. Overview",
                page_title="SELECT",
                heading_path="1. Overview",
                source_url="https://www.sqlite.org/lang_select.html",
                excerpt="The SELECT statement queries rows from tables and columns in SQLite.",
            ),
            Citation(
                index=2,
                label="SELECT — 2. JOIN",
                page_title="SELECT",
                heading_path="2. JOIN",
                source_url="https://www.sqlite.org/lang_select.html#join",
                excerpt="JOIN combines columns from tables using ON or USING.",
            ),
        ],
    )
    assert "[1] [2]." in pruned
    assert "[2] [1]" not in pruned
    assert len(pruned_cits) == 2
