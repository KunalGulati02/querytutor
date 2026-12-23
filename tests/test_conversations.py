"""Offline tests for signed-in Ask Docs conversation history persistence and CRUD."""

from __future__ import annotations

import json
import time
from typing import List, Optional

from fastapi.testclient import TestClient

from backend.auth import SESSION_COOKIE_NAME
from backend.config import Settings
from backend.db import InMemoryStore, generate_conversation_title
from backend.llm import LLMResponse, LLMService
from backend.main import create_app
from backend.retrieval.retriever import RetrievedChunk


def _make_settings(*, configured: bool = True) -> Settings:
    if configured:
        return Settings(
            LLM_PROVIDER="mock",
            DATABASE_URL="postgresql://user:pass@localhost:5432/querytutor",
            GOOGLE_CLIENT_ID="test-google-client-id",
            GOOGLE_CLIENT_SECRET="test-google-client-secret",
            AUTH_SESSION_SECRET="test-session-secret-0123456789abcdef",
            APP_PUBLIC_ORIGIN="http://localhost:5173",
            CORS_ORIGINS="http://localhost:5173,http://127.0.0.1:5173",
            QUERY_REWRITE_ENABLED=False,
            ASK_CACHE_ENABLED=False,
        )
    return Settings(
        LLM_PROVIDER="mock",
        DATABASE_URL="",
        GOOGLE_CLIENT_ID="",
        GOOGLE_CLIENT_SECRET="",
        AUTH_SESSION_SECRET="",
        CORS_ORIGINS="http://localhost:5173",
        QUERY_REWRITE_ENABLED=False,
        ASK_CACHE_ENABLED=False,
    )


class _StubLLM(LLMService):
    def __init__(self) -> None:
        self.calls = 0

    def generate(
        self,
        system_prompt: str,
        user_prompt: str,
        temperature: float = 0.0,
        max_tokens: int = 1200,
        json_mode: bool = False,
    ) -> LLMResponse:
        self.calls += 1
        return LLMResponse(
            text=json.dumps(
                {
                    "covered": True,
                    "answer": "An index speeds up SELECT lookups on a table [1].",
                    "citations": [1],
                    "example": None,
                }
            ),
            model="stub-model",
            input_tokens=10,
            output_tokens=20,
        )


class _StubRetriever:
    def __init__(self) -> None:
        self.calls = 0

    def retrieve(
        self,
        query: str,
        **kwargs: object,
    ) -> List[RetrievedChunk]:
        self.calls += 1
        return [
            RetrievedChunk(
                chunk_id="c1",
                text="CREATE INDEX creates an index on a table to speed up SELECT queries and lookups.",
                page_slug="lang_createindex",
                page_title="CREATE INDEX",
                heading_path="1. Overview",
                topic_tag="indexes",
                dialect="sqlite",
                source_url="https://sqlite.org/lang_createindex.html",
                weight=1.0,
                vector_score=0.9,
                bm25_score=5.0,
                final_score=0.95,
            )
        ]


def test_generate_conversation_title_edge_cases():
    assert generate_conversation_title("") == "New conversation"
    assert generate_conversation_title("   \n\t  ") == "New conversation"
    assert generate_conversation_title("  what   is  SELECT  ") == "what is SELECT"

    exact_60 = "a" * 60
    assert generate_conversation_title(exact_60) == exact_60

    long_q = "How do INNER JOIN and LEFT JOIN differ when rows do not match in SQLite?"
    title = generate_conversation_title(long_q)
    assert len(title) <= 60
    assert title == "How do INNER JOIN and LEFT JOIN differ when rows do not"

    long_word = "x" * 80
    assert generate_conversation_title(long_word) == "x" * 60


def test_store_crud_seq_ordering_payload_and_cascade():
    store = InMemoryStore()
    u1 = store.upsert_user("sub-1", "u1@example.com", "User One", "")
    u2 = store.upsert_user("sub-2", "u2@example.com", "User Two", "")

    payload_1 = {
        "kind": "answer",
        "covered": True,
        "answer": "SELECT reads rows [1].",
        "citations": [
            {
                "index": 1,
                "label": "SELECT (1. Overview)",
                "page_title": "SELECT",
                "heading_path": "1. Overview",
                "source_url": "https://sqlite.org/lang_select.html",
                "excerpt": "The SELECT statement reads rows.",
            }
        ],
        "dialect": "sqlite",
        "example": None,
    }
    c1 = store.append_conversation_turn(
        user_id=u1.id,
        conversation_id=None,
        title_if_new="What is SELECT?",
        user_content="What is SELECT?",
        assistant_content=payload_1["answer"],
        assistant_payload=payload_1,
    )
    assert c1 is not None

    c1_turn2 = store.append_conversation_turn(
        user_id=u1.id,
        conversation_id=c1.id,
        title_if_new="Ignored title",
        user_content="Give an example",
        assistant_content="Use SELECT * FROM students;",
        assistant_payload={"kind": "answer", "covered": True, "answer": "Use SELECT * FROM students;", "citations": [], "dialect": "sqlite", "example": None},
    )
    assert c1_turn2 is not None
    assert c1_turn2.title == "What is SELECT?"

    loaded = store.get_conversation_messages(u1.id, c1.id)
    assert loaded is not None
    conv, msgs = loaded
    assert conv.id == c1.id
    assert [m.seq for m in msgs] == [1, 2, 3, 4]
    assert [m.role for m in msgs] == ["user", "assistant", "user", "assistant"]
    assert msgs[1].payload == payload_1

    # Cross-user isolation and cascade delete.
    assert store.get_conversation_messages(u2.id, c1.id) is None
    assert store.delete_conversation(u2.id, c1.id) is False
    assert store.delete_conversation(u1.id, c1.id) is True
    assert store.get_conversation_messages(u1.id, c1.id) is None


def test_ask_guest_vs_signed_in_lazy_persistence_and_ownership():
    store = InMemoryStore()
    llm = _StubLLM()
    retriever = _StubRetriever()
    app = create_app(
        settings_override=_make_settings(configured=True),
        llm_override=llm,
        retriever_override=retriever,  # type: ignore[arg-type]
        skip_startup_validation=True,
        store_override=store,
    )
    u1 = store.upsert_user("sub-1", "u1@example.com", "User One", "")
    u2 = store.upsert_user("sub-2", "u2@example.com", "User Two", "")
    tok1 = store.create_session(u1.id, ttl_days=30)
    tok2 = store.create_session(u2.id, ttl_days=30)

    with TestClient(app) as client:
        # 1. Guest request writes nothing and leaves conversation fields None.
        r_guest = client.post(
            "/ask",
            json={"question": "What are indexes?", "dialect": "sqlite", "history": []},
        )
        assert r_guest.status_code == 200
        guest_body = r_guest.json()
        assert guest_body["conversation_id"] is None
        assert guest_body["conversation_title"] is None
        assert store.list_conversations(u1.id) == []

        # 2. Signed-in turn 1 lazily creates conversation.
        client.cookies.set(SESSION_COOKIE_NAME, tok1)
        r_csrf = client.post(
            "/ask",
            json={"question": "What are indexes?", "dialect": "sqlite", "history": []},
            headers={"Origin": "https://evil.example"},
        )
        assert r_csrf.status_code == 403

        r1 = client.post(
            "/ask",
            json={"question": "What are indexes?", "dialect": "sqlite", "history": []},
            headers={"Origin": "http://localhost:5173"},
        )
        assert r1.status_code == 200
        b1 = r1.json()
        conv_id = b1["conversation_id"]
        assert conv_id
        assert b1["conversation_title"] == "What are indexes?"
        assert len(b1["citations"]) == 1

        # 3. Signed-in turn 2 appends to same conversation.
        r2 = client.post(
            "/ask",
            json={
                "question": "How do they speed up SELECT?",
                "dialect": "sqlite",
                "history": [
                    {"role": "user", "content": "What are indexes?"},
                    {"role": "assistant", "content": b1["answer"]},
                ],
                "conversation_id": conv_id,
            },
            headers={"Origin": "http://localhost:5173"},
        )
        assert r2.status_code == 200
        b2 = r2.json()
        assert b2["conversation_id"] == conv_id
        assert b2["conversation_title"] == "What are indexes?"

        convs = client.get("/conversations")
        assert convs.status_code == 200
        assert len(convs.json()["conversations"]) == 1

        detail = client.get(f"/conversations/{conv_id}")
        assert detail.status_code == 200
        msgs = detail.json()["messages"]
        assert [m["seq"] for m in msgs] == [1, 2, 3, 4]
        assert msgs[1]["payload"]["citations"] == b1["citations"]
        assert msgs[1]["payload"]["citations"][0]["page_title"] == "CREATE INDEX"

        # 4. Another user passing conv_id gets 404 BEFORE invoking RAG/LLM.
        calls_before = (llm.calls, retriever.calls)
        client.cookies.clear()
        client.cookies.set(SESSION_COOKIE_NAME, tok2)
        r_forbidden = client.post(
            "/ask",
            json={
                "question": "What are indexes?",
                "dialect": "sqlite",
                "history": [],
                "conversation_id": conv_id,
            },
            headers={"Origin": "http://localhost:5173"},
        )
        assert r_forbidden.status_code == 404
        assert (llm.calls, retriever.calls) == calls_before


def test_conversations_crud_auth_csrf_validation_and_rename_timestamp():
    store = InMemoryStore()
    app = create_app(
        settings_override=_make_settings(configured=True),
        skip_startup_validation=True,
        store_override=store,
    )
    u1 = store.upsert_user("sub-1", "u1@example.com", "User One", "")
    u2 = store.upsert_user("sub-2", "u2@example.com", "User Two", "")
    tok1 = store.create_session(u1.id, ttl_days=30)
    tok2 = store.create_session(u2.id, ttl_days=30)

    c_old = store.append_conversation_turn(
        u1.id, None, "First chat", "q1", "a1", {"kind": "answer", "covered": True, "answer": "a1", "citations": [], "dialect": "sqlite", "example": None}
    )
    time.sleep(0.01)
    c_new = store.append_conversation_turn(
        u1.id, None, "Second chat", "q2", "a2", {"kind": "answer", "covered": True, "answer": "a2", "citations": [], "dialect": "sqlite", "example": None}
    )
    assert c_old is not None and c_new is not None

    with TestClient(app) as client:
        # Unauthenticated -> 401.
        assert client.get("/conversations").status_code == 401
        assert client.get(f"/conversations/{c_old.id}").status_code == 401
        assert (
            client.patch(
                f"/conversations/{c_old.id}",
                json={"title": "Renamed"},
                headers={"Origin": "http://localhost:5173"},
            ).status_code
            == 401
        )
        assert (
            client.delete(
                f"/conversations/{c_old.id}",
                headers={"Origin": "http://localhost:5173"},
            ).status_code
            == 401
        )

        # Signed in as u1.
        client.cookies.set(SESSION_COOKIE_NAME, tok1)

        # Ordered by updated_at DESC and limit respected.
        r_list = client.get("/conversations")
        assert r_list.status_code == 200
        assert [c["id"] for c in r_list.json()["conversations"]] == [c_new.id, c_old.id]
        r_lim = client.get("/conversations?limit=1")
        assert [c["id"] for c in r_lim.json()["conversations"]] == [c_new.id]

        # CSRF rejection on PATCH and DELETE.
        assert (
            client.patch(
                f"/conversations/{c_old.id}",
                json={"title": "Renamed"},
                headers={"Origin": "https://evil.example"},
            ).status_code
            == 403
        )
        assert (
            client.delete(
                f"/conversations/{c_old.id}",
                headers={"Origin": "https://evil.example"},
            ).status_code
            == 403
        )

        # Title validation: blank and > 120 chars rejected (422).
        assert (
            client.patch(
                f"/conversations/{c_old.id}",
                json={"title": "   "},
                headers={"Origin": "http://localhost:5173"},
            ).status_code
            == 422
        )
        assert (
            client.patch(
                f"/conversations/{c_old.id}",
                json={"title": "a" * 121},
                headers={"Origin": "http://localhost:5173"},
            ).status_code
            == 422
        )

        # Valid rename preserves updated_at and order.
        r_patch = client.patch(
            f"/conversations/{c_old.id}",
            json={"title": "  Renamed First Chat  "},
            headers={"Origin": "http://localhost:5173"},
        )
        assert r_patch.status_code == 200
        patched = r_patch.json()
        assert patched["title"] == "Renamed First Chat"
        assert patched["updated_at"] == c_old.updated_at

        r_list_after = client.get("/conversations")
        assert [c["id"] for c in r_list_after.json()["conversations"]] == [c_new.id, c_old.id]

        # Cross-user access -> 404.
        client.cookies.clear()
        client.cookies.set(SESSION_COOKIE_NAME, tok2)
        assert client.get(f"/conversations/{c_old.id}").status_code == 404
        assert (
            client.patch(
                f"/conversations/{c_old.id}",
                json={"title": "Steal"},
                headers={"Origin": "http://localhost:5173"},
            ).status_code
            == 404
        )
        assert (
            client.delete(
                f"/conversations/{c_old.id}",
                headers={"Origin": "http://localhost:5173"},
            ).status_code
            == 404
        )

        # Delete as owner -> 200 and subsequent GET -> 404.
        client.cookies.clear()
        client.cookies.set(SESSION_COOKIE_NAME, tok1)
        r_del = client.delete(
            f"/conversations/{c_old.id}",
            headers={"Origin": "http://localhost:5173"},
        )
        assert r_del.status_code == 200
        assert r_del.json() == {"deleted": True, "id": c_old.id}
        assert client.get(f"/conversations/{c_old.id}").status_code == 404


def test_conversations_unconfigured_returns_503():
    app = create_app(
        settings_override=_make_settings(configured=False),
        skip_startup_validation=True,
    )
    with TestClient(app) as client:
        assert client.get("/conversations").status_code == 503
