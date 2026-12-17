"""Unit tests for query reformulation RRF and MMR diversity retrieval (offline)."""

from pathlib import Path
from typing import Dict, List

from fastapi.testclient import TestClient

from backend.config import Settings
from backend.ingestion.chunker import infer_page_type
from backend.llm import MockLLMService
from backend.main import create_app
from backend.retrieval.query_rewriter import QUERY_REWRITE_SYSTEM_PROMPT, rewrite_query_for_docs
from backend.retrieval.retriever import HybridRetriever, RetrievedChunk


def test_rewrite_query_for_docs_parses_and_dedups() -> None:
    llm = MockLLMService(
        responder=lambda _s, _u: '{"alternatives": ["ORDER BY clause sorting", "order by", "SELECT ORDER BY ASC DESC"]}'
    )
    res = rewrite_query_for_docs("sort rows", llm=llm)
    assert res.llm_calls == 1
    assert res.queries == ["sort rows", "ORDER BY clause sorting", "order by"]
    assert res.latency_seconds >= 0.0
    assert "how do i merge rows" not in QUERY_REWRITE_SYSTEM_PROMPT.lower()
    assert "auto_increment" not in QUERY_REWRITE_SYSTEM_PROMPT.lower()


def test_rewrite_query_handles_bad_json_gracefully() -> None:
    llm = MockLLMService(responder=lambda _s, _u: "not valid json at all")
    res = rewrite_query_for_docs("check constraint", llm=llm)
    assert res.llm_calls == 1
    assert res.queries == ["check constraint"]


def test_mmr_diversity_demotes_near_duplicate_without_section_cap() -> None:
    retriever = HybridRetriever(Settings())
    chunks = [
        RetrievedChunk("c1", "foreignkeys", "FK", "4.3. Actions", "u", "sqlite", "c", "ON DELETE SET DEFAULT example 1", 1.0, final_score=0.95),
        RetrievedChunk("c2", "foreignkeys", "FK", "4.3. Actions", "u", "sqlite", "c", "ON DELETE SET DEFAULT example 2", 1.0, final_score=0.94),
        RetrievedChunk("c3", "foreignkeys", "FK", "4.3. Actions", "u", "sqlite", "c", "ON DELETE CASCADE deletes child rows", 1.0, final_score=0.80),
    ]
    embs: Dict[str, List[float]] = {
        "c1": [1.0, 0.0, 0.0],
        "c2": [0.999, 0.044, 0.0],  # nearly identical to c1
        "c3": [0.2, 0.98, 0.0],     # distinct chunk in same section
    }
    retriever._get_chunk_embeddings = lambda pool: [embs[c.chunk_id] for c in pool]  # type: ignore[method-assign]
    selected = retriever._apply_mmr_diversity(chunks, k=2, lambda_param=0.55)
    assert [c.chunk_id for c in selected] == ["c1", "c3"]
    # Ensure both chunks come from the same section (no section cap)
    assert all(c.heading_path == "4.3. Actions" for c in selected)


def test_query_rewrite_persists_on_disk_and_skips_repeat_call(tmp_path: Path) -> None:
    cache_file = tmp_path / "query_rewrite_cache.json"
    calls = {"n": 0}

    def responder(_sys: str, _user: str) -> str:
        calls["n"] += 1
        return '{"alternatives": ["ORDER BY sorting rows", "SELECT ORDER BY"]}'

    llm = MockLLMService(responder=responder)
    first = rewrite_query_for_docs(
        "how do I sort results", llm=llm, cache_path=cache_file, model_name="test-m"
    )
    assert first.llm_calls == 1
    assert calls["n"] == 1
    assert cache_file.exists()

    second = rewrite_query_for_docs(
        "  How do I   sort results ", llm=llm, cache_path=cache_file, model_name="test-m"
    )
    assert second.llm_calls == 0
    assert calls["n"] == 1
    assert second.queries == first.queries


def test_app_ask_uses_disk_rewrite_cache_on_repeated_question(tmp_path: Path) -> None:
    cache_file = tmp_path / "app_rewrite_cache.json"
    rw_calls = {"n": 0}
    qa_calls = {"n": 0}

    def responder(sys_prompt: str, _user: str) -> str:
        if sys_prompt == QUERY_REWRITE_SYSTEM_PROMPT:
            rw_calls["n"] += 1
            return '{"alternatives": ["DROP TABLE statement", "remove SQLite table"]}'
        qa_calls["n"] += 1
        return '{"covered": true, "answer": "Use DROP TABLE [1].", "used_indices": [1]}'

    class _FakeRetriever:
        def retrieve(self, query: str, dialect: str = "sqlite", top_k: int = 6, mode: str = "hybrid", query_variants=None):
            return [
                RetrievedChunk(
                    chunk_id="c1",
                    page_slug="lang_droptable",
                    page_title="DROP TABLE",
                    heading_path="DROP TABLE",
                    source_url="https://www.sqlite.org/lang_droptable.html",
                    dialect="sqlite",
                    topic_tag="ddl",
                    text="The DROP TABLE statement removes a table.",
                    weight=1.0,
                    vector_score=0.8,
                    bm25_score=5.0,
                )
            ]

    app = create_app(
        settings_override=Settings(
            LLM_PROVIDER="mock",
            LLM_API_KEY="test",
            LLM_MODEL="test-model",
            QUERY_REWRITE_ENABLED=True,
            QUERY_REWRITE_CACHE_PATH=str(cache_file),
        ),
        llm_override=MockLLMService(responder=responder),
        retriever_override=_FakeRetriever(),  # type: ignore[arg-type]
        skip_startup_validation=True,
    )
    with TestClient(app) as client:
        r1 = client.post("/ask", json={"question": "how do I delete a table", "dialect": "sqlite"})
        r2 = client.post("/ask", json={"question": "how do I delete a table", "dialect": "sqlite"})
        assert r1.status_code == 200 and r2.status_code == 200
        assert rw_calls["n"] == 1
        assert qa_calls["n"] == 2
        assert cache_file.exists()


def test_overview_page_type_preference_for_what_is_queries() -> None:
    """Overview chunks match reference preference on 'what is'/'what are' without page-name hardcoding."""
    assert infer_page_type("about", "overview") == "overview"
    assert infer_page_type("whentouse", "overview") == "overview"
    assert infer_page_type("omitted", "overview") == "overview"
    assert infer_page_type("quirks", "overview") == "overview"
    assert infer_page_type("queryplanner", "indexes") == "explanatory"
    assert infer_page_type("lang_select", "select") == "reference"

    retriever = HybridRetriever(Settings())
    overview_chunk = RetrievedChunk(
        chunk_id="ov1",
        page_slug="p_ov",
        page_title="Overview Doc",
        heading_path="Situations Where It Works",
        source_url="https://example.invalid/ov",
        dialect="sqlite",
        topic_tag="overview",
        text="Embedded serverless file format.",
        weight=1.0,
        page_type="overview",
        vector_score=0.70,
        bm25_score=3.0,
    )
    explanatory_chunk = RetrievedChunk(
        chunk_id="ex1",
        page_slug="p_ex",
        page_title="Planner Doc",
        heading_path="Overview",
        source_url="https://example.invalid/ex",
        dialect="sqlite",
        topic_tag="indexes",
        text="Declarative query planning overview.",
        weight=1.0,
        page_type="explanatory",
        vector_score=0.70,
        bm25_score=3.0,
    )
    retriever._bm25 = type("_BM25Stub", (), {"get_scores": staticmethod(lambda _t: [3.0, 3.0])})()  # type: ignore[assignment]
    retriever._bm25_records = [
        {
            "chunk_id": overview_chunk.chunk_id,
            "page_slug": overview_chunk.page_slug,
            "page_title": overview_chunk.page_title,
            "heading_path": overview_chunk.heading_path,
            "source_url": overview_chunk.source_url,
            "dialect": overview_chunk.dialect,
            "topic_tag": overview_chunk.topic_tag,
            "text": overview_chunk.text,
            "weight": overview_chunk.weight,
            "page_type": "overview",
        },
        {
            "chunk_id": explanatory_chunk.chunk_id,
            "page_slug": explanatory_chunk.page_slug,
            "page_title": explanatory_chunk.page_title,
            "heading_path": explanatory_chunk.heading_path,
            "source_url": explanatory_chunk.source_url,
            "dialect": explanatory_chunk.dialect,
            "topic_tag": explanatory_chunk.topic_tag,
            "text": explanatory_chunk.text,
            "weight": explanatory_chunk.weight,
            "page_type": "explanatory",
        },
    ]

    what_is_res = retriever.retrieve("what is embedded storage", dialect="sqlite", mode="bm25", use_query_rewrite=False)
    assert [c.chunk_id for c in what_is_res] == ["ov1", "ex1"]
    assert what_is_res[0].final_score > what_is_res[1].final_score

    # On "how do i", overview does NOT receive the reference-only boost.
    how_to_res = retriever.retrieve("how do i embedded storage", dialect="sqlite", mode="bm25", use_query_rewrite=False)
    assert how_to_res[0].final_score == how_to_res[1].final_score


def test_read_queries_prefer_select_over_dml_while_dml_queries_keep_dml():
    """Read questions demote DML chunks (DELETE/UPDATE), whereas delete/update questions keep them."""
    retriever = HybridRetriever(Settings())
    select_record = {
        "chunk_id": "sel_limit",
        "page_slug": "lang_select",
        "page_title": "SELECT",
        "heading_path": "5. The LIMIT clause",
        "source_url": "https://example.invalid/select",
        "dialect": "sqlite",
        "topic_tag": "select",
        "text": "The LIMIT clause places an upper bound on the number of rows returned by SELECT.",
        "weight": 1.0,
        "page_type": "reference",
    }
    delete_record = {
        "chunk_id": "del_limit",
        "page_slug": "lang_delete",
        "page_title": "DELETE",
        "heading_path": "3. Optional LIMIT and ORDER BY clauses",
        "source_url": "https://example.invalid/delete",
        "dialect": "sqlite",
        "topic_tag": "dml",
        "text": "If SQLite is compiled with support, DELETE may have optional ORDER BY and LIMIT clauses.",
        "weight": 1.0,
        "page_type": "reference",
    }
    update_record = {
        "chunk_id": "upd_limit",
        "page_slug": "lang_update",
        "page_title": "UPDATE",
        "heading_path": "2. Details > 2.3. Optional LIMIT and ORDER BY Clauses",
        "source_url": "https://example.invalid/update",
        "dialect": "sqlite",
        "topic_tag": "dml",
        "text": "If compiled with support, UPDATE may include optional ORDER BY and LIMIT clauses.",
        "weight": 1.0,
        "page_type": "reference",
    }
    retriever._bm25 = type("_BM25Stub", (), {"get_scores": staticmethod(lambda _t: [3.0, 3.0, 3.0])})()  # type: ignore[assignment]
    retriever._bm25_records = [select_record, delete_record, update_record]

    read_res = retriever.retrieve(
        "how do I sort rows in descending order with LIMIT and ORDER BY",
        dialect="sqlite",
        mode="bm25",
        use_query_rewrite=False,
    )
    assert read_res[0].page_slug == "lang_select"
    assert read_res[0].final_score > read_res[1].final_score

    # Delete query must keep DML chunks at full weight (no demotion).
    retriever._bm25 = type("_BM25Stub", (), {"get_scores": staticmethod(lambda _t: [2.0, 3.0, 2.0])})()  # type: ignore[assignment]
    del_res = retriever.retrieve(
        "how do I delete rows with LIMIT",
        dialect="sqlite",
        mode="bm25",
        use_query_rewrite=False,
    )
    assert del_res[0].page_slug == "lang_delete"
    assert del_res[0].final_score > del_res[1].final_score

    # Update query must keep DML chunks at full weight (no demotion).
    retriever._bm25 = type("_BM25Stub", (), {"get_scores": staticmethod(lambda _t: [2.0, 2.0, 3.0])})()  # type: ignore[assignment]
    upd_res = retriever.retrieve(
        "how do I update rows with ORDER BY",
        dialect="sqlite",
        mode="bm25",
        use_query_rewrite=False,
    )
    assert upd_res[0].page_slug == "lang_update"
    assert upd_res[0].final_score > upd_res[1].final_score


def test_dml_overview_chunk_not_demoted_for_remove_row_query():
    """DML overview chunks (without LIMIT/ORDER BY in heading) keep full weight even without explicit DML tokens."""
    retriever = HybridRetriever(Settings())
    delete_overview = {
        "chunk_id": "del_overview",
        "page_slug": "lang_delete",
        "page_title": "DELETE",
        "heading_path": "1. Overview",
        "source_url": "https://example.invalid/delete",
        "dialect": "sqlite",
        "topic_tag": "dml",
        "text": "The DELETE command removes records from the table identified by qualified-table-name.",
        "weight": 1.0,
        "page_type": "reference",
    }
    delete_limit = {
        "chunk_id": "del_limit",
        "page_slug": "lang_delete",
        "page_title": "DELETE",
        "heading_path": "3. Optional LIMIT and ORDER BY clauses",
        "source_url": "https://example.invalid/delete",
        "dialect": "sqlite",
        "topic_tag": "dml",
        "text": "Optional ORDER BY and LIMIT clauses for DELETE.",
        "weight": 1.0,
        "page_type": "reference",
    }
    ddl_drop = {
        "chunk_id": "ddl_drop",
        "page_slug": "lang_altertable",
        "page_title": "ALTER TABLE",
        "heading_path": "5. ALTER TABLE DROP COLUMN",
        "source_url": "https://example.invalid/alter",
        "dialect": "sqlite",
        "topic_tag": "ddl",
        "text": "ALTER TABLE DROP COLUMN is used to remove a column from an existing table.",
        "weight": 1.0,
        "page_type": "reference",
    }
    retriever._bm25 = type("_BM25Stub", (), {"get_scores": staticmethod(lambda _t: [3.0, 3.0, 3.0])})()  # type: ignore[assignment]
    retriever._bm25_records = [delete_overview, delete_limit, ddl_drop]

    res = retriever.retrieve(
        "how do I remove a row from a table",
        dialect="sqlite",
        mode="bm25",
        use_heading_boost=False,
        use_query_rewrite=False,
    )
    scores_by_id = {c.chunk_id: c.final_score for c in res}
    assert scores_by_id["del_overview"] == scores_by_id["ddl_drop"]
    assert scores_by_id["del_limit"] < scores_by_id["del_overview"]
