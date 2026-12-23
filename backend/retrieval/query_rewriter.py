"""General SQL documentation query reformulation, intent detection, and history resolution."""

from dataclasses import dataclass, field
import hashlib
import json
from pathlib import Path
import re
import threading
import time
from typing import Any, Dict, List, Optional, Sequence, Tuple

from backend.llm import LLMService
from backend.sanitizer import strip_emojis_outside_code

_CACHE_LOCK = threading.Lock()

VALID_INTENTS = frozenset({"sql_question", "small_talk", "unclear"})
DEFAULT_SMALL_TALK_REPLY = "You're welcome! Ask any SQLite question whenever you're ready."
DEFAULT_UNCLEAR_REPLY = "Which SQLite statement, clause, or concept would you like help with?"

QUERY_REWRITE_SYSTEM_PROMPT = """You classify intent, resolve follow-up references using conversation history, and rewrite SQL search queries.

Rules:
1. Classify "intent" as one of:
   - "small_talk": greetings, thank-yous, farewells, or conversational pleasantries with no question to answer.
   - "unclear": an ambiguous or underspecified request whose subject cannot be identified even after checking the conversation history.
   - "sql_question": any specific question or topic request (including SQLite questions, follow-ups resolved from history, questions about other database engines, or off-topic factual questions that must go through documentation lookup).
2. Set "standalone_question":
   - If the user's message relies on prior turns (pronouns or omitted context), rewrite it into a complete standalone question using the conversation history.
   - If the user's message is already self-contained (or there is no relevant context needed), copy the user's message verbatim unchanged.
3. Set "alternatives":
   - For "sql_question", provide two short alternative search queries using standard SQL and SQLite documentation terminology (clauses, keywords, functions, constraints, or schema concepts). If the question is off-topic or non-SQL, emit minor keyword variations without inventing SQLite concepts.
   - For "small_talk" or "unclear", set "alternatives" to [].
4. Set "reply":
   - For "small_talk", write one short, friendly reply (no emojis).
   - For "unclear", ask one brief clarifying question (no emojis).
   - For "sql_question", set "reply" to null.
5. Return ONLY valid JSON with this exact schema:
{"intent": "sql_question", "standalone_question": "...", "alternatives": ["query 1", "query 2"], "reply": null}"""

QUERY_REWRITE_ATTACHMENT_SYSTEM_PROMPT = """You classify intent, resolve worksheet references using the attached SQL document, and rewrite SQLite documentation search queries.

Rules:
1. Classify "intent" as "sql_question" whenever the user's request relates to SQL, SQLite, or the attached <attached_context_snippet> (such as "Solve Q1", "explain Q2", or "flag dialect issues in the schema"). Only use "small_talk" or "unclear" if the message is purely a greeting or completely ambiguous even with <attached_context_snippet> and <conversation_history>.
2. Set "standalone_question":
   - Read <attached_context_snippet> and <conversation_history> together with the user's question.
   - Rewrite worksheet references (like "Solve Q1", "this schema", or "flag dialect issues") into a concrete standalone SQLite documentation question describing the SQLite operations and schema features involved.
3. Set "alternatives":
   - Provide two short alternative search queries using standard SQL and SQLite documentation terminology (for example CREATE TABLE, INTEGER PRIMARY KEY AUTOINCREMENT, affinity, JOIN, GROUP BY, HAVING, INSERT ON CONFLICT, CREATE INDEX, etc.).
4. Set "reply": null for "sql_question", or a brief reply/clarifying question for "small_talk"/"unclear".
5. Return ONLY valid JSON with this exact schema:
{"intent": "sql_question", "standalone_question": "...", "alternatives": ["query 1", "query 2"], "reply": null}"""


@dataclass
class QueryRewriteResult:
    """Classified intent, resolved standalone question, expanded search queries, and accounting."""

    queries: List[str]
    latency_seconds: float
    llm_calls: int
    input_tokens: int = 0
    output_tokens: int = 0
    thoughts_tokens: int = 0
    intent: str = "sql_question"
    standalone_question: str = ""
    reply: Optional[str] = None
    history: List[Dict[str, str]] = field(default_factory=list)
    raw_output: Optional[str] = None
    cache_hit: bool = False
    provider_retries: int = 0
    rate_limited: bool = False


def normalize_history(
    history: Optional[Sequence[Dict[str, str]]],
) -> List[Dict[str, str]]:
    """Normalize conversation history turns into compact role/content dicts."""
    if not history:
        return []
    out: List[Dict[str, str]] = []
    for item in history:
        if not isinstance(item, dict):
            continue
        role = str(item.get("role", "")).strip().lower()
        raw_content = re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]", "", str(item.get("content", "")))
        content = " ".join(raw_content.split())
        if role in ("user", "assistant") and content:
            out.append({"role": role, "content": content})
    return out


def _cache_key(
    question: str,
    model_name: str,
    num_alternatives: int,
    history: Optional[Sequence[Dict[str, str]]] = None,
    attachment_snippet: Optional[str] = None,
) -> str:
    norm_q = re.sub(r"[?!.]+$", "", " ".join(question.split()).lower()).strip()
    norm_history = normalize_history(history)
    history_payload = json.dumps(norm_history, ensure_ascii=False, separators=(",", ":"))
    att_clean = attachment_snippet.strip() if attachment_snippet else ""
    prompt_tag = QUERY_REWRITE_ATTACHMENT_SYSTEM_PROMPT if att_clean else QUERY_REWRITE_SYSTEM_PROMPT
    att_part = f"|{att_clean}" if att_clean else ""
    raw = f"{model_name}|{num_alternatives}|{prompt_tag}|{history_payload}|{norm_q}{att_part}"
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def _read_cached_rewrite(cache_path: Path, key: str, fallback_q: str) -> Optional[Dict[str, Any]]:
    if not cache_path.exists():
        return None
    try:
        with _CACHE_LOCK:
            data = json.loads(cache_path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return None
    entry = data.get(key) if isinstance(data, dict) else None
    if not isinstance(entry, dict):
        return None
    intent = str(entry.get("intent", "sql_question"))
    if intent not in VALID_INTENTS:
        return None
    if intent == "sql_question":
        queries = entry.get("queries")
        if not isinstance(queries, list) or not queries:
            return None
        return {
            "intent": "sql_question",
            "standalone_question": str(entry.get("standalone_question") or fallback_q).strip() or fallback_q,
            "queries": [str(q) for q in queries],
            "reply": None,
        }
    return {
        "intent": intent,
        "standalone_question": str(entry.get("standalone_question") or fallback_q).strip() or fallback_q,
        "queries": [],
        "reply": str(entry.get("reply") or "").strip() or (
            DEFAULT_SMALL_TALK_REPLY if intent == "small_talk" else DEFAULT_UNCLEAR_REPLY
        ),
    }


def _write_cached_rewrite(
    cache_path: Path,
    key: str,
    question: str,
    history: List[Dict[str, str]],
    intent: str,
    standalone_question: str,
    queries: List[str],
    reply: Optional[str],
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
        existing[key] = {
            "question": question,
            "history": history,
            "intent": intent,
            "standalone_question": standalone_question,
            "queries": queries,
            "reply": reply,
        }
        cache_path.write_text(
            json.dumps(existing, indent=2, ensure_ascii=False), encoding="utf-8"
        )


def _parse_rewrite_json(raw_text: str) -> Tuple[Optional[Dict[str, Any]], bool]:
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
        return None, False
    if not isinstance(data, dict):
        return None, False

    raw_intent = data.get("intent")
    if raw_intent is None:
        intent = "sql_question"
    elif isinstance(raw_intent, str) and raw_intent.strip() in VALID_INTENTS:
        intent = raw_intent.strip()
    else:
        return None, False

    alts_raw = data.get("alternatives", [])
    if alts_raw is None:
        alts_raw = []
    if not isinstance(alts_raw, list):
        return None, False
    alts = [str(a).strip() for a in alts_raw if str(a).strip()]

    # Support legacy stub responses containing only {"alternatives": [...]}
    if raw_intent is None and not isinstance(data.get("alternatives"), list):
        return None, False

    standalone_raw = data.get("standalone_question")
    standalone = str(standalone_raw).strip() if isinstance(standalone_raw, str) else ""

    reply_raw = data.get("reply")
    reply = strip_emojis_outside_code(str(reply_raw)).strip() if isinstance(reply_raw, str) else ""

    return {
        "intent": intent,
        "standalone_question": standalone,
        "alternatives": alts,
        "reply": reply or None,
    }, True


def _build_rewrite_user_prompt(
    clean_q: str,
    history: List[Dict[str, str]],
    attachment_snippet: Optional[str] = None,
) -> str:
    att_block = (
        f"\n\n<attached_context_snippet>\n{attachment_snippet.strip()}\n</attached_context_snippet>"
        if attachment_snippet and attachment_snippet.strip()
        else ""
    )
    if not history:
        return f"<user_question>\nUser question: {clean_q}\n</user_question>{att_block}"
    lines = ["<conversation_history>", "Conversation history:"]
    for turn in history:
        label = "User" if turn["role"] == "user" else "Assistant"
        lines.append(f"{label}: {turn['content']}")
    lines.append("</conversation_history>")
    lines.append(f"\n<latest_user_message>\nLatest user message: {clean_q}\n</latest_user_message>{att_block}")
    return "\n".join(lines)


def rewrite_query_for_docs(
    query: str,
    llm: LLMService,
    num_alternatives: int = 2,
    cache_path: Optional[Path] = None,
    model_name: str = "",
    history: Optional[Sequence[Dict[str, str]]] = None,
    attachment_snippet: Optional[str] = None,
) -> QueryRewriteResult:
    """Classify intent, resolve follow-ups via history, and return search query variants."""
    clean_q = query.strip()
    norm_history = normalize_history(history)
    if not clean_q:
        return QueryRewriteResult(
            queries=[],
            latency_seconds=0.0,
            llm_calls=0,
            intent="unclear",
            standalone_question="",
            reply=DEFAULT_UNCLEAR_REPLY,
            history=norm_history,
        )

    key = _cache_key(
        clean_q,
        model_name=model_name,
        num_alternatives=num_alternatives,
        history=norm_history,
        attachment_snippet=attachment_snippet,
    )
    if cache_path is not None:
        t_cache = time.perf_counter()
        cached = _read_cached_rewrite(cache_path, key, fallback_q=clean_q)
        if cached is not None:
            return QueryRewriteResult(
                queries=cached["queries"],
                latency_seconds=time.perf_counter() - t_cache,
                llm_calls=0,
                intent=cached["intent"],
                standalone_question=cached["standalone_question"],
                reply=cached["reply"],
                history=norm_history,
                cache_hit=True,
            )

    has_attachment = bool(attachment_snippet and attachment_snippet.strip())
    active_rewrite_prompt = (
        QUERY_REWRITE_ATTACHMENT_SYSTEM_PROMPT
        if has_attachment
        else QUERY_REWRITE_SYSTEM_PROMPT
    )
    t0 = time.perf_counter()
    resp = llm.generate(
        system_prompt=active_rewrite_prompt,
        user_prompt=_build_rewrite_user_prompt(
            clean_q, norm_history, attachment_snippet=attachment_snippet
        ),
        temperature=0.0,
        json_mode=True,
    )
    latency = time.perf_counter() - t0

    parsed, parsed_ok = _parse_rewrite_json(resp.text)
    if not parsed_ok or parsed is None:
        return QueryRewriteResult(
            queries=[clean_q],
            latency_seconds=latency,
            llm_calls=1,
            input_tokens=resp.input_tokens,
            output_tokens=resp.output_tokens,
            thoughts_tokens=resp.thoughts_tokens,
            intent="sql_question",
            standalone_question=clean_q,
            reply=None,
            history=norm_history,
            raw_output=resp.text,
            cache_hit=False,
            provider_retries=resp.provider_retries,
            rate_limited=resp.rate_limited,
        )

    intent = parsed["intent"]
    if intent == "small_talk":
        reply = parsed["reply"] or DEFAULT_SMALL_TALK_REPLY
        if cache_path is not None:
            _write_cached_rewrite(
                cache_path, key, clean_q, norm_history, intent, clean_q, [], reply
            )
        return QueryRewriteResult(
            queries=[],
            latency_seconds=latency,
            llm_calls=1,
            input_tokens=resp.input_tokens,
            output_tokens=resp.output_tokens,
            thoughts_tokens=resp.thoughts_tokens,
            intent=intent,
            standalone_question=clean_q,
            reply=reply,
            history=norm_history,
            raw_output=resp.text,
            cache_hit=False,
            provider_retries=resp.provider_retries,
            rate_limited=resp.rate_limited,
        )

    if intent == "unclear":
        reply = parsed["reply"] or DEFAULT_UNCLEAR_REPLY
        if cache_path is not None:
            _write_cached_rewrite(
                cache_path, key, clean_q, norm_history, intent, clean_q, [], reply
            )
        return QueryRewriteResult(
            queries=[],
            latency_seconds=latency,
            llm_calls=1,
            input_tokens=resp.input_tokens,
            output_tokens=resp.output_tokens,
            thoughts_tokens=resp.thoughts_tokens,
            intent=intent,
            standalone_question=clean_q,
            reply=reply,
            history=norm_history,
            raw_output=resp.text,
            cache_hit=False,
            provider_retries=resp.provider_retries,
            rate_limited=resp.rate_limited,
        )

    # sql_question: keep resolved standalone_question when history or attachment is present.
    has_context = bool(norm_history or (attachment_snippet and attachment_snippet.strip()))
    standalone_q = parsed["standalone_question"] if has_context else clean_q
    if not standalone_q:
        standalone_q = clean_q

    seen = {standalone_q.lower()}
    variants = [standalone_q]
    for alt in parsed["alternatives"]:
        norm = " ".join(alt.split())
        if norm and norm.lower() not in seen:
            seen.add(norm.lower())
            variants.append(norm)
            if len(variants) >= 1 + num_alternatives:
                break

    if cache_path is not None:
        _write_cached_rewrite(
            cache_path, key, clean_q, norm_history, "sql_question", standalone_q, variants, None
        )

    return QueryRewriteResult(
        queries=variants,
        latency_seconds=latency,
        llm_calls=1,
        input_tokens=resp.input_tokens,
        output_tokens=resp.output_tokens,
        thoughts_tokens=resp.thoughts_tokens,
        intent="sql_question",
        standalone_question=standalone_q,
        reply=None,
        history=norm_history,
        raw_output=resp.text,
        cache_hit=False,
        provider_retries=resp.provider_retries,
        rate_limited=resp.rate_limited,
    )
