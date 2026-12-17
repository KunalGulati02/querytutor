"""Tests for conversational /ask support: history resolution, intents, fallback, and shared pipeline."""

from pathlib import Path
from typing import Any, Dict, List

from fastapi.testclient import TestClient

from backend.config import Settings
from backend.llm import MockLLMService
from backend.main import create_app
from backend.rag.pipeline import run_ask_pipeline
from backend.rag.qa import NOT_COVERED_MESSAGE, QA_SYSTEM_PROMPT
from backend.retrieval.query_rewriter import QUERY_REWRITE_SYSTEM_PROMPT, rewrite_query_for_docs
from backend.retrieval.retriever import RetrievedChunk


def _join_chunk() -> RetrievedChunk:
    return RetrievedChunk(
        chunk_id="c_join",
        page_slug="lang_select",
        page_title="SELECT",
        heading_path="2. Simple Select Processing > 2.1. Determination of input data (FROM clause processing)",
        source_url="https://www.sqlite.org/lang_select.html#fromclause",
        dialect="sqlite",
        topic_tag="joins",
        text="Joins combine left and right datasets; LEFT JOIN includes unmatched left rows with NULLs.",
        weight=1.0,
        page_type="reference",
        vector_score=0.88,
        bm25_score=7.5,
        final_score=0.045,
    )


class _RecordingRetriever:
    def __init__(self) -> None:
        self.calls: List[Dict[str, Any]] = []

    def retrieve(
        self,
        query: str,
        dialect: str = "sqlite",
        top_k: int = 6,
        mode: str = "hybrid",
        use_query_rewrite: bool = True,
        use_diversity: bool = False,
        query_variants=None,
    ) -> List[RetrievedChunk]:
        self.calls.append(
            {
                "query": query,
                "dialect": dialect,
                "query_variants": list(query_variants) if query_variants else None,
            }
        )
        return [_join_chunk()]


def test_rewrite_prompt_contains_no_test_phrases() -> None:
    low = QUERY_REWRITE_SYSTEM_PROMPT.lower()
    for phrase in ("explain that with an example", "what about left joins only", "thanks", "how do joins work"):
        assert phrase not in low


def test_rewrite_cache_key_includes_history(tmp_path: Path) -> None:
    cache_file = tmp_path / "rw_cache.json"
    calls = {"n": 0}

    def responder(_sys: str, user: str) -> str:
        calls["n"] += 1
        if "SELECT" in user:
            return '{"intent": "sql_question", "standalone_question": "explain SELECT LEFT JOIN only", "alternatives": ["LEFT JOIN SELECT syntax"], "reply": null}'
        return '{"intent": "sql_question", "standalone_question": "explain INDEXED BY LEFT JOIN", "alternatives": ["LEFT JOIN index"], "reply": null}'

    llm = MockLLMService(responder=responder)
    hist_a = [{"role": "user", "content": "how do SELECT joins work"}, {"role": "assistant", "content": "Joins combine tables."}]
    hist_b = [{"role": "user", "content": "how do indexes work"}, {"role": "assistant", "content": "Indexes speed lookups."}]

    r1 = rewrite_query_for_docs("what about left ones", llm=llm, cache_path=cache_file, model_name="m", history=hist_a)
    assert r1.llm_calls == 1
    assert r1.standalone_question == "explain SELECT LEFT JOIN only"

    # Same question with different history -> must miss cache
    r2 = rewrite_query_for_docs("what about left ones", llm=llm, cache_path=cache_file, model_name="m", history=hist_b)
    assert r2.llm_calls == 1
    assert calls["n"] == 2

    # Repeat same question + hist_a -> must hit disk cache
    r3 = rewrite_query_for_docs("what about left ones", llm=llm, cache_path=cache_file, model_name="m", history=hist_a)
    assert r3.llm_calls == 0
    assert calls["n"] == 2
    assert r3.standalone_question == r1.standalone_question


def test_self_contained_question_stays_unchanged_without_history() -> None:
    llm = MockLLMService(
        responder=lambda _s, _u: (
            '{"intent": "sql_question", "standalone_question": "different wording", "alternatives": ["JOIN syntax"], "reply": null}'
        )
    )
    res = rewrite_query_for_docs("how do joins work", llm=llm, history=[])
    assert res.intent == "sql_question"
    assert res.standalone_question == "how do joins work"
    assert res.queries[0] == "how do joins work"


def test_conversation_intents_retrieval_and_qa_routing(tmp_path: Path) -> None:
    retriever = _RecordingRetriever()
    qa_prompts: List[str] = []

    def responder(sys_p: str, user_p: str) -> str:
        if sys_p == QUERY_REWRITE_SYSTEM_PROMPT:
            if "Latest user message: follow up" in user_p:
                return (
                    '{"intent": "sql_question", '
                    '"standalone_question": "how does LEFT JOIN handle unmatched left rows", '
                    '"alternatives": ["LEFT JOIN NULL rows", "outer join SQLite"], "reply": null}'
                )
            if "User question: hey there" in user_p:
                return '{"intent": "small_talk", "standalone_question": "hey there", "alternatives": [], "reply": "Hello! Ask me any SQLite question."}'
            if "User question: explain that" in user_p:
                return '{"intent": "unclear", "standalone_question": "explain that", "alternatives": [], "reply": "Which SQLite topic would you like explained?"}'
            if "User question: best pizza topping" in user_p:
                return '{"intent": "sql_question", "standalone_question": "best pizza topping", "alternatives": ["best pizza topping"], "reply": null}'
            return '{"intent": "sql_question", "standalone_question": "x", "alternatives": ["x"], "reply": null}'
        if sys_p == QA_SYSTEM_PROMPT:
            qa_prompts.append(user_p)
            if "best pizza topping" in user_p:
                return '{"covered": false, "answer": "Not covered.", "used_indices": [], "example": null}'
            return '{"covered": true, "answer": "LEFT JOIN includes unmatched left rows with NULLs [1].", "used_indices": [1], "example": null}'
        raise AssertionError("Unexpected prompt")

    s = Settings(
        LLM_PROVIDER="mock",
        LLM_API_KEY="k",
        LLM_MODEL="m",
        QUERY_REWRITE_ENABLED=True,
        QUERY_REWRITE_CACHE_PATH=str(tmp_path / "rw.json"),
    )
    app = create_app(
        settings_override=s,
        llm_override=MockLLMService(responder=responder),
        retriever_override=retriever,  # type: ignore[arg-type]
        skip_startup_validation=True,
    )

    with TestClient(app) as client:
        # 1. small_talk -> kind="small_talk", zero retrieval, zero QA calls
        r_small = client.post("/ask", json={"question": "hey there", "dialect": "sqlite", "history": []})
        assert r_small.status_code == 200
        d_small = r_small.json()
        assert d_small["kind"] == "small_talk"
        assert d_small["covered"] is False
        assert d_small["citations"] == []
        assert d_small["answer"] == "Hello! Ask me any SQLite question."
        assert len(retriever.calls) == 0
        assert len(qa_prompts) == 0

        # 2. unclear -> kind="unclear", zero retrieval, zero QA calls
        r_unclear = client.post("/ask", json={"question": "explain that", "dialect": "sqlite", "history": []})
        assert r_unclear.status_code == 200
        d_unclear = r_unclear.json()
        assert d_unclear["kind"] == "unclear"
        assert d_unclear["covered"] is False
        assert d_unclear["citations"] == []
        assert d_unclear["answer"] == "Which SQLite topic would you like explained?"
        assert len(retriever.calls) == 0
        assert len(qa_prompts) == 0

        # 3. off-topic -> sql_question -> refused via QA as kind="answer", covered=False
        r_off = client.post("/ask", json={"question": "best pizza topping", "dialect": "sqlite", "history": []})
        assert r_off.status_code == 200
        d_off = r_off.json()
        assert d_off["kind"] == "answer"
        assert d_off["covered"] is False
        assert d_off["answer"] == NOT_COVERED_MESSAGE
        assert len(retriever.calls) == 1
        assert len(qa_prompts) == 1

        # 4. follow-up with history -> retrieval and QA both use standalone_question
        r_follow = client.post(
            "/ask",
            json={
                "question": "follow up",
                "dialect": "sqlite",
                "history": [
                    {"role": "user", "content": "explain LEFT JOIN"},
                    {"role": "assistant", "content": "LEFT JOIN keeps left rows."},
                ],
            },
        )
        assert r_follow.status_code == 200
        d_follow = r_follow.json()
        assert d_follow["kind"] == "answer"
        assert d_follow["covered"] is True
        assert retriever.calls[-1]["query"] == "how does LEFT JOIN handle unmatched left rows"
        assert "User question: how does LEFT JOIN handle unmatched left rows" in qa_prompts[-1]


def test_rewrite_disabled_and_malformed_rewrite_fall_back_cleanly(tmp_path: Path) -> None:
    retriever = _RecordingRetriever()

    def qa_only(_sys: str, user_p: str) -> str:
        if "Joins" in user_p:
            return '{"covered": true, "answer": "LEFT JOIN includes unmatched left rows [1].", "used_indices": [1], "example": null}'
        return "not json at all"

    # Rewrite disabled -> single-turn path without rewrite LLM call
    s_disabled = Settings(
        LLM_PROVIDER="mock",
        LLM_API_KEY="k",
        LLM_MODEL="m",
        QUERY_REWRITE_ENABLED=False,
    )
    app_disabled = create_app(
        settings_override=s_disabled,
        llm_override=MockLLMService(
            responder=lambda _s, _u: '{"covered": true, "answer": "LEFT JOIN includes unmatched left rows [1].", "used_indices": [1]}'
        ),
        retriever_override=retriever,  # type: ignore[arg-type]
        skip_startup_validation=True,
    )
    with TestClient(app_disabled) as client:
        r = client.post("/ask", json={"question": "thanks", "dialect": "sqlite", "history": []})
        assert r.status_code == 200
        assert r.json()["kind"] == "answer"
        assert retriever.calls[-1]["query"] == "thanks"

    # Malformed rewrite JSON -> falls back without failing, does not cache bad response
    s_malformed = Settings(
        LLM_PROVIDER="mock",
        LLM_API_KEY="k",
        LLM_MODEL="m",
        QUERY_REWRITE_ENABLED=True,
        QUERY_REWRITE_CACHE_PATH=str(tmp_path / "rw_bad.json"),
    )

    def bad_rw_responder(sys_p: str, _u: str) -> str:
        if sys_p == QUERY_REWRITE_SYSTEM_PROMPT:
            return "{broken json!!!"
        return '{"covered": true, "answer": "LEFT JOIN includes unmatched left rows [1].", "used_indices": [1]}'

    pipe_res = run_ask_pipeline(
        question="left join",
        retriever=retriever,  # type: ignore[arg-type]
        llm=MockLLMService(responder=bad_rw_responder),
        settings=s_malformed,
    )
    assert pipe_res.kind == "answer"
    assert pipe_res.covered is True
    assert pipe_res.standalone_question == "left join"
    assert not (tmp_path / "rw_bad.json").exists()
