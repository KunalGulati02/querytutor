FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    HF_HOME=/app/.cache/huggingface \
    SENTENCE_TRANSFORMERS_HOME=/app/.cache/huggingface

WORKDIR /app

# Install CPU-only PyTorch first to avoid multi-GB CUDA wheels, then backend dependencies
COPY requirements.txt ./
RUN pip install --no-cache-dir torch --index-url https://download.pytorch.org/whl/cpu \
    && pip install --no-cache-dir -r requirements.txt

# Copy backend application, documentation metadata, practice SQL schemas, and pinned docs
COPY backend ./backend
COPY SOURCES.md ./SOURCES.md
COPY frontend/src/practice/datasets ./frontend/src/practice/datasets
COPY data/raw_docs ./data/raw_docs

# Pre-download the embedding model and build the SQLite docs index at image build time
RUN python -c "from sentence_transformers import SentenceTransformer; SentenceTransformer('BAAI/bge-small-en-v1.5')" \
    && python -m backend.ingestion.indexer \
    && python -c "from backend.config import get_settings; from backend.curriculum.lesson_service import compute_corpus_fingerprint; fp = compute_corpus_fingerprint(get_settings()); assert fp == '33ec33bec4549fcd', f'Corpus fingerprint mismatch: {fp}'; print('Verified corpus fingerprint:', fp)"

# Lock HuggingFace/Transformers to offline mode at runtime and enforce safe production defaults
ENV TRANSFORMERS_OFFLINE=1 \
    HF_HUB_OFFLINE=1 \
    DEBUG_TRACE=false \
    ENABLE_API_DOCS=false

# Run as non-root user with a single uvicorn worker to keep RAM bounded
RUN useradd --create-home --shell /bin/bash appuser \
    && chown -R appuser:appuser /app

USER appuser

EXPOSE 8000

CMD ["sh", "-c", "uvicorn backend.main:app --host 0.0.0.0 --port ${PORT:-8000} --workers 1 --no-server-header"]
