"""Offline tests for page-tagged SQL PDF attachments in POST /ask and conversations."""

from __future__ import annotations

import json
from typing import Any, Dict, List

from fastapi.testclient import TestClient

from backend.auth import SESSION_COOKIE_NAME
from backend.config import Settings
from backend.db import InMemoryStore
from backend.llm import LLMResponse, LLMService
from backend.main import create_app
from backend.rag.qa import (
    NOT_COVERED_MESSAGE,
    QA_ATTACHMENT_SYSTEM_PROMPT,
    QA_SYSTEM_PROMPT,
    answer_question,
    verify_and_prune_citation_support,
)
from backend.retrieval.query_rewriter import (
    QUERY_REWRITE_ATTACHMENT_SYSTEM_PROMPT,
    QUERY_REWRITE_SYSTEM_PROMPT,
)
from backend.retrieval.retriever import RetrievedChunk


def _make_settings(*, ask_cache: bool = True, query_rewrite: bool = False) -> Settings:
    return Settings(
        LLM_PROVIDER="mock",
        DATABASE_URL="postgresql://user:pass@localhost:5432/querytutor",
        GOOGLE_CLIENT_ID="test-google-client-id",
        GOOGLE_CLIENT_SECRET="test-google-client-secret",
        AUTH_SESSION_SECRET="test-session-secret-0123456789abcdef",
        APP_PUBLIC_ORIGIN="http://localhost:5173",
        CORS_ORIGINS="http://localhost:5173,http://127.0.0.1:5173",
        QUERY_REWRITE_ENABLED=query_rewrite,
        ASK_CACHE_ENABLED=ask_cache,
    )


class _RecordingLLM(LLMService):
    def __init__(self) -> None:
        self.calls: List[Dict[str, Any]] = []
        self.answer_text = (
            "For lab3.pdf, p. 2, filter the enrollments table by student_id using WHERE [1]."
        )

    def generate(
        self,
        system_prompt: str,
        user_prompt: str,
        temperature: float = 0.0,
        max_tokens: int = 1200,
        json_mode: bool = False,
    ) -> LLMResponse:
        self.calls.append(
            {
                "system_prompt": system_prompt,
                "user_prompt": user_prompt,
            }
        )
        if system_prompt in (
            QUERY_REWRITE_SYSTEM_PROMPT,
            QUERY_REWRITE_ATTACHMENT_SYSTEM_PROMPT,
        ):
            return LLMResponse(
                text=json.dumps(
                    {
                        "intent": "sql_question",
                        "standalone_question": "How do I filter rows with WHERE?",
                        "alternatives": ["SELECT WHERE filter SQLite"],
                        "reply": None,
                    }
                ),
                model="stub",
                input_tokens=5,
                output_tokens=10,
            )
        return LLMResponse(
            text=json.dumps(
                {
                    "covered": True,
                    "answer": self.answer_text,
                    "citations": [1],
                    "example": None,
                }
            ),
            model="stub",
            input_tokens=10,
            output_tokens=20,
        )


class _StubRetriever:
    def retrieve(self, query: str, **kwargs: object) -> List[RetrievedChunk]:
        return [
            RetrievedChunk(
                chunk_id="c1",
                text="The WHERE clause filters rows returned by a SELECT statement.",
                page_slug="lang_select",
                page_title="SELECT",
                heading_path="3. WHERE",
                topic_tag="where",
                dialect="sqlite",
                source_url="https://sqlite.org/lang_select.html",
                weight=1.0,
                vector_score=0.9,
                bm25_score=5.0,
                final_score=0.95,
            )
        ]


def test_attachment_validation_and_filename_sanitization():
    store = InMemoryStore()
    llm = _RecordingLLM()
    app = create_app(
        settings_override=_make_settings(),
        llm_override=llm,
        retriever_override=_StubRetriever(),  # type: ignore[arg-type]
        skip_startup_validation=True,
        store_override=store,
    )
    with TestClient(app) as client:
        # Blank total text -> 422
        assert (
            client.post(
                "/ask",
                json={
                    "question": "Solve Q1",
                    "attachment": {
                        "filename": "lab.pdf",
                        "page_count": 1,
                        "pages": [{"page": 1, "text": "   "}],
                    },
                },
            ).status_code
            == 422
        )

        # > 12,000 total chars -> 422
        assert (
            client.post(
                "/ask",
                json={
                    "question": "Solve Q1",
                    "attachment": {
                        "filename": "lab.pdf",
                        "page_count": 2,
                        "pages": [
                            {"page": 1, "text": "a" * 6001},
                            {"page": 2, "text": "b" * 6000},
                        ],
                    },
                },
            ).status_code
            == 422
        )

        # Duplicate page numbers -> 422
        assert (
            client.post(
                "/ask",
                json={
                    "question": "Solve Q1",
                    "attachment": {
                        "filename": "lab.pdf",
                        "page_count": 2,
                        "pages": [
                            {"page": 1, "text": "SELECT 1;"},
                            {"page": 1, "text": "SELECT 2;"},
                        ],
                    },
                },
            ).status_code
            == 422
        )

        # page_count / page out of 1..15 -> 422
        assert (
            client.post(
                "/ask",
                json={
                    "question": "Solve Q1",
                    "attachment": {
                        "filename": "lab.pdf",
                        "page_count": 16,
                        "pages": [{"page": 1, "text": "SELECT 1;"}],
                    },
                },
            ).status_code
            == 422
        )
        assert (
            client.post(
                "/ask",
                json={
                    "question": "Solve Q1",
                    "attachment": {
                        "filename": "lab.pdf",
                        "page_count": 1,
                        "pages": [{"page": 16, "text": "SELECT 1;"}],
                    },
                },
            ).status_code
            == 422
        )

        # Filename sanitization: strips path traversal and control chars, falls back to attachment.pdf
        r_san = client.post(
            "/ask",
            json={
                "question": "Solve Q1",
                "attachment": {
                    "filename": "../../\x00lab3.pdf\n",
                    "page_count": 1,
                    "pages": [{"page": 1, "text": "CREATE TABLE enrollments (student_id INT);"}],
                },
            },
        )
        assert r_san.status_code == 200
        assert r_san.json()["active_attachment"]["filename"] == "lab3.pdf"

        r_fallback = client.post(
            "/ask",
            json={
                "question": "Solve Q1",
                "attachment": {
                    "filename": "/../   ",
                    "page_count": 1,
                    "pages": [{"page": 1, "text": "CREATE TABLE enrollments (student_id INT);"}],
                },
            },
        )
        assert r_fallback.status_code == 200
        assert r_fallback.json()["active_attachment"]["filename"] == "attachment.pdf"


def test_attachment_bypasses_ask_cache_and_isolates_prompt():
    store = InMemoryStore()
    llm = _RecordingLLM()
    app = create_app(
        settings_override=_make_settings(ask_cache=True, query_rewrite=True),
        llm_override=llm,
        retriever_override=_StubRetriever(),  # type: ignore[arg-type]
        skip_startup_validation=True,
        store_override=store,
    )
    u1 = store.upsert_user("sub-1", "u1@example.com", "User One", "")
    tok1 = store.create_session(u1.id, ttl_days=30)

    with TestClient(app) as client:
        # 1. Normal request populates ask_cache and returns active_attachment=None
        r_norm1 = client.post("/ask", json={"question": "How does WHERE filter rows?"})
        assert r_norm1.status_code == 200
        assert r_norm1.json()["active_attachment"] is None
        calls_after_norm1 = len(llm.calls)

        # Second identical normal request hits ask_cache (0 new QA LLM calls)
        r_norm2 = client.post("/ask", json={"question": "How does WHERE filter rows?"})
        assert r_norm2.status_code == 200
        assert len(llm.calls) == calls_after_norm1

        # 2. Signed-in request with SAME question + attachment MUST bypass ask_cache read & write
        client.cookies.set(SESSION_COOKIE_NAME, tok1)
        r_att = client.post(
            "/ask",
            json={
                "question": "How does WHERE filter rows?",
                "attachment": {
                    "filename": "lab3.pdf",
                    "page_count": 2,
                    "pages": [
                        {"page": 1, "text": "Schema: enrollments(student_id, course_id)"},
                        {"page": 2, "text": "Q1: Filter enrollments by student_id."},
                    ],
                },
            },
            headers={"Origin": "http://localhost:5173"},
        )
        assert r_att.status_code == 200
        body_att = r_att.json()
        conv_id = body_att["conversation_id"]
        assert body_att["active_attachment"]["saved"] is True
        assert "lab3.pdf" in body_att["answer"]
        assert len(body_att["citations"]) == 1
        assert len(llm.calls) > calls_after_norm1

        # Inspect prompts: attachment prompts used when attachment is active, normal prompts untouched
        rewrite_call = llm.calls[-2]
        qa_call = llm.calls[-1]
        assert rewrite_call["system_prompt"] == QUERY_REWRITE_ATTACHMENT_SYSTEM_PROMPT
        assert "<attached_context_snippet>" in rewrite_call["user_prompt"]
        assert qa_call["system_prompt"] == QA_ATTACHMENT_SYSTEM_PROMPT
        assert "<user_attachment filename=\"lab3.pdf\"" in qa_call["user_prompt"]
        assert "[Page 2]" in qa_call["user_prompt"]
        assert qa_call["user_prompt"].index("</context>") < qa_call["user_prompt"].index("<user_attachment")

        # 3. Follow-up with SAME question + conversation_id auto-loads saved attachment and bypasses ask_cache
        calls_before_followup = len(llm.calls)
        r_follow = client.post(
            "/ask",
            json={
                "question": "How does WHERE filter rows?",
                "conversation_id": conv_id,
            },
            headers={"Origin": "http://localhost:5173"},
        )
        assert r_follow.status_code == 200
        assert r_follow.json()["active_attachment"]["id"] == body_att["active_attachment"]["id"]
        assert len(llm.calls) > calls_before_followup


def test_save_attachment_dedupe_ephemeral_detach_and_cascade():
    store = InMemoryStore()
    llm = _RecordingLLM()
    app = create_app(
        settings_override=_make_settings(ask_cache=False),
        llm_override=llm,
        retriever_override=_StubRetriever(),  # type: ignore[arg-type]
        skip_startup_validation=True,
        store_override=store,
    )
    u1 = store.upsert_user("sub-1", "u1@example.com", "User One", "")
    u2 = store.upsert_user("sub-2", "u2@example.com", "User Two", "")
    tok1 = store.create_session(u1.id, ttl_days=30)
    tok2 = store.create_session(u2.id, ttl_days=30)

    att_payload = {
        "filename": "lab3.pdf",
        "page_count": 2,
        "pages": [
            {"page": 1, "text": "CREATE TABLE enrollments (student_id INT);"},
            {"page": 2, "text": "Q2: Filter enrollments by student_id."},
        ],
    }

    with TestClient(app) as client:
        # Guest writes nothing
        r_guest = client.post(
            "/ask",
            json={"question": "Solve Q2", "attachment": att_payload},
        )
        assert r_guest.status_code == 200
        assert r_guest.json()["active_attachment"]["saved"] is False
        assert r_guest.json()["active_attachment"]["id"] is None
        assert store.list_conversations(u1.id) == []

        # Signed in + save_attachment=True
        client.cookies.set(SESSION_COOKIE_NAME, tok1)
        r1 = client.post(
            "/ask",
            json={"question": "Solve Q1", "attachment": att_payload, "save_attachment": True},
            headers={"Origin": "http://localhost:5173"},
        )
        assert r1.status_code == 200
        conv_id = r1.json()["conversation_id"]
        att_id = r1.json()["active_attachment"]["id"]
        assert att_id is not None

        # Re-sending identical file on same chat deduplicates (reuses same att_id)
        r1_dup = client.post(
            "/ask",
            json={
                "question": "Solve Q2",
                "conversation_id": conv_id,
                "attachment": att_payload,
                "save_attachment": True,
            },
            headers={"Origin": "http://localhost:5173"},
        )
        assert r1_dup.status_code == 200
        assert r1_dup.json()["active_attachment"]["id"] == att_id
        assert len(store.list_conversation_attachments(u1.id, conv_id)) == 1

        # GET /conversations stays lightweight (no pages), GET /conversations/{id} includes attachments & user metadata only
        list_resp = client.get("/conversations").json()
        assert "pages" not in json.dumps(list_resp)

        detail_resp = client.get(f"/conversations/{conv_id}").json()
        assert len(detail_resp["attachments"]) == 1
        assert detail_resp["attachments"][0]["pages"][1]["page"] == 2
        user_msg_payload = detail_resp["messages"][0]["payload"]
        assert user_msg_payload["attachment"]["id"] == att_id
        assert "pages" not in user_msg_payload["attachment"]

        # save_attachment=False does NOT insert into conversation_attachments
        ephemeral_att = {
            "filename": "temp.pdf",
            "page_count": 1,
            "pages": [{"page": 1, "text": "Temporary worksheet text"}],
        }
        r_eph = client.post(
            "/ask",
            json={
                "question": "Check temp.pdf",
                "conversation_id": conv_id,
                "attachment": ephemeral_att,
                "save_attachment": False,
            },
            headers={"Origin": "http://localhost:5173"},
        )
        assert r_eph.status_code == 200
        assert r_eph.json()["active_attachment"]["saved"] is False
        assert r_eph.json()["active_attachment"]["id"] is None
        assert len(store.list_conversation_attachments(u1.id, conv_id)) == 1

        # Detach endpoint: 401 unauthenticated, 403 CSRF, 404 cross-user, 200 owner
        client.cookies.clear()
        assert (
            client.delete(
                f"/conversations/{conv_id}/attachments/{att_id}",
                headers={"Origin": "http://localhost:5173"},
            ).status_code
            == 401
        )
        client.cookies.set(SESSION_COOKIE_NAME, tok2)
        assert (
            client.delete(
                f"/conversations/{conv_id}/attachments/{att_id}",
                headers={"Origin": "http://localhost:5173"},
            ).status_code
            == 404
        )
        client.cookies.clear()
        client.cookies.set(SESSION_COOKIE_NAME, tok1)
        assert (
            client.delete(
                f"/conversations/{conv_id}/attachments/{att_id}",
                headers={"Origin": "https://evil.example"},
            ).status_code
            == 403
        )
        r_del_att = client.delete(
            f"/conversations/{conv_id}/attachments/{att_id}",
            headers={"Origin": "http://localhost:5173"},
        )
        assert r_del_att.status_code == 200
        assert r_del_att.json() == {
            "deleted": True,
            "id": att_id,
            "conversation_id": conv_id,
        }

        # Chat stays intact and subsequent follow-up runs without the deleted attachment
        r_after_del = client.post(
            "/ask",
            json={"question": "How does WHERE filter rows?", "conversation_id": conv_id},
            headers={"Origin": "http://localhost:5173"},
        )
        assert r_after_del.status_code == 200
        assert r_after_del.json()["active_attachment"] is None

        # Deleting conversation cascades and removes any saved attachments
        r_reattach = client.post(
            "/ask",
            json={
                "question": "Re-attach",
                "conversation_id": conv_id,
                "attachment": att_payload,
            },
            headers={"Origin": "http://localhost:5173"},
        )
        assert r_reattach.status_code == 200
        assert len(store.list_conversation_attachments(u1.id, conv_id)) == 1
        assert (
            client.delete(
                f"/conversations/{conv_id}",
                headers={"Origin": "http://localhost:5173"},
            ).status_code
            == 200
        )
        assert store.list_conversation_attachments(u1.id, conv_id) == []


class _CapturingRetriever:
    def __init__(self) -> None:
        self.queries: List[str] = []

    def retrieve(self, query: str, **kwargs: object) -> List[RetrievedChunk]:
        self.queries.append(query)
        return _StubRetriever().retrieve(query, **kwargs)


def test_turn1_attachment_uses_3500_snippet_standalone_question_and_dialect_answer():
    store = InMemoryStore()
    llm = _RecordingLLM()
    llm.answer_text = (
        "In p. 1, AUTO_INCREMENT and VARCHAR(100) are MySQL syntax; use INTEGER PRIMARY KEY and TEXT in SQLite [1].\n"
        "For Q1 on p. 2, filter enrollments by student_id with WHERE [1]."
    )
    retriever = _CapturingRetriever()
    app = create_app(
        settings_override=_make_settings(ask_cache=False, query_rewrite=True),
        llm_override=llm,
        retriever_override=retriever,  # type: ignore[arg-type]
        skip_startup_validation=True,
        store_override=store,
    )
    page1_pad = "CREATE TABLE students (id INT AUTO_INCREMENT, name VARCHAR(100)); " + ("-- schema note\n" * 45)
    assert len(page1_pad) > 600

    with TestClient(app) as client:
        resp = client.post(
            "/ask",
            json={
                "question": "Solve Q1 using SQLite and flag any dialect issues in the schema.",
                "dialect": "sqlite",
                "history": [],
                "attachment": {
                    "filename": "worksheet.pdf",
                    "page_count": 2,
                    "pages": [
                        {"page": 1, "text": page1_pad},
                        {"page": 2, "text": "Q1: Select all enrollments for student_id = 42."},
                    ],
                },
            },
        )
        assert resp.status_code == 200
        body = resp.json()
        assert body["covered"] is True
        assert "AUTO_INCREMENT" in body["answer"]
        assert "Q1" in body["answer"]
        assert len(body["citations"]) == 1

        # Rewriter saw p. 2 beyond 600 chars and turn-1 used parsed standalone_question for retrieval.
        rewrite_call = llm.calls[0]
        assert rewrite_call["system_prompt"] == QUERY_REWRITE_ATTACHMENT_SYSTEM_PROMPT
        assert "Q1: Select all enrollments for student_id = 42." in rewrite_call["user_prompt"]
        assert retriever.queries == ["How do I filter rows with WHERE?"]


def test_min_vector_floor_bypass_and_citation_pruning_with_attachment():
    llm = _RecordingLLM()
    llm.answer_text = "In p. 1, replace SERIAL with INTEGER PRIMARY KEY and TINYINT with INTEGER."
    low_chunk = RetrievedChunk(
        chunk_id="c-low",
        text="SQLite uses dynamic typing.",
        page_slug="datatype3",
        page_title="Datatypes In SQLite",
        heading_path="1. Storage Classes",
        topic_tag="select",
        dialect="sqlite",
        source_url="https://sqlite.org/datatype3.html",
        weight=1.0,
        vector_score=0.10,
        bm25_score=0.0,
        final_score=0.10,
    )

    # Without attachment: below_min_vector_floor early-refuses with 0 LLM calls.
    res_no_att = answer_question(
        question="What is SERIAL?",
        chunks=[low_chunk],
        llm=llm,
    )
    assert res_no_att.covered is False
    assert res_no_att.answer == NOT_COVERED_MESSAGE
    assert len(llm.calls) == 0

    # With attachment: does NOT early-refuse on low vector floor or empty surviving citations.
    res_with_att = answer_question(
        question="Flag dialect issues in p. 1",
        chunks=[low_chunk],
        llm=llm,
        attachment_context="<user_attachment filename=\"w.pdf\">\n[Page 1]\nSERIAL TINYINT\n</user_attachment>",
        attachment_terms_text="w.pdf\nSERIAL TINYINT",
    )
    assert len(llm.calls) == 1
    assert res_with_att.covered is True
    assert "SERIAL" in res_with_att.answer
    assert res_with_att.citations == []

    # verify_and_prune_citation_support preserves uncited dialect notes + valid [1] citation.
    from backend.rag.qa import Citation

    cit = Citation(
        index=1,
        label="SELECT — 3. WHERE",
        page_title="SELECT",
        heading_path="3. WHERE",
        source_url="https://sqlite.org/lang_select.html",
        excerpt="The WHERE clause filters rows returned by SELECT.",
    )
    pruned_ans, pruned_cits = verify_and_prune_citation_support(
        "In p. 1, replace AUTO_INCREMENT with INTEGER PRIMARY KEY. Use WHERE to filter enrollments [1].",
        [cit],
        attachment_terms_text="lab.pdf\nAUTO_INCREMENT INTEGER PRIMARY KEY enrollments",
    )
    assert "AUTO_INCREMENT" in pruned_ans
    assert "WHERE" in pruned_ans
    assert len(pruned_cits) == 1


def test_attachment_suppresses_mismatched_example_while_regular_qa_keeps_example():
    class _ExampleLLM(LLMService):
        def generate(
            self,
            system_prompt: str,
            user_prompt: str,
            temperature: float = 0.0,
            max_tokens: int = 1200,
            json_mode: bool = False,
        ) -> LLMResponse:
            return LLMResponse(
                text=json.dumps(
                    {
                        "covered": True,
                        "answer": "Use WHERE to filter rows [1].",
                        "used_indices": [1],
                        "example": {
                            "dataset_id": "school",
                            "sql": "SELECT name FROM students LIMIT 5;",
                        },
                    }
                ),
                model="stub",
                input_tokens=10,
                output_tokens=20,
            )

    chunk = _StubRetriever().retrieve("where")[0]
    llm = _ExampleLLM()

    # Regular (non-attachment) QA still returns the validated practice example.
    regular_res = answer_question(question="How do I filter rows?", chunks=[chunk], llm=llm)
    assert regular_res.covered is True
    assert regular_res.example is not None
    assert regular_res.example.dataset_id == "school"

    # Attachment turn suppresses built-in example execution/output even if LLM emits one.
    att_res = answer_question(
        question="Solve Q1 using SQLite",
        chunks=[chunk],
        llm=llm,
        attachment_context='<user_attachment filename="w.pdf">\n[Page 1]\nWHERE Fall 2026\n</user_attachment>',
        attachment_terms_text="w.pdf\nWHERE Fall 2026",
    )
    assert att_res.covered is True
    assert att_res.example is None
    assert 'Always set "example": null when answering from <user_attachment>' in QA_ATTACHMENT_SYSTEM_PROMPT
