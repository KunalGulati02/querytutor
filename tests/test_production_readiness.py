"""Offline tests for rate limiting, single-turn ask cache, lesson seed fallback, CORS, health, and timeouts."""

import json
from pathlib import Path
from typing import Any, List

from fastapi.testclient import TestClient

from backend.config import Settings
from backend.curriculum.lesson_service import (
    make_lesson_cache_key,
    prompt_hash_for_variant,
)
from backend.llm import LLMResponse, LLMService, _build_provider_error
from backend.main import create_app
from backend.rag.ask_cache import SingleTurnAskCache
from backend.rate_limit import SlidingWindowRateLimiter, extract_client_ip
from backend.retrieval.retriever import RetrievedChunk


class _StubRetriever:
    def __init__(self) -> None:
        self.calls = 0

    def retrieve(self, **_kwargs: Any) -> List[RetrievedChunk]:
        self.calls += 1
        return [
            RetrievedChunk(
                chunk_id="c1",
                page_slug="lang_select",
                page_title="SELECT",
                heading_path="1. Overview",
                source_url="https://www.sqlite.org/lang_select.html",
                dialect="sqlite",
                topic_tag="select",
                text="Use ORDER BY to sort rows in a SELECT result set.",
                weight=1.0,
                vector_score=0.9,
                bm25_score=5.0,
            )
        ]


class _CountingLLM(LLMService):
    def __init__(self, *, fail: bool = False) -> None:
        self.calls = 0
        self.fail = fail

    def generate(
        self,
        system_prompt: str,
        user_prompt: str,
        temperature: float = 0.1,
        json_mode: bool = False,
    ) -> LLMResponse:
        self.calls += 1
        if self.fail:
            raise _build_provider_error("Gemini", "test", TimeoutError("timed out"))
        if "standalone_question" in system_prompt:
            return LLMResponse(
                text='{"intent":"sql_question","standalone_question":"how do I sort?","alternatives":["ORDER BY"],"reply":null}',
                model="test",
            )
        return LLMResponse(
            text='{"covered": true, "answer": "Use ORDER BY to sort rows [1].", "used_indices": [1]}',
            model="test",
        )


def test_rate_limiter_minute_day_and_proxy_ip() -> None:
    limiter = SlidingWindowRateLimiter(per_minute=2, per_day=3)
    assert limiter.check_and_record("1.2.3.4", now=100.0) == (True, 0, "")
    assert limiter.check_and_record("1.2.3.4", now=110.0) == (True, 0, "")
    allowed, retry, window = limiter.check_and_record("1.2.3.4", now=120.0)
    assert allowed is False
    assert window == "minute"
    assert retry >= 1

    # After 60s minute window resets, 3rd call succeeds, 4th hits day limit
    assert limiter.check_and_record("1.2.3.4", now=170.0) == (True, 0, "")
    allowed_d, retry_d, window_d = limiter.check_and_record("1.2.3.4", now=171.0)
    assert allowed_d is False
    assert window_d == "day"
    assert retry_d > 60

    assert extract_client_ip("10.0.0.1", "203.0.113.9, 10.0.0.1", trust_proxy_headers=False) == "10.0.0.1"
    assert extract_client_ip("10.0.0.1", "203.0.113.9, 10.0.0.1", trust_proxy_headers=True) == "203.0.113.9"


def test_ask_endpoint_rate_limit_429_and_proxy_headers(tmp_path: Path) -> None:
    settings = Settings(
        LLM_PROVIDER="mock",
        RATE_LIMIT_ENABLED=True,
        RATE_LIMIT_PER_MINUTE=2,
        RATE_LIMIT_PER_DAY=10,
        TRUST_PROXY_HEADERS=False,
        ASK_CACHE_ENABLED=False,
        QUERY_REWRITE_CACHE_PATH=str(tmp_path / "rw.json"),
    )
    app = create_app(
        settings_override=settings,
        retriever_override=_StubRetriever(),  # type: ignore[arg-type]
        llm_override=_CountingLLM(),
        skip_startup_validation=True,
    )
    with TestClient(app) as client:
        assert client.post("/ask", json={"question": "q1"}, headers={"X-Forwarded-For": "1.1.1.1"}).status_code == 200
        assert client.post("/ask", json={"question": "q2"}, headers={"X-Forwarded-For": "2.2.2.2"}).status_code == 200
        # Different X-Forwarded-For still shares TestClient host when TRUST_PROXY_HEADERS=false
        r3 = client.post("/ask", json={"question": "q3"}, headers={"X-Forwarded-For": "3.3.3.3"})
        assert r3.status_code == 429
        assert "Retry-After" in r3.headers
        assert "Rate limit reached" in r3.json()["detail"]

    # With TRUST_PROXY_HEADERS=true, distinct X-Forwarded-For IPs have separate buckets
    settings_proxy = Settings(
        LLM_PROVIDER="mock",
        RATE_LIMIT_ENABLED=True,
        RATE_LIMIT_PER_MINUTE=1,
        RATE_LIMIT_PER_DAY=10,
        TRUST_PROXY_HEADERS=True,
        ASK_CACHE_ENABLED=False,
        QUERY_REWRITE_CACHE_PATH=str(tmp_path / "rw2.json"),
    )
    app2 = create_app(
        settings_override=settings_proxy,
        retriever_override=_StubRetriever(),  # type: ignore[arg-type]
        llm_override=_CountingLLM(),
        skip_startup_validation=True,
    )
    with TestClient(app2) as client:
        assert client.post("/ask", json={"question": "q1"}, headers={"X-Forwarded-For": "1.1.1.1, 9.9.9.9"}).status_code == 200
        assert client.post("/ask", json={"question": "q1"}, headers={"X-Forwarded-For": "2.2.2.2, 9.9.9.9"}).status_code == 200
        assert client.post("/ask", json={"question": "q1"}, headers={"X-Forwarded-For": "1.1.1.1, 9.9.9.9"}).status_code == 429


def test_single_turn_ask_cache_behavior_and_eviction(tmp_path: Path) -> None:
    cache = SingleTurnAskCache(max_size=2, ttl_seconds=10)
    cache.put("k1", "v1", now=100.0)
    cache.put("k2", "v2", now=101.0)
    assert cache.get("k1", now=102.0) == "v1"  # promotes k1, so k2 is LRU
    cache.put("k3", "v3", now=103.0)
    assert cache.get("k2", now=104.0) is None
    assert cache.get("k1", now=104.0) == "v1"
    assert cache.get("k1", now=115.0) is None  # expired

    retriever = _StubRetriever()
    llm = _CountingLLM()
    settings = Settings(
        LLM_PROVIDER="mock",
        RATE_LIMIT_ENABLED=False,
        ASK_CACHE_ENABLED=True,
        ASK_CACHE_MAX_SIZE=16,
        ASK_CACHE_TTL_SECONDS=3600,
        QUERY_REWRITE_CACHE_PATH=str(tmp_path / "rw.json"),
        DEBUG_TRACE=True,
        TRACES_DIR=str(tmp_path / "traces"),
    )
    app = create_app(
        settings_override=settings,
        retriever_override=retriever,  # type: ignore[arg-type]
        llm_override=llm,
        skip_startup_validation=True,
    )
    with TestClient(app) as client:
        r1 = client.post("/ask", json={"question": "how do I sort?"})
        assert r1.status_code == 200
        assert llm.calls == 2
        assert retriever.calls == 1

        # Second identical single-turn request hits cache -> 0 extra LLM/retrieval calls
        r2 = client.post("/ask", json={"question": "  how do I sort?! "})
        assert r2.status_code == 200
        assert r2.json() == r1.json()
        assert llm.calls == 2
        assert retriever.calls == 1

        # Non-empty history bypasses cache
        r3 = client.post(
            "/ask",
            json={
                "question": "how do I sort?",
                "history": [{"role": "user", "content": "prior"}],
            },
        )
        assert r3.status_code == 200
        assert llm.calls == 4
        assert retriever.calls == 2

    trace_lines = list((tmp_path / "traces").glob("*.jsonl"))[0].read_text(encoding="utf-8").splitlines()
    assert json.loads(trace_lines[1]).get("ask_cache_hit") is True

    # Errors are never cached
    err_llm = _CountingLLM(fail=True)
    app_err = create_app(
        settings_override=Settings(
            LLM_PROVIDER="mock",
            RATE_LIMIT_ENABLED=False,
            ASK_CACHE_ENABLED=True,
            QUERY_REWRITE_CACHE_PATH=str(tmp_path / "rw_err.json"),
        ),
        retriever_override=_StubRetriever(),  # type: ignore[arg-type]
        llm_override=err_llm,
        skip_startup_validation=True,
    )
    with TestClient(app_err) as client:
        assert client.post("/ask", json={"question": "how do I sort?"}).status_code == 504
        assert client.post("/ask", json={"question": "how do I sort?"}).status_code == 504
        assert err_llm.calls == 2


def test_lesson_seed_fallback_without_runtime_cache(tmp_path: Path) -> None:
    from backend.curriculum.lesson_service import compute_corpus_fingerprint

    runtime_cache = tmp_path / "nonexistent_runtime_lessons.json"
    seed_file = tmp_path / "lessons_seed.json"
    settings = Settings(
        LLM_PROVIDER="mock",
        RATE_LIMIT_ENABLED=False,
        LESSONS_CACHE_PATH=str(runtime_cache),
        LESSONS_SEED_PATH=str(seed_file),
    )
    fp = compute_corpus_fingerprint(settings)
    ph = prompt_hash_for_variant("standard")
    key = make_lesson_cache_key("select", "standard", fp, ph)
    seed_file.write_text(
        json.dumps(
            {
                key: {
                    "topic_id": "select",
                    "title": "SELECT",
                    "variant": "standard",
                    "index_version": fp,
                    "prompt_hash": ph,
                    "content": "1. SELECT retrieves rows from tables [1].",
                    "citations": [
                        {
                            "index": 1,
                            "label": "SELECT — 1. Overview",
                            "page_title": "SELECT",
                            "heading_path": "1. Overview",
                            "source_url": "https://www.sqlite.org/lang_select.html",
                            "excerpt": "SELECT retrieves rows.",
                        }
                    ],
                    "model": "",
                }
            }
        ),
        encoding="utf-8",
    )

    llm = _CountingLLM()
    app = create_app(
        settings_override=settings,
        retriever_override=_StubRetriever(),  # type: ignore[arg-type]
        llm_override=llm,
        skip_startup_validation=True,
    )
    with TestClient(app) as client:
        resp = client.post("/lessons/select", json={"variant": "standard", "dialect": "sqlite"})
        assert resp.status_code == 200
        body = resp.json()
        assert body["cached"] is True
        assert body["topic_id"] == "select"
        assert llm.calls == 0


def test_cors_parsing_health_readiness_and_history_cap(tmp_path: Path) -> None:
    s = Settings(
        LLM_PROVIDER="mock",
        CORS_ORIGINS=" https://app.example.com/ , , http://localhost:5173/ , https://app.example.com ",
    )
    assert s.cors_origin_list == ["https://app.example.com", "http://localhost:5173"]

    s_wild = Settings(LLM_PROVIDER="mock", CORS_ORIGINS="*")
    app_wild = create_app(
        settings_override=s_wild,
        retriever_override=_StubRetriever(),  # type: ignore[arg-type]
        llm_override=_CountingLLM(),
        skip_startup_validation=True,
    )
    cors_mw = [m for m in app_wild.user_middleware if "CORSMiddleware" in str(m.cls)][0]
    assert cors_mw.kwargs["allow_credentials"] is False

    app = create_app(
        settings_override=s,
        retriever_override=_StubRetriever(),  # type: ignore[arg-type]
        llm_override=_CountingLLM(),
        skip_startup_validation=True,
    )
    with TestClient(app) as client:
        h = client.get("/health")
        assert h.status_code == 200
        assert h.json()["status"] == "ok"
        assert h.json()["index_ready"] is True

        # History length > 8 is rejected with 422
        too_many = [{"role": "user", "content": f"m{i}"} for i in range(9)]
        r_cap = client.post("/ask", json={"question": "hi", "history": too_many})
        assert r_cap.status_code == 422

    # Timeout maps to 504
    err = _build_provider_error("Gemini", "test-model", TimeoutError("timed out"))
    assert err.status_code == 504


def test_security_hardening_validation_body_limit_headers_and_docs(tmp_path: Path) -> None:
    # Bounded rate limiter evicts old keys when max_keys is reached
    bounded = SlidingWindowRateLimiter(per_minute=5, per_day=10, max_keys=3)
    for i in range(10):
        assert bounded.check_and_record(f"10.0.0.{i}", now=100.0 + i) == (True, 0, "")
    assert len(bounded) <= 3

    settings = Settings(
        LLM_PROVIDER="mock",
        RATE_LIMIT_ENABLED=False,
        ENABLE_API_DOCS=False,
        MAX_REQUEST_BODY_BYTES=1024,
        QUERY_REWRITE_CACHE_PATH=str(tmp_path / "rw.json"),
    )
    app = create_app(
        settings_override=settings,
        retriever_override=_StubRetriever(),  # type: ignore[arg-type]
        llm_override=_CountingLLM(),
        skip_startup_validation=True,
    )
    with TestClient(app) as client:
        # Minimal /health payload + security headers
        h = client.get("/health")
        assert h.status_code == 200
        assert set(h.json().keys()) == {"status", "dialect", "provider", "index_ready"}
        assert h.headers.get("X-Content-Type-Options") == "nosniff"
        assert h.headers.get("X-Frame-Options") == "DENY"
        assert h.headers.get("Referrer-Policy") == "strict-origin-when-cross-origin"
        assert h.headers.get("Content-Security-Policy") == "default-src 'none'; frame-ancestors 'none'"

        # Disabled API docs
        assert client.get("/docs").status_code == 404
        assert client.get("/redoc").status_code == 404
        assert client.get("/openapi.json").status_code == 404

        # Extra unexpected JSON fields -> 422
        assert client.post("/ask", json={"question": "hi", "unexpected": 1}).status_code == 422
        assert client.post(
            "/ask",
            json={"question": "hi", "history": [{"role": "user", "content": "a", "extra": 1}]},
        ).status_code == 422
        assert client.post("/lessons/select", json={"variant": "standard", "extra": 1}).status_code == 422

        # Unsupported dialect -> 422
        assert client.post("/ask", json={"question": "hi", "dialect": "postgres"}).status_code == 422
        assert client.post("/lessons/select", json={"dialect": "postgres"}).status_code == 422

        # Oversized body via Content-Length -> 413
        big_payload = json.dumps({"question": "x" * 1500}).encode("utf-8")
        r_cl = client.post("/ask", content=big_payload, headers={"Content-Type": "application/json"})
        assert r_cl.status_code == 413

        # Oversized body via chunked generator (no Content-Length) -> 413
        def _chunks():
            yield b'{"question": "'
            yield b"a" * 700
            yield b"b" * 700
            yield b'"}'

        r_stream = client.post("/ask", content=_chunks(), headers={"Content-Type": "application/json"})
        assert r_stream.status_code == 413


def test_real_lessons_seed_serves_all_10_topics_without_runtime_cache(tmp_path: Path) -> None:
    from backend.curriculum.lesson_service import generate_or_get_lesson
    from backend.curriculum.loader import load_curriculum

    settings = Settings(
        LLM_PROVIDER="gemini",
        LLM_API_KEY="dummy",
        LLM_MODEL="dummy",
        LESSONS_CACHE_PATH=str(tmp_path / "missing_runtime_cache.json"),
        LESSONS_SEED_PATH="backend/curriculum/lessons_seed.json",
    )
    topics = load_curriculum()
    assert len(topics) == 10
    for topic in topics:
        res = generate_or_get_lesson(topic=topic, settings=settings, llm=None, variant="standard")
        assert res.cached is True
        assert res.content
        assert len(res.citations) >= 1
