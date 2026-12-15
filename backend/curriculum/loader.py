"""Curriculum schema loader and mapped index chunk resolver."""

from dataclasses import dataclass
import json
from pathlib import Path
import pickle
from typing import Dict, List, Optional

from backend.config import Settings
from backend.retrieval.retriever import RetrievedChunk

DEFAULT_CURRICULUM_PATH = Path(__file__).resolve().parent / "curriculum.json"


@dataclass(frozen=True)
class CurriculumSectionRef:
    """Reference to an indexed SQLite documentation section."""

    page_slug: str
    page_title: str
    heading_path: str


@dataclass(frozen=True)
class CurriculumTopic:
    """Single ordered curriculum topic with prerequisites and mapped sections."""

    id: str
    order: int
    title: str
    summary: str
    prerequisites: List[str]
    sections: List[CurriculumSectionRef]


def load_curriculum(path: Optional[Path] = None) -> List[CurriculumTopic]:
    """Load ordered curriculum topics from curriculum.json."""
    target = path or DEFAULT_CURRICULUM_PATH
    raw = json.loads(target.read_text(encoding="utf-8"))
    topics: List[CurriculumTopic] = []
    for item in raw.get("topics", []):
        sections = [
            CurriculumSectionRef(
                page_slug=sec["page_slug"],
                page_title=sec["page_title"],
                heading_path=sec["heading_path"],
            )
            for sec in item.get("sections", [])
        ]
        topics.append(
            CurriculumTopic(
                id=str(item["id"]),
                order=int(item["order"]),
                title=str(item["title"]),
                summary=str(item["summary"]),
                prerequisites=[str(p) for p in item.get("prerequisites", [])],
                sections=sections,
            )
        )
    topics.sort(key=lambda t: t.order)
    return topics


def get_topic_by_id(
    topic_id: str, path: Optional[Path] = None
) -> Optional[CurriculumTopic]:
    """Look up a topic by ID."""
    for topic in load_curriculum(path):
        if topic.id == topic_id:
            return topic
    return None


def load_chunks_for_topic(
    topic: CurriculumTopic,
    settings: Settings,
    max_chunks: int = 12,
) -> List[RetrievedChunk]:
    """Load persisted chunks matching the topic's mapped sections in round-robin order."""
    bm25_path = settings.resolve_path(settings.bm25_index_path)
    if not bm25_path.exists():
        raise RuntimeError(
            f"BM25 index not found at {bm25_path}. Run ingestion/indexing first."
        )
    with bm25_path.open("rb") as f:
        records = pickle.load(f).get("records", [])

    # Collect per-section candidates preserving document order within each non-example tier.
    buckets: List[List[Dict[str, object]]] = []
    for sec in topic.sections:
        sec_recs = [
            rec
            for rec in records
            if rec["page_slug"] == sec.page_slug
            and rec["heading_path"] == sec.heading_path
        ]
        # Prefer primary non-example-heavy chunks first while preserving section chunk order.
        indexed = list(enumerate(sec_recs))
        indexed.sort(key=lambda pair: (bool(pair[1].get("is_example_heavy", False)), pair[0]))
        buckets.append([pair[1] for pair in indexed])

    selected: List[RetrievedChunk] = []
    seen_cids: set[str] = set()
    max_bucket_len = max((len(b) for b in buckets), default=0)

    # Round-robin across mapped sections so every mapped section appears first,
    # then multi-chunk foundational sections contribute their remaining chunks.
    for layer in range(max_bucket_len):
        for bucket in buckets:
            if layer >= len(bucket):
                continue
            rec = bucket[layer]
            cid = str(rec["chunk_id"])
            if cid in seen_cids:
                continue
            seen_cids.add(cid)
            selected.append(_record_to_chunk(rec))
            if len(selected) >= max_chunks:
                return selected

    return selected


def load_section_excerpt(
    page_slug: str,
    heading_path: str,
    settings: Settings,
) -> Optional[Dict[str, str]]:
    """Load the full combined indexed text and metadata for a page and heading."""
    bm25_path = settings.resolve_path(settings.bm25_index_path)
    if not bm25_path.exists():
        raise RuntimeError(
            f"BM25 index not found at {bm25_path}. Run ingestion/indexing first."
        )
    with bm25_path.open("rb") as f:
        records = pickle.load(f).get("records", [])

    matches = [
        rec
        for rec in records
        if (rec["page_slug"] == page_slug or rec["page_title"] == page_slug)
        and rec["heading_path"] == heading_path
    ]
    if not matches:
        return None

    first = matches[0]
    page_title = str(first["page_title"])
    resolved_heading = str(first["heading_path"])
    source_url = str(first["source_url"])
    excerpt = "\n\n".join(str(rec["text"]).strip() for rec in matches if str(rec["text"]).strip())
    label = f"{page_title} \u2014 {resolved_heading}" if resolved_heading else page_title
    return {
        "page_title": page_title,
        "heading_path": resolved_heading,
        "source_url": source_url,
        "label": label,
        "excerpt": excerpt,
    }


def _record_to_chunk(rec: Dict[str, object]) -> RetrievedChunk:
    return RetrievedChunk(
        chunk_id=str(rec["chunk_id"]),
        page_slug=str(rec["page_slug"]),
        page_title=str(rec["page_title"]),
        heading_path=str(rec["heading_path"]),
        source_url=str(rec["source_url"]),
        dialect=str(rec["dialect"]),
        topic_tag=str(rec["topic_tag"]),
        text=str(rec["text"]),
        weight=float(rec.get("weight", 1.0)),  # type: ignore[arg-type]
        page_type=str(rec.get("page_type", "reference")),
        vector_score=1.0,
        bm25_score=1.0,
        final_score=1.0,
    )
