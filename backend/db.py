"""Persistence layer for user accounts, sessions, and learner progress."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
import hashlib
import json
import secrets
import threading
from typing import Any, Dict, Optional, Protocol
import uuid


DEFAULT_PROGRESS_STATE: Dict[str, Any] = {
    "version": 1,
    "completedTopicIds": [],
    "practiceProgress": {},
    "attemptLog": [],
}


@dataclass(frozen=True)
class UserRecord:
    """Authenticated user profile stored in the persistence layer."""

    id: str
    email: str
    name: str
    avatar_url: str


def hash_session_token(raw_token: str) -> str:
    """Return the SHA-256 hex digest of an opaque session token."""
    return hashlib.sha256(raw_token.encode("utf-8")).hexdigest()


def _empty_progress() -> Dict[str, Any]:
    return {
        "version": 1,
        "completedTopicIds": [],
        "practiceProgress": {},
        "attemptLog": [],
    }


class ProgressStore(Protocol):
    """Interface implemented by both PostgresStore and InMemoryStore."""

    def upsert_user(
        self, google_sub: str, email: str, name: str, avatar_url: str
    ) -> UserRecord: ...

    def create_session(self, user_id: str, ttl_days: int) -> str: ...

    def get_session_user(self, raw_token: str) -> Optional[UserRecord]: ...

    def delete_session(self, raw_token: str) -> None: ...

    def get_progress(self, user_id: str) -> Dict[str, Any]: ...

    def save_progress(self, user_id: str, state: Dict[str, Any]) -> Dict[str, Any]: ...

    def close(self) -> None: ...


class PostgresStore:
    """Lazy-initialized Neon Postgres store using psycopg_pool."""

    _SCHEMA_SQL = """
    CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        google_sub TEXT UNIQUE NOT NULL,
        email TEXT NOT NULL,
        name TEXT NOT NULL DEFAULT '',
        avatar_url TEXT NOT NULL DEFAULT '',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        last_login_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS sessions (
        token_hash TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        expires_at TIMESTAMPTZ NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions (user_id);
    CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions (expires_at);
    CREATE TABLE IF NOT EXISTS user_progress (
        user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        version INTEGER NOT NULL DEFAULT 1,
        completed_topic_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
        practice_progress JSONB NOT NULL DEFAULT '{}'::jsonb,
        attempt_log JSONB NOT NULL DEFAULT '[]'::jsonb,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    """

    def __init__(self, database_url: str) -> None:
        self._database_url = database_url
        self._pool: Any = None
        self._schema_initialized = False
        self._lock = threading.Lock()

    def _ensure_ready(self) -> Any:
        if self._pool is not None and self._schema_initialized:
            return self._pool
        with self._lock:
            if self._pool is None:
                from psycopg_pool import ConnectionPool

                self._pool = ConnectionPool(
                    conninfo=self._database_url,
                    min_size=0,
                    max_size=5,
                    max_idle=60,
                    kwargs={"prepare_threshold": None},
                    open=True,
                )
            if not self._schema_initialized:
                with self._pool.connection() as conn:
                    with conn.cursor() as cur:
                        cur.execute(self._SCHEMA_SQL)
                    conn.commit()
                self._schema_initialized = True
            return self._pool

    def upsert_user(
        self, google_sub: str, email: str, name: str, avatar_url: str
    ) -> UserRecord:
        pool = self._ensure_ready()
        new_id = str(uuid.uuid4())
        with pool.connection() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    INSERT INTO users (id, google_sub, email, name, avatar_url)
                    VALUES (%s, %s, %s, %s, %s)
                    ON CONFLICT (google_sub) DO UPDATE SET
                        email = EXCLUDED.email,
                        name = EXCLUDED.name,
                        avatar_url = EXCLUDED.avatar_url,
                        last_login_at = NOW()
                    RETURNING id, email, name, avatar_url
                    """,
                    (new_id, google_sub, email, name, avatar_url),
                )
                row = cur.fetchone()
            conn.commit()
        return UserRecord(id=row[0], email=row[1], name=row[2], avatar_url=row[3])

    def create_session(self, user_id: str, ttl_days: int) -> str:
        pool = self._ensure_ready()
        raw_token = secrets.token_urlsafe(32)
        token_hash = hash_session_token(raw_token)
        expires_at = datetime.now(timezone.utc) + timedelta(days=max(1, ttl_days))
        with pool.connection() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    INSERT INTO sessions (token_hash, user_id, expires_at)
                    VALUES (%s, %s, %s)
                    """,
                    (token_hash, user_id, expires_at),
                )
            conn.commit()
        return raw_token

    def get_session_user(self, raw_token: str) -> Optional[UserRecord]:
        if not raw_token:
            return None
        pool = self._ensure_ready()
        token_hash = hash_session_token(raw_token)
        now = datetime.now(timezone.utc)
        with pool.connection() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    SELECT u.id, u.email, u.name, u.avatar_url, s.expires_at
                    FROM sessions s
                    JOIN users u ON u.id = s.user_id
                    WHERE s.token_hash = %s
                    """,
                    (token_hash,),
                )
                row = cur.fetchone()
                if row is None:
                    return None
                expires_at: datetime = row[4]
                if expires_at.tzinfo is None:
                    expires_at = expires_at.replace(tzinfo=timezone.utc)
                if expires_at <= now:
                    cur.execute(
                        "DELETE FROM sessions WHERE token_hash = %s OR expires_at <= NOW()",
                        (token_hash,),
                    )
                    conn.commit()
                    return None
            return UserRecord(id=row[0], email=row[1], name=row[2], avatar_url=row[3])

    def delete_session(self, raw_token: str) -> None:
        if not raw_token:
            return
        pool = self._ensure_ready()
        token_hash = hash_session_token(raw_token)
        with pool.connection() as conn:
            with conn.cursor() as cur:
                cur.execute("DELETE FROM sessions WHERE token_hash = %s", (token_hash,))
            conn.commit()

    def get_progress(self, user_id: str) -> Dict[str, Any]:
        pool = self._ensure_ready()
        with pool.connection() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    SELECT version, completed_topic_ids, practice_progress, attempt_log
                    FROM user_progress
                    WHERE user_id = %s
                    """,
                    (user_id,),
                )
                row = cur.fetchone()
        if row is None:
            return _empty_progress()
        return {
            "version": int(row[0]),
            "completedTopicIds": list(row[1] or []),
            "practiceProgress": dict(row[2] or {}),
            "attemptLog": list(row[3] or []),
        }

    def save_progress(self, user_id: str, state: Dict[str, Any]) -> Dict[str, Any]:
        pool = self._ensure_ready()
        version = int(state.get("version", 1))
        completed = list(state.get("completedTopicIds", []))
        practice = dict(state.get("practiceProgress", {}))
        attempts = list(state.get("attemptLog", []))
        with pool.connection() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    INSERT INTO user_progress (
                        user_id, version, completed_topic_ids, practice_progress, attempt_log, updated_at
                    )
                    VALUES (%s, %s, %s::jsonb, %s::jsonb, %s::jsonb, NOW())
                    ON CONFLICT (user_id) DO UPDATE SET
                        version = EXCLUDED.version,
                        completed_topic_ids = EXCLUDED.completed_topic_ids,
                        practice_progress = EXCLUDED.practice_progress,
                        attempt_log = EXCLUDED.attempt_log,
                        updated_at = NOW()
                    """,
                    (
                        user_id,
                        version,
                        json.dumps(completed),
                        json.dumps(practice),
                        json.dumps(attempts),
                    ),
                )
            conn.commit()
        return {
            "version": version,
            "completedTopicIds": completed,
            "practiceProgress": practice,
            "attemptLog": attempts,
        }

    def close(self) -> None:
        with self._lock:
            if self._pool is not None:
                self._pool.close()
                self._pool = None
                self._schema_initialized = False


class InMemoryStore:
    """Thread-safe in-memory store for offline tests."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._users_by_sub: Dict[str, UserRecord] = {}
        self._users_by_id: Dict[str, UserRecord] = {}
        self._sessions: Dict[str, tuple[str, datetime]] = {}
        self._progress: Dict[str, Dict[str, Any]] = {}

    def upsert_user(
        self, google_sub: str, email: str, name: str, avatar_url: str
    ) -> UserRecord:
        with self._lock:
            existing = self._users_by_sub.get(google_sub)
            user_id = existing.id if existing is not None else str(uuid.uuid4())
            record = UserRecord(id=user_id, email=email, name=name, avatar_url=avatar_url)
            self._users_by_sub[google_sub] = record
            self._users_by_id[user_id] = record
            return record

    def create_session(self, user_id: str, ttl_days: int) -> str:
        raw_token = secrets.token_urlsafe(32)
        token_hash = hash_session_token(raw_token)
        expires_at = datetime.now(timezone.utc) + timedelta(days=max(1, ttl_days))
        with self._lock:
            self._sessions[token_hash] = (user_id, expires_at)
        return raw_token

    def get_session_user(self, raw_token: str) -> Optional[UserRecord]:
        if not raw_token:
            return None
        token_hash = hash_session_token(raw_token)
        now = datetime.now(timezone.utc)
        with self._lock:
            entry = self._sessions.get(token_hash)
            if entry is None:
                return None
            user_id, expires_at = entry
            if expires_at <= now:
                expired_keys = [
                    k for k, (_, exp) in self._sessions.items() if exp <= now
                ]
                for k in expired_keys:
                    self._sessions.pop(k, None)
                return None
            return self._users_by_id.get(user_id)

    def delete_session(self, raw_token: str) -> None:
        if not raw_token:
            return
        token_hash = hash_session_token(raw_token)
        with self._lock:
            self._sessions.pop(token_hash, None)

    def get_progress(self, user_id: str) -> Dict[str, Any]:
        with self._lock:
            stored = self._progress.get(user_id)
            if stored is None:
                return _empty_progress()
            return json.loads(json.dumps(stored))

    def save_progress(self, user_id: str, state: Dict[str, Any]) -> Dict[str, Any]:
        snapshot = {
            "version": int(state.get("version", 1)),
            "completedTopicIds": list(state.get("completedTopicIds", [])),
            "practiceProgress": dict(state.get("practiceProgress", {})),
            "attemptLog": list(state.get("attemptLog", [])),
        }
        with self._lock:
            self._progress[user_id] = json.loads(json.dumps(snapshot))
        return snapshot

    def close(self) -> None:
        return None
