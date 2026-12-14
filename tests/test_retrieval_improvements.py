"""Unit tests for query reformulation RRF and MMR diversity retrieval (offline)."""

from pathlib import Path
from typing import Dict, List

from fastapi.testclient import TestClient

from backend.config import Settings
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
