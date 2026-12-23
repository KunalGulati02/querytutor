"""Bounded in-memory TTL/LRU cache for self-contained single-turn /ask responses."""

from collections import OrderedDict
import hashlib
import re
import threading
import time
from typing import Any, Optional


def normalize_question(question: str) -> str:
    """Normalize whitespace and trailing punctuation for stable cache keys."""
    return re.sub(r"[?!.]+$", "", " ".join(question.split()).lower()).strip()


class SingleTurnAskCache:
    """Thread-safe bounded LRU + TTL cache keyed by question, dialect, index, model, and prompt hashes."""

    def __init__(self, *, max_size: int = 256, ttl_seconds: int = 3600) -> None:
        self.max_size = max(1, int(max_size))
        self.ttl_seconds = max(1, int(ttl_seconds))
        self._lock = threading.Lock()
        self._entries: OrderedDict[str, tuple[float, Any]] = OrderedDict()

    @staticmethod
    def make_key(
        *,
        question: str,
        dialect: str,
        index_version: str,
        model_name: str,
        prompt_hash: str,
    ) -> str:
        raw = (
            f"{dialect.strip().lower()}|{index_version}|{model_name.strip()}|"
            f"{prompt_hash}|{normalize_question(question)}"
        )
        return hashlib.sha256(raw.encode("utf-8")).hexdigest()

    def get(self, key: str, *, now: float | None = None) -> Optional[Any]:
        ts = time.monotonic() if now is None else now
        with self._lock:
            item = self._entries.get(key)
            if item is None:
                return None
            expires_at, val = item
            if ts >= expires_at:
                del self._entries[key]
                return None
            self._entries.move_to_end(key)
            return val

    def put(self, key: str, value: Any, *, now: float | None = None) -> None:
        ts = time.monotonic() if now is None else now
        with self._lock:
            if key in self._entries:
                del self._entries[key]
            elif len(self._entries) >= self.max_size:
                self._entries.popitem(last=False)
            self._entries[key] = (ts + self.ttl_seconds, value)

    def __len__(self) -> int:
        with self._lock:
            return len(self._entries)
