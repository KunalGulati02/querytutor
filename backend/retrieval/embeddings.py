"""ONNX Runtime text embedding helper backed by fastembed."""

from typing import List, Sequence

from fastembed import TextEmbedding
import numpy as np

from backend.config import Settings


def create_text_embedder(settings: Settings) -> TextEmbedding:
    """Create a low-RAM TextEmbedding instance honoring cache and offline settings."""
    cache_dir = (
        str(settings.resolve_path(settings.fastembed_cache_path))
        if settings.fastembed_cache_path.strip()
        else None
    )
    return TextEmbedding(
        model_name=settings.embedding_model,
        cache_dir=cache_dir,
        threads=max(1, int(settings.embedding_threads)),
        local_files_only=settings.is_embedding_offline(),
        enable_cpu_mem_arena=False,
    )


def encode_texts(
    embedder: TextEmbedding,
    texts: Sequence[str],
    *,
    batch_size: int = 32,
) -> List[List[float]]:
    """Encode texts into L2-normalized float vectors."""
    if not texts:
        return []
    vectors: List[List[float]] = []
    for vec in embedder.embed(list(texts), batch_size=batch_size):
        arr = np.asarray(vec, dtype=np.float32)
        norm = float(np.linalg.norm(arr))
        if norm > 0.0:
            arr = arr / norm
        vectors.append(arr.tolist())
    return vectors
