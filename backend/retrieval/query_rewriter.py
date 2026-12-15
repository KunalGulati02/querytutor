"""General SQL documentation query reformulation helper with per-question disk cache."""

from dataclasses import dataclass
import hashlib
import json
from pathlib import Path
import re
import threading
import time
from typing import Any, Dict, List, Optional, Tuple

from backend.llm import LLMService

_CACHE_LOCK = threading.Lock()

QUERY_REWRITE_SYSTEM_PROMPT = """You rewrite a user's database or SQL question into two alternative search queries using standard SQL and SQLite documentation terminology (clauses, keywords, functions, constraints, or schema concepts).

Rules:
1. Keep the alternatives short, focused search queries that preserve the original intent.
2. Translate informal or non-standard wording into the terminology SQL reference manuals use.
3. Do NOT answer the question. If the question is clearly off-topic or about an unrelated non-SQL subject, emit minor keyword variations of the user's words without inventing SQLite concepts.
4. Return ONLY valid JSON with this exact schema:
{"alternatives": ["query 1", "query 2"]}"""


@dataclass
class QueryRewriteResult:
    """Expanded query variants plus latency and provider call accounting."""

    queries: List[str]
    latency_seconds: float
    llm_calls: int
    input_tokens: int = 0
    output_tokens: int = 0


def _cache_key(question: str, model_name: str, num_alternatives: int) -> str:
    norm_q = re.sub(r"[?!.]+$", "", " ".join(question.split()).lower()).strip()
    raw = f"{model_name}|{num_alternatives}|{QUERY_REWRITE_SYSTEM_PROMPT}|{norm_q}"
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def _read_cached_queries(cache_path: Path, key: str) -> Optional[List[str]]:
    if not cache_path.exists():
        return None
    try:
        with _CACHE_LOCK:
            data = json.loads(cache_path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return None
    entry = data.get(key) if isinstance(data, dict) else None
    if isinstance(entry, dict) and isinstance(entry.get("queries"), list) and entry["queries"]:
        return [str(q) for q in entry["queries"]]
    return None


def _write_cached_queries(
    cache_path: Path, key: str, question: str, queries: List[str]
) -> None:
    cache_path.parent.mkdir(parents=True, exist_ok=True)
    with _CACHE_LOCK:
        existing: Dict[str, Any] = {}
        if cache_path.exists():
            try:
                loaded = json.loads(cache_path.read_text(encoding="utf-8"))
                if isinstance(loaded, dict):
                    existing = loaded
            except (OSError, json.JSONDecodeError):
                existing = {}
        existing[key] = {"question": question, "queries": queries}
        cache_path.write_text(
            json.dumps(existing, indent=2, ensure_ascii=False), encoding="utf-8"
        )


def _parse_alternatives_json(raw_text: str) -> Tuple[List[str], bool]:
    text = raw_text.strip()
    if text.startswith("```"):
        text = re.sub(r"^```(?:json)?\s*\r?\n?", "", text, count=1, flags=re.IGNORECASE)
        if text.rstrip().endswith("```"):
            text = re.sub(r"\r?\n?```\s*$", "", text.rstrip(), count=1)
        text = text.strip()
    start = text.find("{")
    end = text.rfind("}")
    if start != -1 and end != -1 and end > start:
        text = text[start : end + 1]
    try:
        data = json.loads(text, strict=False)
    except (json.JSONDecodeError, ValueError):
        return [], False
    if not isinstance(data, dict) or not isinstance(data.get("alternatives"), list):
        return [], False
    return [str(a).strip() for a in data["alternatives"] if str(a).strip()], True


def rewrite_query_for_docs(
    query: str,
    llm: LLMService,
    num_alternatives: int = 2,
    cache_path: Optional[Path] = None,
    model_name: str = "",
) -> QueryRewriteResult:
    """Produce original query plus up to num_alternatives doc-terminology phrasings."""
    clean_q = query.strip()
    if not clean_q:
        return QueryRewriteResult(queries=[], latency_seconds=0.0, llm_calls=0)

    key = _cache_key(clean_q, model_name=model_name, num_alternatives=num_alternatives)
    if cache_path is not None:
        cached = _read_cached_queries(cache_path, key)
        if cached is not None:
            return QueryRewriteResult(queries=cached, latency_seconds=0.0, llm_calls=0)

    t0 = time.perf_counter()
    resp = llm.generate(
        system_prompt=QUERY_REWRITE_SYSTEM_PROMPT,
        user_prompt=f"User question: {clean_q}",
        temperature=0.0,
    )
    latency = time.perf_counter() - t0

    seen = {clean_q.lower()}
    variants = [clean_q]
    alts, parsed_ok = _parse_alternatives_json(resp.text)

    for alt in alts:
        norm = " ".join(alt.split())
        if norm and norm.lower() not in seen:
            seen.add(norm.lower())
            variants.append(norm)
            if len(variants) >= 1 + num_alternatives:
                break

    if cache_path is not None and parsed_ok:
        _write_cached_queries(cache_path, key, clean_q, variants)

    return QueryRewriteResult(
        queries=variants,
        latency_seconds=latency,
        llm_calls=1,
        input_tokens=resp.input_tokens,
        output_tokens=resp.output_tokens,
    )
