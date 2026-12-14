"""Paced batch lesson generator and automated faithfulness checker for all 10 topics."""

from __future__ import annotations

import argparse
import json
from pathlib import Path
import time
from typing import Any, Dict, List

from backend.config import get_settings
from backend.curriculum.lesson_service import (
    LESSON_GENERATION_ERROR_MESSAGE,
    compute_corpus_fingerprint,
    generate_or_get_lesson,
)
from backend.curriculum.loader import load_chunks_for_topic, load_curriculum
from backend.llm import create_llm_service
from backend.rag.qa import QAGenerationError
from eval.run_eval import (
    DEFAULT_RESULTS_DIR,
    DEFAULT_RPM,
    JUDGE_SYSTEM_PROMPT,
    DiskCache,
    QuotaExhaustedError,
    RateLimitPacer,
    _parse_judge_json,
    _sha256_text,
    normalize_judge_verdict,
    select_judge_service,
)


def _build_lesson_entry(topic: Any, res: Any, chunks: List[Any]) -> Dict[str, Any]:
    distinct_sections = len({(c.page_title, c.heading_path) for c in res.citations})
    return {
        "topic_id": topic.id,
        "order": topic.order,
        "title": topic.title,
        "cached": res.cached,
        "model": res.model,
        "word_count": len(res.content.split()),
        "distinct_sections": distinct_sections,
        "content": res.content,
        "citations": [
            {
                "index": c.index,
                "label": c.label,
                "page_title": c.page_title,
                "heading_path": c.heading_path,
                "source_url": c.source_url,
                "excerpt": c.excerpt,
            }
            for c in res.citations
        ],
        "chunks": chunks,
    }


def _run_judge_on_entry(
    entry: Dict[str, Any],
    judge_llm: Any,
    actual_judge_model: str,
    judge_fp_base: str,
    cache: DiskCache,
    pacer: RateLimitPacer,
) -> Dict[str, Any]:
    tid = entry["topic_id"]
    lesson_fp = _sha256_text(f"{judge_fp_base}|{entry['content']}")
    j_rec = cache.get("lesson_judge", lesson_fp, tid)
    if j_rec is not None:
        return j_rec

    cited_keys = {(c["page_title"], c["heading_path"]) for c in entry["citations"]}
    cited_blocks = []
    for cit in entry["citations"]:
        key = (cit["page_title"], cit["heading_path"])
        matching_texts = [
            ch.text for ch in entry["chunks"] if ch.page_title == key[0] and ch.heading_path == key[1]
        ]
        cit_text = "\n".join(matching_texts) if matching_texts else cit["excerpt"]
        cited_blocks.append(f"[{cit['index']}] {cit['label']}\n{cit_text}")

    extra_blocks = [
        f"[Uncited] {ch.page_title} — {ch.heading_path}\n{ch.text}"
        for ch in entry["chunks"]
        if (ch.page_title, ch.heading_path) not in cited_keys
    ]
    cited_section = "<cited_sources>\n" + "\n\n---\n\n".join(cited_blocks) + "\n</cited_sources>"
    extra_section = (
        "\n\n<additional_retrieved_context>\n" + "\n\n---\n\n".join(extra_blocks) + "\n</additional_retrieved_context>"
        if extra_blocks
        else ""
    )
    judge_user = (
        f"Question: Explain SQLite '{entry['title']}' strictly from the documentation excerpts.\n\n"
        f"{cited_section}{extra_section}\n\n"
        f"Candidate covered=True\n"
        f"Candidate answer:\n{entry['content']}"
    )
    j_resp = pacer.call_with_backoff(
        lambda ju=judge_user: judge_llm.generate(
            system_prompt=JUDGE_SYSTEM_PROMPT,
            user_prompt=ju,
            temperature=0.0,
        )
    )
    parsed = _parse_judge_json(j_resp.text)
    j_rec = normalize_judge_verdict(parsed)
    cache.put("lesson_judge", lesson_fp, tid, j_rec)
    return j_rec


def _opener_was_flagged(j_rec: Dict[str, Any]) -> bool:
    if j_rec.get("faithful") is not False:
        return False
    combined = " ".join(
        [str(j_rec.get("reasoning", ""))] + [str(s) for s in (j_rec.get("flagged_sentences") or [])]
    ).lower()
    return "sentence 1" in combined or combined.lstrip().startswith("1.") or "flagged: 1." in combined or "'1." in combined


def main() -> None:
    parser = argparse.ArgumentParser(description="Generate and judge SQLite curriculum lessons.")
    parser.add_argument("--rpm", type=int, default=DEFAULT_RPM)
    parser.add_argument("--judge-model", default="")
    parser.add_argument("--results-dir", type=Path, default=DEFAULT_RESULTS_DIR)
    parser.add_argument("--include-alternative", action="store_true", help="Also generate Explain differently variants.")
    parser.add_argument(
        "--topics",
        nargs="*",
        default=None,
        help="Optional subset of topic IDs to regenerate and re-judge (merges with existing results).",
    )
    args = parser.parse_args()

    settings = get_settings()
    all_topics = load_curriculum()
    target_set = set(args.topics) if args.topics else {t.id for t in all_topics}
    topics = [t for t in all_topics if t.id in target_set]
    index_ver = compute_corpus_fingerprint(settings)
    qa_llm = create_llm_service(settings)
    judge_llm, actual_judge_model, judge_note = select_judge_service(settings, args.judge_model)
    pacer = RateLimitPacer(rpm=args.rpm)

    args.results_dir.mkdir(parents=True, exist_ok=True)
    cache = DiskCache(args.results_dir / "cache.jsonl")
    judge_fp_base = _sha256_text(f"lessons|{index_ver}|{actual_judge_model}|{JUDGE_SYSTEM_PROMPT}")

    lessons_out: List[Dict[str, Any]] = []
    interrupted = False

    variants = ["standard", "alternative"] if args.include_alternative else ["standard"]
    for variant in variants:
        for idx, topic in enumerate(topics, start=1):
            print(f"[lesson {variant} {idx}/{len(topics)}] {topic.id}...")
            try:
                res = generate_or_get_lesson(
                    topic=topic,
                    settings=settings,
                    llm=qa_llm,
                    variant=variant,  # type: ignore[arg-type]
                    call_wrapper=pacer.call_with_backoff,
                )
            except QuotaExhaustedError as exc:
                print(f"[STOP] {exc}")
                interrupted = True
                break
            except QAGenerationError as exc:
                print(f"[VALIDATION/GEN FAIL] {topic.id} ({variant}): {exc}")
                if variant == "standard":
                    lessons_out.append(
                        {
                            "topic_id": topic.id,
                            "order": topic.order,
                            "title": topic.title,
                            "cached": False,
                            "model": "",
                            "word_count": 0,
                            "distinct_sections": 0,
                            "content": "",
                            "citations": [],
                            "chunks": [],
                            "generation_error": LESSON_GENERATION_ERROR_MESSAGE,
                        }
                    )
                continue
            if variant == "standard":
                chunks = load_chunks_for_topic(topic, settings)
                lessons_out.append(_build_lesson_entry(topic, res, chunks))
        if interrupted:
            break

    # 2. Judge faithfulness (and rewrite opener once if judge flags Sentence 1 as unsupported gloss).
    topic_by_id = {t.id: t for t in all_topics}
    fresh_by_id: Dict[str, Dict[str, Any]] = {}
    for idx, entry in enumerate(lessons_out, start=1):
        tid = entry["topic_id"]
        if entry.get("generation_error"):
            fresh_by_id[tid] = {
                "topic_id": tid,
                "order": entry["order"],
                "title": entry["title"],
                "word_count": 0,
                "distinct_sections": 0,
                "citation_count": 0,
                "citation_labels": [],
                "cached_lesson": False,
                "faithful": None,
                "context_relevant": None,
                "faithfulness_score": 0.0,
                "flagged_sentences": [],
                "reasoning": entry["generation_error"],
                "error": True,
            }
            continue
        if interrupted:
            break
        print(f"[judge {idx}/{len(lessons_out)}] {tid} ({actual_judge_model})...")
        try:
            j_rec = _run_judge_on_entry(entry, judge_llm, actual_judge_model, judge_fp_base, cache, pacer)
            if _opener_was_flagged(j_rec):
                print(f"[opener rewrite] Judge flagged Step 1 opener for {tid}; rewriting using cited chunk wording only...")
                flagged_desc = "; ".join(j_rec.get("flagged_sentences") or [j_rec.get("reasoning", "")])
                feedback = (
                    f"The grounding judge flagged Step 1 opener as unsupported: {flagged_desc}. "
                    f"Rewrite Step 1 using ONLY exact wording stated in the cited chunk — do NOT add any plain-language summary gloss not written in the cited chunk."
                )
                topic_obj = topic_by_id[tid]
                rewritten = generate_or_get_lesson(
                    topic=topic_obj,
                    settings=settings,
                    llm=qa_llm,
                    variant="standard",
                    call_wrapper=pacer.call_with_backoff,
                    force_regenerate=True,
                    extra_feedback=feedback,
                )
                entry = _build_lesson_entry(topic_obj, rewritten, load_chunks_for_topic(topic_obj, settings))
                j_rec = _run_judge_on_entry(entry, judge_llm, actual_judge_model, judge_fp_base, cache, pacer)
        except QuotaExhaustedError as exc:
            print(f"[STOP] {exc}")
            interrupted = True
            break
        except Exception as exc:  # noqa: BLE001
            j_rec = {
                "faithful": None,
                "context_relevant": None,
                "faithfulness_score": 0.0,
                "flagged_sentences": [],
                "reasoning": f"Judge/rewrite error: {exc}",
                "error": True,
            }

        fresh_by_id[tid] = {
            "topic_id": tid,
            "order": entry["order"],
            "title": entry["title"],
            "word_count": entry["word_count"],
            "distinct_sections": entry.get("distinct_sections", len(entry["citations"])),
            "citation_count": len(entry["citations"]),
            "citation_labels": [c["label"] for c in entry["citations"]],
            "cached_lesson": entry["cached"],
            **j_rec,
        }

    # Merge with existing results when running on a subset via --topics.
    merged_by_id: Dict[str, Dict[str, Any]] = {}
    faith_json_path = args.results_dir / "lessons_faithfulness.json"
    if args.topics and faith_json_path.exists():
        prev_payload = json.loads(faith_json_path.read_text(encoding="utf-8"))
        for row in prev_payload.get("results", []):
            merged_by_id[row["topic_id"]] = row
    merged_by_id.update(fresh_by_id)
    judge_results = [merged_by_id[t.id] for t in all_topics if t.id in merged_by_id]

    faithful_n = sum(1 for r in judge_results if r.get("faithful") is True)
    valid_n = sum(1 for r in judge_results if not r.get("error"))
    summary = {
        "index_version": index_ver,
        "judge_note": judge_note,
        "judge_model": actual_judge_model,
        "interrupted": interrupted,
        "total_topics": len(all_topics),
        "judged_count": valid_n,
        "faithful_count": faithful_n,
        "faithfulness_rate": (faithful_n / valid_n) if valid_n else 0.0,
        "results": judge_results,
    }
    (args.results_dir / "lessons_faithfulness.json").write_text(
        json.dumps(summary, indent=2, ensure_ascii=False), encoding="utf-8"
    )

    lines = [
        "# Curriculum Lesson Check",
        "",
        f"- Judge: {judge_note} (`temperature=0.0`)",
        "- Calibration note: On the 25 frozen reference answers, this judge agrees on **21 of 25** answers; it flags uncited syntax templates (`bht-03`, `bht-09`) but does not catch true statements missing from the cited text (such as `nm-05`). Lesson scores are a rough indicator.",
        f"- Generated & judged: `{valid_n}` / `{len(all_topics)}` topics (faithful: `{faithful_n}/{valid_n}` = `{summary['faithfulness_rate']:.1%}`)",
        "",
        "| Order | Topic | Words | Cited Sections | Faithful | Score | Flagged Sentences & Reasoning |",
        "| :---: | :--- | :---: | :---: | :---: | :---: | :--- |",
    ]
    for r in judge_results:
        reason = str(r.get("reasoning", "")).replace("|", "/")
        flagged = r.get("flagged_sentences") or []
        flagged_note = (
            " Flagged: " + "; ".join(str(x).replace("|", "/") for x in flagged)
            if flagged
            else ""
        )
        lines.append(
            f"| {r['order']} | `{r['topic_id']}` ({r['title']}) | {r['word_count']} | {r.get('distinct_sections', r['citation_count'])} | "
            f"`{r.get('faithful')}` | `{r.get('faithfulness_score', 0.0):.2f}` | {reason}{flagged_note} |"
        )
    (args.results_dir / "LESSONS_CHECK.md").write_text("\n".join(lines) + "\n", encoding="utf-8")
    print("\n" + "\n".join(lines))


if __name__ == "__main__":
    main()
