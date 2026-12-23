# QueryTutor

QueryTutor is a documentation-grounded SQLite learning application with a retrieval-augmented Q&A workspace, structured curriculum lessons, an in-browser SQLite practice sandbox, progress tracking, and optional Google sign-in with Postgres persistence.

In production, the frontend is served via Vercel with `/api/*` proxied to `https://querytutor.onrender.com/*`.

## Core Capabilities

- **Ask Docs**: Answers SQLite questions strictly from indexed `sqlite.org` documentation with clickable inline citations (`[1]`, `[2]`), a slide-over Source Drawer highlighting cited passages, multi-turn conversation history (last 4 turns), and runnable SQL examples on practice datasets when appropriate.
- **SQL PDF Worksheet Attachments**: Optional browser-extracted, page-tagged PDF attachments in Ask Docs. Signed-in users have attachments persisted per conversation with standalone detach; guest users run in session-only mode.
- **Learn Curriculum**: 10 structured SQLite topics backed by pre-seeded lessons and official documentation citations.
- **Practice Arena**: 25 interactive SQLite exercises across 3 visible practice datasets (`school`, `shop`, `film`) executed and graded directly in the browser.
- **Progress Tracking**: Tracks completed lessons, solved exercises, and attempt logs. Works in Guest mode via browser `localStorage` and syncs/merges to Postgres when signed in.
- **Authentication**: Optional Google OAuth2 (Authorization Code + PKCE) with Guest mode always available.

## Key Engineering Highlights

- **Hybrid Retrieval**: Combines Chroma vector search (`fastembed` ONNX Runtime embeddings, no PyTorch runtime dependency) with BM25 lexical search and reciprocal rank fusion, plus targeted boosts for definition queries and DML/read intent disambiguation.
- **Single-Call Query Rewriting & Intent Routing**: Classifies `sql_question`, `small_talk`, and `unclear` intents, resolves multi-turn references into standalone queries, and generates search variants in one structured call with disk-backed caching.
- **Citation Verification & Pruning**: Post-processes generated answers to strip unsupported citations/sentences, deduplicate and sort adjacent citation runs, and reject ungrounded answers (while preserving worksheet/dialect explanations when an attachment is active).
- **Prompt & Attachment Isolation**: Delimits `<context>`, `<schemas>`, `<user_attachment>`, and `<user_question>` blocks, switches to a dedicated attachment prompt when a worksheet is active, and suppresses mismatched practice-dataset runnable examples on attachment turns.
- **Session Auth & Hydration Resilience**: Stores opaque SHA-256-hashed session tokens in Postgres with `HttpOnly` cookies and CSRF origin checks; frontend `/auth/me` hydration uses bounded retries on transient errors and a `qt-had-session` hint to avoid flashing the landing screen on refresh.
- **Client-Side PDF Extraction**: Lazy-loads `pdfjs-dist` in the browser to extract page-tagged text without storing raw PDF binaries on the server.
- **In-Browser SQLite Grading**: Runs learner queries inside a dedicated `sql.js` Web Worker (`sqlite` WASM) with read-only SQL validation and a 3-second execution timeout that terminates runaway queries and recycles the worker.

## Evaluation Snapshot

Metrics below are from the latest 112-question end-to-end evaluation ([EVAL_REPORT.md](eval/results/EVAL_REPORT.md)) and retrieval ablation ([retrieval_report.md](eval/results/retrieval_report.md)) against the 28-page indexed `sqlite.org` HTML corpus (`data/raw_docs/`):

| Metric | Value | Notes |
| :--- | :---: | :--- |
| Completed Benchmark Items | `112 / 112` | `86` answerable + `26` out-of-bounds (`not_covered`) |
| False-Refusal Rate | `0.012` (`1/86`) | Down from `0.057` (`4/70`) baseline |
| Over-Answer Rate (`not_covered`) | `0.077` (`2/26`) | Original count (`0` API/parse errors) |
| Key-Facts Coverage | `0.820` | Up from `0.802` baseline |
| Faithfulness Rate | `0.943` (`82/87`) | Automated judge indicator (`23/25` / `92.0%` reference agreement) |
| Retrieval `Hit@k` / `Recall@k` / `MRR@k` | `0.988` / `0.888` / `0.833` | Hybrid + Boosts with Query Rewrite (`1` miss out of `86`) |

## Architecture Overview

| Layer | Components | Responsibilities |
| :--- | :--- | :--- |
| **Frontend** | React 18, TypeScript, Vite, Tailwind CSS, CodeMirror 6, `sql.js` Web Worker, `pdfjs-dist` | Landing/Auth flow, Ask Docs chat & Source Drawer, PDF text extraction, Learn & Progress views, Practice SQL sandbox & grader |
| **Backend API** | FastAPI, Uvicorn, Pydantic v2, `httpx`, `psycopg` / `psycopg_pool` | `/ask`, `/curriculum`, `/lessons/{topic_id}`, `/sources`, `/health`, OAuth2 + session cookies, progress merge, conversations & attachments |
| **Retrieval & QA** | ChromaDB, `fastembed`, `rank-bm25`, BeautifulSoup4 | Document chunking, hybrid retrieval, query rewriting, structured QA generation, citation support pruning, trace logging |
| **Storage** | Chroma (`data/chroma`), BM25 pickle (`data/bm25_index.pkl`), Postgres, `localStorage` | Vector & lexical indexes, pre-seeded lessons, user accounts/sessions/progress/conversations/attachments, guest progress |
| **Offline Tooling** | `backend/ingestion/`, `eval/`, `scripts/` | Documentation ingestion/indexing, 112-question evaluation harness, emoji & UI design-token lints |

## Tech Stack

- **Backend** ([requirements.txt](requirements.txt), [pyproject.toml](pyproject.toml)): Python 3.12, FastAPI, Uvicorn, Pydantic & `pydantic-settings`, `python-dotenv`, `httpx`, BeautifulSoup4, ChromaDB, `fastembed`, `rank-bm25`, `psycopg[binary]` & `psycopg-pool`, `pytest`.
- **Frontend** ([frontend/package.json](frontend/package.json)): React 18, TypeScript, Vite, Tailwind CSS, CodeMirror 6, `sql.js`, `pdfjs-dist`, `lucide-react`, `@hugeicons/react`, `motion`, `gsap`, Vitest.

## Local Setup & Environment Variables

### 1. Environment Variables

Copy `.env.example` to `.env` (and `frontend/.env.example` to `frontend/.env` if overriding the API base). Never commit `.env`.

- **LLM & Runtime**: `LLM_PROVIDER`, `LLM_API_KEY`, `LLM_MODEL`, `LLM_THINKING_LEVEL`, `LLM_THINKING_BUDGET`, `LLM_TIMEOUT_SECONDS`
- **Server & Security**: `CORS_ORIGINS`, `BACKEND_HOST`, `BACKEND_PORT`, `DEBUG_TRACE`, `ENABLE_API_DOCS`, `MAX_REQUEST_BODY_BYTES`
- **Rate Limiting & Caching**: `RATE_LIMIT_ENABLED`, `RATE_LIMIT_PER_MINUTE`, `RATE_LIMIT_PER_DAY`, `TRUST_PROXY_HEADERS`, `ASK_CACHE_ENABLED`, `ASK_CACHE_MAX_SIZE`, `ASK_CACHE_TTL_SECONDS`
- **Retrieval & Paths**: `EMBEDDING_MODEL`, `FASTEMBED_CACHE_PATH`, `FASTEMBED_OFFLINE`, `EMBEDDING_THREADS`, `CHUNK_TARGET_TOKENS`, `CHUNK_OVERLAP_SENTENCES`, `RETRIEVAL_TOP_K`, `RERANKER_ENABLED`, `RERANKER_MODEL`, `QUERY_REWRITE_ENABLED`, `DIVERSITY_ENABLED`, `CHROMA_PERSIST_DIR`, `BM25_INDEX_PATH`, `QUERY_REWRITE_CACHE_PATH`, `LESSONS_CACHE_PATH`, `LESSONS_SEED_PATH`, `RAW_DOCS_DIR`
- **Optional Tracing**: `LANGFUSE_ENABLED`, `LANGFUSE_PUBLIC_KEY`, `LANGFUSE_SECRET_KEY`, `LANGFUSE_HOST`
- **Optional Auth & Postgres**: `DATABASE_URL`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `AUTH_SESSION_SECRET`, `APP_PUBLIC_ORIGIN`, `AUTH_SESSION_TTL_DAYS`
- **Frontend**: `VITE_API_BASE` (leave unset locally to use the Vite `/api` proxy)

### 2. Run Locally

```bash
# Backend dependencies & index build (uses pinned data/raw_docs/)
pip install -r requirements.txt
python -m backend.ingestion.indexer

# Start FastAPI backend (port 8000)
python -m uvicorn backend.main:app --host 127.0.0.1 --port 8000

# Frontend dependencies & Vite dev server (port 5173)
npm --prefix frontend install
npm --prefix frontend run dev
```

## Verification Commands

```bash
# Offline backend test suite (skips live_llm tests)
python -m pytest -m "not live_llm"

# Frontend unit & component tests
npm --prefix frontend test

# Frontend type check & production build
./frontend/node_modules/.bin/tsc -p frontend/tsconfig.json --noEmit
npm --prefix frontend run build

# Repository lints
python scripts/check_emojis.py
python scripts/check_ui_tokens.py
```

## Known Limitations & Planned Follow-Ups

- **Corpus Scope**: Only 28 core `sqlite.org` HTML pages are currently indexed. Pages such as `wal.html` (Write-Ahead Logging) and `pragma.html` are not yet indexed, so queries on those topics return `Not covered`.
- **PDF Extraction**: Attachment extraction relies on text layers via `pdfjs-dist`; scanned or image-only PDFs without embedded text require OCR before upload.
- **Worksheet-to-Sandbox**: Attached PDF schemas and queries are answered in Ask Docs and are not yet auto-loaded into the Practice Arena sandbox with one click.
