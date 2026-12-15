"""Validation tests for practice datasets and exercise index citations."""

import json
from pathlib import Path
import pickle
from fastapi.testclient import TestClient
import pytest

from backend.config import Settings, get_settings
from backend.curriculum.loader import load_curriculum
from backend.main import create_app
from backend.sanitizer import find_emojis

PROJECT_ROOT = Path(__file__).resolve().parent.parent
PRACTICE_DIR = PROJECT_ROOT / "frontend" / "src" / "practice"
EXERCISES_PATH = PRACTICE_DIR / "exercises.json"
DATASETS_DIR = PRACTICE_DIR / "datasets"


def test_practice_exercises_structure_and_topic_coverage() -> None:
    exercises = json.loads(EXERCISES_PATH.read_text(encoding="utf-8"))
    assert len(exercises) == 25, f"Expected 25 exercises, got {len(exercises)}"

    curriculum_ids = {t.id for t in load_curriculum()}
    by_topic: dict[str, int] = {tid: 0 for tid in curriculum_ids}
    seen_ids: set[str] = set()
    difficulties: set[str] = set()

    for ex in exercises:
        eid = ex["id"]
        assert eid not in seen_ids, f"Duplicate exercise id: {eid}"
        seen_ids.add(eid)

        topic = ex["topic"]
        assert topic in curriculum_ids, f"{eid} has unknown curriculum topic: {topic}"
        by_topic[topic] += 1

        diff = ex["difficulty"]
        assert diff in {"easy", "medium", "hard"}, f"{eid} invalid difficulty: {diff}"
        difficulties.add(diff)

        assert ex["dataset_id"] in {"school", "shop", "film"}
        assert isinstance(ex["ordered"], bool)
        hints = ex["hints"]
        assert len(hints) == 3, f"{eid} must have exactly 3 hints"
        for h in hints:
            assert isinstance(h, dict) and h["text"].strip()
            assert isinstance(h["reveals_solution"], bool)
        assert not hints[0]["reveals_solution"] and hints[2]["reveals_solution"]
        assert len(ex["alternate_solutions"]) >= 1, f"{eid} needs >= 1 alternate solution"
        assert len(ex["wrong_solutions"]) >= 2, f"{eid} needs >= 2 wrong solutions"
        assert len(ex["explanation"].strip()) >= 20
        assert "COUNT()" not in json.dumps(ex)

    for tid, count in by_topic.items():
        assert count >= 2, f"Curriculum topic '{tid}' only has {count} exercise(s)"
    assert difficulties == {"easy", "medium", "hard"}


def test_every_practice_exercise_source_exists_and_is_non_empty_in_index() -> None:
    settings = get_settings()
    bm25_path = settings.resolve_path(settings.bm25_index_path)
    if not bm25_path.exists():
        pytest.fail(f"Persisted index missing at {bm25_path}; cannot validate exercise sources.")

    with bm25_path.open("rb") as f:
        records = pickle.load(f).get("records", [])

    section_texts: dict[tuple[str, str, str], list[str]] = {}
    for r in records:
        key = (r["page_slug"], r["page_title"], r["heading_path"])
        section_texts.setdefault(key, []).append(r["text"])

    exercises = json.loads(EXERCISES_PATH.read_text(encoding="utf-8"))

    for ex in exercises:
        src = ex["source"]
        key = (src["page_slug"], src["page_title"], src["heading_path"])
        assert key in section_texts, (
            f"Exercise {ex['id']} cites missing index section {key}"
        )
        combined = "\n".join(section_texts[key]).strip()
        assert len(combined) > 0, (
            f"Exercise {ex['id']} cites empty index section {key}"
        )


def test_practice_datasets_and_exercises_have_no_emojis() -> None:
    sql_files = sorted(DATASETS_DIR.glob("*.sql"))
    assert len(sql_files) == 6, "Expected 3 visible + 3 hidden dataset SQL files"
    for sql_file in sql_files:
        text = sql_file.read_text(encoding="utf-8")
        assert not find_emojis(text), f"Emoji found in dataset {sql_file.name}"

    raw_exercises = EXERCISES_PATH.read_text(encoding="utf-8")
    assert not find_emojis(raw_exercises), "Emoji found in exercises.json"


def test_sources_chunk_endpoint_returns_full_excerpt_for_exercise_source(tmp_path: Path) -> None:
    app = create_app(skip_startup_validation=True)
    with TestClient(app) as client:
        resp = client.get(
            "/sources/chunk",
            params={
                "page_slug": "lang_createindex",
                "heading_path": "1. Syntax",
            },
        )
        assert resp.status_code == 200
        body = resp.json()
        assert body["page_title"] == "CREATE INDEX"
        assert body["heading_path"] == "1. Syntax"
        assert "CREATE INDEX" in body["excerpt"]
        assert body["source_url"].startswith("https://")

        missing = client.get(
            "/sources/chunk",
            params={"page_slug": "lang_select", "heading_path": "Does Not Exist"},
        )
        assert missing.status_code == 404

    missing_idx_settings = Settings(bm25_index_path=str(tmp_path / "missing_bm25.pkl"))
    app_no_idx = create_app(
        settings_override=missing_idx_settings,
        skip_startup_validation=True,
    )
    with TestClient(app_no_idx) as client_no_idx:
        resp_503 = client_no_idx.get(
            "/sources/chunk",
            params={"page_slug": "lang_select", "heading_path": "1. Overview"},
        )
        assert resp_503.status_code == 503
