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
    assert rec["rewrite_cache_hit"] is False
    assert rec["history_char_count"] == 0
    for field in (
        "rewrite_ms",
        "rewrite_input_tokens",
        "rewrite_output_tokens",
        "rewrite_thoughts_tokens",
        "retrieval_ms",
        "qa_ms",
        "qa_input_tokens",
        "qa_output_tokens",
        "qa_thoughts_tokens",
        "total_ms",
    ):
        assert isinstance(rec[field], (int, float))
        assert rec[field] >= 0
    assert isinstance(rec["provider_retry_observed"], bool)
    assert "initial_raw_output" not in rec

    # Repeat same request with history -> verify rewrite_cache_hit and history_char_count
    with TestClient(app) as client:
        resp2 = client.post("/ask", json={"question": "how do I sort?", "dialect": "sqlite"})
        assert resp2.status_code == 200
        resp3 = client.post(
            "/ask",
            json={
                "question": "explain that",
                "dialect": "sqlite",
                "history": [{"role": "user", "content": "hi"}, {"role": "assistant", "content": "hello"}],
            },
        )
        assert resp3.status_code == 200

    lines_after = [json.loads(l) for l in trace_path.read_text(encoding="utf-8").splitlines() if l.strip()]
    assert len(lines_after) == 3
    assert lines_after[1]["rewrite_cache_hit"] is True
    assert lines_after[2]["history_char_count"] == len("hi") + len("hello")


def test_debug_trace_records_initial_raw_output_and_thoughts_tokens(tmp_path: Path) -> None:
    from backend.llm import LLMResponse, LLMService

    class _RepairTraceLLM(LLMService):
        def __init__(self) -> None:
            self.json_modes: list[bool] = []
            self.qa_calls = 0

        def generate(
            self,
            system_prompt: str,
            user_prompt: str,
            temperature: float = 0.1,
            json_mode: bool = False,
        ) -> LLMResponse:
            self.json_modes.append(json_mode)
            if "standalone_question" in system_prompt:
                return LLMResponse(
                    text='{"intent":"sql_question","standalone_question":"how do I sort?","alternatives":["ORDER BY"],"reply":null}',
                    input_tokens=10,
                    output_tokens=12,
                    thoughts_tokens=7,
                )
            self.qa_calls += 1
            if self.qa_calls == 1:
                return LLMResponse(
                    text='{"covered": true, "answer": "broken json',
                    input_tokens=20,
                    output_tokens=8,
                    thoughts_tokens=19,
                )
            return LLMResponse(
                text='{"covered": true, "answer": "Use ORDER BY col DESC [1].", "used_indices": [1]}',
                input_tokens=25,
                output_tokens=15,
                thoughts_tokens=5,
            )

    llm = _RepairTraceLLM()
    settings = Settings(
        LLM_PROVIDER="mock",
        DEBUG_TRACE=True,
        TRACES_DIR=str(tmp_path / "traces"),
        QUERY_REWRITE_CACHE_PATH=str(tmp_path / "rw_cache.json"),
    )
    app = create_app(
        settings_override=settings,
        retriever_override=_StubRetriever(),  # type: ignore[arg-type]
        llm_override=llm,
        skip_startup_validation=True,
    )
    with TestClient(app) as client:
        resp = client.post("/ask", json={"question": "how do I sort?", "dialect": "sqlite"})
        assert resp.status_code == 200

    trace_files = list((tmp_path / "traces").glob("*.jsonl"))
    assert len(trace_files) == 1
    rec = json.loads(trace_files[0].read_text(encoding="utf-8").splitlines()[0])
    assert llm.json_modes == [True, True, True]
    assert rec["repair_triggered"] is True
    assert rec["initial_raw_output"] == '{"covered": true, "answer": "broken json'
    assert rec["rewrite_thoughts_tokens"] == 7
    assert rec["qa_thoughts_tokens"] == 24
