"""Re-run the stricter automated judge on the 25 frozen reference-label answers."""

from __future__ import annotations

import argparse
import json
from pathlib import Path
from typing import Any, Dict, List

from backend.config import get_settings
from eval.run_eval import (
    DEFAULT_HUMAN_LABELS_PATH,
    DEFAULT_RESULTS_DIR,
    DEFAULT_RPM,
    JUDGE_SYSTEM_PROMPT,
    DiskCache,
    QuotaExhaustedError,
    RateLimitPacer,
    _parse_judge_json,
    _sha256_text,
    evaluate_human_calibration,
    normalize_judge_verdict,
    select_judge_service,
)


def _load_baseline_details(path: Path) -> Dict[str, Dict[str, Any]]:
    rows: Dict[str, Dict[str, Any]] = {}
    with path.open("r", encoding="utf-8") as f:
        for line in f:
            if line.strip():
                obj = json.loads(line)
                rows[obj["id"]] = obj
    return rows


def main() -> None:
    parser = argparse.ArgumentParser(description="Re-judge the 25 reference-label answers with strict judge.")
    parser.add_argument("--rpm", type=int, default=DEFAULT_RPM)
    parser.add_argument("--judge-model", default="")
    parser.add_argument("--human-labels", type=Path, default=DEFAULT_HUMAN_LABELS_PATH)
    parser.add_argument(
        "--baseline-details",
        type=Path,
        default=DEFAULT_RESULTS_DIR / "baseline_v1" / "eval_details.jsonl",
    )
    parser.add_argument("--results-dir", type=Path, default=DEFAULT_RESULTS_DIR)
    args = parser.parse_args()

    settings = get_settings()
    judge_llm, actual_judge_model, judge_note = select_judge_service(settings, args.judge_model)
    pacer = RateLimitPacer(rpm=args.rpm)
    args.results_dir.mkdir(parents=True, exist_ok=True)
    cache = DiskCache(args.results_dir / "cache.jsonl")

    ref_items = json.loads(args.human_labels.read_text(encoding="utf-8")).get("items", [])
    baseline_by_id = _load_baseline_details(args.baseline_details)
    judge_fp = _sha256_text(f"human_labels_strict|{actual_judge_model}|{JUDGE_SYSTEM_PROMPT}")

    new_verdicts_by_id: Dict[str, Dict[str, Any]] = {}
    old_verdicts_by_id: Dict[str, Dict[str, Any]] = {}
    comparison_rows: List[Dict[str, Any]] = []
    interrupted = False

    for idx, item in enumerate(ref_items, start=1):
        qid = item["id"]
        b_row = baseline_by_id[qid]
        assert b_row["answer"] == item["answer"], f"Answer mismatch for {qid} vs baseline_v1"

        old_verdicts_by_id[qid] = {
            "faithful": b_row.get("judge_faithful"),
            "faithfulness_score": b_row.get("faithfulness_score"),
            "reasoning": b_row.get("judge_reasoning", ""),
            "error": bool(b_row.get("judge_error", False)),
        }

        j_rec = cache.get("human_labels_strict_judge", judge_fp, qid)
        if j_rec is None:
            print(f"[rejudge {idx}/{len(ref_items)}] {qid} ({actual_judge_model})...")
            chunks_full = b_row.get("retrieved_chunks_full", [])
            cited_blocks: List[str] = []
            cited_keys: set[tuple[str, str]] = set()
            for cit in b_row.get("citations", []):
                key = (cit["page_title"], cit["heading_path"])
                cited_keys.add(key)
                matching_texts = [
                    ch["text"]
                    for ch in chunks_full
                    if ch["page_title"] == key[0] and ch["heading_path"] == key[1]
                ]
                cit_text = "\n".join(matching_texts)
                cited_blocks.append(f"[{cit['index']}] {cit['label']}\n{cit_text}")

            extra_blocks = [
                f"[Uncited] {ch['page_title']} — {ch['heading_path']}\n{ch['text']}"
                for ch in chunks_full
                if (ch["page_title"], ch["heading_path"]) not in cited_keys
            ]
            cited_section = "<cited_sources>\n" + "\n\n---\n\n".join(cited_blocks) + "\n</cited_sources>"
            extra_section = (
                "\n\n<additional_retrieved_context>\n" + "\n\n---\n\n".join(extra_blocks) + "\n</additional_retrieved_context>"
                if extra_blocks
                else ""
            )
            judge_user = (
                f"Question: {item['question']}\n\n"
                f"{cited_section}{extra_section}\n\n"
                f"Candidate covered=True\n"
                f"Candidate answer:\n{item['answer']}"
            )
            try:
                j_resp = pacer.call_with_backoff(
                    lambda ju=judge_user: judge_llm.generate(
                        system_prompt=JUDGE_SYSTEM_PROMPT,
                        user_prompt=ju,
                        temperature=0.0,
                    )
                )
                parsed = _parse_judge_json(j_resp.text)
                j_rec = normalize_judge_verdict(parsed)
                cache.put("human_labels_strict_judge", judge_fp, qid, j_rec)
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
                    "reasoning": f"Judge error: {exc}",
                    "error": True,
                }

        new_verdicts_by_id[qid] = j_rec
        comparison_rows.append(
            {
                "id": qid,
                "question": item["question"],
                "human_faithful": bool(item["human_faithful"]),
                "old_judge_faithful": old_verdicts_by_id[qid]["faithful"],
                "new_judge_faithful": j_rec.get("faithful"),
                "old_faithfulness_score": old_verdicts_by_id[qid]["faithfulness_score"],
                "new_faithfulness_score": j_rec.get("faithfulness_score"),
                "flagged_sentences": j_rec.get("flagged_sentences", []),
                "new_reasoning": j_rec.get("reasoning", ""),
                "old_reasoning": old_verdicts_by_id[qid]["reasoning"],
                "human_reason": item.get("reason", ""),
            }
        )

    old_cal = evaluate_human_calibration(args.human_labels, old_verdicts_by_id)
    new_cal = evaluate_human_calibration(args.human_labels, new_verdicts_by_id)

    payload = {
        "judge_note": judge_note,
        "judge_model": actual_judge_model,
        "interrupted": interrupted,
        "old_agreement": old_cal,
        "new_agreement": new_cal,
        "items": comparison_rows,
    }
    (args.results_dir / "human_labels_stricter_judge.json").write_text(
        json.dumps(payload, indent=2, ensure_ascii=False), encoding="utf-8"
    )

    lines = [
        "# Reference Labels (25 Answers): Old Judge vs Stricter Judge",
        "",
        f"- Judge: {judge_note} (`temperature=0.0`)",
        f"- Old agreement with reference labels: **`{old_cal['agreed_count']}/{old_cal['labelled_count']}`** (`{old_cal['agreement_rate']:.1%}`)",
        f"- New agreement with reference labels: **`{new_cal['agreed_count']}/{new_cal['labelled_count']}`** (`{new_cal['agreement_rate']:.1%}`)",
        "",
        "| ID | Reference | Old Judge | New Judge | Flagged / Reasoning |",
        "| :--- | :---: | :---: | :---: | :--- |",
    ]
    for r in comparison_rows:
        flagged = "; ".join(r.get("flagged_sentences") or [])
        note = flagged if flagged else r["new_reasoning"]
        note_clean = note.replace("|", "/")
        lines.append(
            f"| `{r['id']}` | `{r['human_faithful']}` | `{r['old_judge_faithful']}` | `{r['new_judge_faithful']}` | {note_clean} |"
        )
    lines.extend(["", "## Disagreements Under Stricter Judge", ""])
    if new_cal["disagreements"]:
        for d in new_cal["disagreements"]:
            lines.append(
                f"- `{d['id']}`: reference=`{d['human_faithful']}`, new_judge=`{d['judge_faithful']}` — {d['judge_reasoning']}"
            )
    else:
        lines.append("- None (25/25 agreement).")

    (args.results_dir / "HUMAN_LABELS_STRICTER_JUDGE.md").write_text(
        "\n".join(lines) + "\n", encoding="utf-8"
    )
    print("\n".join(lines))


if __name__ == "__main__":
    main()
