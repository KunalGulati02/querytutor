"""In-memory per-IP sliding-window rate limiter for LLM-backed endpoints."""

from collections import deque
import math
import threading
import time
from typing import Deque, Dict, Tuple


def extract_client_ip(
    client_host: str | None,
    forwarded_for: str | None,
    *,
    trust_proxy_headers: bool = False,
) -> str:
    """Extract client IP, honoring X-Forwarded-For only when trust_proxy_headers=True."""
    if trust_proxy_headers and forwarded_for:
        leftmost = forwarded_for.split(",", 1)[0].strip()
        if leftmost:
            return leftmost
    return (client_host or "").strip() or "unknown"


class SlidingWindowRateLimiter:
    """Thread-safe bounded per-IP sliding-window rate limiter (minute + day windows)."""

    def __init__(
        self,
        *,
        per_minute: int = 10,
        per_day: int = 150,
        max_keys: int = 4096,
    ) -> None:
        self.per_minute = max(1, int(per_minute))
        self.per_day = max(1, int(per_day))
        self.max_keys = max(1, int(max_keys))
        self._lock = threading.Lock()
        self._minute_hits: Dict[str, Deque[float]] = {}
        self._day_hits: Dict[str, Deque[float]] = {}

    def _evict_if_needed(self, day_cutoff: float, minute_cutoff: float) -> None:
        if len(self._day_hits) < self.max_keys:
            return
        stale_keys = [
            k
            for k, dq in self._day_hits.items()
            if not dq or dq[-1] <= day_cutoff
        ]
        for k in stale_keys:
            self._day_hits.pop(k, None)
            self._minute_hits.pop(k, None)
        while len(self._day_hits) >= self.max_keys:
            oldest_key = next(iter(self._day_hits))
            self._day_hits.pop(oldest_key, None)
            self._minute_hits.pop(oldest_key, None)

    def check_and_record(
        self, key: str, *, now: float | None = None
    ) -> Tuple[bool, int, str]:
        """Check whether key is under limits; if allowed, record hit and return (True, 0, '')."""
        ts = time.monotonic() if now is None else now
        minute_cutoff = ts - 60.0
        day_cutoff = ts - 86400.0

        with self._lock:
            if key not in self._day_hits:
                self._evict_if_needed(day_cutoff, minute_cutoff)

            m_q = self._minute_hits.setdefault(key, deque())
            while m_q and m_q[0] <= minute_cutoff:
                m_q.popleft()

            d_q = self._day_hits.setdefault(key, deque())
            while d_q and d_q[0] <= day_cutoff:
                d_q.popleft()

            if len(m_q) >= self.per_minute:
                retry_after = max(1, math.ceil(m_q[0] + 60.0 - ts))
                return False, retry_after, "minute"

            if len(d_q) >= self.per_day:
                retry_after = max(1, math.ceil(d_q[0] + 86400.0 - ts))
                return False, retry_after, "day"

            m_q.append(ts)
            d_q.append(ts)
            return True, 0, ""

    def __len__(self) -> int:
        with self._lock:
            return len(self._day_hits)
