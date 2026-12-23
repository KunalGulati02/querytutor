"""Shared Ask pipeline coordinating rewrite/intent resolution, retrieval, and QA."""

from dataclasses import dataclass, field
import time
from typing import Any, Callable, Dict, List, Literal, Optional, Sequence

from backend.config import Settings
from backend.llm import LLMService
from backend.rag.example_validator import QAExample
from backend.rag.qa import Citation, NOT_COVERED_MESSAGE, QAResult, answer_question
from backend.retrieval.query_rewriter import (
    DEFAULT_SMALL_TALK_REPLY,
    DEFAULT_UNCLEAR_REPLY,
    QueryRewriteResult,
    normalize_history,
    rewrite_query_for_docs,
)
from backend.retrieval.retriever import HybridRetriever, RetrievedChunk

ResponseKind = Literal["answer", "small_talk", "unclear"]


@dataclass
class AskPipelineResult:
    """Complete result from one Ask pipeline execution."""

    kind: ResponseKind
    covered: bool
    answer: str
    citations: List[Citation]
    example: Optional[QAExample]
    intent: str
    standalone_question: str
    rewrite_queries: List[str]
    chunks: List[RetrievedChunk]
    history: List[Dict[str, str]] = field(default_factory=list)
    history_char_count: int = 0
    rewrite_raw_output: Optional[str] = None
    rewrite_ms: float = 0.0
    rewrite_cache_hit: bool = False
    rewrite_input_tokens: int = 0
    rewrite_output_tokens: int = 0
    rewrite_thoughts_tokens: int = 0
    retrieval_ms: float = 0.0
    qa_trace: Optional[Dict[str, Any]] = None
    qa_latency_ms: float = 0.0
    qa_input_tokens: int = 0
    qa_output_tokens: int = 0
    qa_thoughts_tokens: int = 0
    total_ms: float = 0.0
    provider_retry_count: int = 0
    provider_rate_limited: bool = False


def run_ask_pipeline(
    question: str,
    *,
    dialect: str = "sqlite",
    history: Optional[Sequence[Dict[str, str]]] = None,
    retriever: HybridRetriever,
    llm: Optional[LLMService],
    settings: Settings,
    use_query_rewrite: Optional[bool] = None,
    use_diversity: Optional[bool] = None,
    precomputed_rewrite: Optional[QueryRewriteResult] = None,
    cached_qa_result: Optional[QAResult] = None,
    qa_call_wrapper: Optional[Callable[[Callable[[], QAResult]], QAResult]] = None,
    capture_trace: bool = False,
    trace_context_out: Optional[Dict[str, Any]] = None,
    attachment_context: Optional[str] = None,
    attachment_terms_text: Optional[str] = None,
    attachment_snippet: Optional[str] = None,
) -> AskPipelineResult:
    """Execute query classification/rewriting, retrieval, and grounded QA."""
    t_total = time.perf_counter()
    clean_q = question.strip()
    norm_history = normalize_history(history)
    history_char_count = sum(len(t["content"]) for t in norm_history)
    rewrite_active = (
        settings.query_rewrite_enabled
        if use_query_rewrite is None
        else use_query_rewrite
    )
    diversity_active = (
        settings.diversity_enabled
        if use_diversity is None
        else use_diversity
    )

    intent = "sql_question"
    standalone_q = clean_q
    rewrite_queries: List[str] = []
    rewrite_raw_output: Optional[str] = None
    reply_text: Optional[str] = None
    rewrite_ms = 0.0
    rewrite_cache_hit = False
    rewrite_input_tokens = 0
    rewrite_output_tokens = 0
    rewrite_thoughts_tokens = 0
    provider_retry_count = 0
    provider_rate_limited = False

    if trace_context_out is not None:
        trace_context_out["history"] = norm_history
        trace_context_out["history_char_count"] = history_char_count
        trace_context_out["t_start"] = t_total

    if rewrite_active:
        t_rw = time.perf_counter()
        if precomputed_rewrite is not None:
            rw = precomputed_rewrite
        else:
            if llm is None:
                raise RuntimeError("LLM service is required for query rewriting.")
            rw = rewrite_query_for_docs(
                clean_q,
                llm=llm,
                cache_path=settings.get_query_rewrite_cache_path(),
                model_name=settings.llm_model,
                history=norm_history,
                attachment_snippet=attachment_snippet,
            )
        rewrite_ms = round((time.perf_counter() - t_rw) * 1000, 1)
        intent = rw.intent or "sql_question"
        standalone_q = (rw.standalone_question or clean_q).strip() or clean_q
        rewrite_queries = list(rw.queries)
        rewrite_raw_output = rw.raw_output
        reply_text = rw.reply
        rewrite_cache_hit = rw.cache_hit
        rewrite_input_tokens = rw.input_tokens
        rewrite_output_tokens = rw.output_tokens
        rewrite_thoughts_tokens = rw.thoughts_tokens
        provider_retry_count += rw.provider_retries
        provider_rate_limited = provider_rate_limited or rw.rate_limited

    if trace_context_out is not None:
        trace_context_out["intent"] = intent
        trace_context_out["standalone_question"] = standalone_q
        trace_context_out["rewrite_queries"] = rewrite_queries
        trace_context_out["rewrite_raw_output"] = rewrite_raw_output
        trace_context_out["rewrite_ms"] = rewrite_ms
        trace_context_out["rewrite_cache_hit"] = rewrite_cache_hit
        trace_context_out["rewrite_input_tokens"] = rewrite_input_tokens
        trace_context_out["rewrite_output_tokens"] = rewrite_output_tokens
        trace_context_out["rewrite_thoughts_tokens"] = rewrite_thoughts_tokens
        trace_context_out["retrieval_ms"] = 0.0
        trace_context_out["qa_ms"] = 0.0
        trace_context_out["qa_input_tokens"] = 0
        trace_context_out["qa_output_tokens"] = 0
        trace_context_out["qa_thoughts_tokens"] = 0
        trace_context_out["provider_retry_count"] = provider_retry_count
        trace_context_out["provider_rate_limited"] = provider_rate_limited
        trace_context_out["chunks"] = []

    if intent == "small_talk":
        msg = (reply_text or DEFAULT_SMALL_TALK_REPLY).strip()
        total_ms = round((time.perf_counter() - t_total) * 1000, 1)
        trace_payload = (
            {
                "early_exit": "intent_small_talk",
                "repair_triggered": False,
                "raw_model_output": None,
                "parsed": {"intent": intent, "reply": msg},
                "steps": {},
            }
            if capture_trace
            else None
        )
        return AskPipelineResult(
            kind="small_talk",
            covered=False,
            answer=msg,
            citations=[],
            example=None,
            intent=intent,
            standalone_question=clean_q,
            rewrite_queries=[],
            chunks=[],
            history=norm_history,
            history_char_count=history_char_count,
            rewrite_raw_output=rewrite_raw_output,
            rewrite_ms=rewrite_ms,
            rewrite_cache_hit=rewrite_cache_hit,
            rewrite_input_tokens=rewrite_input_tokens,
            rewrite_output_tokens=rewrite_output_tokens,
            rewrite_thoughts_tokens=rewrite_thoughts_tokens,
            retrieval_ms=0.0,
            qa_trace=trace_payload,
            qa_latency_ms=0.0,
            qa_input_tokens=0,
            qa_output_tokens=0,
            qa_thoughts_tokens=0,
            total_ms=total_ms,
            provider_retry_count=provider_retry_count,
            provider_rate_limited=provider_rate_limited,
        )

    if intent == "unclear":
        msg = (reply_text or DEFAULT_UNCLEAR_REPLY).strip()
        total_ms = round((time.perf_counter() - t_total) * 1000, 1)
        trace_payload = (
            {
                "early_exit": "intent_unclear",
                "repair_triggered": False,
                "raw_model_output": None,
                "parsed": {"intent": intent, "reply": msg},
                "steps": {},
            }
            if capture_trace
            else None
        )
        return AskPipelineResult(
            kind="unclear",
            covered=False,
            answer=msg,
            citations=[],
            example=None,
            intent=intent,
            standalone_question=clean_q,
            rewrite_queries=[],
            chunks=[],
            history=norm_history,
            history_char_count=history_char_count,
            rewrite_raw_output=rewrite_raw_output,
            rewrite_ms=rewrite_ms,
            rewrite_cache_hit=rewrite_cache_hit,
            rewrite_input_tokens=rewrite_input_tokens,
            rewrite_output_tokens=rewrite_output_tokens,
            rewrite_thoughts_tokens=rewrite_thoughts_tokens,
            retrieval_ms=0.0,
            qa_trace=trace_payload,
            qa_latency_ms=0.0,
            qa_input_tokens=0,
            qa_output_tokens=0,
            qa_thoughts_tokens=0,
            total_ms=total_ms,
            provider_retry_count=provider_retry_count,
            provider_rate_limited=provider_rate_limited,
        )

    retrieve_kwargs: Dict[str, Any] = (
        {"query_variants": rewrite_queries} if len(rewrite_queries) > 1 else {}
    )
    if use_query_rewrite is not None:
        retrieve_kwargs["use_query_rewrite"] = use_query_rewrite
    if use_diversity is not None:
        retrieve_kwargs["use_diversity"] = use_diversity
    t_ret = time.perf_counter()
    chunks = retriever.retrieve(
        query=standalone_q,
        dialect=dialect,
        top_k=settings.retrieval_top_k,
        mode="hybrid",
        **retrieve_kwargs,
    )
    retrieval_ms = round((time.perf_counter() - t_ret) * 1000, 1)
    if trace_context_out is not None:
        trace_context_out["chunks"] = chunks
        trace_context_out["retrieval_ms"] = retrieval_ms

    t0 = time.perf_counter()
    if cached_qa_result is not None:
        qa_res = cached_qa_result
        qa_latency_ms = 0.0
    else:
        if llm is None:
            raise RuntimeError("LLM service is not initialized.")
        qa_call = lambda: answer_question(
            question=standalone_q,
            chunks=chunks,
            llm=llm,
            capture_trace=capture_trace,
            attachment_context=attachment_context,
            attachment_terms_text=attachment_terms_text,
        )
        qa_res = qa_call_wrapper(qa_call) if qa_call_wrapper is not None else qa_call()
        qa_latency_ms = round((time.perf_counter() - t0) * 1000, 1)

    provider_retry_count += qa_res.provider_retries
    provider_rate_limited = provider_rate_limited or qa_res.rate_limited

    if not qa_res.covered and not qa_res.answer:
        qa_res = QAResult(
            covered=False,
            answer=NOT_COVERED_MESSAGE,
            citations=[],
            example=None,
            input_tokens=qa_res.input_tokens,
            output_tokens=qa_res.output_tokens,
            thoughts_tokens=qa_res.thoughts_tokens,
            provider_retries=qa_res.provider_retries,
            rate_limited=qa_res.rate_limited,
            trace=qa_res.trace,
        )

    total_ms = round((time.perf_counter() - t_total) * 1000, 1)
    if trace_context_out is not None:
        trace_context_out["qa_ms"] = qa_latency_ms
        trace_context_out["qa_input_tokens"] = qa_res.input_tokens
        trace_context_out["qa_output_tokens"] = qa_res.output_tokens
        trace_context_out["qa_thoughts_tokens"] = qa_res.thoughts_tokens
        trace_context_out["provider_retry_count"] = provider_retry_count
        trace_context_out["provider_rate_limited"] = provider_rate_limited

    return AskPipelineResult(
        kind="answer",
        covered=qa_res.covered,
        answer=qa_res.answer,
        citations=qa_res.citations,
        example=qa_res.example if qa_res.covered else None,
        intent=intent,
        standalone_question=standalone_q,
        rewrite_queries=rewrite_queries,
        chunks=chunks,
        history=norm_history,
        history_char_count=history_char_count,
        rewrite_raw_output=rewrite_raw_output,
        rewrite_ms=rewrite_ms,
        rewrite_cache_hit=rewrite_cache_hit,
        rewrite_input_tokens=rewrite_input_tokens,
        rewrite_output_tokens=rewrite_output_tokens,
        rewrite_thoughts_tokens=rewrite_thoughts_tokens,
        retrieval_ms=retrieval_ms,
        qa_trace=qa_res.trace,
        qa_latency_ms=qa_latency_ms,
        qa_input_tokens=qa_res.input_tokens,
        qa_output_tokens=qa_res.output_tokens,
        qa_thoughts_tokens=qa_res.thoughts_tokens,
        total_ms=total_ms,
        provider_retry_count=provider_retry_count,
        provider_rate_limited=provider_rate_limited,
    )
