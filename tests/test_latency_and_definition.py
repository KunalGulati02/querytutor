"""Unit tests for startup pre-warming, bounded Gemini retries, and definition synthesis."""

from types import SimpleNamespace
from unittest.mock import patch

from fastapi.testclient import TestClient

from backend.config import Settings
from backend.llm import GeminiLLMService, MockLLMService, _build_provider_error
from backend.main import create_app
from backend.rag.qa import QA_SYSTEM_PROMPT
from backend.retrieval.retriever import HybridRetriever, RetrievedChunk


def test_app_startup_prewarms_retriever(monkeypatch) -> None:
    calls = {"indexes": 0, "embedder": 0}

    class _FakeStartupRetriever:
        def __init__(self, _settings) -> None:
            pass

        def _ensure_indexes_loaded(self) -> None:
            calls["indexes"] += 1

        def _get_embedder(self):
            calls["embedder"] += 1
            return object()

    monkeypatch.setattr("backend.main.validate_startup_config", lambda _s: None)
    monkeypatch.setattr("backend.main.create_llm_service", lambda _s: MockLLMService())
    monkeypatch.setattr("backend.main.HybridRetriever", _FakeStartupRetriever)

    app = create_app(settings_override=Settings())
    with TestClient(app):
        assert calls["indexes"] == 1
        assert calls["embedder"] == 1


def test_gemini_service_configures_bounded_http_retry_and_timeout() -> None:
    captured = {}

    class _DummyClient:
        def __init__(self, *, api_key: str, http_options=None) -> None:
            captured["api_key"] = api_key
            captured["http_options"] = http_options

    with patch("google.genai.Client", _DummyClient):
        svc = GeminiLLMService(api_key="dummy-key", model="gemini-3.5-flash-lite")

    assert svc._model == "gemini-3.5-flash-lite"
    http_opts = captured["http_options"]
    assert http_opts.timeout == 25_000
    assert http_opts.retry_options.attempts == 2
    assert http_opts.retry_options.initial_delay == 0.5
    assert http_opts.retry_options.max_delay == 2.0


def test_what_are_queries_keep_explanatory_unpenalized() -> None:
    retriever = HybridRetriever(Settings())
    chunks = [
        RetrievedChunk(
            chunk_id="ov",
            page_slug="about",
            page_title="About",
            heading_path="Overview",
            source_url="https://example.invalid/ov",
            dialect="sqlite",
            topic_tag="overview",
            text="SQL indexes speed up lookups in SQLite.",
            weight=1.0,
            page_type="overview",
        ),
        RetrievedChunk(
            chunk_id="ref",
            page_slug="lang_createindex",
            page_title="CREATE INDEX",
            heading_path="Syntax",
            source_url="https://example.invalid/ref",
            dialect="sqlite",
            topic_tag="indexes",
            text="CREATE INDEX creates indexes on tables.",
            weight=1.0,
            page_type="reference",
        ),
        RetrievedChunk(
            chunk_id="exp",
            page_slug="queryplanner",
            page_title="Query Planning",
            heading_path="Lookup By Index",
            source_url="https://example.invalid/exp",
            dialect="sqlite",
            topic_tag="indexes",
            text="Lookup By Index explains how SQLite indexes work.",
            weight=1.0,
            page_type="explanatory",
        ),
    ]
    retriever._bm25 = SimpleNamespace(get_scores=lambda _t: [3.0, 3.0, 3.0])  # type: ignore[assignment]
    retriever._bm25_records = [
        {
            "chunk_id": c.chunk_id,
            "page_slug": c.page_slug,
            "page_title": c.page_title,
            "heading_path": c.heading_path,
            "source_url": c.source_url,
            "dialect": c.dialect,
            "topic_tag": c.topic_tag,
            "text": c.text,
            "weight": c.weight,
            "page_type": c.page_type,
        }
        for c in chunks
    ]

    res = retriever.retrieve("what are indexes", dialect="sqlite", mode="bm25", use_query_rewrite=False)
    scores = {c.chunk_id: c.final_score for c in res}
    assert scores["ov"] > scores["ref"] > scores["exp"]
    # Relative gap between reference and explanatory is tiny (1.05x) instead of 1.28x.
    assert scores["ref"] / scores["exp"] < 1.1


def test_qa_prompt_guides_definition_synthesis() -> None:
    low = QA_SYSTEM_PROMPT.lower()
    assert "what is ..." in low and "what are ..." in low
    assert "synthesizing" in low or "synthesize" in low


def test_provider_error_sanitizes_daily_429_and_maps_http_status() -> None:
    raw = RuntimeError(
        "429 RESOURCE_EXHAUSTED. {'error': {'code': 429, 'message': 'GenerateRequestsPerDayPerProjectPerModel-FreeTier exceeded, limit: 500. Please retry in 16h2m1.0s.', 'quotaValue': '500', 'retryDelay': '57721s'}}"
    )
    err = _build_provider_error("Gemini", "gemini-3.5-flash-lite", raw)
    assert err.status_code == 429
    assert err.retry_after_seconds == 57721
    assert "429" in str(err) and "PerDay" in str(err)
    assert "{'error':" not in err.user_message
    assert "500 requests/day" in err.user_message
    assert "about 16h 2m" in err.user_message

    class _QuotaFailLLM:
        def generate(self, *_args, **_kwargs):
            raise err

    class _StubRetriever:
        def retrieve(self, *_args, **_kwargs):
            return [
                RetrievedChunk(
                    chunk_id="c1",
                    page_slug="lang_createindex",
                    page_title="CREATE INDEX",
                    heading_path="Syntax",
                    source_url="https://www.sqlite.org/lang_createindex.html",
                    dialect="sqlite",
                    topic_tag="indexes",
                    text="CREATE INDEX creates an index.",
                    weight=1.0,
                    vector_score=0.9,
                    bm25_score=5.0,
                )
            ]

    app = create_app(
        settings_override=Settings(LLM_PROVIDER="mock", QUERY_REWRITE_ENABLED=False),
        llm_override=_QuotaFailLLM(),  # type: ignore[arg-type]
        retriever_override=_StubRetriever(),  # type: ignore[arg-type]
        skip_startup_validation=True,
    )
    with TestClient(app) as client:
        resp = client.post("/ask", json={"question": "What are indexes?", "dialect": "sqlite"})
        assert resp.status_code == 429
        assert resp.headers.get("retry-after") == "57721"
        detail = resp.json()["detail"]
        assert "500 requests/day" in detail
        assert "{'error':" not in detail

