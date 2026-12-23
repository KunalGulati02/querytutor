"""Hybrid retrieval combining Chroma vector search, BM25, RRF, and optional reranking."""

from dataclasses import dataclass
from pathlib import Path
import pickle
import re
from typing import Any, Dict, List, Optional

import chromadb
from fastembed import TextEmbedding
from rank_bm25 import BM25Okapi

from backend.config import Settings
from backend.llm import LLMService
from backend.retrieval.embeddings import create_text_embedder, encode_texts
from backend.retrieval.query_rewriter import rewrite_query_for_docs

TOKEN_RE = re.compile(r"[a-zA-Z0-9_]+")
RRF_K = 60

# Explicit write/DML intent tokens used to decide whether DML documentation
# (DELETE, UPDATE, INSERT, UPSERT) should compete at full weight.
DML_INTENT_TOKENS = frozenset({
    "delete", "deleting", "deleted",
    "update", "updating", "updated",
    "insert", "inserting", "inserted",
    "upsert", "upserting",
    "truncate", "truncating",
    "modify", "modifying",
    "erase", "erasing",
})

# Non-SQL English filler/question words excluded from BM25 tokenization so
# words like "difference" or "how" do not outweigh SQL terms. SQL keywords
# (e.g. BETWEEN, AND, OR, NOT, IN, IS, AS, BY, ON, FROM, WHERE, HAVING) are kept.
NON_SQL_STOPWORDS = frozenset(
    {
        "a", "about", "am", "an", "are", "be", "been", "being", "can", "compare",
        "could", "describe", "did", "difference", "do", "does", "explain", "how",
        "i", "it", "its", "me", "my", "please", "result", "results", "should",
        "tell", "that", "the", "their", "them", "there", "they", "this",
        "versus", "vs", "was", "were", "what", "when", "which", "who", "why",
        "would", "you", "your",
    }
)


def tokenize_for_bm25(text: str) -> List[str]:
    """Tokenize text into lowercase terms with simple plural/verb normalization for BM25."""
    raw_tokens = TOKEN_RE.findall(text.lower())
    tokens: List[str] = []
    for tok in raw_tokens:
        if tok in NON_SQL_STOPWORDS:
            continue
        tokens.append(tok)
        if len(tok) >= 5 and tok.endswith("ies"):
            tokens.append(tok[:-3] + "y")
        elif len(tok) >= 5 and (
            tok.endswith("xes")
            or tok.endswith("ches")
            or tok.endswith("shes")
            or tok.endswith("zes")
            or tok.endswith("sses")
        ):
            tokens.append(tok[:-2])
        elif len(tok) >= 4 and tok.endswith("s") and not tok.endswith(("ss", "us", "is")):
            tokens.append(tok[:-1])
        elif len(tok) >= 6 and tok.endswith("ing"):
            tokens.append(tok[:-3])
        elif len(tok) >= 6 and tok.endswith("ed"):
            tokens.append(tok[:-2])
    return tokens


@dataclass
class RetrievedChunk:
    """A retrieved documentation chunk with component and fused scores."""

    chunk_id: str
    page_slug: str
    page_title: str
    heading_path: str
    source_url: str
    dialect: str
    topic_tag: str
    text: str
    weight: float
    page_type: str = "reference"
    vector_score: float = 0.0
    bm25_score: float = 0.0
    rrf_score: float = 0.0
    rerank_score: Optional[float] = None
    final_score: float = 0.0


class HybridRetriever:
    """Retrieves documentation chunks using vector, BM25, or RRF hybrid search."""

    def __init__(self, settings: Settings) -> None:
        self._settings = settings
        self._embedder: Optional[TextEmbedding] = None
        self._reranker: Optional[Any] = None
        self._bm25: Optional[BM25Okapi] = None
        self._bm25_records: List[Dict[str, Any]] = []
        self._chroma_client: Optional[chromadb.PersistentClient] = None
        self._collection: Optional[Any] = None

    def _get_embedder(self) -> TextEmbedding:
        if self._embedder is None:
            self._embedder = create_text_embedder(self._settings)
        return self._embedder

    def _get_reranker(self) -> Any:
        if self._reranker is None:
            try:
                from sentence_transformers import CrossEncoder
            except ImportError as exc:
                raise RuntimeError(
                    "Reranker requires optional 'sentence-transformers' package."
                ) from exc
            self._reranker = CrossEncoder(self._settings.reranker_model)
        return self._reranker

    def _ensure_indexes_loaded(self) -> None:
        if self._collection is None:
            chroma_dir = self._settings.resolve_path(self._settings.chroma_persist_dir)
            if not chroma_dir.exists():
                raise RuntimeError(
                    f"Chroma index not found at {chroma_dir}. Run ingestion/indexing first."
                )
            self._chroma_client = chromadb.PersistentClient(path=str(chroma_dir))
            self._collection = self._chroma_client.get_collection(name="sqlite_docs")

        if self._bm25 is None:
            bm25_path = self._settings.resolve_path(self._settings.bm25_index_path)
            if not bm25_path.exists():
                raise RuntimeError(
                    f"BM25 index not found at {bm25_path}. Run ingestion/indexing first."
                )
            with bm25_path.open("rb") as f:
                payload = pickle.load(f)
            self._bm25 = payload["bm25"]
            self._bm25_records = payload["records"]

    def reload(self) -> None:
        """Clear cached indexes so fresh disk state is loaded on next query."""
        self._bm25 = None
        self._bm25_records = []
        self._collection = None
        self._chroma_client = None

    def list_ingested_pages(self) -> List[Dict[str, Any]]:
        """Return unique ingested pages and chunk counts from the persisted BM25 records."""
        self._ensure_indexes_loaded()
        pages: Dict[str, Dict[str, Any]] = {}
        for rec in self._bm25_records:
            slug = rec["page_slug"]
            if slug not in pages:
                pages[slug] = {
                    "page_slug": slug,
                    "page_title": rec["page_title"],
                    "topic_tag": rec["topic_tag"],
                    "dialect": rec["dialect"],
                    "chunk_count": 0,
                }
            pages[slug]["chunk_count"] += 1
        return list(pages.values())

    def retrieve(
        self,
        query: str,
        dialect: str = "sqlite",
        top_k: Optional[int] = None,
        mode: str = "hybrid",
        use_reranker: Optional[bool] = None,
        use_heading_boost: bool = True,
        use_page_type_boost: bool = True,
        use_query_rewrite: Optional[bool] = None,
        use_diversity: Optional[bool] = None,
        llm: Optional[LLMService] = None,
        query_variants: Optional[List[str]] = None,
    ) -> List[RetrievedChunk]:
        """Retrieve ranked chunks filtered by dialect."""
        self._ensure_indexes_loaded()
        k = top_k or self._settings.retrieval_top_k
        candidate_k = max(k * 5, 30)
        rerank_active = (
            self._settings.reranker_enabled if use_reranker is None else use_reranker
        )
        rewrite_active = (
            self._settings.query_rewrite_enabled
            if use_query_rewrite is None
            else use_query_rewrite
        )
        diversity_active = (
            self._settings.diversity_enabled
            if use_diversity is None
            else use_diversity
        )

        if query_variants:
            variants = [v.strip() for v in query_variants if v.strip()] or [query]
        elif rewrite_active and llm is not None and mode in ("vector", "bm25", "hybrid"):
            variants = (
                rewrite_query_for_docs(
                    query,
                    llm=llm,
                    cache_path=self._settings.get_query_rewrite_cache_path(),
                    model_name=self._settings.llm_model,
                ).queries
                or [query]
            )
        else:
            variants = [query]

        candidates: Dict[str, RetrievedChunk] = {}
        vec_ranks_list: List[Dict[str, int]] = []
        bm25_ranks_list: List[Dict[str, int]] = []

        if mode in ("vector", "hybrid"):
            assert self._collection is not None
            query_vecs = encode_texts(self._get_embedder(), variants, batch_size=16)
            for query_vec in query_vecs:
                v_ranks: Dict[str, int] = {}
                res = self._collection.query(
                    query_embeddings=[query_vec],
                    n_results=candidate_k,
                    where={"dialect": dialect},
                    include=["documents", "metadatas", "distances"],
                )
                ids = res.get("ids", [[]])[0]
                docs = res.get("documents", [[]])[0]
                metas = res.get("metadatas", [[]])[0]
                dists = res.get("distances", [[]])[0]

                vector_hits = sorted(
                    zip(ids, docs, metas, dists),
                    key=lambda item: (round(float(item[3]), 8), str(item[0])),
                )
                for rank_idx, (cid, doc_text, meta, dist) in enumerate(
                    vector_hits, start=1
                ):
                    vec_sim = max(0.0, 1.0 - float(dist))
                    v_ranks[cid] = rank_idx
                    if cid not in candidates:
                        candidates[cid] = RetrievedChunk(
                            chunk_id=cid,
                            page_slug=str(meta["page_slug"]),
                            page_title=str(meta["page_title"]),
                            heading_path=str(meta["heading_path"]),
                            source_url=str(meta["source_url"]),
                            dialect=str(meta["dialect"]),
                            topic_tag=str(meta["topic_tag"]),
                            text=str(meta.get("raw_text", doc_text)),
                            weight=float(meta.get("weight", 1.0)),
                            page_type=str(
                                meta.get(
                                    "page_type",
                                    "reference" if str(meta["page_slug"]).startswith("lang_") else "explanatory",
                                )
                            ),
                            vector_score=vec_sim,
                        )
                    else:
                        candidates[cid].vector_score = max(
                            candidates[cid].vector_score, vec_sim
                        )
                vec_ranks_list.append(v_ranks)

        if mode in ("bm25", "hybrid"):
            assert self._bm25 is not None
            for q_var in variants:
                b_ranks: Dict[str, int] = {}
                q_tokens = tokenize_for_bm25(q_var)
                scores = self._bm25.get_scores(q_tokens) if q_tokens else []
                scored_indices = sorted(
                    [
                        (idx, float(scores[idx]))
                        for idx in range(len(self._bm25_records))
                        if self._bm25_records[idx]["dialect"] == dialect and scores[idx] > 0.0
                    ],
                    key=lambda item: (-round(item[1], 12), self._bm25_records[item[0]]["chunk_id"]),
                )[:candidate_k]

                for rank_idx, (rec_idx, b_score) in enumerate(scored_indices, start=1):
                    rec = self._bm25_records[rec_idx]
                    cid = rec["chunk_id"]
                    b_ranks[cid] = rank_idx
                    if cid not in candidates:
                        candidates[cid] = RetrievedChunk(
                            chunk_id=cid,
                            page_slug=rec["page_slug"],
                            page_title=rec["page_title"],
                            heading_path=rec["heading_path"],
                            source_url=rec["source_url"],
                            dialect=rec["dialect"],
                            topic_tag=rec["topic_tag"],
                            text=rec["text"],
                            weight=float(rec.get("weight", 1.0)),
                            page_type=str(
                                rec.get(
                                    "page_type",
                                    "reference" if rec["page_slug"].startswith("lang_") else "explanatory",
                                )
                            ),
                        )
                    candidates[cid].bm25_score = max(
                        candidates[cid].bm25_score, b_score
                    )
                bm25_ranks_list.append(b_ranks)

        if not candidates:
            return []

        q_terms = set(tokenize_for_bm25(" ".join(variants)))
        query_orig_terms = set(tokenize_for_bm25(query))
        has_dml_intent = bool(query_orig_terms & DML_INTENT_TOKENS)
        q_lower = query.lower().strip()
        is_what_is_are = q_lower.startswith(("what is ", "what are "))
        is_reference_intent = q_lower.startswith(
            ("how do i", "how to ", "what is ", "what are ", "what does ")
        )

        for cid, chunk in candidates.items():
            if mode == "vector" and len(variants) == 1:
                base_score = chunk.vector_score
            elif mode == "bm25" and len(variants) == 1:
                base_score = chunk.bm25_score
            else:
                rrf = 0.0
                for r_map in vec_ranks_list:
                    if cid in r_map:
                        rrf += 1.0 / (RRF_K + r_map[cid])
                for r_map in bm25_ranks_list:
                    if cid in r_map:
                        rrf += 1.0 / (RRF_K + r_map[cid])
                chunk.rrf_score = rrf
                base_score = rrf

            # (a) Heading-match signal: boost when query terms appear in page title / heading path.
            heading_mult = 1.0
            if use_heading_boost and q_terms:
                h_terms = set(tokenize_for_bm25(f"{chunk.page_title} {chunk.heading_path}"))
                overlap = len(q_terms & h_terms)
                if overlap > 0:
                    heading_mult += 0.12 * (overlap / len(q_terms))

            # (b) Mild page-type preference for reference (and overview on "what is"/"what are") queries.
            # Keep explanatory chunks unpenalized on definition queries so conceptual overview/planner
            # sections (e.g., Lookup By Index) are not crowded out by clause-syntax reference pages.
            page_type_mult = 1.0
            if use_page_type_boost and is_reference_intent:
                if is_what_is_are:
                    if chunk.page_type == "overview":
                        page_type_mult = 1.15
                    elif chunk.page_type == "reference":
                        page_type_mult = 1.05
                    else:
                        page_type_mult = 1.0
                else:
                    page_type_mult = 1.15 if chunk.page_type == "reference" else 0.90

            heading_lower = chunk.heading_path.lower()
            is_dml_limit_or_order_by = (
                chunk.topic_tag == "dml"
                and ("limit" in heading_lower or "order by" in heading_lower)
            )
            dml_intent_mult = (
                0.60 if (is_dml_limit_or_order_by and not has_dml_intent) else 1.0
            )
            chunk.final_score = (
                base_score * chunk.weight * heading_mult * page_type_mult * dml_intent_mult
            )

        ranked = sorted(
            candidates.values(),
            key=lambda c: (-round(c.final_score, 12), c.chunk_id),
        )

        if rerank_active and ranked:
            rerank_pool = ranked[: max(k * 2, 10)]
            reranker = self._get_reranker()
            pairs = [
                (query, f"{c.page_title} — {c.heading_path}\n{c.text}")
                for c in rerank_pool
            ]
            rerank_scores = reranker.predict(pairs)
            for chunk, r_score in zip(rerank_pool, rerank_scores):
                chunk.rerank_score = float(r_score)
                chunk.final_score = float(r_score) * chunk.weight
            ranked = sorted(
                rerank_pool,
                key=lambda c: (-round(c.final_score, 12), c.chunk_id),
            )

        if diversity_active and len(ranked) > 1:
            top_results = self._apply_mmr_diversity(ranked=ranked, k=k)
        else:
            top_results = ranked[:k]

        if mode == "hybrid" and top_results and self._bm25_records:
            top_results = self._include_preceding_section_siblings(
                query=query,
                top_results=top_results,
                candidates=candidates,
                k=k,
            )
        return top_results

    def _get_chunk_embeddings(self, chunks: List[RetrievedChunk]) -> List[List[float]]:
        """Fetch persisted normalized embeddings from Chroma, encoding if unavailable."""
        ids = [c.chunk_id for c in chunks]
        emb_by_id: Dict[str, List[float]] = {}
        if self._collection is not None and hasattr(self._collection, "get"):
            try:
                got = self._collection.get(ids=ids, include=["embeddings"])
                got_ids = got.get("ids", []) or []
                got_embs = got.get("embeddings")
                if got_embs is None:
                    got_embs = []
                for gid, gemb in zip(got_ids, got_embs):
                    if gemb is not None:
                        emb_by_id[gid] = [float(v) for v in gemb]
            except Exception:
                emb_by_id = {}

        if len(emb_by_id) == len(chunks):
            return [emb_by_id[c.chunk_id] for c in chunks]

        texts = [f"{c.page_title} | {c.heading_path}\n{c.text}" for c in chunks]
        encoded = self._get_embedder().encode(texts, normalize_embeddings=True)
        return [[float(v) for v in vec] for vec in encoded]

    def _apply_mmr_diversity(
        self,
        ranked: List[RetrievedChunk],
        k: int,
        lambda_param: float = 0.55,
    ) -> List[RetrievedChunk]:
        """Select top-k chunks via Maximal Marginal Relevance to reduce near-duplicates."""
        pool = ranked[: max(k * 3, 20)]
        if len(pool) <= 1:
            return pool[:k]

        embeddings = self._get_chunk_embeddings(pool)
        scores = [c.final_score for c in pool]
        max_s = max(scores)
        rel_scores = [
            max(0.0, s) / max_s if max_s > 0.0 else 1.0 for s in scores
        ]

        selected_idxs: List[int] = [0]
        remaining = list(range(1, len(pool)))

        while remaining and len(selected_idxs) < min(k, len(pool)):
            best_idx = remaining[0]
            best_mmr = float("-inf")
            for idx in remaining:
                emb_i = embeddings[idx]
                max_sim = max(
                    sum(a * b for a, b in zip(emb_i, embeddings[s_idx]))
                    for s_idx in selected_idxs
                )
                mmr = lambda_param * rel_scores[idx] - (1.0 - lambda_param) * max_sim
                if mmr > best_mmr:
                    best_mmr = mmr
                    best_idx = idx
            selected_idxs.append(best_idx)
            remaining.remove(best_idx)

        return [pool[idx] for idx in selected_idxs]

    def _include_preceding_section_siblings(
        self,
        query: str,
        top_results: List[RetrievedChunk],
        candidates: Dict[str, RetrievedChunk],
        k: int,
    ) -> List[RetrievedChunk]:
        """Include the immediately preceding same-section chunk for top hits when relevant.

        Long documentation sections are split across sequential chunks; if retrieval
        lands mid-section on chunk N+1, chunk N often holds the opening definition.
        """
        q_terms = set(tokenize_for_bm25(query))
        if not q_terms:
            return top_results

        cid_to_pos = {rec["chunk_id"]: idx for idx, rec in enumerate(self._bm25_records)}
        present_ids = {c.chunk_id for c in top_results}
        additions: List[RetrievedChunk] = []

        for anchor in top_results[:2]:
            pos = cid_to_pos.get(anchor.chunk_id)
            if pos is None or pos == 0:
                continue
            prev_rec = self._bm25_records[pos - 1]
            prev_cid = prev_rec["chunk_id"]
            if prev_cid in present_ids:
                continue
            if (
                prev_rec["page_slug"] != anchor.page_slug
                or prev_rec["heading_path"] != anchor.heading_path
            ):
                continue
            prev_terms = set(tokenize_for_bm25(prev_rec["text"]))
            if not (q_terms & prev_terms):
                continue

            if prev_cid in candidates:
                sibling = candidates[prev_cid]
            else:
                sibling = RetrievedChunk(
                    chunk_id=prev_cid,
                    page_slug=prev_rec["page_slug"],
                    page_title=prev_rec["page_title"],
                    heading_path=prev_rec["heading_path"],
                    source_url=prev_rec["source_url"],
                    dialect=prev_rec["dialect"],
                    topic_tag=prev_rec["topic_tag"],
                    text=prev_rec["text"],
                    weight=float(prev_rec.get("weight", 1.0)),
                    final_score=anchor.final_score * 0.99,
                )
            present_ids.add(prev_cid)
            additions.append(sibling)

        if not additions:
            return top_results

        merged = list(top_results)
        for sib in additions:
            if len(merged) < k:
                merged.append(sib)
            else:
                # Replace the lowest-ranked non-top-2 tail item so total count stays k.
                merged[-1] = sib
        return merged
