"""Unit tests for DEBUG_TRACE /ask request tracing."""

from datetime import datetime
import json
from pathlib import Path

from fastapi.testclient import TestClient

from backend.config import Settings
from backend.llm import MockLLMService
from backend.main import create_app
from backend.retrieval.query_rewriter import QUERY_REWRITE_SYSTEM_PROMPT
from backend.retrieval.retriever import RetrievedChunk


def _sample_chunks():
    return [
        RetrievedChunk(
            chunk_id="c1",
            page_slug="lang_select",
            page_title="SELECT",
            heading_path="4. The ORDER BY clause",
            source_url="https://www.sqlite.org/lang_select.html#orderby",
            dialect="sqlite",
            topic_tag="order-limit",
            text="The ORDER BY clause sorts rows in ascending or descending order using DESC.",
            weight=1.0,
            vector_score=0.812345,
            bm25_score=6.5,
            final_score=0.041234,
        )
    ]


class _StubRetriever:
    def retrieve(self, query: str, dialect: str = "sqlite", top_k: int = 6, mode: str = "hybrid", query_variants=None):
        return _sample_chunks()


def test_debug_trace_off_by_default_writes_nothing(tmp_path: Path) -> None:
    s = Settings(
        LLM_PROVIDER="mock",
        LLM_API_KEY="secret-should-not-appear",
        LLM_MODEL="test-model",
        TRACES_DIR=str(tmp_path / "traces"),
    )
    assert s.debug_trace is False

    app = create_app(
        settings_override=s,
        llm_override=MockLLMService(
            responder=lambda sys_p, _u: (
                '{"alternatives": ["ORDER BY DESC", "sort rows descending"]}'
                if sys_p == QUERY_REWRITE_SYSTEM_PROMPT
                else '{"covered": true, "answer": "Use ORDER BY col DESC [1].", "used_indices": [1]}'
            )
        ),
        retriever_override=_StubRetriever(),  # type: ignore[arg-type]
        skip_startup_validation=True,
    )
    with TestClient(app) as client:
        resp = client.post("/ask", json={"question": "how do I sort?", "dialect": "sqlite"})
        assert resp.status_code == 200
    assert not (tmp_path / "traces").exists()


def test_debug_trace_writes_full_jsonl_without_secrets(tmp_path: Path) -> None:
    traces_dir = tmp_path / "traces"
    secret = "AIzaTestFakeSecretDoNotLog123456"
    s = Settings(
        LLM_PROVIDER="mock",
        LLM_API_KEY=secret,
        LLM_MODEL="test-model",
        DEBUG_TRACE=True,
        TRACES_DIR=str(traces_dir),
        QUERY_REWRITE_CACHE_PATH=str(tmp_path / "rw.json"),
    )

    def responder(sys_p: str, _u: str) -> str:
        if sys_p == QUERY_REWRITE_SYSTEM_PROMPT:
            return '{"alternatives": ["ORDER BY DESC", "SQLite sort descending"]}'
        return (
            '{"covered": true, "answer": "Use ORDER BY col DESC [1].\\n'
            'Unrelated unsupported claim about quantum databases [1].", "used_indices": [1]}'
        )

    app = create_app(
        settings_override=s,
        llm_override=MockLLMService(responder=responder),
        retriever_override=_StubRetriever(),  # type: ignore[arg-type]
        skip_startup_validation=True,
    )
    with TestClient(app) as client:
        resp = client.post("/ask", json={"question": "how do I sort?", "dialect": "sqlite"})
        assert resp.status_code == 200

    trace_path = traces_dir / f"{datetime.now().strftime('%Y-%m-%d')}.jsonl"
    assert trace_path.exists()
    raw_text = trace_path.read_text(encoding="utf-8")
    assert secret not in raw_text
    lines = [l for l in raw_text.splitlines() if l.strip()]
    assert len(lines) == 1
    rec = json.loads(lines[0])
    assert rec["question"] == "how do I sort?"
    assert rec["rewrite_queries"] == ["how do I sort?", "ORDER BY DESC", "SQLite sort descending"]
    assert rec["retrieved_chunks"][0]["page_slug"] == "lang_select"
    assert rec["retrieved_chunks"][0]["heading_path"] == "4. The ORDER BY clause"
    assert "vector_score" in rec["retrieved_chunks"][0]
    assert "bm25_score" in rec["retrieved_chunks"][0]
    assert "final_score" in rec["retrieved_chunks"][0]
    assert "raw_model_output" in rec
    assert "after_strip_emojis" in rec["steps"]
    assert "after_strip_latex" in rec["steps"]
    assert "after_strip_headings" in rec["steps"]
    assert "after_filter_and_renumber" in rec["steps"]
    assert "after_citation_pruning" in rec["steps"]
    assert "Unrelated unsupported claim" in rec["steps"]["after_filter_and_renumber"]["answer"]
    assert "Unrelated unsupported claim" not in rec["steps"]["after_citation_pruning"]["answer"]
    assert rec["final_response"]["covered"] is True
    assert rec["final_response"]["answer"] == "Use ORDER BY col DESC [1]."
