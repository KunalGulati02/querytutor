"""Build and persist Chroma vector index and BM25 index from chunked documentation."""

import argparse
from pathlib import Path
import pickle
from typing import Dict, List

import chromadb
from rank_bm25 import BM25Okapi
from sentence_transformers import SentenceTransformer

from backend.config import Settings, get_settings
from backend.ingestion.chunker import DocChunk, load_and_chunk_all
from backend.retrieval.retriever import tokenize_for_bm25


def build_indexes(
    settings: Settings,
    chunks: List[DocChunk] | None = None,
) -> Dict[str, int]:
    """Clear previous indexes and rebuild Chroma + BM25 indexes from scratch."""
    raw_dir = settings.resolve_path(settings.raw_docs_dir)
    if chunks is None:
        chunks = load_and_chunk_all(
            raw_dir=raw_dir,
            target_tokens=settings.chunk_target_tokens,
            overlap_sentences=settings.chunk_overlap_sentences,
        )

    if not chunks:
        raise RuntimeError(
            f"No documentation chunks produced from {raw_dir}. Run download_docs first."
        )

    chroma_dir = settings.resolve_path(settings.chroma_persist_dir)
    chroma_dir.mkdir(parents=True, exist_ok=True)
    bm25_path = settings.resolve_path(settings.bm25_index_path)
    bm25_path.parent.mkdir(parents=True, exist_ok=True)

    # 1. Clear old Chroma collection so stale chunks never remain.
    client = chromadb.PersistentClient(path=str(chroma_dir))
    existing = [c.name for c in client.list_collections()]
    if "sqlite_docs" in existing:
        client.delete_collection(name="sqlite_docs")

    collection = client.create_collection(
        name="sqlite_docs",
        metadata={"hnsw:space": "cosine"},
    )

    # 2. Embed text with page title and heading path prepended.
    embedder = SentenceTransformer(settings.embedding_model)
    texts_to_embed = [
        f"{c.page_title} | {c.heading_path}\n{c.text}" for c in chunks
    ]
    embeddings = embedder.encode(
        texts_to_embed,
        batch_size=32,
        normalize_embeddings=True,
        show_progress_bar=False,
    )

    batch_size = 100
    for start in range(0, len(chunks), batch_size):
        batch = chunks[start : start + batch_size]
        batch_embs = embeddings[start : start + batch_size]
        collection.add(
            ids=[c.chunk_id for c in batch],
            embeddings=[emb.tolist() for emb in batch_embs],
            documents=[f"{c.page_title} | {c.heading_path}\n{c.text}" for c in batch],
            metadatas=[
                {
                    "page_slug": c.page_slug,
                    "page_title": c.page_title,
                    "heading_path": c.heading_path,
                    "source_url": c.source_url,
                    "dialect": c.dialect,
                    "topic_tag": c.topic_tag,
                    "weight": float(c.weight),
                    "is_example_heavy": bool(c.is_example_heavy),
                    "page_type": c.page_type,
                    "raw_text": c.text,
                }
                for c in batch
            ],
        )

    # 3. Build and persist BM25 index alongside records.
    tokenized_corpus = [
        tokenize_for_bm25(f"{c.page_title} {c.heading_path} {c.text}")
        for c in chunks
    ]
    bm25 = BM25Okapi(tokenized_corpus)
    records = [
        {
            "chunk_id": c.chunk_id,
            "page_slug": c.page_slug,
            "page_title": c.page_title,
            "heading_path": c.heading_path,
            "source_url": c.source_url,
            "dialect": c.dialect,
            "topic_tag": c.topic_tag,
            "text": c.text,
            "weight": float(c.weight),
            "is_example_heavy": bool(c.is_example_heavy),
            "page_type": c.page_type,
        }
        for c in chunks
    ]
    with bm25_path.open("wb") as f:
        pickle.dump({"bm25": bm25, "records": records}, f)

    pages = {c.page_slug for c in chunks}
    return {"pages": len(pages), "chunks": len(chunks)}


def main() -> None:
    parser = argparse.ArgumentParser(description="Chunk and index SQLite documentation.")
    parser.add_argument("--show-samples", type=int, default=5, help="Print sample chunks.")
    args = parser.parse_args()

    settings = get_settings()
    chunks = load_and_chunk_all(
        raw_dir=settings.resolve_path(settings.raw_docs_dir),
        target_tokens=settings.chunk_target_tokens,
        overlap_sentences=settings.chunk_overlap_sentences,
    )
    stats = build_indexes(settings=settings, chunks=chunks)
    print(f"Indexed {stats['chunks']} chunks across {stats['pages']} pages.")

    if args.show_samples > 0:
        step = max(1, len(chunks) // args.show_samples)
        samples = chunks[::step][: args.show_samples]
        print(f"\n--- {len(samples)} Sample Chunks ---")
        for i, ch in enumerate(samples, start=1):
            preview = ch.text[:260].replace("\n", " ")
            print(
                f"[{i}] page={ch.page_title} | heading={ch.heading_path} | "
                f"url={ch.source_url} | dialect={ch.dialect} | topic={ch.topic_tag} | "
                f"weight={ch.weight}\n    text={preview}..."
            )


if __name__ == "__main__":
    main()
