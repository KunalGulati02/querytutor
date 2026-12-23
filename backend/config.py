"""Application configuration loaded from environment variables."""

from functools import lru_cache
import os
from pathlib import Path
from typing import List, Optional

from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Runtime settings for QueryTutor backend."""

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    llm_provider: str = Field(default="", alias="LLM_PROVIDER")
    llm_api_key: str = Field(default="", alias="LLM_API_KEY")
    llm_model: str = Field(default="", alias="LLM_MODEL")
    llm_base_url: str = Field(default="", alias="LLM_BASE_URL")
    llm_thinking_level: Optional[str] = Field(default="MINIMAL", alias="LLM_THINKING_LEVEL")
    llm_thinking_budget: Optional[int] = Field(default=None, alias="LLM_THINKING_BUDGET")

    @field_validator("llm_thinking_level", mode="before")
    @classmethod
    def _normalize_thinking_level(cls, v: object) -> Optional[str]:
        if v is None:
            return None
        s = str(v).strip()
        return s or None

    @field_validator("llm_thinking_budget", mode="before")
    @classmethod
    def _normalize_thinking_budget(cls, v: object) -> Optional[int]:
        if v is None:
            return None
        if isinstance(v, str) and not v.strip():
            return None
        return int(v)  # type: ignore[arg-type]

    cors_origins: str = Field(
        default="http://localhost:5173,http://127.0.0.1:5173",
        alias="CORS_ORIGINS",
    )
    backend_host: str = Field(default="127.0.0.1", alias="BACKEND_HOST")
    backend_port: int = Field(default=8000, alias="BACKEND_PORT")

    embedding_model: str = Field(
        default="BAAI/bge-small-en-v1.5", alias="EMBEDDING_MODEL"
    )
    fastembed_cache_path: str = Field(default="", alias="FASTEMBED_CACHE_PATH")
    fastembed_offline: bool = Field(default=False, alias="FASTEMBED_OFFLINE")
    embedding_threads: int = Field(default=1, alias="EMBEDDING_THREADS")
    chunk_target_tokens: int = Field(default=450, alias="CHUNK_TARGET_TOKENS")
    chunk_overlap_sentences: int = Field(default=2, alias="CHUNK_OVERLAP_SENTENCES")
    retrieval_top_k: int = Field(default=6, alias="RETRIEVAL_TOP_K")
    reranker_enabled: bool = Field(default=False, alias="RERANKER_ENABLED")
    reranker_model: str = Field(
        default="BAAI/bge-reranker-base", alias="RERANKER_MODEL"
    )
    query_rewrite_enabled: bool = Field(default=True, alias="QUERY_REWRITE_ENABLED")
    diversity_enabled: bool = Field(default=False, alias="DIVERSITY_ENABLED")

    chroma_persist_dir: str = Field(
        default="data/chroma", alias="CHROMA_PERSIST_DIR"
    )
    bm25_index_path: str = Field(
        default="data/bm25_index.pkl", alias="BM25_INDEX_PATH"
    )
    query_rewrite_cache_path: str = Field(
        default="data/query_rewrite_cache.json", alias="QUERY_REWRITE_CACHE_PATH"
    )
    lessons_cache_path: str = Field(
        default="data/lessons_cache.json", alias="LESSONS_CACHE_PATH"
    )
    lessons_seed_path: str = Field(
        default="backend/curriculum/lessons_seed.json", alias="LESSONS_SEED_PATH"
    )
    raw_docs_dir: str = Field(default="data/raw_docs", alias="RAW_DOCS_DIR")
    debug_trace: bool = Field(default=False, alias="DEBUG_TRACE")
    traces_dir: str = Field(default="data/traces", alias="TRACES_DIR")
    enable_api_docs: bool = Field(default=False, alias="ENABLE_API_DOCS")
    max_request_body_bytes: int = Field(default=65536, alias="MAX_REQUEST_BODY_BYTES")

    rate_limit_enabled: bool = Field(default=True, alias="RATE_LIMIT_ENABLED")
    rate_limit_per_minute: int = Field(default=10, alias="RATE_LIMIT_PER_MINUTE")
    rate_limit_per_day: int = Field(default=150, alias="RATE_LIMIT_PER_DAY")
    trust_proxy_headers: bool = Field(default=False, alias="TRUST_PROXY_HEADERS")

    ask_cache_enabled: bool = Field(default=True, alias="ASK_CACHE_ENABLED")
    ask_cache_max_size: int = Field(default=256, alias="ASK_CACHE_MAX_SIZE")
    ask_cache_ttl_seconds: int = Field(default=3600, alias="ASK_CACHE_TTL_SECONDS")
    llm_timeout_seconds: float = Field(default=25.0, alias="LLM_TIMEOUT_SECONDS")

    langfuse_enabled: bool = Field(default=False, alias="LANGFUSE_ENABLED")
    langfuse_public_key: str = Field(default="", alias="LANGFUSE_PUBLIC_KEY")
    langfuse_secret_key: str = Field(default="", alias="LANGFUSE_SECRET_KEY")
    langfuse_host: str = Field(default="", alias="LANGFUSE_HOST")

    database_url: str = Field(default="", alias="DATABASE_URL")
    google_client_id: str = Field(default="", alias="GOOGLE_CLIENT_ID")
    google_client_secret: str = Field(default="", alias="GOOGLE_CLIENT_SECRET")
    auth_session_secret: str = Field(default="", alias="AUTH_SESSION_SECRET")
    app_public_origin: str = Field(default="", alias="APP_PUBLIC_ORIGIN")
    auth_session_ttl_days: int = Field(default=30, alias="AUTH_SESSION_TTL_DAYS")

    @property
    def auth_configured(self) -> bool:
        """True only when database and Google OAuth settings are all non-empty."""
        return bool(
            self.database_url.strip()
            and self.google_client_id.strip()
            and self.google_client_secret.strip()
            and self.auth_session_secret.strip()
        )

    @property
    def effective_public_origin(self) -> str:
        """Normalized public frontend origin, falling back to first CORS origin."""
        origin = self.app_public_origin.strip().rstrip("/")
        if origin:
            return origin
        if self.cors_origin_list:
            return self.cors_origin_list[0]
        return "http://localhost:5173"

    @property
    def cors_origin_list(self) -> List[str]:
        seen: set[str] = set()
        origins: List[str] = []
        for raw in self.cors_origins.split(","):
            cleaned = raw.strip().rstrip("/")
            if cleaned and cleaned not in seen:
                seen.add(cleaned)
                origins.append(cleaned)
        return origins

    def is_embedding_offline(self) -> bool:
        if self.fastembed_offline:
            return True
        for key in ("HF_HUB_OFFLINE", "TRANSFORMERS_OFFLINE"):
            if os.environ.get(key, "").strip().lower() in ("1", "true", "yes"):
                return True
        return False

    def resolve_path(self, rel_or_abs: str) -> Path:
        p = Path(rel_or_abs)
        if p.is_absolute():
            return p
        repo_root = Path(__file__).resolve().parent.parent
        return repo_root / p

    def get_query_rewrite_cache_path(self) -> Path | None:
        """Return persisted rewrite cache path, skipping default path in mock tests."""
        if (
            self.llm_provider.strip().lower() == "mock"
            and "query_rewrite_cache_path" not in self.model_fields_set
        ):
            return None
        return self.resolve_path(self.query_rewrite_cache_path)

    def get_lessons_cache_path(self) -> Path | None:
        """Return persisted lessons cache path, skipping default path in mock tests."""
        if (
            self.llm_provider.strip().lower() == "mock"
            and "lessons_cache_path" not in self.model_fields_set
        ):
            return None
        return self.resolve_path(self.lessons_cache_path)

    def get_lessons_seed_path(self) -> Path | None:
        """Return read-only pre-baked lesson seed path, skipping default path in mock tests."""
        if (
            self.llm_provider.strip().lower() == "mock"
            and "lessons_seed_path" not in self.model_fields_set
        ):
            return None
        if not self.lessons_seed_path.strip():
            return None
        return self.resolve_path(self.lessons_seed_path)


class StartupConfigError(RuntimeError):
    """Raised when startup configuration is invalid for normal server operation."""


def validate_startup_config(settings: Settings) -> None:
    """Refuse normal startup if LLM_PROVIDER is mock, missing, or API key is missing."""
    provider = settings.llm_provider.strip().lower()
    if not provider:
        raise StartupConfigError(
            "Startup refused: LLM_PROVIDER is not set. Configure LLM_PROVIDER, "
            "LLM_API_KEY, and LLM_MODEL in .env before starting the server."
        )
    if provider == "mock":
        raise StartupConfigError(
            "Startup refused: LLM_PROVIDER='mock' is reserved for automated tests "
            "and cannot be used when running the QueryTutor server normally."
        )
    if not settings.llm_api_key.strip():
        raise StartupConfigError(
            f"Startup refused: LLM_API_KEY is missing for provider '{provider}'."
        )
    if not settings.llm_model.strip():
        raise StartupConfigError(
            f"Startup refused: LLM_MODEL is missing for provider '{provider}'."
        )


@lru_cache
def get_settings() -> Settings:
    return Settings()
