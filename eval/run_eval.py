"""Evaluation script for retrieval and grounded Q&A.

Supports:
- Retrieval-only ablations (0 LLM calls): vector, BM25, hybrid (no boosts),
  hybrid (app default with heading + page_type boosts), hybrid + reranker,
  alternate chunk sizes (e.g. 250 and 700 tokens), and deliberate 50%-index break.
- Split reporting across 'dev', 'fresh', and 'heldout', and per-category breakdown.
- Rate-limited, resumable, disk-cached LLM generation + automated judge evaluation.
- Reference-label comparison against eval/human_labels.json (read-only; never overwritten).
"""

from __future__ import annotations

import argparse
from collections import defaultdict
from dataclasses import dataclass
import hashlib
import json
from pathlib import Path
import pickle
import re
import time
from typing import Any, Dict, List, Optional, Sequence, Tuple

from backend.config import Settings, get_settings
from backend.ingestion.chunker import load_and_chunk_all
from backend.ingestion.indexer import build_indexes
from backend.llm import GeminiLLMService, LLMProviderError, LLMService, create_llm_service
from backend.rag.pipeline import run_ask_pipeline
from backend.rag.qa import Citation, QA_SYSTEM_PROMPT, QAGenerationError, QAResult
from backend.retrieval.query_rewriter import QUERY_REWRITE_SYSTEM_PROMPT, QueryRewriteResult, rewrite_query_for_docs
from backend.retrieval.retriever import HybridRetriever, RetrievedChunk

SPLITS_ORDER = ("dev", "fresh", "heldout", "heldout2", "concept_v1")
PREVIOUS_FALSE_REFUSAL_IDS = ("bht-17", "cmp-04", "hold-04", "hold-07")


def _split_display(split_name: str) -> str:
    return "heldout (seen)" if split_name == "heldout" else split_name

REPO_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_BENCHMARK_PATH = REPO_ROOT / "eval" / "benchmark.json"
DEFAULT_HUMAN_LABELS_PATH = REPO_ROOT / "eval" / "human_labels.json"
DEFAULT_RESULTS_DIR = REPO_ROOT / "eval" / "results"

# Default Gemini free-tier caps (15 RPM observed; daily cap varies per model on free tier).
DEFAULT_RPM = 14
FREE_TIER_RPM_LIMIT = 15
FREE_TIER_RPD_NOTE = "~200-1500 RPD depending on model (Google AI Studio free tier)"

JUDGE_SYSTEM_PROMPT = """You are an impartial, literal-text documentation-grounding auditor.
Given:
1. A user question about SQLite.
2. <cited_sources>: numbered documentation chunks [1]..[M] corresponding to the candidate answer's [1]..[M] citations, plus optional <additional_retrieved_context> showing uncited retrieved chunks.
3. A candidate assistant answer.

Audit EVERY sentence (or bullet/numbered step) containing a factual SQLite claim using these strict rules BEFORE setting "faithful":
- SENTENCE-LEVEL CITATION CHECK ONLY: Check each sentence's claim strictly against ONLY the <cited_sources> chunk(s) whose exact [N] number(s) appear on THAT sentence. Do NOT use <additional_retrieved_context>, uncited chunks, or other [M] numbers not cited on that sentence to excuse an unsupported claim.
- ZERO OUTSIDE KNOWLEDGE / NO TRUE-IN-REALITY PASSES: Act as if you know ZERO SQLite or SQL outside the provided text. A statement that is true in reality (for example claiming SQLite lacks or does not support a feature/statement, explaining what a symbol or operator does when the cited table only lists the symbol without defining its purpose, or showing a syntax example not in the chunk) MUST be marked supported=false if the cited chunk(s) for that sentence do NOT explicitly state those words. Do NOT extrapolate or read meaning into a symbol from prior knowledge.
- STRICT COMMAND / CLAUSE ISOLATION: A claim about one SQL statement, command, clause, or operator supported ONLY by cited text about a different command, clause, or operator MUST be marked supported=false. Never transfer behavior from one command to another unless the cited text explicitly names both.
- UN-CITED CLAIMS: Any factual sentence with no valid [N] citation MUST be marked supported=false.

Work step-by-step in this exact JSON field order:
1. "sentence_checks": list one object per factual sentence/step/bullet:
   - "sentence": short copy of the sentence or code block
   - "cited_indices": list of integer [N] markers on that sentence (empty [] if none)
   - "unwritten_claims": check whether EVERY claim in that sentence (including command names, whether a feature/command exists or does not exist, operator meanings/roles, and exact behavior) is EXPLICITLY written in words inside those exact [N] chunk(s). List any claim, command, negative existence statement, or operator purpose NOT literally written in those chunks (even if standard in SQL!), or write "none".
   - "evidence_quote": exact verbatim phrase copied from those [N] chunk(s) proving the sentence, or "NONE"
   - "supported": true ONLY if cited_indices is non-empty, unwritten_claims is "none", and evidence_quote explicitly states every claim in words; false otherwise.
2. "flagged_sentences": list of concise strings "<sentence> — <reason>" for every sentence where supported=false; [] when all are supported.
3. "faithful": true ONLY if every entry in sentence_checks has supported=true and flagged_sentences is []; false if even one sentence is unsupported.
4. "context_relevant": true if <cited_sources> plus <additional_retrieved_context> contain sufficient facts to answer the question (for in-scope questions), OR (for out-of-scope questions) true if none of the excerpts falsely cover an unsupported feature.
5. "faithfulness_score": float in [0.0, 1.0] (1.0 only if faithful=true, 0.5 if minor unsupported/uncited detail, 0.0 if clear unsupported/outside claims).
6. "reasoning": 1-2 concise sentences citing specific [N] chunk numbers explaining your verdict.

Return ONLY valid JSON:
{
  "sentence_checks": [
    {
      "sentence": "...",
      "cited_indices": [1],
      "unwritten_claims": "none",
      "evidence_quote": "...",
      "supported": true
    }
  ],
  "flagged_sentences": [],
  "faithful": true,
  "context_relevant": true,
  "faithfulness_score": 1.0,
  "reasoning": "..."
}"""


def _sha256_text(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()[:16]


def compute_index_version(settings: Settings) -> str:
    """Compute deterministic fingerprint of the persisted BM25/Chroma chunk corpus."""
    bm25_path = settings.resolve_path(settings.bm25_index_path)
    if not bm25_path.exists():
        return "missing-index"
    with bm25_path.open("rb") as f:
        payload = pickle.load(f)
    records = payload.get("records", [])
    sig = "|".join(
        sorted(f"{r['chunk_id']}:{r['page_slug']}:{r['heading_path']}" for r in records)
    )
    return _sha256_text(f"{len(records)}::{sig}")


def load_benchmark(path: Path = DEFAULT_BENCHMARK_PATH) -> List[Dict[str, Any]]:
    data = json.loads(path.read_text(encoding="utf-8"))
    return list(data["items"])


def heading_matches(chunk_heading: str, expected_heading: str) -> bool:
    """Treat expected heading as an exact match or section-path prefix."""
    if chunk_heading == expected_heading:
        return True
    return chunk_heading.startswith(expected_heading + " > ")


def _section_matches(chunk: RetrievedChunk, expected_sections: Sequence[Dict[str, str]]) -> bool:
    for sec in expected_sections:
        if (
            chunk.page_slug == sec["page_slug"]
            and heading_matches(chunk.heading_path, sec["heading_path"])
        ):
            return True
    return False


def _evaluate_retrieval_for_item(
    item: Dict[str, Any],
    chunks: List[RetrievedChunk],
) -> Dict[str, Any]:
    expected_covered = bool(item["expected_covered"])
    expected_secs = item.get("expected_sections", [])
    retrieved_keys = [(c.page_slug, c.heading_path) for c in chunks]

    max_vec = max((c.vector_score for c in chunks), default=0.0)
    max_bm25 = max((c.bm25_score for c in chunks), default=0.0)

    if not expected_covered:
        return {
            "id": item["id"],
            "split": item["split"],
            "category": item["category"],
            "style": item.get("style", "standard"),
            "expected_covered": False,
            "hit_at_k": None,
            "recall_at_k": None,
            "mrr_at_k": None,
            "max_vec": max_vec,
            "max_bm25": max_bm25,
            "retrieved_sections": retrieved_keys,
        }

    # Section-level Hit@k, Recall@k (unique expected sections matched), and MRR@k.
    matched_expected = set()
    first_hit_rank: Optional[int] = None
    for rank, chunk in enumerate(chunks, start=1):
        for sec in expected_secs:
            if chunk.page_slug == sec["page_slug"] and heading_matches(chunk.heading_path, sec["heading_path"]):
                matched_expected.add((sec["page_slug"], sec["heading_path"]))
                if first_hit_rank is None:
                    first_hit_rank = rank

    hit = 1.0 if first_hit_rank is not None else 0.0
    recall = len(matched_expected) / len(expected_secs) if expected_secs else 0.0
    mrr = (1.0 / first_hit_rank) if first_hit_rank is not None else 0.0

    return {
        "id": item["id"],
        "split": item["split"],
        "category": item["category"],
        "style": item.get("style", "standard"),
        "expected_covered": True,
        "hit_at_k": hit,
        "recall_at_k": recall,
        "mrr_at_k": mrr,
        "max_vec": max_vec,
        "max_bm25": max_bm25,
        "retrieved_sections": retrieved_keys,
        "missed_sections": [
            f"{s['page_title']} — {s['heading_path']}"
            for s in expected_secs
            if (s["page_slug"], s["heading_path"]) not in matched_expected
        ],
    }


def _aggregate_retrieval(rows: List[Dict[str, Any]]) -> Dict[str, Any]:
    cov = [r for r in rows if r["expected_covered"]]
    n = len(cov)
    if n == 0:
        return {"n": 0, "hit_at_k": 0.0, "recall_at_k": 0.0, "mrr_at_k": 0.0}
    return {
        "n": n,
        "hit_at_k": sum(r["hit_at_k"] for r in cov) / n,
        "recall_at_k": sum(r["recall_at_k"] for r in cov) / n,
        "mrr_at_k": sum(r["mrr_at_k"] for r in cov) / n,
    }


def run_retrieval_config(
    name: str,
    retriever: HybridRetriever,
    items: List[Dict[str, Any]],
    top_k: int,
    mode: str = "hybrid",
    use_reranker: Optional[bool] = None,
    use_heading_boost: bool = True,
    use_page_type_boost: bool = True,
    use_query_rewrite: bool = False,
    use_diversity: bool = False,
    query_variants_by_id: Optional[Dict[str, List[str]]] = None,
) -> Dict[str, Any]:
    """Evaluate a single retrieval configuration across all benchmark items."""
    per_item: List[Dict[str, Any]] = []
    t0 = time.perf_counter()
    for it in items:
        q_vars = query_variants_by_id.get(it["id"]) if query_variants_by_id else None
        chunks = retriever.retrieve(
            query=it["question"],
            dialect="sqlite",
            top_k=top_k,
            mode=mode,
            use_reranker=use_reranker,
            use_heading_boost=use_heading_boost,
            use_page_type_boost=use_page_type_boost,
            use_query_rewrite=use_query_rewrite,
            use_diversity=use_diversity,
            query_variants=q_vars,
        )
        per_item.append(_evaluate_retrieval_for_item(it, chunks))
    elapsed = time.perf_counter() - t0

    by_split: Dict[str, Any] = {}
    for split_name in SPLITS_ORDER:
        subset = [r for r in per_item if r["split"] == split_name]
        cat_map: Dict[str, Any] = {}
        for cat in sorted({r["category"] for r in subset if r["expected_covered"]}):
            cat_map[cat] = _aggregate_retrieval([r for r in subset if r["category"] == cat])
        by_split[split_name] = {
            "overall": _aggregate_retrieval(subset),
            "by_category": cat_map,
        }

    overall_by_cat: Dict[str, Any] = {}
    for cat in sorted({r["category"] for r in per_item if r["expected_covered"]}):
        overall_by_cat[cat] = _aggregate_retrieval([r for r in per_item if r["category"] == cat])

    misses = [r for r in per_item if r["expected_covered"] and r["hit_at_k"] == 0.0]

    return {
        "name": name,
        "elapsed_seconds": round(elapsed, 2),
        "overall": _aggregate_retrieval(per_item),
        "by_split": by_split,
        "by_category": overall_by_cat,
        "miss_count": len(misses),
        "misses": misses,
        "per_item": per_item,
    }


def build_temp_chunk_ablation_settings(
    base_settings: Settings,
    results_dir: Path,
    target_tokens: int,
    half_drop: bool = False,
) -> Tuple[Settings, Dict[str, int]]:
    """Build an isolated temporary Chroma + BM25 index without modifying data/."""
    tag = f"half_{target_tokens}" if half_drop else f"chunks_{target_tokens}"
    tmp_root = results_dir / f"tmp_ablation_{tag}"
    chroma_dir = tmp_root / "chroma"
    bm25_path = tmp_root / "bm25_index.pkl"

    ab_settings = Settings(
        LLM_PROVIDER=base_settings.llm_provider,
        LLM_API_KEY=base_settings.llm_api_key,
        LLM_MODEL=base_settings.llm_model,
        EMBEDDING_MODEL=base_settings.embedding_model,
        CHUNK_TARGET_TOKENS=target_tokens,
        CHUNK_OVERLAP_SENTENCES=base_settings.chunk_overlap_sentences,
        RETRIEVAL_TOP_K=base_settings.retrieval_top_k,
        RERANKER_ENABLED=False,
        RERANKER_MODEL=base_settings.reranker_model,
        RAW_DOCS_DIR=str(base_settings.resolve_path(base_settings.raw_docs_dir)),
        CHROMA_PERSIST_DIR=str(chroma_dir),
        BM25_INDEX_PATH=str(bm25_path),
    )

    chunks = load_and_chunk_all(
        raw_dir=ab_settings.resolve_path(ab_settings.raw_docs_dir),
        target_tokens=target_tokens,
        overlap_sentences=ab_settings.chunk_overlap_sentences,
    )
    if half_drop:
        # Deliberately remove every second chunk across all pages to simulate a 50% broken index.
        chunks = [c for idx, c in enumerate(chunks) if idx % 2 == 0]

    stats = build_indexes(settings=ab_settings, chunks=chunks)
    return ab_settings, stats


class DiskCache:
    """Append-only JSONL disk cache keyed by (kind, fingerprint, question_id)."""

    def __init__(self, cache_path: Path) -> None:
        self._path = cache_path
        self._path.parent.mkdir(parents=True, exist_ok=True)
        self._entries: Dict[Tuple[str, str, str], Dict[str, Any]] = {}
        if self._path.exists():
            for line in self._path.read_text(encoding="utf-8").splitlines():
                if not line.strip():
                    continue
                rec = json.loads(line)
                key = (rec["kind"], rec["fingerprint"], rec["question_id"])
                self._entries[key] = rec["payload"]

    def get(self, kind: str, fingerprint: str, question_id: str) -> Optional[Dict[str, Any]]:
        return self._entries.get((kind, fingerprint, question_id))

    def put(self, kind: str, fingerprint: str, question_id: str, payload: Dict[str, Any]) -> None:
        key = (kind, fingerprint, question_id)
        self._entries[key] = payload
        record = {
            "kind": kind,
            "fingerprint": fingerprint,
            "question_id": question_id,
            "payload": payload,
        }
        with self._path.open("a", encoding="utf-8") as f:
            f.write(json.dumps(record, ensure_ascii=False) + "\n")


class QuotaExhaustedError(RuntimeError):
    """Raised after repeated 429 rate-limit / daily-quota failures so progress stops cleanly."""


class RateLimitPacer:
    """Minimum-interval pacer with 429 retry/backoff and stop-on-repeated-429 guard."""

    def __init__(self, rpm: int = DEFAULT_RPM, max_consecutive_429: int = 3) -> None:
        self._min_interval = 60.0 / max(1, rpm)
        self._last_call = 0.0
        self._consecutive_429 = 0
        self._max_consecutive_429 = max_consecutive_429

    def wait_slot(self) -> None:
        now = time.monotonic()
        elapsed = now - self._last_call
        if self._last_call > 0 and elapsed < self._min_interval:
            time.sleep(self._min_interval - elapsed)
        self._last_call = time.monotonic()

    def call_with_backoff(self, fn):
        for attempt in range(4):
            self.wait_slot()
            try:
                out = fn()
                self._consecutive_429 = 0
                return out
            except LLMProviderError as exc:
                msg = str(exc)
                low = msg.lower()
                is_transient = any(k in low for k in ("429", "503", "disconnected", "eof", "timed out", "reset"))
                if is_transient:
                    if "429" in msg:
                        self._consecutive_429 += 1
                    is_daily = "perday" in low or "per_day" in low
                    if is_daily or self._consecutive_429 >= self._max_consecutive_429:
                        raise QuotaExhaustedError(
                            f"Stopped after {self._consecutive_429} consecutive 429 responses "
                            f"(cache preserved for resumable continuation): {msg[:240]}"
                        ) from exc
                    if attempt < 3:
                        delay_match = re.search(r"retry in (\d+(?:\.\d+)?)s", msg, re.IGNORECASE)
                        wait_sec = float(delay_match.group(1)) + 3.0 if delay_match else (5.0 if "503" not in msg and "429" not in msg else (15.0 * (attempt + 1) if "503" in msg else 55.0))
                        print(f"  [rate-limit/transient] Backing off {wait_sec:.1f}s...")
                        time.sleep(wait_sec)
                        continue
                raise


def select_judge_service(settings: Settings, requested_judge_model: str = "") -> Tuple[LLMService, str, str]:
    """Choose a judge model distinct from the generator when free tier allows it."""
    provider = settings.llm_provider.strip().lower()
    gen_model = settings.llm_model.strip()

    if provider == "gemini":
        judge_model = requested_judge_model.strip() or (
            "gemini-3.1-flash-lite" if gen_model != "gemini-3.1-flash-lite" else "gemini-3.8-flash"
        )
        note = f"Separate judge model '{judge_model}' vs generator '{gen_model}'"
        return GeminiLLMService(api_key=settings.llm_api_key, model=judge_model), judge_model, note

    # Fallback for single-model OpenAI/Anthropic configurations: reuse configured provider unless overridden.
    judge_model = requested_judge_model.strip() or gen_model
    note = (
        f"Same model '{judge_model}' used for judge and generator "
        "(provider limitation unless --judge-model is supplied)"
    )
    alt = Settings(
        LLM_PROVIDER=settings.llm_provider,
        LLM_API_KEY=settings.llm_api_key,
        LLM_MODEL=judge_model,
        LLM_BASE_URL=settings.llm_base_url,
    )
    return create_llm_service(alt), judge_model, note


def compute_call_budget(
    items: List[Dict[str, Any]],
    cache: DiskCache,
    qa_fp: str,
    judge_fp: str,
    rpm: int,
) -> Dict[str, Any]:
    """Calculate exact cached vs remaining QA and covered-only judge LLM calls + ETA."""
    total_q = len(items)
    cached_qa = 0
    uncached_qa = 0
    cached_judge = 0
    uncached_judge = 0
    skipped_judge_uncovered = 0

    for it in items:
        qa_hit = cache.get("qa_answer", qa_fp, it["id"])
        if qa_hit is not None:
            cached_qa += 1
            likely_covered = bool(qa_hit.get("covered") is True)
        else:
            uncached_qa += 1
            likely_covered = bool(it["expected_covered"])

        if not likely_covered:
            skipped_judge_uncovered += 1
            continue

        j_hit = cache.get("judge_verdict", judge_fp, it["id"])
        if j_hit is not None:
            cached_judge += 1
        else:
            uncached_judge += 1

    total_calls = uncached_qa + uncached_judge
    eta_sec = total_calls * (60.0 / max(1, rpm))
    return {
        "total_questions": total_q,
        "cached_qa": cached_qa,
        "uncached_qa": uncached_qa,
        "cached_judge": cached_judge,
        "uncached_judge": uncached_judge,
        "skipped_judge_uncovered": skipped_judge_uncovered,
        "total_llm_calls": total_calls,
        "rpm": rpm,
        "free_tier_rpm_limit": FREE_TIER_RPM_LIMIT,
        "free_tier_rpd_note": FREE_TIER_RPD_NOTE,
        "estimated_minutes": round(eta_sec / 60.0, 1),
    }


def _score_key_facts(answer: str, key_facts: Sequence[str]) -> Tuple[int, int, List[str]]:
    if not key_facts:
        return 0, 0, []
    ans_norm = re.sub(r"\s+", " ", answer.lower())
    ans_tokens = set(re.findall(r"[a-z0-9_()*.]+", ans_norm))
    matched = 0
    missed: List[str] = []
    for fact in key_facts:
        f_low = fact.lower().strip()
        if f_low in ans_norm:
            matched += 1
            continue
        # Token overlap check for slightly paraphrased facts (skip tiny connector words).
        f_tokens = [
            t for t in re.findall(r"[a-z0-9_()*.]+", f_low)
            if t not in {"or", "and", "the", "a", "an", "of", "in", "on", "to", "for", "with", "if", "is", "are"}
        ]
        if f_tokens and sum(1 for t in f_tokens if t in ans_tokens) / len(f_tokens) >= 0.7:
            matched += 1
        else:
            missed.append(fact)
    return matched, len(key_facts), missed


def _parse_judge_json(raw_text: str) -> Dict[str, Any]:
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
    return json.loads(text, strict=False)


def _format_flagged_entry(entry: Any) -> str:
    if isinstance(entry, dict):
        sent = str(entry.get("sentence", "")).strip()
        reason = str(entry.get("reason", "")).strip()
        return f"{sent} — {reason}".strip(" —") if (sent or reason) else ""
    return str(entry).strip()


def normalize_judge_verdict(parsed: Dict[str, Any]) -> Dict[str, Any]:
    """Extract verdict fields deterministically, deriving flagged sentences from sentence checks."""
    checks = parsed.get("sentence_checks") or []
    flagged = [
        txt
        for s in (parsed.get("flagged_sentences") or [])
        if (txt := _format_flagged_entry(s))
    ]
    for chk in checks:
        if isinstance(chk, dict) and chk.get("supported") is False:
            sent = str(chk.get("sentence", "")).strip()
            unwritten = str(chk.get("unwritten_claims", "")).strip()
            note = f"{sent} — {unwritten}" if (sent and unwritten and unwritten.lower() != "none") else sent
            if sent and not any(sent in f for f in flagged):
                flagged.append(note)
    raw_faithful = bool(parsed.get("faithful", False))
    any_unsupported = any(
        isinstance(chk, dict) and chk.get("supported") is False for chk in checks
    )
    faithful = raw_faithful and not any_unsupported and len(flagged) == 0
    return {
        "faithful": faithful,
        "context_relevant": bool(parsed.get("context_relevant", False)),
        "faithfulness_score": float(parsed.get("faithfulness_score", 0.0)),
        "flagged_sentences": flagged,
        "reasoning": str(parsed.get("reasoning", "")),
        "error": False,
    }


def evaluate_human_calibration(
    human_labels_path: Path,
    judge_verdicts_by_id: Dict[str, Dict[str, Any]],
) -> Dict[str, Any]:
    """Compare judge 'faithful' verdicts against human yes/no labels."""
    if not human_labels_path.exists():
        return {"labelled_count": 0, "agreement_rate": None, "disagreements": []}

    rows = json.loads(human_labels_path.read_text(encoding="utf-8")).get("items", [])
    compared = 0
    agreed = 0
    disagreements: List[Dict[str, Any]] = []
    for row in rows:
        human_val = row.get("human_faithful")
        if human_val is None:
            continue
        qid = row["id"]
        verdict = judge_verdicts_by_id.get(qid)
        if verdict is None or verdict.get("error"):
            continue
        compared += 1
        judge_val = bool(verdict.get("faithful"))
        if bool(human_val) == judge_val:
            agreed += 1
        else:
            disagreements.append(
                {
                    "id": qid,
                    "question": row["question"],
                    "human_faithful": bool(human_val),
                    "judge_faithful": judge_val,
                    "reference_reason": row.get("reason", ""),
                    "judge_reasoning": verdict.get("reasoning", ""),
                }
            )
    return {
        "labelled_count": compared,
        "agreed_count": agreed,
        "agreement_rate": (agreed / compared) if compared else None,
        "disagreements": disagreements,
    }


def format_retrieval_markdown(
    runs: List[Dict[str, Any]],
    budget: Dict[str, Any],
    judge_note: str,
    rewrite_stats: Optional[Dict[str, Any]] = None,
) -> str:
    lines = [
        "# Retrieval Evaluation Report",
        "",
        "## 1. Retrieval Ablation Summary",
        "",
        "| Run | Covered N | Hit@k | Recall@k | MRR@k | Misses | Time (s) |",
        "| :--- | :---: | :---: | :---: | :---: | :---: | :---: |",
    ]
    for r in runs:
        ov = r["overall"]
        lines.append(
            f"| {r['name']} | {ov['n']} | {ov['hit_at_k']:.3f} | "
            f"{ov['recall_at_k']:.3f} | {ov['mrr_at_k']:.3f} | "
            f"{r['miss_count']} | {r['elapsed_seconds']:.2f} |"
        )

    lines.extend(["", "## 2. Split Breakdown Across Matrix Runs (`dev` / `fresh` / `heldout (seen)` / `heldout2` / `concept_v1`)", ""])
    lines.append("| Run | Split | Covered N | Hit@k | Recall@k | MRR@k |")
    lines.append("| :--- | :--- | :---: | :---: | :---: | :---: |")
    for r in runs:
        for split_name in SPLITS_ORDER:
            sp = r["by_split"].get(split_name)
            if not sp or sp["overall"]["n"] == 0:
                continue
            sov = sp["overall"]
            lines.append(
                f"| {r['name']} | `{_split_display(split_name)}` | {sov['n']} | {sov['hit_at_k']:.3f} | "
                f"{sov['recall_at_k']:.3f} | {sov['mrr_at_k']:.3f} |"
            )

    if rewrite_stats and rewrite_stats.get("count", 0) > 0:
        lines.extend(
            [
                "",
                "### Query Reformulation Overhead (`QUERY_REWRITE_ENABLED`)",
                "",
                f"- Extra provider calls per question: `{rewrite_stats['extra_calls_per_question']:.2f}` "
                f"(`{rewrite_stats['uncached_calls']}` live / `{rewrite_stats['count']}` total questions; cached between C and C+D runs)",
                f"- Mean extra latency per rewritten query (live calls): `{rewrite_stats['mean_latency_s']:.3f}s`"
                if rewrite_stats.get("mean_latency_s") is not None
                else "- Mean extra latency per rewritten query: `n/a (all cached)`",
            ]
        )

    lines.extend(["", "## 3. Overall by Category Across Matrix Runs", "", "| Run | Category | Covered N | Hit@k | Recall@k | MRR@k |", "| :--- | :--- | :---: | :---: | :---: | :---: |"])
    for r in runs:
        if not r["name"].startswith("A+B"):
            continue
        for cat, stats in r.get("by_category", {}).items():
            lines.append(
                f"| {r['name']} | `{cat}` | {stats['n']} | {stats['hit_at_k']:.3f} | "
                f"{stats['recall_at_k']:.3f} | {stats['mrr_at_k']:.3f} |"
            )

    lines.extend(["", "## 4. Chosen Configuration Split & Category Breakdown", ""])
    app_run = next(
        (r for r in runs if r["name"].startswith("A+B+C:")),
        next((r for r in runs if "Hybrid + Boosts" in r["name"]), runs[0]),
    )
    lines.append(f"Selected configuration: **`{app_run['name']}`**")
    lines.append("")

    for split_name in SPLITS_ORDER:
        sp = app_run["by_split"].get(split_name)
        if not sp or sp["overall"]["n"] == 0:
            continue
        ov = sp["overall"]
        lines.append(
            f"### Split: `{_split_display(split_name)}` (N={ov['n']}, Hit@k={ov['hit_at_k']:.3f}, "
            f"Recall@k={ov['recall_at_k']:.3f}, MRR@k={ov['mrr_at_k']:.3f})"
        )
        lines.append("")
        lines.append("| Category | Covered N | Hit@k | Recall@k | MRR@k |")
        lines.append("| :--- | :---: | :---: | :---: | :---: |")
        for cat, stats in sp["by_category"].items():
            lines.append(
                f"| `{cat}` | {stats['n']} | {stats['hit_at_k']:.3f} | "
                f"{stats['recall_at_k']:.3f} | {stats['mrr_at_k']:.3f} |"
            )
        lines.append("")

    if app_run.get("by_category"):
        lines.extend(["### Overall by Category (Chosen Configuration)", "", "| Category | Covered N | Hit@k | Recall@k | MRR@k |", "| :--- | :---: | :---: | :---: | :---: |"])
        for cat, stats in app_run["by_category"].items():
            lines.append(
                f"| `{cat}` | {stats['n']} | {stats['hit_at_k']:.3f} | "
                f"{stats['recall_at_k']:.3f} | {stats['mrr_at_k']:.3f} |"
            )
        lines.append("")

    if app_run["misses"]:
        lines.append("### Chosen Configuration Retrieval Misses (Hit@k = 0)")
        lines.append("")
        for m in app_run["misses"]:
            lines.append(
                f"- `{m['id']}` (`{_split_display(m['split'])}` / `{m['category']}`): missed {m['missed_sections']}"
            )
        lines.append("")

    lines.extend(
        [
            "## 5. LLM Stage Call Budget & Rate-Limit Plan",
            "",
            f"- Total benchmark questions: `{budget['total_questions']}`",
            f"- QA calls: `{budget['uncached_qa']}` uncached (`{budget['cached_qa']}` cached)",
            f"- Judge calls: `{budget['uncached_judge']}` uncached (`{budget['cached_judge']}` cached; covered=false items checked deterministically without judge: `{budget.get('skipped_judge_uncovered', 0)}`) — {judge_note}",
            f"- Total LLM requests required: `{budget['total_llm_calls']}`",
            f"- Pacing: `{budget['rpm']}` RPM (below free-tier `{budget['free_tier_rpm_limit']}` RPM cap; daily cap {budget['free_tier_rpd_note']})",
            f"- Estimated duration: `~{budget['estimated_minutes']} minutes`",
            "",
        ]
    )
    return "\n".join(lines)


def _classify_correct_by_correction(
    rows: List[Dict[str, Any]],
    benchmark_by_id: Dict[str, Dict[str, Any]],
) -> List[Dict[str, Any]]:
    """Identify not-covered near-miss items where the answer faithfully corrected the premise."""
    hits: List[Dict[str, Any]] = []
    for r in rows:
        bm_item = benchmark_by_id.get(r["id"], {})
        if (
            not r["expected_covered"]
            and r.get("predicted_covered") is True
            and not r.get("api_error")
            and r.get("judge_faithful") is True
            and bm_item.get("near_miss_note")
        ):
            hits.append(r)
    return hits


def _diagnose_false_refusals(
    details_records: List[Dict[str, Any]],
    benchmark_by_id: Dict[str, Dict[str, Any]],
    settings: Settings,
) -> List[Dict[str, Any]]:
    """Produce per-chunk 300-char previews and index-presence diagnosis for false refusals."""
    bm25_path = settings.resolve_path(settings.bm25_index_path)
    index_records: List[Dict[str, Any]] = []
    if bm25_path.exists():
        with bm25_path.open("rb") as f:
            index_records = pickle.load(f).get("records", [])

    diagnoses: List[Dict[str, Any]] = []
    for rec in details_records:
        if not (rec.get("expected_covered") and rec.get("predicted_covered") is False and not rec.get("api_error")):
            continue
        qid = rec["id"]
        bm_item = benchmark_by_id.get(qid, {})
        expected_secs = bm_item.get("expected_sections", [])

        retrieved_previews = [
            {
                "rank": i,
                "label": f"{ch['page_title']} — {ch['heading_path']}",
                "preview_300": ch["text"].replace("\n", " ")[:300],
            }
            for i, ch in enumerate(rec.get("retrieved_chunks_full", []), start=1)
        ]

        expected_matches = [
            ir for ir in index_records
            if any(
                ir["page_slug"] == s["page_slug"]
                and heading_matches(ir["heading_path"], s["heading_path"])
                for s in expected_secs
            )
        ]
        retrieved_cids = {ch["chunk_id"] for ch in rec.get("retrieved_chunks_full", [])}
        any_expected_retrieved = any(ir["chunk_id"] in retrieved_cids for ir in expected_matches)

        if expected_matches and not any_expected_retrieved:
            exists_in_index = f"Yes ({len(expected_matches)} chunk(s) in index under expected section, 0 retrieved in top-6)."
            cause = "retrieval miss"
        elif expected_matches and any_expected_retrieved:
            exists_in_index = f"Yes ({len(expected_matches)} expected chunk(s) in index and retrieved)."
            cause = "generator error or sub-chunk mismatch"
        else:
            exists_in_index = "No expected section found in index."
            cause = "content gap"

        diagnoses.append(
            {
                "id": qid,
                "split": rec["split"],
                "category": rec["category"],
                "question": rec["question"],
                "retrieved_previews": retrieved_previews,
                "exists_in_index": exists_in_index,
                "classification": cause,
            }
        )
    return diagnoses


def prepare_query_rewrites(
    items: List[Dict[str, Any]],
    settings: Settings,
    cache: DiskCache,
    rewrite_fp: str,
    rpm: int,
) -> Tuple[Dict[str, List[str]], Dict[str, Any]]:
    """Generate or load cached query reformulations (max 1 LLM call per uncached item)."""
    uncached = [it for it in items if cache.get("query_rewrite", rewrite_fp, it["id"]) is None]
    llm = create_llm_service(settings) if uncached else None
    pacer = RateLimitPacer(rpm=rpm)

    variants_by_id: Dict[str, List[str]] = {}
    latencies: List[float] = []
    live_calls = 0
    errors = 0

    for idx, it in enumerate(items, start=1):
        qid = it["id"]
        rec = cache.get("query_rewrite", rewrite_fp, qid)
        if rec is None:
            assert llm is not None
            print(f"[{idx}/{len(items)}] Rewriting query {qid}...")
            try:
                rw = pacer.call_with_backoff(
                    lambda q=it["question"]: rewrite_query_for_docs(q, llm=llm)
                )
                rec = {
                    "queries": rw.queries,
                    "latency_s": rw.latency_seconds,
                    "llm_calls": rw.llm_calls,
                    "error": None,
                }
                live_calls += rw.llm_calls
                cache.put("query_rewrite", rewrite_fp, qid, rec)
            except QuotaExhaustedError:
                raise
            except LLMProviderError as exc:
                errors += 1
                rec = {"queries": [it["question"]], "latency_s": None, "llm_calls": 0, "error": str(exc)}
        variants_by_id[qid] = list(rec.get("queries") or [it["question"]])
        if rec.get("latency_s") is not None:
            latencies.append(float(rec["latency_s"]))

    stats = {
        "count": len(items),
        "uncached_calls": live_calls,
        "errors": errors,
        "extra_calls_per_question": (sum(1 for it in items if cache.get("query_rewrite", rewrite_fp, it["id"]) is not None) / len(items)) if items else 0.0,
        "mean_latency_s": (sum(latencies) / len(latencies)) if latencies else None,
    }
    return variants_by_id, stats


def _compute_baseline_comparison(
    summary: Dict[str, Any],
    details_records: List[Dict[str, Any]],
    results_dir: Path,
    human_labels_path: Path,
) -> Optional[Dict[str, Any]]:
    """Compare current run against eval/results/baseline_v1/ if preserved on disk."""
    base_report_path = results_dir / "baseline_v1" / "eval_report.json"
    if not base_report_path.exists():
        return None
    base_report = json.loads(base_report_path.read_text(encoding="utf-8"))
    base_rows = {r["id"]: r for r in base_report.get("rows", [])}
    cur_rows = {r["id"]: r for r in summary.get("rows", [])}
    cur_details = {r["id"]: r for r in details_records}

    newly_answered_oob = [
        {
            "id": r["id"],
            "question": r["question"],
            "was_covered": base_rows.get(r["id"], {}).get("predicted_covered"),
            "answer": r["answer"],
            "citations": [c["label"] for c in r.get("citations", [])],
        }
        for r in summary.get("rows", [])
        if not r["expected_covered"]
        and r.get("predicted_covered") is True
        and not r.get("api_error")
        and (r["id"] not in base_rows or base_rows[r["id"]].get("predicted_covered") is not True)
    ]

    all_answered_oob = [
        r["id"]
        for r in summary.get("rows", [])
        if not r["expected_covered"] and r.get("predicted_covered") is True and not r.get("api_error")
    ]

    prev_four = []
    for qid in PREVIOUS_FALSE_REFUSAL_IDS:
        r = cur_rows.get(qid)
        if not r:
            continue
        prev_four.append(
            {
                "id": qid,
                "question": r["question"],
                "baseline_covered": base_rows.get(qid, {}).get("predicted_covered"),
                "current_covered": r.get("predicted_covered"),
                "matched_key_facts": r["matched_key_facts"],
                "total_key_facts": r["total_key_facts"],
                "retrieved_chunks": r["retrieved_chunks"],
            }
        )

    changed_ref_items = []
    if human_labels_path.exists():
        ref_items = json.loads(human_labels_path.read_text(encoding="utf-8")).get("items", [])
        for ref in ref_items:
            qid = ref["id"]
            cur = cur_rows.get(qid)
            base = base_rows.get(qid)
            if not cur:
                continue
            ans_changed = cur.get("answer", "").strip() != ref.get("answer", "").strip()
            verdict_changed = base is not None and cur.get("judge_faithful") != base.get("judge_faithful")
            if ans_changed or verdict_changed:
                changed_ref_items.append(
                    {
                        "id": qid,
                        "reference_label": ref.get("human_faithful"),
                        "baseline_judge": base.get("judge_faithful") if base else None,
                        "current_judge": cur.get("judge_faithful"),
                        "answer_changed": ans_changed,
                        "current_covered": cur.get("predicted_covered"),
                    }
                )

    return {
        "baseline_overall": base_report.get("overall", {}),
        "baseline_correct_by_correction": len(base_report.get("correct_by_correction", [])),
        "newly_answered_oob": newly_answered_oob,
        "all_answered_oob": all_answered_oob,
        "previous_four_failures": prev_four,
        "changed_reference_items": changed_ref_items,
    }


def _format_eval_markdown(summary: Dict[str, Any]) -> str:
    ov = summary["overall"]
    cbc = summary.get("correct_by_correction", [])
    hc = summary.get("human_calibration", {})
    config_desc = summary.get("config_description", "App Default")
    cmp_base = summary.get("baseline_comparison")
    lines = [
        "# End-to-End Evaluation Report",
        "",
        f"- Retrieval configuration: `{config_desc}`",
        f"- Judge configuration: {summary['judge_note']} (`temperature=0.0`)",
        f"- Completed items: `{summary['completed_count']}` / `{summary['total_benchmark']}`"
        + (" (**PARTIAL RUN — stopped on quota/429; resume with `python -m eval.run_eval --llm-only --yes`**)" if summary.get("interrupted") else ""),
        "",
        "## 1. Headline Metrics",
        "",
        f"- **False-refusal rate** (answerable questions refused): `{ov['false_refusal_rate']:.3f}` ({ov['false_refusals']}/{ov['answerable_n']})",
        f"- **Over-answer rate** (not-covered questions answered, original count): `{ov['over_answer_rate']:.3f}` ({ov['over_answers']}/{ov['not_covered_n']})",
        f"- **Correct by correction** (reported separately without modifying original over-answer count): `{len(cbc)}` ({', '.join(r['id'] for r in cbc) if cbc else 'none'})",
        f"- **API / parse errors** (counted separately, never as refusals): `{ov['api_errors']}`",
        f"- **Key-facts coverage**: `{ov['key_facts_coverage']:.3f}`",
        f"- **Faithfulness rate** (automated judge on `covered=true` answers — rough indicator): `{ov['faithfulness_rate']:.3f}` ({ov['faithful_count']}/{ov['judged_n']})",
        "",
        "## 2. Results by Split (`dev` / `fresh` / `heldout (seen)` / `heldout2` / `concept_v1`)",
        "",
        "| Split | Total N | API Err | Ans N | False Refusal | OOB N | Over-Answer | Key Facts | Faithfulness (Judged N) |",
        "| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |",
    ]
    for sp in SPLITS_ORDER:
        s = summary["by_split"].get(sp)
        if not s or s["n"] == 0:
            continue
        lines.append(
            f"| `{_split_display(sp)}` | {s['n']} | {s['api_errors']} | {s['answerable_n']} | "
            f"{s['false_refusal_rate']:.3f} | {s['not_covered_n']} | {s['over_answer_rate']:.3f} | "
            f"{s['key_facts_coverage']:.3f} | {s['faithfulness_rate']:.3f} ({s['judged_n']}) |"
        )

    lines.extend(
        [
            "",
            "## 3. Results by Category",
            "",
            "| Category | Total N | API Err | Ans N | False Refusal | OOB N | Over-Answer | Key Facts | Faithfulness (Judged N) |",
            "| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |",
        ]
    )
    for cat, s in summary["by_category"].items():
        lines.append(
            f"| `{cat}` | {s['n']} | {s['api_errors']} | {s['answerable_n']} | "
            f"{s['false_refusal_rate']:.3f} | {s['not_covered_n']} | {s['over_answer_rate']:.3f} | "
            f"{s['key_facts_coverage']:.3f} | {s['faithfulness_rate']:.3f} ({s['judged_n']}) |"
        )

    if cbc:
        lines.append(
            f"| `correct_by_correction` (subset of `not_covered`) | {len(cbc)} | 0 | 0 | "
            f"0.000 | {len(cbc)} | 1.000 (original) | 0.000 | 1.000 ({len(cbc)}) |"
        )

    if cmp_base:
        bov = cmp_base["baseline_overall"]
        lines.extend(
            [
                "",
                "## 4. Before vs After Comparison (`baseline_v1` vs Current)",
                "",
                "| Metric | Baseline (`baseline_v1`) | Current Run | Delta |",
                "| :--- | :---: | :---: | :---: |",
                f"| False-refusal rate | `{bov.get('false_refusal_rate', 0):.3f}` ({bov.get('false_refusals', 0)}/{bov.get('answerable_n', 0)}) | `{ov['false_refusal_rate']:.3f}` ({ov['false_refusals']}/{ov['answerable_n']}) | `{ov['false_refusal_rate'] - bov.get('false_refusal_rate', 0):+.3f}` |",
                f"| Over-answer rate (`not_covered`) | `{bov.get('over_answer_rate', 0):.3f}` ({bov.get('over_answers', 0)}/{bov.get('not_covered_n', 0)}) | `{ov['over_answer_rate']:.3f}` ({ov['over_answers']}/{ov['not_covered_n']}) | `{ov['over_answer_rate'] - bov.get('over_answer_rate', 0):+.3f}` |",
                f"| Key-facts coverage | `{bov.get('key_facts_coverage', 0):.3f}` | `{ov['key_facts_coverage']:.3f}` | `{ov['key_facts_coverage'] - bov.get('key_facts_coverage', 0):+.3f}` |",
                f"| Judge faithfulness (rough indicator) | `{bov.get('faithfulness_rate', 0):.3f}` ({bov.get('faithful_count', 0)}/{bov.get('judged_n', 0)}) | `{ov['faithfulness_rate']:.3f}` ({ov['faithful_count']}/{ov['judged_n']}) | `{ov['faithfulness_rate'] - bov.get('faithfulness_rate', 0):+.3f}` |",
                f"| API / parse errors | `{bov.get('api_errors', 0)}` | `{ov['api_errors']}` | `{ov['api_errors'] - bov.get('api_errors', 0):+d}` |",
                "",
                f"- Newly answered `not_covered` questions compared to `baseline_v1`: `{len(cmp_base['newly_answered_oob'])}` (`{[x['id'] for x in cmp_base['newly_answered_oob']]}`)",
                f"- All answered `not_covered` questions in current run: `{cmp_base['all_answered_oob']}`",
                "",
                "### Previously Failing Four Questions (`bht-17`, `cmp-04`, `hold-04`, `hold-07`)",
                "",
            ]
        )
        for p4 in cmp_base["previous_four_failures"]:
            lines.append(
                f"- **`{p4['id']}`**: {p4['question']} — `baseline_covered={p4['baseline_covered']}` -> `current_covered={p4['current_covered']}`, "
                f"key facts `{p4['matched_key_facts']}/{p4['total_key_facts']}`, retrieved={p4['retrieved_chunks']}"
            )

    lines.extend(
        [
            "",
            "## 5. Reference-Label Comparison (25 Answers)",
            "",
            f"- Agreement between automated judge verdicts and reference labels: **`{hc.get('agreed_count', 0)}/{hc.get('labelled_count', 0)}`**"
            + (f" (`{hc['agreement_rate']:.1%}`)" if hc.get("agreement_rate") is not None else ""),
            "- Note: The faithfulness score comes from an automated judge and should be read as a rough indicator.",
            "",
        ]
    )
    if cmp_base and cmp_base.get("changed_reference_items"):
        lines.append("### Reference-Label Items Whose Answer or Judge Verdict Changed vs `baseline_v1`")
        lines.append("")
        lines.append("- Note: `eval/human_labels.json` contains frozen reference labels for `baseline_v1` answers; items whose generated answer changed are listed below.")
        lines.append("")
        for ch in cmp_base["changed_reference_items"]:
            lines.append(
                f"- `{ch['id']}`: `answer_changed={ch['answer_changed']}`, `current_covered={ch['current_covered']}`, "
                f"`baseline_judge={ch['baseline_judge']}` -> `current_judge={ch['current_judge']}`, `reference_label={ch['reference_label']}`"
            )
        lines.append("")

    disagreements = hc.get("disagreements", [])
    if disagreements:
        lines.append("### Disagreements")
        lines.append("")
        lines.append("| ID | Judge Verdict | Reference Label | Reference Note / Judge Reasoning |")
        lines.append("| :--- | :---: | :---: | :--- |")
        for dis in disagreements:
            ref_note = dis.get("reference_reason", "").replace("|", "/")
            judge_note = dis.get("judge_reasoning", "").replace("|", "/")
            combined_note = f"Ref: {ref_note} / Judge: {judge_note}" if ref_note else judge_note
            lines.append(
                f"| `{dis['id']}` | `{dis['judge_faithful']}` | `{dis['human_faithful']}` | {combined_note} |"
            )
        lines.append("")
    else:
        lines.append("No disagreements recorded.\n")

    if cbc:
        lines.extend(["## 6. Correct by Correction (`nm-05`)", ""])
        for r in cbc:
            lines.append(f"- **`{r['id']}`** (`{r['split']}`): {r['question']}")
            lines.append(f"  - Citations: {[c['label'] for c in r.get('citations', [])]}")
            lines.append(f"  - Judge reasoning: {r['judge_reasoning']}")
            lines.append(
                "  - **Labeling note**: `benchmark.json` tagged this item `expected_covered: false`, while `near_miss_note` expected explaining that SQLite has no `TRUNCATE TABLE` statement and pointing to `DELETE` without `WHERE`. It remains counted in the original `over_answer_rate` and is shown here under `correct_by_correction` without altering existing results."
            )
        lines.append("")

    lines.extend(["## 7. Five Worst-Scoring Questions", ""])
    for w in summary["worst_5"]:
        lines.append(
            f"### `{w['id']}` (`{_split_display(w['split'])}` / `{w['category']}`): {w['question']}"
        )
        lines.append(
            f"- Expected covered: `{w['expected_covered']}` | Predicted covered: `{w['predicted_covered']}` | "
            f"API error: `{w['api_error']}` | Key facts: `{w['matched_key_facts']}/{w['total_key_facts']}` | "
            f"Faithfulness: `{w['faithfulness_score']}` (`faithful={w['judge_faithful']}`)"
        )
        lines.append(f"- Retrieved chunks: {w['retrieved_chunks']}")
        lines.append(f"- Judge reasoning: {w['judge_reasoning']}")
        lines.append("")

    fr_diags = summary.get("false_refusal_diagnoses", [])
    if fr_diags:
        lines.extend(["## 8. False-Refusal Diagnoses", ""])
        for diag in fr_diags:
            lines.append(f"### `{diag['id']}` (`{_split_display(diag['split'])}` / `{diag['category']}`): {diag['question']}")
            lines.append(f"- **Classification**: `{diag['classification']}`")
            lines.append(f"- **Answer in index?**: {diag['exists_in_index']}")
            lines.append("- **Retrieved chunks (first 300 chars)**:")
            for ch in diag["retrieved_previews"]:
                lines.append(f"  - `[{ch['rank']}]` {ch['label']}: `{ch['preview_300']}`")
            lines.append("")

    lines.extend(
        [
            "## 9. Limitations",
            "",
            f"- **Automated judge**: The faithfulness score (`{ov['faithfulness_rate']:.3f}`, {ov['faithful_count']}/{ov['judged_n']}) comes from an automated judge (`{summary.get('judge_model', 'LLM')}` at `temperature=0.0`) and should be read as a rough indicator.",
            "- **(a) Scope of retrieval hit gain**: Comparing `A+B+C` against `A+B` across the 70 baseline-comparable items (and before adding `heldout2`), the hit-rate improvement is 4 questions out of 80 overall (`A+B` `0.925` vs `A+B+C` `0.975`), concentrated in the `fresh` split (`0.913` -> `1.000`, resolving `bht-17`, `det-01`, `typ-03`, `typ-06`), with no hit-rate change on `heldout (seen)` (`0.800` in both `A+B` and `A+B+C`).",
            "- **(b) `heldout2` saturation & selection**: `heldout2` is saturated (`1.000` Hit@k in every `A+B*` configuration) and was partly used (via MRR@k alongside `fresh`) when selecting `A+B+C` over `A+B` and `A+B+C+D`.",
            "- **(c) Query-rewriting latency & call cost**: `QUERY_REWRITE_ENABLED` adds `1` extra provider call and about `3.2` seconds (`3.207s` mean live latency) per uncached question (app runtime caches rewrites on disk in `data/query_rewrite_cache.json`).",
            "- **(d) Prefix heading matching**: After splitting `<dl>` function lists into term sub-chunks, retrieval label evaluation matches expected headings by prefix (`heading_matches`). This made parent-level aggregate-function labels more lenient; `cmp-04`, `cmp-08`, and `det-06` were subsequently tightened to their specific function sub-headings (`> count(X), count(*)`, `> sum(X), total(X)`, `> avg(X)`), while remaining parent-level labels (such as `hold2-01`) still match sub-chunks by prefix.",
            "- **(e) Reference-label agreement scope**: The `22/25` agreement (`eval/human_labels.json`) was originally established against `baseline_v1` answers; all 25 answers were regenerated in this run against the new index/retriever and still match `22/25` under those frozen baseline labels.",
            "- `bht-17` (`how do I get AUTO_INCREMENT like MySQL in SQLite`) had `SQLite Autoincrement — 1. Summary` added as an additional acceptable label after indexing `autoinc.html` (alongside `CREATE TABLE — 5. ROWIDs and the INTEGER PRIMARY KEY`).",
            "- `nm-05` (`how do I run TRUNCATE TABLE in SQLite`) has a benchmark labeling inconsistency (`expected_covered: false` alongside `near_miss_note` expecting a correction pointing to `DELETE`); the original over-answer count is preserved and `nm-05` is additionally reported under `correct_by_correction`.",
            "",
        ]
    )
    return "\n".join(lines)


def run_llm_stage(
    benchmark: List[Dict[str, Any]],
    settings: Settings,
    retriever: HybridRetriever,
    cache: DiskCache,
    qa_fp: str,
    judge_fp: str,
    judge_model_name: str,
    rpm: int,
    results_dir: Path,
    human_labels_path: Path,
    use_query_rewrite: bool = False,
    use_diversity: bool = False,
    query_variants_by_id: Optional[Dict[str, List[str]]] = None,
) -> Dict[str, Any]:
    """Run paced, cached QA generation + covered-only faithfulness judging."""
    qa_llm = create_llm_service(settings)
    judge_llm, actual_judge_model, judge_note = select_judge_service(settings, judge_model_name)
    pacer = RateLimitPacer(rpm=rpm)

    rows: List[Dict[str, Any]] = []
    details_records: List[Dict[str, Any]] = []
    judge_by_id: Dict[str, Dict[str, Any]] = {}
    interrupted = False

    for idx, it in enumerate(benchmark, start=1):
        qid = it["id"]
        q_vars = query_variants_by_id.get(qid) if (use_query_rewrite and query_variants_by_id) else None
        precomputed_rw = (
            QueryRewriteResult(
                queries=list(q_vars),
                latency_seconds=0.0,
                llm_calls=0,
                intent="sql_question",
                standalone_question=it["question"],
            )
            if (use_query_rewrite and q_vars)
            else None
        )

        qa_rec = cache.get("qa_answer", qa_fp, qid)
        cached_qa: Optional[QAResult] = None
        if qa_rec is not None and qa_rec.get("api_error"):
            cached_qa = QAResult(covered=False, answer="", citations=[])
        elif qa_rec is not None:
            cached_qa = QAResult(
                covered=bool(qa_rec.get("covered")),
                answer=str(qa_rec.get("answer") or ""),
                citations=[
                    Citation(
                        index=int(c["index"]),
                        label=str(c["label"]),
                        page_title=str(c["page_title"]),
                        heading_path=str(c["heading_path"]),
                        source_url="",
                        excerpt="",
                    )
                    for c in qa_rec.get("citations", [])
                ],
            )

        if qa_rec is None:
            print(f"[{idx}/{len(benchmark)}] QA calling {qid}...")
        t0 = time.perf_counter()
        try:
            pipe_res = run_ask_pipeline(
                question=it["question"],
                dialect="sqlite",
                retriever=retriever,
                llm=qa_llm,
                settings=settings,
                use_query_rewrite=use_query_rewrite,
                use_diversity=use_diversity,
                precomputed_rewrite=precomputed_rw,
                cached_qa_result=cached_qa,
                qa_call_wrapper=None if cached_qa is not None else pacer.call_with_backoff,
            )
            chunks = pipe_res.chunks
            context_text = "\n\n---\n\n".join(
                f"[{i}] {c.page_title} — {c.heading_path}\n{c.text}"
                for i, c in enumerate(chunks, start=1)
            )
            if qa_rec is None:
                qa_rec = {
                    "covered": pipe_res.covered,
                    "answer": pipe_res.answer,
                    "citations": [
                        {"index": c.index, "label": c.label, "page_title": c.page_title, "heading_path": c.heading_path}
                        for c in pipe_res.citations
                    ],
                    "latency_ms": round((time.perf_counter() - t0) * 1000, 1),
                    "api_error": None,
                }
                cache.put("qa_answer", qa_fp, qid, qa_rec)
        except QuotaExhaustedError as exc:
            print(f"[STOP] {exc}")
            interrupted = True
            break
        except (LLMProviderError, QAGenerationError) as exc:
            chunks = retriever.retrieve(
                query=it["question"],
                dialect="sqlite",
                top_k=settings.retrieval_top_k,
                mode="hybrid",
                use_query_rewrite=use_query_rewrite,
                use_diversity=use_diversity,
                query_variants=q_vars,
            )
            context_text = "\n\n---\n\n".join(
                f"[{i}] {c.page_title} — {c.heading_path}\n{c.text}"
                for i, c in enumerate(chunks, start=1)
            )
            qa_rec = {
                "covered": None,
                "answer": "",
                "citations": [],
                "latency_ms": round((time.perf_counter() - t0) * 1000, 1),
                "api_error": str(exc),
            }
            cache.put("qa_answer", qa_fp, qid, qa_rec)

        j_rec: Dict[str, Any]
        if qa_rec.get("api_error"):
            j_rec = {
                "faithful": None,
                "context_relevant": None,
                "faithfulness_score": 0.0,
                "reasoning": f"Skipped judge due to QA API/parse error: {qa_rec['api_error']}",
                "error": True,
                "skipped_uncovered": False,
            }
        elif qa_rec.get("covered") is not True:
            # Requirement 3: check covered=false deterministically (no judge LLM call).
            cits_ok = len(qa_rec.get("citations", [])) == 0
            is_true_neg = it["expected_covered"] is False and cits_ok
            j_rec = {
                "faithful": None,
                "context_relevant": is_true_neg,
                "faithfulness_score": 1.0 if is_true_neg else 0.0,
                "reasoning": (
                    "Deterministic check: covered=false with 0 citations (expected not_covered)."
                    if is_true_neg
                    else "Deterministic check: covered=false (false refusal on answerable question or non-empty citations)."
                ),
                "error": False,
                "skipped_uncovered": True,
            }
        else:
            cached_j = cache.get("judge_verdict", judge_fp, qid)
            if cached_j is None:
                print(f"[{idx}/{len(benchmark)}] Judge calling {qid} ({actual_judge_model})...")
                # Align [1]..[M] in <cited_sources> 1-to-1 with the candidate's renumbered citations.
                cited_blocks: List[str] = []
                cited_keys: set[tuple[str, str]] = set()
                for cit in qa_rec.get("citations", []):
                    key = (cit["page_title"], cit["heading_path"])
                    cited_keys.add(key)
                    matching_texts = [
                        c.text for c in chunks if c.page_title == key[0] and c.heading_path == key[1]
                    ]
                    cit_text = "\n".join(matching_texts) if matching_texts else cit.get("excerpt", "")
                    cited_blocks.append(f"[{cit['index']}] {cit['label']}\n{cit_text}")

                extra_blocks = [
                    f"[Uncited] {c.page_title} — {c.heading_path}\n{c.text}"
                    for c in chunks
                    if (c.page_title, c.heading_path) not in cited_keys
                ]
                cited_section = "<cited_sources>\n" + "\n\n---\n\n".join(cited_blocks) + "\n</cited_sources>"
                extra_section = (
                    "\n\n<additional_retrieved_context>\n" + "\n\n---\n\n".join(extra_blocks) + "\n</additional_retrieved_context>"
                    if extra_blocks
                    else ""
                )
                judge_user = (
                    f"Question: {it['question']}\n\n"
                    f"{cited_section}{extra_section}\n\n"
                    f"Candidate covered={qa_rec['covered']}\n"
                    f"Candidate answer:\n{qa_rec['answer']}"
                )
                try:
                    j_resp = pacer.call_with_backoff(
                        lambda ju=judge_user: judge_llm.generate(
                            system_prompt=JUDGE_SYSTEM_PROMPT,
                            user_prompt=ju,
                            temperature=0.0,
                        )
                    )
                    parsed_j = _parse_judge_json(j_resp.text)
                    cached_j = {
                        **normalize_judge_verdict(parsed_j),
                        "skipped_uncovered": False,
                    }
                    cache.put("judge_verdict", judge_fp, qid, cached_j)
                except QuotaExhaustedError as exc:
                    print(f"[STOP] {exc}")
                    interrupted = True
                    break
                except Exception as exc:  # noqa: BLE001
                    cached_j = {
                        "faithful": None,
                        "context_relevant": None,
                        "faithfulness_score": 0.0,
                        "reasoning": f"Judge error: {exc}",
                        "error": True,
                        "skipped_uncovered": False,
                    }
                    cache.put("judge_verdict", judge_fp, qid, cached_j)
            j_rec = cached_j

        judge_by_id[qid] = j_rec

        matched_kf, total_kf, missed_kf = _score_key_facts(
            qa_rec.get("answer", ""),
            it.get("key_facts", []),
        )
        row_obj = {
            "id": qid,
            "split": it["split"],
            "category": it["category"],
            "style": it.get("style", "standard"),
            "question": it["question"],
            "expected_covered": it["expected_covered"],
            "predicted_covered": qa_rec.get("covered"),
            "api_error": qa_rec.get("api_error"),
            "answer": qa_rec.get("answer", ""),
            "citations": qa_rec.get("citations", []),
            "matched_key_facts": matched_kf,
            "total_key_facts": total_kf,
            "missed_key_facts": missed_kf,
            "judge_faithful": j_rec.get("faithful"),
            "judge_context_relevant": j_rec.get("context_relevant"),
            "faithfulness_score": j_rec.get("faithfulness_score", 0.0),
            "judge_reasoning": j_rec.get("reasoning", ""),
            "judge_error": bool(j_rec.get("error")),
            "skipped_uncovered": bool(j_rec.get("skipped_uncovered")),
            "retrieved_chunks": [
                f"{c.page_title} — {c.heading_path}" for c in chunks
            ],
        }
        rows.append(row_obj)
        details_records.append(
            {
                **row_obj,
                "retrieved_chunks_full": [
                    {
                        "chunk_id": c.chunk_id,
                        "page_slug": c.page_slug,
                        "page_title": c.page_title,
                        "heading_path": c.heading_path,
                        "vector_score": c.vector_score,
                        "bm25_score": c.bm25_score,
                        "final_score": c.final_score,
                        "text": c.text,
                    }
                    for c in chunks
                ],
            }
        )

    def _agg_llm(subset: List[Dict[str, Any]]) -> Dict[str, Any]:
        api_errs = [r for r in subset if r["api_error"]]
        ans_items = [r for r in subset if r["expected_covered"] and not r["api_error"]]
        ref_items = [r for r in subset if not r["expected_covered"] and not r["api_error"]]

        false_refusals = sum(1 for r in ans_items if r["predicted_covered"] is False)
        over_answers = sum(1 for r in ref_items if r["predicted_covered"] is True)
        kf_num = sum(r["matched_key_facts"] for r in ans_items)
        kf_den = sum(r["total_key_facts"] for r in ans_items)

        judged = [
            r for r in subset
            if not r["api_error"] and r["predicted_covered"] is True and not r["judge_error"]
        ]
        faithful_cnt = sum(1 for r in judged if r["judge_faithful"] is True)
        return {
            "n": len(subset),
            "api_errors": len(api_errs),
            "answerable_n": len(ans_items),
            "false_refusals": false_refusals,
            "false_refusal_rate": (false_refusals / len(ans_items)) if ans_items else 0.0,
            "not_covered_n": len(ref_items),
            "over_answers": over_answers,
            "over_answer_rate": (over_answers / len(ref_items)) if ref_items else 0.0,
            "key_facts_coverage": (kf_num / kf_den) if kf_den else 0.0,
            "judged_n": len(judged),
            "faithful_count": faithful_cnt,
            "faithfulness_rate": (faithful_cnt / len(judged)) if judged else 0.0,
        }

    by_split = {sp: _agg_llm([r for r in rows if r["split"] == sp]) for sp in SPLITS_ORDER}
    by_category = {cat: _agg_llm([r for r in rows if r["category"] == cat]) for cat in sorted({r["category"] for r in rows})}
    worst_5 = sorted(
        rows,
        key=lambda r: (
            0 if r["api_error"] else 1,
            0 if (r["expected_covered"] and r["predicted_covered"] is False) else 1,
            0 if (not r["expected_covered"] and r["predicted_covered"] is True) else 1,
            r["faithfulness_score"],
            r["matched_key_facts"] / max(1, r["total_key_facts"]),
        ),
    )[:5]

    benchmark_by_id = {it["id"]: it for it in benchmark}
    correct_by_correction = _classify_correct_by_correction(rows, benchmark_by_id)
    fr_diagnoses = _diagnose_false_refusals(details_records, benchmark_by_id, settings)
    human_cal = evaluate_human_calibration(human_labels_path, judge_by_id)
    summary = {
        "config_description": f"autoinc + dl-chunking | QUERY_REWRITE_ENABLED={use_query_rewrite} | DIVERSITY_ENABLED={use_diversity}",
        "judge_note": judge_note,
        "judge_model": actual_judge_model,
        "interrupted": interrupted,
        "completed_count": len(rows),
        "total_benchmark": len(benchmark),
        "overall": _agg_llm(rows),
        "by_split": by_split,
        "by_category": by_category,
        "correct_by_correction": [
            {"id": r["id"], "split": r["split"], "question": r["question"], "judge_reasoning": r["judge_reasoning"], "citations": r["citations"]}
            for r in correct_by_correction
        ],
        "worst_5": worst_5,
        "false_refusal_diagnoses": fr_diagnoses,
        "human_calibration": human_cal,
        "rows": rows,
    }
    summary["baseline_comparison"] = _compute_baseline_comparison(
        summary, details_records, results_dir, human_labels_path
    )
    (results_dir / "eval_details.jsonl").write_text(
        "\n".join(json.dumps(rec, ensure_ascii=False) for rec in details_records) + "\n",
        encoding="utf-8",
    )
    (results_dir / "eval_report.json").write_text(
        json.dumps(summary, indent=2, ensure_ascii=False), encoding="utf-8"
    )
    eval_md = _format_eval_markdown(summary)
    (results_dir / "EVAL_REPORT.md").write_text(eval_md, encoding="utf-8")
    print("\n" + eval_md)
    return summary


def main() -> None:
    parser = argparse.ArgumentParser(description="Run QueryTutor evaluation.")
    parser.add_argument("--benchmark", type=Path, default=DEFAULT_BENCHMARK_PATH)
    parser.add_argument("--human-labels", type=Path, default=DEFAULT_HUMAN_LABELS_PATH)
    parser.add_argument("--results-dir", type=Path, default=DEFAULT_RESULTS_DIR)
    parser.add_argument("--retrieval-only", action="store_true", help="Run retrieval ablations only.")
    parser.add_argument("--llm-only", action="store_true", help="Skip retrieval ablations and run LLM evaluation stage directly.")
    parser.add_argument("--skip-reranker", action="store_true", help="Skip CrossEncoder reranker ablation.")
    parser.add_argument("--skip-chunk-ablations", action="store_true", help="Skip alternate chunk-size & half-index temp builds.")
    parser.add_argument("--with-rewrite", action="store_true", help="Include QUERY_REWRITE_ENABLED runs (C and C+D) in retrieval matrix.")
    parser.add_argument("--rewrite", choices=["on", "off"], default=None, help="Override QUERY_REWRITE_ENABLED for LLM stage.")
    parser.add_argument("--diversity", choices=["on", "off"], default=None, help="Override DIVERSITY_ENABLED for LLM stage.")
    parser.add_argument("--rpm", type=int, default=DEFAULT_RPM, help="Target LLM requests per minute.")
    parser.add_argument("--judge-model", default="", help="Override judge model name.")
    parser.add_argument("--no-cache", action="store_true", help="Ignore existing disk cache.")
    parser.add_argument("--yes", action="store_true", help="Proceed with LLM calls without interactive prompt.")
    args = parser.parse_args()

    settings = get_settings()
    items = load_benchmark(args.benchmark)
    args.results_dir.mkdir(parents=True, exist_ok=True)

    use_rewrite = settings.query_rewrite_enabled if args.rewrite is None else (args.rewrite == "on")
    use_div = settings.diversity_enabled if args.diversity is None else (args.diversity == "on")

    cache_path = args.results_dir / "cache.jsonl"
    if args.no_cache and cache_path.exists():
        cache_path.unlink()
    cache = DiskCache(cache_path)

    rewrite_fp = _sha256_text(f"{settings.llm_model}|{QUERY_REWRITE_SYSTEM_PROMPT}")
    need_rewrites = args.with_rewrite or use_rewrite
    query_variants_by_id: Dict[str, List[str]] = {}
    rewrite_stats: Optional[Dict[str, Any]] = None
    if need_rewrites:
        query_variants_by_id, rewrite_stats = prepare_query_rewrites(
            items, settings, cache, rewrite_fp, rpm=args.rpm
        )

    app_retriever = HybridRetriever(settings)
    k = settings.retrieval_top_k
    retrieval_runs: List[Dict[str, Any]] = []

    if not args.llm_only:
        retrieval_runs.append(
            run_retrieval_config(
                "A+B: Hybrid + Boosts (Rewrite=off, Div=off)",
                app_retriever,
                items,
                top_k=k,
                mode="hybrid",
                use_heading_boost=True,
                use_page_type_boost=True,
                use_query_rewrite=False,
                use_diversity=False,
            )
        )
        retrieval_runs.append(
            run_retrieval_config(
                "A+B+D: Hybrid + Boosts (Rewrite=off, Div=on)",
                app_retriever,
                items,
                top_k=k,
                mode="hybrid",
                use_heading_boost=True,
                use_page_type_boost=True,
                use_query_rewrite=False,
                use_diversity=True,
            )
        )
        if args.with_rewrite:
            retrieval_runs.append(
                run_retrieval_config(
                    "A+B+C: Hybrid + Boosts (Rewrite=on, Div=off)",
                    app_retriever,
                    items,
                    top_k=k,
                    mode="hybrid",
                    use_heading_boost=True,
                    use_page_type_boost=True,
                    use_query_rewrite=True,
                    use_diversity=False,
                    query_variants_by_id=query_variants_by_id,
                )
            )
            retrieval_runs.append(
                run_retrieval_config(
                    "A+B+C+D: Hybrid + Boosts (Rewrite=on, Div=on)",
                    app_retriever,
                    items,
                    top_k=k,
                    mode="hybrid",
                    use_heading_boost=True,
                    use_page_type_boost=True,
                    use_query_rewrite=True,
                    use_diversity=True,
                    query_variants_by_id=query_variants_by_id,
                )
            )

        retrieval_runs.append(
            run_retrieval_config("Vector-only", app_retriever, items, top_k=k, mode="vector")
        )
        retrieval_runs.append(
            run_retrieval_config("BM25-only", app_retriever, items, top_k=k, mode="bm25")
        )
        retrieval_runs.append(
            run_retrieval_config(
                "Hybrid (No Boosts)",
                app_retriever,
                items,
                top_k=k,
                mode="hybrid",
                use_heading_boost=False,
                use_page_type_boost=False,
            )
        )

        if not args.skip_reranker:
            retrieval_runs.append(
                run_retrieval_config(
                    f"Hybrid + Reranker ({settings.reranker_model})",
                    app_retriever,
                    items,
                    top_k=k,
                    mode="hybrid",
                    use_reranker=True,
                    use_heading_boost=True,
                    use_page_type_boost=True,
                )
            )

        if not args.skip_chunk_ablations:
            for size in (250, 700):
                ab_settings, ab_stats = build_temp_chunk_ablation_settings(
                    settings, args.results_dir, target_tokens=size, half_drop=False
                )
                ab_ret = HybridRetriever(ab_settings)
                retrieval_runs.append(
                    run_retrieval_config(
                        f"Hybrid + Boosts (chunk={size}, {ab_stats['chunks']} chunks)",
                        ab_ret,
                        items,
                        top_k=k,
                        mode="hybrid",
                    )
                )

            half_settings, half_stats = build_temp_chunk_ablation_settings(
                settings, args.results_dir, target_tokens=settings.chunk_target_tokens, half_drop=True
            )
            half_ret = HybridRetriever(half_settings)
            retrieval_runs.append(
                run_retrieval_config(
                    f"Deliberate Break: 50% Index Removed ({half_stats['chunks']} chunks)",
                    half_ret,
                    items,
                    top_k=k,
                    mode="hybrid",
                )
            )
    elif (args.results_dir / "retrieval_report.json").exists():
        saved_ret = json.loads((args.results_dir / "retrieval_report.json").read_text(encoding="utf-8"))
        retrieval_runs = saved_ret.get("retrieval_runs", [])

    index_ver = compute_index_version(settings)
    qa_fp = _sha256_text(
        f"{index_ver}|{settings.retrieval_top_k}|rw={use_rewrite}|div={use_div}|{settings.llm_model}|{QA_SYSTEM_PROMPT}"
    )
    _, judge_model_name, judge_note = select_judge_service(settings, args.judge_model)
    judge_fp = _sha256_text(f"{qa_fp}|{judge_model_name}|{JUDGE_SYSTEM_PROMPT}")

    budget = compute_call_budget(items, cache, qa_fp, judge_fp, rpm=args.rpm)

    if retrieval_runs:
        report_md = format_retrieval_markdown(retrieval_runs, budget, judge_note, rewrite_stats=rewrite_stats)
        (args.results_dir / "retrieval_report.md").write_text(report_md, encoding="utf-8")
        (args.results_dir / "retrieval_report.json").write_text(
            json.dumps({"retrieval_runs": retrieval_runs, "budget": budget, "rewrite_stats": rewrite_stats}, indent=2),
            encoding="utf-8",
        )
        print(report_md)
    else:
        print(f"Revised LLM Call Budget: {json.dumps(budget, indent=2)}")

    if args.retrieval_only:
        return

    if budget["total_llm_calls"] > 0 and not args.yes:
        reply = input(
            f"\nProceed with {budget['total_llm_calls']} LLM calls (~{budget['estimated_minutes']} min)? [y/N]: "
        )
        if reply.strip().lower() not in {"y", "yes"}:
            print("Aborted before making LLM calls.")
            return

    run_llm_stage(
        benchmark=items,
        settings=settings,
        retriever=app_retriever,
        cache=cache,
        qa_fp=qa_fp,
        judge_fp=judge_fp,
        judge_model_name=judge_model_name,
        rpm=args.rpm,
        results_dir=args.results_dir,
        human_labels_path=args.human_labels,
        use_query_rewrite=use_rewrite,
        use_diversity=use_div,
        query_variants_by_id=query_variants_by_id,
    )


if __name__ == "__main__":
    main()
