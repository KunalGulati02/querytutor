"""Persistence layer for user accounts, sessions, and learner progress."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
import hashlib
import json
import secrets
import threading
from typing import Any, Dict, List, Optional, Protocol, Tuple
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


@dataclass(frozen=True)
class ConversationRecord:
    """Conversation metadata stored per user."""

    id: str
    user_id: str
    title: str
    created_at: str
    updated_at: str


@dataclass(frozen=True)
class ConversationMessageRecord:
    """Single message within a persisted conversation."""

    id: str
    conversation_id: str
    seq: int
    role: str
    content: str
    payload: Optional[Dict[str, Any]]
    created_at: str


@dataclass(frozen=True)
class ConversationAttachmentRecord:
    """Page-tagged PDF attachment metadata and extracted page text per conversation."""

    id: str
    conversation_id: str
    user_id: str
    filename: str
    sha256: str
    page_count: int
    char_count: int
    truncated: bool
    pages: List[Dict[str, Any]]
    created_at: str


def generate_conversation_title(question: str) -> str:
    """Create a concise conversation title from the first question without LLM calls."""
    cleaned = " ".join(question.split()).strip()
    if not cleaned:
        return "New conversation"
    if len(cleaned) <= 60:
        return cleaned
    prefix = cleaned[:60]
    if cleaned[60] != " " and " " in prefix:
        cut = prefix.rfind(" ")
        if cut > 0:
            prefix = prefix[:cut]
    return prefix.rstrip() or "New conversation"


def _to_iso_utc(dt: Any) -> str:
    if isinstance(dt, datetime):
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")
    return str(dt)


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

    def list_conversations(
        self, user_id: str, limit: int = 50
    ) -> List[ConversationRecord]: ...

    def get_conversation(
        self, user_id: str, conversation_id: str
    ) -> Optional[ConversationRecord]: ...

    def get_conversation_messages(
        self, user_id: str, conversation_id: str
    ) -> Optional[Tuple[ConversationRecord, List[ConversationMessageRecord]]]: ...

    def append_conversation_turn(
        self,
        user_id: str,
        conversation_id: Optional[str],
        title_if_new: str,
        user_content: str,
        assistant_content: str,
        assistant_payload: Dict[str, Any],
        user_payload: Optional[Dict[str, Any]] = None,
    ) -> Optional[ConversationRecord]: ...

    def save_conversation_attachment(
        self,
        user_id: str,
        conversation_id: str,
        filename: str,
        sha256: str,
        page_count: int,
        char_count: int,
        truncated: bool,
        pages: List[Dict[str, Any]],
        attachment_id: Optional[str] = None,
    ) -> Optional[ConversationAttachmentRecord]: ...

    def get_latest_conversation_attachment(
        self, user_id: str, conversation_id: str
    ) -> Optional[ConversationAttachmentRecord]: ...

    def list_conversation_attachments(
        self, user_id: str, conversation_id: str
    ) -> List[ConversationAttachmentRecord]: ...

    def delete_conversation_attachment(
        self, user_id: str, conversation_id: str, attachment_id: str
    ) -> bool: ...

    def rename_conversation(
        self, user_id: str, conversation_id: str, title: str
    ) -> Optional[ConversationRecord]: ...

    def delete_conversation(self, user_id: str, conversation_id: str) -> bool: ...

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
    CREATE TABLE IF NOT EXISTS conversations (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_conversations_user_updated
        ON conversations (user_id, updated_at DESC);
    CREATE TABLE IF NOT EXISTS conversation_messages (
        id TEXT PRIMARY KEY,
        conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
        seq INTEGER NOT NULL,
        role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
        content TEXT NOT NULL,
        payload_json JSONB,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (conversation_id, seq)
    );
    CREATE INDEX IF NOT EXISTS idx_conversation_messages_conv_seq
        ON conversation_messages (conversation_id, seq ASC);
    CREATE TABLE IF NOT EXISTS conversation_attachments (
        id TEXT PRIMARY KEY,
        conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        filename TEXT NOT NULL,
        sha256 TEXT NOT NULL,
        page_count INTEGER NOT NULL,
        char_count INTEGER NOT NULL,
        truncated BOOLEAN NOT NULL DEFAULT FALSE,
        pages_json JSONB NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_conversation_attachments_conv_created
        ON conversation_attachments (conversation_id, created_at DESC);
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

    def list_conversations(
        self, user_id: str, limit: int = 50
    ) -> List[ConversationRecord]:
        pool = self._ensure_ready()
        safe_limit = max(1, min(int(limit), 100))
        with pool.connection() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    SELECT id, user_id, title, created_at, updated_at
                    FROM conversations
                    WHERE user_id = %s
                    ORDER BY updated_at DESC, id DESC
                    LIMIT %s
                    """,
                    (user_id, safe_limit),
                )
                rows = cur.fetchall()
        return [
            ConversationRecord(
                id=r[0],
                user_id=r[1],
                title=r[2],
                created_at=_to_iso_utc(r[3]),
                updated_at=_to_iso_utc(r[4]),
            )
            for r in rows
        ]

    def get_conversation(
        self, user_id: str, conversation_id: str
    ) -> Optional[ConversationRecord]:
        pool = self._ensure_ready()
        with pool.connection() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    SELECT id, user_id, title, created_at, updated_at
                    FROM conversations
                    WHERE id = %s AND user_id = %s
                    """,
                    (conversation_id, user_id),
                )
                row = cur.fetchone()
        if row is None:
            return None
        return ConversationRecord(
            id=row[0],
            user_id=row[1],
            title=row[2],
            created_at=_to_iso_utc(row[3]),
            updated_at=_to_iso_utc(row[4]),
        )

    def get_conversation_messages(
        self, user_id: str, conversation_id: str
    ) -> Optional[Tuple[ConversationRecord, List[ConversationMessageRecord]]]:
        pool = self._ensure_ready()
        with pool.connection() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    SELECT id, user_id, title, created_at, updated_at
                    FROM conversations
                    WHERE id = %s AND user_id = %s
                    """,
                    (conversation_id, user_id),
                )
                conv_row = cur.fetchone()
                if conv_row is None:
                    return None
                cur.execute(
                    """
                    SELECT id, conversation_id, seq, role, content, payload_json, created_at
                    FROM conversation_messages
                    WHERE conversation_id = %s
                    ORDER BY seq ASC
                    """,
                    (conversation_id,),
                )
                msg_rows = cur.fetchall()
        conv = ConversationRecord(
            id=conv_row[0],
            user_id=conv_row[1],
            title=conv_row[2],
            created_at=_to_iso_utc(conv_row[3]),
            updated_at=_to_iso_utc(conv_row[4]),
        )
        msgs = [
            ConversationMessageRecord(
                id=m[0],
                conversation_id=m[1],
                seq=int(m[2]),
                role=m[3],
                content=m[4],
                payload=dict(m[5]) if isinstance(m[5], dict) else m[5],
                created_at=_to_iso_utc(m[6]),
            )
            for m in msg_rows
        ]
        return conv, msgs

    def append_conversation_turn(
        self,
        user_id: str,
        conversation_id: Optional[str],
        title_if_new: str,
        user_content: str,
        assistant_content: str,
        assistant_payload: Dict[str, Any],
        user_payload: Optional[Dict[str, Any]] = None,
    ) -> Optional[ConversationRecord]:
        pool = self._ensure_ready()
        with pool.connection() as conn:
            with conn.cursor() as cur:
                if conversation_id is None:
                    conv_id = str(uuid.uuid4())
                    cur.execute(
                        """
                        INSERT INTO conversations (id, user_id, title)
                        VALUES (%s, %s, %s)
                        """,
                        (conv_id, user_id, title_if_new),
                    )
                    seq_base = 0
                else:
                    cur.execute(
                        """
                        SELECT id
                        FROM conversations
                        WHERE id = %s AND user_id = %s
                        FOR UPDATE
                        """,
                        (conversation_id, user_id),
                    )
                    if cur.fetchone() is None:
                        conn.rollback()
                        return None
                    conv_id = conversation_id
                    cur.execute(
                        """
                        SELECT COALESCE(MAX(seq), 0)
                        FROM conversation_messages
                        WHERE conversation_id = %s
                        """,
                        (conv_id,),
                    )
                    seq_base = int(cur.fetchone()[0])

                cur.execute(
                    """
                    INSERT INTO conversation_messages
                        (id, conversation_id, seq, role, content, payload_json)
                    VALUES (%s, %s, %s, 'user', %s, %s::jsonb)
                    """,
                    (
                        str(uuid.uuid4()),
                        conv_id,
                        seq_base + 1,
                        user_content,
                        json.dumps(user_payload) if user_payload is not None else None,
                    ),
                )
                cur.execute(
                    """
                    INSERT INTO conversation_messages
                        (id, conversation_id, seq, role, content, payload_json)
                    VALUES (%s, %s, %s, 'assistant', %s, %s::jsonb)
                    """,
                    (
                        str(uuid.uuid4()),
                        conv_id,
                        seq_base + 2,
                        assistant_content,
                        json.dumps(assistant_payload),
                    ),
                )
                cur.execute(
                    """
                    UPDATE conversations
                    SET updated_at = NOW()
                    WHERE id = %s AND user_id = %s
                    RETURNING id, user_id, title, created_at, updated_at
                    """,
                    (conv_id, user_id),
                )
                row = cur.fetchone()
            conn.commit()
        return ConversationRecord(
            id=row[0],
            user_id=row[1],
            title=row[2],
            created_at=_to_iso_utc(row[3]),
            updated_at=_to_iso_utc(row[4]),
        )

    def rename_conversation(
        self, user_id: str, conversation_id: str, title: str
    ) -> Optional[ConversationRecord]:
        pool = self._ensure_ready()
        with pool.connection() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    UPDATE conversations
                    SET title = %s
                    WHERE id = %s AND user_id = %s
                    RETURNING id, user_id, title, created_at, updated_at
                    """,
                    (title, conversation_id, user_id),
                )
                row = cur.fetchone()
            conn.commit()
        if row is None:
            return None
        return ConversationRecord(
            id=row[0],
            user_id=row[1],
            title=row[2],
            created_at=_to_iso_utc(row[3]),
            updated_at=_to_iso_utc(row[4]),
        )

    def delete_conversation(self, user_id: str, conversation_id: str) -> bool:
        pool = self._ensure_ready()
        with pool.connection() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    "DELETE FROM conversations WHERE id = %s AND user_id = %s",
                    (conversation_id, user_id),
                )
                deleted = cur.rowcount > 0
            conn.commit()
        return deleted

    def save_conversation_attachment(
        self,
        user_id: str,
        conversation_id: str,
        filename: str,
        sha256: str,
        page_count: int,
        char_count: int,
        truncated: bool,
        pages: List[Dict[str, Any]],
        attachment_id: Optional[str] = None,
    ) -> Optional[ConversationAttachmentRecord]:
        pool = self._ensure_ready()
        with pool.connection() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    "SELECT id FROM conversations WHERE id = %s AND user_id = %s",
                    (conversation_id, user_id),
                )
                if cur.fetchone() is None:
                    return None
                cur.execute(
                    """
                    SELECT id, conversation_id, user_id, filename, sha256,
                           page_count, char_count, truncated, pages_json, created_at
                    FROM conversation_attachments
                    WHERE conversation_id = %s AND user_id = %s AND sha256 = %s
                    ORDER BY created_at DESC
                    LIMIT 1
                    """,
                    (conversation_id, user_id, sha256),
                )
                existing = cur.fetchone()
                if existing is not None:
                    return ConversationAttachmentRecord(
                        id=existing[0],
                        conversation_id=existing[1],
                        user_id=existing[2],
                        filename=existing[3],
                        sha256=existing[4],
                        page_count=int(existing[5]),
                        char_count=int(existing[6]),
                        truncated=bool(existing[7]),
                        pages=list(existing[8] or []),
                        created_at=_to_iso_utc(existing[9]),
                    )
                att_id = attachment_id or str(uuid.uuid4())
                cur.execute(
                    """
                    INSERT INTO conversation_attachments (
                        id, conversation_id, user_id, filename, sha256,
                        page_count, char_count, truncated, pages_json
                    )
                    VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s::jsonb)
                    RETURNING id, conversation_id, user_id, filename, sha256,
                              page_count, char_count, truncated, pages_json, created_at
                    """,
                    (
                        att_id,
                        conversation_id,
                        user_id,
                        filename,
                        sha256,
                        page_count,
                        char_count,
                        truncated,
                        json.dumps(pages),
                    ),
                )
                row = cur.fetchone()
            conn.commit()
        return ConversationAttachmentRecord(
            id=row[0],
            conversation_id=row[1],
            user_id=row[2],
            filename=row[3],
            sha256=row[4],
            page_count=int(row[5]),
            char_count=int(row[6]),
            truncated=bool(row[7]),
            pages=list(row[8] or []),
            created_at=_to_iso_utc(row[9]),
        )

    def get_latest_conversation_attachment(
        self, user_id: str, conversation_id: str
    ) -> Optional[ConversationAttachmentRecord]:
        pool = self._ensure_ready()
        with pool.connection() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    SELECT id, conversation_id, user_id, filename, sha256,
                           page_count, char_count, truncated, pages_json, created_at
                    FROM conversation_attachments
                    WHERE conversation_id = %s AND user_id = %s
                    ORDER BY created_at DESC
                    LIMIT 1
                    """,
                    (conversation_id, user_id),
                )
                row = cur.fetchone()
        if row is None:
            return None
        return ConversationAttachmentRecord(
            id=row[0],
            conversation_id=row[1],
            user_id=row[2],
            filename=row[3],
            sha256=row[4],
            page_count=int(row[5]),
            char_count=int(row[6]),
            truncated=bool(row[7]),
            pages=list(row[8] or []),
            created_at=_to_iso_utc(row[9]),
        )

    def list_conversation_attachments(
        self, user_id: str, conversation_id: str
    ) -> List[ConversationAttachmentRecord]:
        pool = self._ensure_ready()
        with pool.connection() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    SELECT id, conversation_id, user_id, filename, sha256,
                           page_count, char_count, truncated, pages_json, created_at
                    FROM conversation_attachments
                    WHERE conversation_id = %s AND user_id = %s
                    ORDER BY created_at ASC
                    """,
                    (conversation_id, user_id),
                )
                rows = cur.fetchall()
        return [
            ConversationAttachmentRecord(
                id=r[0],
                conversation_id=r[1],
                user_id=r[2],
                filename=r[3],
                sha256=r[4],
                page_count=int(r[5]),
                char_count=int(r[6]),
                truncated=bool(r[7]),
                pages=list(r[8] or []),
                created_at=_to_iso_utc(r[9]),
            )
            for r in rows
        ]

    def delete_conversation_attachment(
        self, user_id: str, conversation_id: str, attachment_id: str
    ) -> bool:
        pool = self._ensure_ready()
        with pool.connection() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    DELETE FROM conversation_attachments
                    WHERE id = %s AND conversation_id = %s AND user_id = %s
                    """,
                    (attachment_id, conversation_id, user_id),
                )
                deleted = cur.rowcount > 0
            conn.commit()
        return deleted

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
        self._conversations: Dict[str, ConversationRecord] = {}
        self._messages: Dict[str, List[ConversationMessageRecord]] = {}
        self._attachments: Dict[str, List[ConversationAttachmentRecord]] = {}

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

    def list_conversations(
        self, user_id: str, limit: int = 50
    ) -> List[ConversationRecord]:
        safe_limit = max(1, min(int(limit), 100))
        with self._lock:
            items = [c for c in self._conversations.values() if c.user_id == user_id]
        items.sort(key=lambda c: (c.updated_at, c.id), reverse=True)
        return items[:safe_limit]

    def get_conversation(
        self, user_id: str, conversation_id: str
    ) -> Optional[ConversationRecord]:
        with self._lock:
            conv = self._conversations.get(conversation_id)
            if conv is None or conv.user_id != user_id:
                return None
            return conv

    def get_conversation_messages(
        self, user_id: str, conversation_id: str
    ) -> Optional[Tuple[ConversationRecord, List[ConversationMessageRecord]]]:
        with self._lock:
            conv = self._conversations.get(conversation_id)
            if conv is None or conv.user_id != user_id:
                return None
            msgs = list(self._messages.get(conversation_id, []))
        msgs.sort(key=lambda m: m.seq)
        return conv, [
            ConversationMessageRecord(
                id=m.id,
                conversation_id=m.conversation_id,
                seq=m.seq,
                role=m.role,
                content=m.content,
                payload=json.loads(json.dumps(m.payload))
                if m.payload is not None
                else None,
                created_at=m.created_at,
            )
            for m in msgs
        ]

    def append_conversation_turn(
        self,
        user_id: str,
        conversation_id: Optional[str],
        title_if_new: str,
        user_content: str,
        assistant_content: str,
        assistant_payload: Dict[str, Any],
        user_payload: Optional[Dict[str, Any]] = None,
    ) -> Optional[ConversationRecord]:
        now_iso = _to_iso_utc(datetime.now(timezone.utc))
        with self._lock:
            if conversation_id is None:
                conv_id = str(uuid.uuid4())
                conv = ConversationRecord(
                    id=conv_id,
                    user_id=user_id,
                    title=title_if_new,
                    created_at=now_iso,
                    updated_at=now_iso,
                )
                self._conversations[conv_id] = conv
                self._messages[conv_id] = []
                seq_base = 0
            else:
                existing = self._conversations.get(conversation_id)
                if existing is None or existing.user_id != user_id:
                    return None
                conv_id = conversation_id
                existing_msgs = self._messages.setdefault(conv_id, [])
                seq_base = max((m.seq for m in existing_msgs), default=0)
                conv = ConversationRecord(
                    id=existing.id,
                    user_id=existing.user_id,
                    title=existing.title,
                    created_at=existing.created_at,
                    updated_at=now_iso,
                )
                self._conversations[conv_id] = conv

            msgs = self._messages[conv_id]
            msgs.append(
                ConversationMessageRecord(
                    id=str(uuid.uuid4()),
                    conversation_id=conv_id,
                    seq=seq_base + 1,
                    role="user",
                    content=user_content,
                    payload=json.loads(json.dumps(user_payload))
                    if user_payload is not None
                    else None,
                    created_at=now_iso,
                )
            )
            msgs.append(
                ConversationMessageRecord(
                    id=str(uuid.uuid4()),
                    conversation_id=conv_id,
                    seq=seq_base + 2,
                    role="assistant",
                    content=assistant_content,
                    payload=json.loads(json.dumps(assistant_payload)),
                    created_at=now_iso,
                )
            )
            return conv

    def rename_conversation(
        self, user_id: str, conversation_id: str, title: str
    ) -> Optional[ConversationRecord]:
        with self._lock:
            existing = self._conversations.get(conversation_id)
            if existing is None or existing.user_id != user_id:
                return None
            updated = ConversationRecord(
                id=existing.id,
                user_id=existing.user_id,
                title=title,
                created_at=existing.created_at,
                updated_at=existing.updated_at,
            )
            self._conversations[conversation_id] = updated
            return updated

    def delete_conversation(self, user_id: str, conversation_id: str) -> bool:
        with self._lock:
            existing = self._conversations.get(conversation_id)
            if existing is None or existing.user_id != user_id:
                return False
            self._conversations.pop(conversation_id, None)
            self._messages.pop(conversation_id, None)
            self._attachments.pop(conversation_id, None)
            return True

    def save_conversation_attachment(
        self,
        user_id: str,
        conversation_id: str,
        filename: str,
        sha256: str,
        page_count: int,
        char_count: int,
        truncated: bool,
        pages: List[Dict[str, Any]],
        attachment_id: Optional[str] = None,
    ) -> Optional[ConversationAttachmentRecord]:
        now_iso = _to_iso_utc(datetime.now(timezone.utc))
        with self._lock:
            conv = self._conversations.get(conversation_id)
            if conv is None or conv.user_id != user_id:
                return None
            items = self._attachments.setdefault(conversation_id, [])
            for att in items:
                if att.user_id == user_id and att.sha256 == sha256:
                    return att
            rec = ConversationAttachmentRecord(
                id=attachment_id or str(uuid.uuid4()),
                conversation_id=conversation_id,
                user_id=user_id,
                filename=filename,
                sha256=sha256,
                page_count=page_count,
                char_count=char_count,
                truncated=truncated,
                pages=json.loads(json.dumps(pages)),
                created_at=now_iso,
            )
            items.append(rec)
            return rec

    def get_latest_conversation_attachment(
        self, user_id: str, conversation_id: str
    ) -> Optional[ConversationAttachmentRecord]:
        with self._lock:
            items = [
                a
                for a in self._attachments.get(conversation_id, [])
                if a.user_id == user_id
            ]
        return items[-1] if items else None

    def list_conversation_attachments(
        self, user_id: str, conversation_id: str
    ) -> List[ConversationAttachmentRecord]:
        with self._lock:
            return [
                a
                for a in self._attachments.get(conversation_id, [])
                if a.user_id == user_id
            ]

    def delete_conversation_attachment(
        self, user_id: str, conversation_id: str, attachment_id: str
    ) -> bool:
        with self._lock:
            items = self._attachments.get(conversation_id)
            if not items:
                return False
            for idx, att in enumerate(items):
                if att.id == attachment_id and att.user_id == user_id:
                    items.pop(idx)
                    return True
            return False

    def close(self) -> None:
        return None
