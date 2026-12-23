"""Google OAuth2 (Authorization Code + PKCE), session cookies, and progress sync routes."""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import secrets
import time
from typing import Annotated, Any, Dict, List, Literal, Optional
from urllib.parse import urlencode, urlparse

from fastapi import APIRouter, Depends, HTTPException, Path as FastAPIPath, Query, Request, Response
from fastapi.responses import JSONResponse, RedirectResponse
import httpx
from pydantic import BaseModel, ConfigDict, Field, field_validator

from backend.config import Settings
from backend.db import ConversationRecord, ProgressStore, UserRecord


OAUTH_STATE_COOKIE_NAME = "qt_oauth_state"
SESSION_COOKIE_NAME = "qt_session"
OAUTH_STATE_TTL_SECONDS = 600
MAX_PRACTICE_EXERCISES = 200
MAX_ATTEMPT_LOG_ENTRIES = 500
MAX_SQL_LENGTH = 8000

GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token"
GOOGLE_USERINFO_URL = "https://openidconnect.googleapis.com/v1/userinfo"

_STATUS_RANK = {
    "unsolved": 0,
    "solved_with_help": 1,
    "solved": 2,
}


class PracticeExerciseRecordModel(BaseModel):
    """Per-exercise practice progress record."""

    model_config = ConfigDict(extra="forbid")

    status: Literal["unsolved", "solved", "solved_with_help"]
    hintsRevealed: int = Field(ge=0, le=100)
    usedSolutionHint: bool
    attempts: int = Field(ge=0, le=100000)
    lastSql: str = Field(default="", max_length=MAX_SQL_LENGTH)


class AttemptLogEntryModel(BaseModel):
    """Single graded practice submission entry."""

    model_config = ConfigDict(extra="forbid")

    exerciseId: str = Field(min_length=1, max_length=64)
    topicId: str = Field(min_length=1, max_length=64)
    timestamp: str = Field(min_length=1, max_length=64)
    status: Literal["passed", "wrong_answer", "sql_error", "blocked", "timeout"]
    hintsRevealed: int = Field(ge=0, le=100)
    usedSolutionHint: bool


TopicIdStr = Annotated[str, Field(min_length=1, max_length=64)]


class LearnerProgressPayload(BaseModel):
    """Versioned learner progress state matching frontend StoredLearnerState."""

    model_config = ConfigDict(extra="forbid")

    version: int = Field(default=1, ge=1, le=10)
    completedTopicIds: List[TopicIdStr] = Field(default_factory=list, max_length=100)
    practiceProgress: Dict[str, PracticeExerciseRecordModel] = Field(
        default_factory=dict
    )
    attemptLog: List[AttemptLogEntryModel] = Field(
        default_factory=list, max_length=MAX_ATTEMPT_LOG_ENTRIES
    )

    @field_validator("practiceProgress")
    @classmethod
    def _validate_practice_progress_map(
        cls, v: Dict[str, PracticeExerciseRecordModel]
    ) -> Dict[str, PracticeExerciseRecordModel]:
        if len(v) > MAX_PRACTICE_EXERCISES:
            raise ValueError(
                f"practiceProgress cannot exceed {MAX_PRACTICE_EXERCISES} entries"
            )
        for key in v:
            if not key or len(key) > 64:
                raise ValueError("Invalid exercise ID in practiceProgress")
        return v


class RenameConversationRequest(BaseModel):
    """Payload for renaming a saved conversation."""

    model_config = ConfigDict(extra="forbid")

    title: str = Field(..., max_length=240)

    @field_validator("title")
    @classmethod
    def _validate_title(cls, v: str) -> str:
        trimmed = v.strip()
        if not trimmed:
            raise ValueError("Conversation title must not be empty")
        if len(trimmed) > 120:
            raise ValueError("Conversation title must be at most 120 characters")
        return trimmed


def get_optional_session_user(
    request: Request,
    settings: Settings,
    store: Optional[ProgressStore],
) -> Optional[UserRecord]:
    """Return the signed-in user for a request, or None for guests."""
    if not settings.auth_configured or store is None:
        return None
    raw_token = request.cookies.get(SESSION_COOKIE_NAME, "").strip()
    if not raw_token:
        return None
    return store.get_session_user(raw_token)


def _conversation_to_dict(conv: ConversationRecord) -> Dict[str, str]:
    return {
        "id": conv.id,
        "title": conv.title,
        "created_at": conv.created_at,
        "updated_at": conv.updated_at,
    }


def _cookie_secure(settings: Settings) -> bool:
    return settings.effective_public_origin.startswith("https://")


def _sign_oauth_state(payload: Dict[str, Any], secret: str) -> str:
    raw = json.dumps(payload, separators=(",", ":"), sort_keys=True).encode("utf-8")
    body_b64 = base64.urlsafe_b64encode(raw).decode("ascii")
    sig = hmac.new(
        secret.encode("utf-8"), body_b64.encode("ascii"), hashlib.sha256
    ).hexdigest()
    return f"{body_b64}.{sig}"


def _verify_oauth_state(
    cookie_val: str, secret: str, now_ts: Optional[float] = None
) -> Optional[Dict[str, Any]]:
    if not cookie_val or "." not in cookie_val:
        return None
    body_b64, provided_sig = cookie_val.rsplit(".", 1)
    expected_sig = hmac.new(
        secret.encode("utf-8"), body_b64.encode("ascii"), hashlib.sha256
    ).hexdigest()
    if not hmac.compare_digest(provided_sig, expected_sig):
        return None
    try:
        raw = base64.urlsafe_b64decode(body_b64.encode("ascii"))
        data = json.loads(raw.decode("utf-8"))
    except Exception:
        return None
    if not isinstance(data, dict):
        return None
    iat = data.get("iat")
    if not isinstance(iat, (int, float)):
        return None
    current = time.time() if now_ts is None else now_ts
    if current - float(iat) > OAUTH_STATE_TTL_SECONDS or float(iat) - current > 60:
        return None
    if not isinstance(data.get("state"), str) or not isinstance(
        data.get("code_verifier"), str
    ):
        return None
    return data


def _pkce_challenge(code_verifier: str) -> str:
    digest = hashlib.sha256(code_verifier.encode("ascii")).digest()
    return base64.urlsafe_b64encode(digest).rstrip(b"=").decode("ascii")


def _clear_cookie(response: Response, name: str, settings: Settings) -> None:
    response.delete_cookie(
        key=name,
        path="/",
        httponly=True,
        samesite="lax",
        secure=_cookie_secure(settings),
    )


def _allowed_origins(settings: Settings) -> set[str]:
    origins = {o.strip().rstrip("/") for o in settings.cors_origin_list if o.strip()}
    pub = settings.effective_public_origin.strip().rstrip("/")
    if pub:
        origins.add(pub)
    return origins


def verify_csrf_origin(request: Request, settings: Settings) -> None:
    """Enforce Origin or Referer match against configured app origins."""
    allowed = _allowed_origins(settings)
    origin = request.headers.get("origin", "").strip().rstrip("/")
    if origin:
        if origin not in allowed:
            raise HTTPException(
                status_code=403, detail="Cross-origin request rejected."
            )
        return

    referer = request.headers.get("referer", "").strip()
    if referer:
        parsed = urlparse(referer)
        if parsed.scheme and parsed.netloc:
            ref_origin = f"{parsed.scheme}://{parsed.netloc}".rstrip("/")
            if ref_origin in allowed:
                return

    raise HTTPException(status_code=403, detail="Cross-origin request rejected.")


def merge_learner_progress(
    server_state: Dict[str, Any], guest_state: Dict[str, Any]
) -> Dict[str, Any]:
    """Monotonically and idempotently merge guest progress into server progress."""
    completed = sorted(
        {
            *(str(t) for t in server_state.get("completedTopicIds", [])),
            *(str(t) for t in guest_state.get("completedTopicIds", [])),
        }
    )

    server_practice: Dict[str, Dict[str, Any]] = dict(
        server_state.get("practiceProgress", {})
    )
    guest_practice: Dict[str, Dict[str, Any]] = dict(
        guest_state.get("practiceProgress", {})
    )
    merged_practice: Dict[str, Dict[str, Any]] = {}

    for ex_id in sorted(set(server_practice.keys()) | set(guest_practice.keys())):
        s_rec = server_practice.get(ex_id)
        g_rec = guest_practice.get(ex_id)
        if s_rec is None:
            merged_practice[ex_id] = dict(g_rec)  # type: ignore[arg-type]
            continue
        if g_rec is None:
            merged_practice[ex_id] = dict(s_rec)
            continue

        s_rank = _STATUS_RANK.get(str(s_rec.get("status", "unsolved")), 0)
        g_rank = _STATUS_RANK.get(str(g_rec.get("status", "unsolved")), 0)
        best_status = s_rec["status"] if s_rank >= g_rank else g_rec["status"]
        attempts = max(int(s_rec.get("attempts", 0)), int(g_rec.get("attempts", 0)))
        hints_revealed = max(
            int(s_rec.get("hintsRevealed", 0)), int(g_rec.get("hintsRevealed", 0))
        )

        s_sql = str(s_rec.get("lastSql", ""))
        g_sql = str(g_rec.get("lastSql", ""))

        if best_status == "solved":
            used_solution_hint = False
            if s_rank == 2 and g_rank < 2:
                last_sql = s_sql or g_sql
            elif g_rank == 2 and s_rank < 2:
                last_sql = g_sql or s_sql
            else:
                last_sql = s_sql or g_sql
        elif s_rank > g_rank:
            used_solution_hint = bool(s_rec.get("usedSolutionHint", False))
            last_sql = s_sql or g_sql
        elif g_rank > s_rank:
            used_solution_hint = bool(g_rec.get("usedSolutionHint", False))
            last_sql = g_sql or s_sql
        else:
            used_solution_hint = bool(s_rec.get("usedSolutionHint", False)) or bool(
                g_rec.get("usedSolutionHint", False)
            )
            last_sql = s_sql or g_sql

        merged_practice[ex_id] = {
            "status": best_status,
            "hintsRevealed": hints_revealed,
            "usedSolutionHint": used_solution_hint,
            "attempts": attempts,
            "lastSql": last_sql,
        }

    deduped_attempts: Dict[tuple[str, str, str, str], Dict[str, Any]] = {}
    for entry in [
        *server_state.get("attemptLog", []),
        *guest_state.get("attemptLog", []),
    ]:
        key = (
            str(entry.get("exerciseId", "")),
            str(entry.get("topicId", "")),
            str(entry.get("timestamp", "")),
            str(entry.get("status", "")),
        )
        if key not in deduped_attempts:
            deduped_attempts[key] = {
                "exerciseId": key[0],
                "topicId": key[1],
                "timestamp": key[2],
                "status": key[3],
                "hintsRevealed": int(entry.get("hintsRevealed", 0)),
                "usedSolutionHint": bool(entry.get("usedSolutionHint", False)),
            }

    sorted_attempts = sorted(
        deduped_attempts.values(),
        key=lambda e: (e["timestamp"], e["exerciseId"], e["topicId"], e["status"]),
    )
    if len(sorted_attempts) > MAX_ATTEMPT_LOG_ENTRIES:
        sorted_attempts = sorted_attempts[-MAX_ATTEMPT_LOG_ENTRIES:]

    version = max(
        int(server_state.get("version", 1)),
        int(guest_state.get("version", 1)),
    )
    return {
        "version": version,
        "completedTopicIds": completed,
        "practiceProgress": merged_practice,
        "attemptLog": sorted_attempts,
    }


def create_auth_and_progress_router(
    settings: Settings, store: Optional[ProgressStore]
) -> APIRouter:
    """Create the router for Google OAuth2, session management, and progress sync."""
    router = APIRouter()

    def _require_auth_ready() -> ProgressStore:
        if not settings.auth_configured or store is None:
            raise HTTPException(
                status_code=503, detail="Authentication is not configured."
            )
        return store

    def _require_session_user(request: Request) -> UserRecord:
        active_store = _require_auth_ready()
        raw_token = request.cookies.get(SESSION_COOKIE_NAME, "").strip()
        if not raw_token:
            raise HTTPException(status_code=401, detail="Authentication required.")
        user = active_store.get_session_user(raw_token)
        if user is None:
            raise HTTPException(status_code=401, detail="Authentication required.")
        return user

    def _require_csrf(request: Request) -> None:
        verify_csrf_origin(request, settings)

    @router.get("/auth/google/login")
    async def auth_google_login() -> Response:
        _require_auth_ready()
        state = secrets.token_urlsafe(32)
        code_verifier = secrets.token_urlsafe(64)
        code_challenge = _pkce_challenge(code_verifier)
        redirect_uri = f"{settings.effective_public_origin}/api/auth/google/callback"
        params = urlencode(
            {
                "client_id": settings.google_client_id.strip(),
                "redirect_uri": redirect_uri,
                "response_type": "code",
                "scope": "openid email profile",
                "state": state,
                "code_challenge": code_challenge,
                "code_challenge_method": "S256",
                "prompt": "select_account",
            }
        )
        signed_state = _sign_oauth_state(
            {"state": state, "code_verifier": code_verifier, "iat": int(time.time())},
            settings.auth_session_secret,
        )
        response = RedirectResponse(url=f"{GOOGLE_AUTH_URL}?{params}", status_code=302)
        response.set_cookie(
            key=OAUTH_STATE_COOKIE_NAME,
            value=signed_state,
            max_age=OAUTH_STATE_TTL_SECONDS,
            httponly=True,
            samesite="lax",
            path="/",
            secure=_cookie_secure(settings),
        )
        return response

    @router.get("/auth/google/callback")
    async def auth_google_callback(
        request: Request,
        code: Optional[str] = None,
        state: Optional[str] = None,
        error: Optional[str] = None,
    ) -> Response:
        def _fail_redirect(err_code: str = "oauth_failed") -> RedirectResponse:
            resp = RedirectResponse(url=f"/?auth_error={err_code}", status_code=302)
            _clear_cookie(resp, OAUTH_STATE_COOKIE_NAME, settings)
            return resp

        if not settings.auth_configured or store is None:
            return _fail_redirect("oauth_failed")

        if error:
            return _fail_redirect(
                "cancelled" if error == "access_denied" else "oauth_failed"
            )

        state_cookie = request.cookies.get(OAUTH_STATE_COOKIE_NAME, "")
        verified = _verify_oauth_state(state_cookie, settings.auth_session_secret)
        if (
            not verified
            or not state
            or not code
            or not hmac.compare_digest(verified["state"], state)
        ):
            return _fail_redirect("oauth_failed")

        redirect_uri = f"{settings.effective_public_origin}/api/auth/google/callback"
        try:
            async with httpx.AsyncClient(timeout=10.0) as client:
                token_resp = await client.post(
                    GOOGLE_TOKEN_URL,
                    data={
                        "code": code,
                        "client_id": settings.google_client_id.strip(),
                        "client_secret": settings.google_client_secret.strip(),
                        "redirect_uri": redirect_uri,
                        "grant_type": "authorization_code",
                        "code_verifier": verified["code_verifier"],
                    },
                )
                if token_resp.status_code != 200:
                    return _fail_redirect("oauth_failed")
                token_data = token_resp.json()
                access_token = token_data.get("access_token")
                if not isinstance(access_token, str) or not access_token:
                    return _fail_redirect("oauth_failed")

                profile_resp = await client.get(
                    GOOGLE_USERINFO_URL,
                    headers={"Authorization": f"Bearer {access_token}"},
                )
                if profile_resp.status_code != 200:
                    return _fail_redirect("oauth_failed")
                profile = profile_resp.json()
        except Exception:
            return _fail_redirect("oauth_failed")

        sub = profile.get("sub")
        email = profile.get("email")
        email_verified = profile.get("email_verified")
        if (
            not isinstance(sub, str)
            or not sub.strip()
            or not isinstance(email, str)
            or not email.strip()
            or email_verified is False
        ):
            return _fail_redirect("oauth_failed")

        name = profile.get("name") if isinstance(profile.get("name"), str) else ""
        avatar_url = (
            profile.get("picture") if isinstance(profile.get("picture"), str) else ""
        )

        user = store.upsert_user(
            google_sub=sub.strip(),
            email=email.strip(),
            name=name.strip(),
            avatar_url=avatar_url.strip(),
        )
        ttl_days = max(1, int(settings.auth_session_ttl_days))
        raw_session = store.create_session(user.id, ttl_days=ttl_days)

        response = RedirectResponse(url="/", status_code=302)
        _clear_cookie(response, OAUTH_STATE_COOKIE_NAME, settings)
        response.set_cookie(
            key=SESSION_COOKIE_NAME,
            value=raw_session,
            max_age=ttl_days * 86400,
            httponly=True,
            samesite="lax",
            path="/",
            secure=_cookie_secure(settings),
        )
        return response

    @router.get("/auth/me")
    async def auth_me(request: Request) -> JSONResponse:
        headers = {"Cache-Control": "no-store"}
        if not settings.auth_configured or store is None:
            return JSONResponse(
                content={"auth_enabled": False, "authenticated": False, "user": None},
                headers=headers,
            )

        raw_token = request.cookies.get(SESSION_COOKIE_NAME, "").strip()
        if not raw_token:
            return JSONResponse(
                content={"auth_enabled": True, "authenticated": False, "user": None},
                headers=headers,
            )

        user = store.get_session_user(raw_token)
        if user is None:
            return JSONResponse(
                content={"auth_enabled": True, "authenticated": False, "user": None},
                headers=headers,
            )

        return JSONResponse(
            content={
                "auth_enabled": True,
                "authenticated": True,
                "user": {
                    "id": user.id,
                    "email": user.email,
                    "name": user.name,
                    "avatar_url": user.avatar_url,
                },
            },
            headers=headers,
        )

    @router.post("/auth/logout")
    async def auth_logout(
        request: Request,
        _: None = Depends(_require_csrf),
    ) -> JSONResponse:
        raw_token = request.cookies.get(SESSION_COOKIE_NAME, "").strip()
        if raw_token and settings.auth_configured and store is not None:
            store.delete_session(raw_token)
        response = JSONResponse(content={"ok": True}, headers={"Cache-Control": "no-store"})
        _clear_cookie(response, SESSION_COOKIE_NAME, settings)
        return response

    @router.get("/progress")
    async def get_progress(
        user: UserRecord = Depends(_require_session_user),
    ) -> JSONResponse:
        active_store = _require_auth_ready()
        data = active_store.get_progress(user.id)
        return JSONResponse(content=data, headers={"Cache-Control": "no-store"})

    @router.put("/progress")
    async def put_progress(
        payload: LearnerProgressPayload,
        _: None = Depends(_require_csrf),
        user: UserRecord = Depends(_require_session_user),
    ) -> JSONResponse:
        active_store = _require_auth_ready()
        saved = active_store.save_progress(user.id, payload.model_dump())
        return JSONResponse(content=saved, headers={"Cache-Control": "no-store"})

    @router.post("/progress/merge")
    async def post_progress_merge(
        payload: LearnerProgressPayload,
        _: None = Depends(_require_csrf),
        user: UserRecord = Depends(_require_session_user),
    ) -> JSONResponse:
        active_store = _require_auth_ready()
        current = active_store.get_progress(user.id)
        merged = merge_learner_progress(current, payload.model_dump())
        saved = active_store.save_progress(user.id, merged)
        return JSONResponse(content=saved, headers={"Cache-Control": "no-store"})

    @router.get("/conversations")
    async def list_conversations(
        limit: int = Query(default=50, ge=1, le=100),
        user: UserRecord = Depends(_require_session_user),
    ) -> JSONResponse:
        active_store = _require_auth_ready()
        items = active_store.list_conversations(user.id, limit=limit)
        return JSONResponse(
            content={"conversations": [_conversation_to_dict(c) for c in items]},
            headers={"Cache-Control": "no-store"},
        )

    @router.get("/conversations/{conversation_id}")
    async def get_conversation(
        conversation_id: str = FastAPIPath(..., min_length=1, max_length=64),
        user: UserRecord = Depends(_require_session_user),
    ) -> JSONResponse:
        active_store = _require_auth_ready()
        result = active_store.get_conversation_messages(user.id, conversation_id)
        if result is None:
            raise HTTPException(status_code=404, detail="Conversation not found.")
        conv, msgs = result
        attachments = active_store.list_conversation_attachments(user.id, conversation_id)
        return JSONResponse(
            content={
                "conversation": _conversation_to_dict(conv),
                "messages": [
                    {
                        "id": m.id,
                        "seq": m.seq,
                        "role": m.role,
                        "content": m.content,
                        "payload": m.payload,
                        "created_at": m.created_at,
                    }
                    for m in msgs
                ],
                "attachments": [
                    {
                        "id": a.id,
                        "filename": a.filename,
                        "page_count": a.page_count,
                        "char_count": a.char_count,
                        "truncated": a.truncated,
                        "pages": a.pages,
                        "created_at": a.created_at,
                    }
                    for a in attachments
                ],
            },
            headers={"Cache-Control": "no-store"},
        )

    @router.patch("/conversations/{conversation_id}")
    async def patch_conversation(
        payload: RenameConversationRequest,
        conversation_id: str = FastAPIPath(..., min_length=1, max_length=64),
        _: None = Depends(_require_csrf),
        user: UserRecord = Depends(_require_session_user),
    ) -> JSONResponse:
        active_store = _require_auth_ready()
        updated = active_store.rename_conversation(
            user.id, conversation_id, payload.title
        )
        if updated is None:
            raise HTTPException(status_code=404, detail="Conversation not found.")
        return JSONResponse(
            content=_conversation_to_dict(updated),
            headers={"Cache-Control": "no-store"},
        )

    @router.delete("/conversations/{conversation_id}")
    async def delete_conversation(
        conversation_id: str = FastAPIPath(..., min_length=1, max_length=64),
        _: None = Depends(_require_csrf),
        user: UserRecord = Depends(_require_session_user),
    ) -> JSONResponse:
        active_store = _require_auth_ready()
        deleted = active_store.delete_conversation(user.id, conversation_id)
        if not deleted:
            raise HTTPException(status_code=404, detail="Conversation not found.")
        return JSONResponse(
            content={"deleted": True, "id": conversation_id},
            headers={"Cache-Control": "no-store"},
        )

    @router.delete("/conversations/{conversation_id}/attachments/{attachment_id}")
    async def delete_conversation_attachment(
        conversation_id: str = FastAPIPath(..., min_length=1, max_length=64),
        attachment_id: str = FastAPIPath(..., min_length=1, max_length=64),
        _: None = Depends(_require_csrf),
        user: UserRecord = Depends(_require_session_user),
    ) -> JSONResponse:
        active_store = _require_auth_ready()
        deleted = active_store.delete_conversation_attachment(
            user.id, conversation_id, attachment_id
        )
        if not deleted:
            raise HTTPException(status_code=404, detail="Attachment not found.")
        return JSONResponse(
            content={
                "deleted": True,
                "id": attachment_id,
                "conversation_id": conversation_id,
            },
            headers={"Cache-Control": "no-store"},
        )

    return router
