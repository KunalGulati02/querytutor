"""Offline tests for Google OAuth2 (PKCE), session cookies, CSRF, and progress persistence."""

from __future__ import annotations

import base64
from datetime import datetime, timedelta, timezone
import hashlib
import json
import time
from typing import Any, Dict, List, Optional
from urllib.parse import parse_qs, urlparse

from fastapi.testclient import TestClient
import httpx

from backend.auth import (
    OAUTH_STATE_COOKIE_NAME,
    SESSION_COOKIE_NAME,
    _sign_oauth_state,
    merge_learner_progress,
)
from backend.config import Settings
from backend.db import InMemoryStore, PostgresStore, hash_session_token
from backend.main import create_app


def _make_settings(*, configured: bool = True, public_origin: str = "http://localhost:5173") -> Settings:
    if configured:
        return Settings(
            LLM_PROVIDER="mock",
            DATABASE_URL="postgresql://user:pass@localhost:5432/querytutor",
            GOOGLE_CLIENT_ID="test-google-client-id",
            GOOGLE_CLIENT_SECRET="test-google-client-secret",
            AUTH_SESSION_SECRET="test-session-secret-0123456789abcdef",
            APP_PUBLIC_ORIGIN=public_origin,
            CORS_ORIGINS="http://localhost:5173,http://127.0.0.1:5173",
            AUTH_SESSION_TTL_DAYS=30,
        )
    return Settings(
        LLM_PROVIDER="mock",
        DATABASE_URL="",
        GOOGLE_CLIENT_ID="",
        GOOGLE_CLIENT_SECRET="",
        AUTH_SESSION_SECRET="",
        CORS_ORIGINS="http://localhost:5173",
    )


class _SpyStore(InMemoryStore):
    def __init__(self) -> None:
        super().__init__()
        self.get_session_calls = 0

    def get_session_user(self, raw_token: str):
        self.get_session_calls += 1
        return super().get_session_user(raw_token)


class _FakeAsyncClient:
    def __init__(self, responses: Dict[str, tuple[int, Dict[str, Any]]], captured_posts: List[Dict[str, Any]]):
        self._responses = responses
        self._captured_posts = captured_posts

    async def __aenter__(self) -> "_FakeAsyncClient":
        return self

    async def __aexit__(self, exc_type, exc, tb) -> None:
        return None

    async def post(self, url: str, data: Optional[Dict[str, Any]] = None, **kwargs: Any) -> httpx.Response:
        self._captured_posts.append({"url": url, "data": data or {}})
        status, payload = self._responses[url]
        return httpx.Response(status_code=status, json=payload)

    async def get(self, url: str, headers: Optional[Dict[str, str]] = None, **kwargs: Any) -> httpx.Response:
        status, payload = self._responses[url]
        return httpx.Response(status_code=status, json=payload)


def test_unconfigured_auth_behavior():
    app = create_app(
        settings_override=_make_settings(configured=False),
        skip_startup_validation=True,
    )
    with TestClient(app) as client:
        me = client.get("/auth/me")
        assert me.status_code == 200
        assert me.headers.get("cache-control") == "no-store"
        assert me.json() == {"auth_enabled": False, "authenticated": False, "user": None}

        login = client.get("/auth/google/login", follow_redirects=False)
        assert login.status_code == 503

        prog = client.get("/progress")
        assert prog.status_code == 503


def test_postgres_store_lazy_and_health_db_free():
    # Instantiating PostgresStore with an unreachable URL must not connect during app startup or /health.
    pg_store = PostgresStore("postgresql://invalid:invalid@127.0.0.1:1/nonexistent")
    app = create_app(
        settings_override=_make_settings(configured=True),
        skip_startup_validation=True,
        store_override=pg_store,
    )
    with TestClient(app) as client:
        health = client.get("/health")
        assert health.status_code == 200
        assert pg_store._pool is None
        assert pg_store._schema_initialized is False


def test_oauth_login_pkce_state_tampering_expiry_and_callback(monkeypatch):
    store = _SpyStore()
    settings = _make_settings(configured=True, public_origin="http://localhost:5173")
    app = create_app(
        settings_override=settings,
        skip_startup_validation=True,
        store_override=store,
    )

    captured_posts: List[Dict[str, Any]] = []
    fake_responses = {
        "https://oauth2.googleapis.com/token": (200, {"access_token": "google-access-tok"}),
        "https://openidconnect.googleapis.com/v1/userinfo": (
            200,
            {
                "sub": "google-sub-123",
                "email": "learner@example.com",
                "email_verified": True,
                "name": "Ada Lovelace",
                "picture": "https://example.com/avatar.png",
            },
        ),
    }
    monkeypatch.setattr(
        "backend.auth.httpx.AsyncClient",
        lambda **kwargs: _FakeAsyncClient(fake_responses, captured_posts),
    )

    with TestClient(app) as client:
        # 1. Login generates state, PKCE S256 challenge, and HttpOnly state cookie.
        login_resp = client.get("/auth/google/login", follow_redirects=False)
        assert login_resp.status_code == 302
        loc = urlparse(login_resp.headers["location"])
        assert loc.netloc == "accounts.google.com"
        q = parse_qs(loc.query)
        assert q["code_challenge_method"] == ["S256"]
        assert q["redirect_uri"] == ["http://localhost:5173/api/auth/google/callback"]
        assert q["scope"] == ["openid email profile"]
        state = q["state"][0]
        challenge = q["code_challenge"][0]
        state_cookie = login_resp.cookies.get(OAUTH_STATE_COOKIE_NAME)
        assert state_cookie

        # 2. Tampered state cookie is rejected and clears cookie.
        tampered = state_cookie[:-4] + ("aaaa" if state_cookie.endswith("ffff") else "ffff")
        client.cookies.clear()
        client.cookies.set(OAUTH_STATE_COOKIE_NAME, tampered)
        bad_cb = client.get(
            f"/auth/google/callback?code=abc&state={state}",
            follow_redirects=False,
        )
        assert bad_cb.status_code == 302
        assert bad_cb.headers["location"] == "/?auth_error=oauth_failed"

        # 3. Expired state cookie is rejected.
        expired_cookie = _sign_oauth_state(
            {"state": state, "code_verifier": "v" * 64, "iat": int(time.time()) - 900},
            settings.auth_session_secret,
        )
        client.cookies.clear()
        client.cookies.set(OAUTH_STATE_COOKIE_NAME, expired_cookie)
        exp_cb = client.get(
            f"/auth/google/callback?code=abc&state={state}",
            follow_redirects=False,
        )
        assert exp_cb.status_code == 302
        assert exp_cb.headers["location"] == "/?auth_error=oauth_failed"

        # 4. Cancelled login redirects with auth_error=cancelled.
        cancel_cb = client.get(
            "/auth/google/callback?error=access_denied",
            follow_redirects=False,
        )
        assert cancel_cb.status_code == 302
        assert cancel_cb.headers["location"] == "/?auth_error=cancelled"

        # 5. Valid callback exchanges code + PKCE verifier, stores SHA-256 hash, sets HttpOnly session cookie.
        client.cookies.clear()
        client.cookies.set(OAUTH_STATE_COOKIE_NAME, state_cookie)
        ok_cb = client.get(
            f"/auth/google/callback?code=auth-code-1&state={state}",
            follow_redirects=False,
        )
        assert ok_cb.status_code == 302
        assert ok_cb.headers["location"] == "/"

        raw_session = ok_cb.cookies.get(SESSION_COOKIE_NAME)
        assert raw_session
        set_cookie_headers = ok_cb.headers.get_list("set-cookie")
        session_cookie_hdr = [h for h in set_cookie_headers if h.startswith(f"{SESSION_COOKIE_NAME}=")][0]
        assert "HttpOnly" in session_cookie_hdr
        assert "SameSite=lax" in session_cookie_hdr or "SameSite=Lax" in session_cookie_hdr
        assert "Secure" not in session_cookie_hdr  # http://localhost

        # Verify PKCE verifier sent to Google matches challenge.
        assert len(captured_posts) == 1
        sent_verifier = captured_posts[0]["data"]["code_verifier"]
        expected_challenge = (
            base64.urlsafe_b64encode(hashlib.sha256(sent_verifier.encode("ascii")).digest())
            .rstrip(b"=")
            .decode("ascii")
        )
        assert expected_challenge == challenge

        # Raw token must NOT be stored; only its SHA-256 hash is stored.
        assert raw_session not in store._sessions
        assert hash_session_token(raw_session) in store._sessions

        # /auth/me succeeds with the session cookie.
        me = client.get("/auth/me")
        assert me.status_code == 200
        assert me.json() == {
            "auth_enabled": True,
            "authenticated": True,
            "user": {
                "id": me.json()["user"]["id"],
                "email": "learner@example.com",
                "name": "Ada Lovelace",
                "avatar_url": "https://example.com/avatar.png",
            },
        }


def test_https_origin_sets_secure_cookie():
    settings = _make_settings(configured=True, public_origin="https://querytutor.vercel.app")
    app = create_app(
        settings_override=settings,
        skip_startup_validation=True,
        store_override=InMemoryStore(),
    )
    with TestClient(app) as client:
        resp = client.get("/auth/google/login", follow_redirects=False)
        assert resp.status_code == 302
        cookie_hdr = [h for h in resp.headers.get_list("set-cookie") if h.startswith(f"{OAUTH_STATE_COOKIE_NAME}=")][0]
        assert "Secure" in cookie_hdr


def test_auth_me_missing_invalid_expired_and_logout_csrf():
    store = _SpyStore()
    settings = _make_settings(configured=True)
    app = create_app(
        settings_override=settings,
        skip_startup_validation=True,
        store_override=store,
    )
    user = store.upsert_user("sub-1", "u@example.com", "User One", "")
    valid_token = store.create_session(user.id, ttl_days=30)

    # Insert an expired session directly.
    expired_token = "expired-raw-token"
    store._sessions[hash_session_token(expired_token)] = (
        user.id,
        datetime.now(timezone.utc) - timedelta(minutes=5),
    )

    with TestClient(app) as client:
        # Missing cookie must NOT query store.
        r_missing = client.get("/auth/me")
        assert r_missing.status_code == 200
        assert r_missing.json() == {"auth_enabled": True, "authenticated": False, "user": None}
        assert store.get_session_calls == 0

        # Invalid cookie.
        client.cookies.set(SESSION_COOKIE_NAME, "not-a-real-token")
        r_invalid = client.get("/auth/me")
        assert r_invalid.status_code == 200
        assert r_invalid.json()["authenticated"] is False

        # Expired cookie is evicted.
        client.cookies.set(SESSION_COOKIE_NAME, expired_token)
        r_exp = client.get("/auth/me")
        assert r_exp.status_code == 200
        assert r_exp.json()["authenticated"] is False
        assert hash_session_token(expired_token) not in store._sessions

        # Valid cookie works, logout rejects cross-origin CSRF and accepts same-origin.
        client.cookies.set(SESSION_COOKIE_NAME, valid_token)
        csrf_bad = client.post("/auth/logout", headers={"Origin": "https://evil.example"})
        assert csrf_bad.status_code == 403
        assert hash_session_token(valid_token) in store._sessions

        csrf_missing = client.post("/auth/logout")
        assert csrf_missing.status_code == 403

        logout_ok = client.post("/auth/logout", headers={"Origin": "http://localhost:5173"})
        assert logout_ok.status_code == 200
        assert logout_ok.json() == {"ok": True}
        assert hash_session_token(valid_token) not in store._sessions


def test_progress_endpoints_auth_validation_and_merge():
    store = InMemoryStore()
    settings = _make_settings(configured=True)
    app = create_app(
        settings_override=settings,
        skip_startup_validation=True,
        store_override=store,
    )
    user = store.upsert_user("sub-2", "p@example.com", "Progress User", "")
    token = store.create_session(user.id, ttl_days=30)

    with TestClient(app) as client:
        # Unauthenticated -> 401.
        assert client.get("/progress").status_code == 401
        assert (
            client.put("/progress", json={"version": 1}, headers={"Origin": "http://localhost:5173"}).status_code
            == 401
        )
        assert (
            client.post("/progress/merge", json={"version": 1}, headers={"Origin": "http://localhost:5173"}).status_code
            == 401
        )

        client.cookies.set(SESSION_COOKIE_NAME, token)

        # Initial GET /progress returns empty default.
        r0 = client.get("/progress")
        assert r0.status_code == 200
        assert r0.headers.get("cache-control") == "no-store"
        assert r0.json() == {
            "version": 1,
            "completedTopicIds": [],
            "practiceProgress": {},
            "attemptLog": [],
        }

        # CSRF check on PUT /progress.
        r_csrf = client.put(
            "/progress",
            json={"version": 1, "completedTopicIds": [], "practiceProgress": {}, "attemptLog": []},
            headers={"Origin": "https://attacker.example"},
        )
        assert r_csrf.status_code == 403

        # Validation limits (422): extra field, SQL too long, invalid status.
        assert (
            client.put(
                "/progress",
                json={"version": 1, "extraField": 123},
                headers={"Origin": "http://localhost:5173"},
            ).status_code
            == 422
        )
        assert (
            client.put(
                "/progress",
                json={
                    "version": 1,
                    "completedTopicIds": [],
                    "practiceProgress": {
                        "ex-01": {
                            "status": "solved",
                            "hintsRevealed": 0,
                            "usedSolutionHint": False,
                            "attempts": 1,
                            "lastSql": "x" * 8001,
                        }
                    },
                    "attemptLog": [],
                },
                headers={"Origin": "http://localhost:5173"},
            ).status_code
            == 422
        )

        # Save initial server state.
        server_payload = {
            "version": 1,
            "completedTopicIds": ["select-basics"],
            "practiceProgress": {
                "ex-01": {
                    "status": "solved_with_help",
                    "hintsRevealed": 2,
                    "usedSolutionHint": True,
                    "attempts": 3,
                    "lastSql": "SELECT * FROM students;",
                },
                "ex-02": {
                    "status": "solved",
                    "hintsRevealed": 0,
                    "usedSolutionHint": False,
                    "attempts": 1,
                    "lastSql": "SELECT name FROM students;",
                },
            },
            "attemptLog": [
                {
                    "exerciseId": "ex-01",
                    "topicId": "select-basics",
                    "timestamp": "2026-12-20T10:00:00Z",
                    "status": "passed",
                    "hintsRevealed": 2,
                    "usedSolutionHint": True,
                }
            ],
        }
        r_put = client.put(
            "/progress",
            json=server_payload,
            headers={"Origin": "http://localhost:5173"},
        )
        assert r_put.status_code == 200
        assert r_put.json() == server_payload

        # Merge guest state: ex-01 upgrades from solved_with_help -> solved cleanly;
        # ex-02 stays solved cleanly even though guest only had unsolved.
        guest_payload = {
            "version": 1,
            "completedTopicIds": ["filtering-sorting", "select-basics"],
            "practiceProgress": {
                "ex-01": {
                    "status": "solved",
                    "hintsRevealed": 0,
                    "usedSolutionHint": False,
                    "attempts": 1,
                    "lastSql": "SELECT id, name FROM students;",
                },
                "ex-02": {
                    "status": "unsolved",
                    "hintsRevealed": 1,
                    "usedSolutionHint": False,
                    "attempts": 2,
                    "lastSql": "SELECT wrong FROM students;",
                },
            },
            "attemptLog": [
                # Duplicate of server entry: must be deduplicated.
                {
                    "exerciseId": "ex-01",
                    "topicId": "select-basics",
                    "timestamp": "2026-12-20T10:00:00Z",
                    "status": "passed",
                    "hintsRevealed": 2,
                    "usedSolutionHint": True,
                },
                {
                    "exerciseId": "ex-01",
                    "topicId": "select-basics",
                    "timestamp": "2026-12-21T11:00:00Z",
                    "status": "passed",
                    "hintsRevealed": 0,
                    "usedSolutionHint": False,
                },
            ],
        }
        r_merge1 = client.post(
            "/progress/merge",
            json=guest_payload,
            headers={"Origin": "http://localhost:5173"},
        )
        assert r_merge1.status_code == 200
        merged = r_merge1.json()
        assert merged["completedTopicIds"] == ["filtering-sorting", "select-basics"]
        assert merged["practiceProgress"]["ex-01"] == {
            "status": "solved",
            "hintsRevealed": 2,
            "usedSolutionHint": False,
            "attempts": 3,
            "lastSql": "SELECT id, name FROM students;",
        }
        assert merged["practiceProgress"]["ex-02"] == {
            "status": "solved",
            "hintsRevealed": 1,
            "usedSolutionHint": False,
            "attempts": 2,
            "lastSql": "SELECT name FROM students;",
        }
        assert len(merged["attemptLog"]) == 2

        # Idempotency: re-merging the same payload produces the exact identical result.
        r_merge2 = client.post(
            "/progress/merge",
            json=guest_payload,
            headers={"Origin": "http://localhost:5173"},
        )
        assert r_merge2.status_code == 200
        assert r_merge2.json() == merged


def test_merge_attempt_log_500_cap():
    server = {
        "version": 1,
        "completedTopicIds": [],
        "practiceProgress": {},
        "attemptLog": [
            {
                "exerciseId": "ex-01",
                "topicId": "select-basics",
                "timestamp": f"2026-12-01T00:{i // 60:02d}:{i % 60:02d}Z",
                "status": "wrong_answer",
                "hintsRevealed": 0,
                "usedSolutionHint": False,
            }
            for i in range(400)
        ],
    }
    guest = {
        "version": 1,
        "completedTopicIds": [],
        "practiceProgress": {},
        "attemptLog": [
            {
                "exerciseId": "ex-02",
                "topicId": "select-basics",
                "timestamp": f"2026-12-02T00:{i // 60:02d}:{i % 60:02d}Z",
                "status": "passed",
                "hintsRevealed": 0,
                "usedSolutionHint": False,
            }
            for i in range(200)
        ],
    }
    merged = merge_learner_progress(server, guest)
    assert len(merged["attemptLog"]) == 500
    assert merged["attemptLog"][-1]["timestamp"] == "2026-12-02T00:03:19Z"
    assert merged["attemptLog"][0]["timestamp"] == "2026-12-01T00:01:40Z"
