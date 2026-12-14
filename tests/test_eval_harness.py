"""Unit tests for Phase 2 evaluation harness (0 LLM calls required)."""

from pathlib import Path
import json

import pytest

from backend.llm import LLMProviderError
from backend.retrieval.retriever import RetrievedChunk
from eval.run_eval import (
    JUDGE_SYSTEM_PROMPT,
    DiskCache,
    QuotaExhaustedError,
    RateLimitPacer,
    _classify_correct_by_correction,
    _evaluate_retrieval_for_item,
    _score_key_facts,
    compute_call_budget,
    evaluate_human_calibration,
    heading_matches,
)


def test_heading_prefix_matching() -> None:
    assert heading_matches("3. Descriptions > count(X), count(*)", "3. Descriptions") is True
    assert heading_matches("3. Descriptions", "3. Descriptions") is True
    assert heading_matches("3. Descriptions2", "3. Descriptions") is False


def test_retrieval_section_metrics() -> None:
    item = {
        "id": "t-1",
        "split": "fresh",
        "category": "comparison",
        "expected_covered": True,
        "expected_sections": [
            {"page_slug": "lang_select", "page_title": "SELECT", "heading_path": "2.3. WHERE"},
            {"page_slug": "lang_select", "page_title": "SELECT", "heading_path": "2.4. HAVING"},
        ],
    }
    chunks = [
        RetrievedChunk("c0", "queryplanner", "Query Planning", "Overview", "u", "sqlite", "indexes", "text", 1.0),
        RetrievedChunk("c1", "lang_select", "SELECT", "2.3. WHERE", "u", "sqlite", "select", "text", 1.0),
    ]
    res = _evaluate_retrieval_for_item(item, chunks)
    assert res["hit_at_k"] == 1.0
    assert res["recall_at_k"] == 0.5
    assert res["mrr_at_k"] == 0.5


def test_key_facts_scoring() -> None:
    ans = "The DROP TABLE statement removes a table completely. Use IF EXISTS to avoid errors."
    matched, total, missed = _score_key_facts(ans, ["DROP TABLE", "removes a table", "IF EXISTS"])
    assert matched == 3
    assert total == 3
    assert missed == []


def test_disk_cache_and_covered_only_budget(tmp_path: Path) -> None:
    cache = DiskCache(tmp_path / "cache.jsonl")
    items = [
        {"id": "q1", "expected_covered": True},
        {"id": "q2", "expected_covered": True},
        {"id": "q3", "expected_covered": False},
    ]
    cache.put("qa_answer", "qa1", "q2", {"covered": False, "answer": "Not covered.", "citations": []})
    budget = compute_call_budget(items, cache, "qa1", "j1", rpm=14)
    assert budget["uncached_qa"] == 2
    assert budget["cached_qa"] == 1
    assert budget["uncached_judge"] == 1
    assert budget["skipped_judge_uncovered"] == 2
    assert budget["total_llm_calls"] == 3


def test_pacer_stops_on_daily_or_repeated_429() -> None:
    pacer = RateLimitPacer(rpm=6000, max_consecutive_429=2)

    def always_429_daily():
        raise LLMProviderError("429 RESOURCE_EXHAUSTED PerDay quota exceeded")

    with pytest.raises(QuotaExhaustedError):
        pacer.call_with_backoff(always_429_daily)


def test_evaluate_reference_labels_computes_agreement_and_disagreements(tmp_path: Path) -> None:
    labels_path = tmp_path / "human_labels.json"
    labels_path.write_text(
        json.dumps(
            {
                "items": [
                    {"id": "a", "question": "q1", "human_faithful": True},
                    {"id": "b", "question": "q2", "human_faithful": False},
                ]
            }
        ),
        encoding="utf-8",
    )
    judge_verdicts = {
        "a": {"faithful": True, "reasoning": "Supported", "error": False},
        "b": {"faithful": True, "reasoning": "Judge approved", "error": False},
    }
    res = evaluate_human_calibration(labels_path, judge_verdicts)
    assert res["labelled_count"] == 2
    assert res["agreed_count"] == 1
    assert res["agreement_rate"] == 0.5
    assert len(res["disagreements"]) == 1
    assert res["disagreements"][0]["id"] == "b"
    assert res["disagreements"][0]["human_faithful"] is False
    assert res["disagreements"][0]["judge_faithful"] is True


def test_correct_by_correction_classification() -> None:
    bm = {
        "nm-05": {
            "id": "nm-05",
            "expected_covered": False,
            "near_miss_note": "SQLite has no TRUNCATE TABLE; use DELETE without WHERE.",
        },
        "oob-01": {"id": "oob-01", "expected_covered": False},
    }
    rows = [
        {"id": "nm-05", "expected_covered": False, "predicted_covered": True, "api_error": None, "judge_faithful": True},
        {"id": "oob-01", "expected_covered": False, "predicted_covered": True, "api_error": None, "judge_faithful": True},
    ]
    cbc = _classify_correct_by_correction(rows, bm)
    assert [r["id"] for r in cbc] == ["nm-05"]


def test_stricter_judge_prompt_enforces_sentence_level_and_command_isolation() -> None:
    prompt_lower = JUDGE_SYSTEM_PROMPT.lower()
    assert "each sentence" in prompt_lower
    assert "true in reality" in prompt_lower
    assert "different command" in prompt_lower
    assert "flagged_sentences" in JUDGE_SYSTEM_PROMPT
