# QueryTutor

QueryTutor answers SQL questions about SQLite using the official documentation, shows the source for every answer, and is evaluated against a 92-question benchmark.

## What It Does

- **Grounded Q&A with citations**: Answers questions strictly from indexed SQLite documentation excerpts and attaches numbered citations (`[1]`, `[2]`) that open a side source drawer showing the full excerpt and source link.
- **Explicit refusal**: Declines questions outside the indexed SQLite documentation with a fixed not-covered message instead of guessing.
- **Curriculum lessons**: Serves cached, step-by-step SQLite lessons mapped directly to documentation sections, with citations opening the same source drawer and a simpler re-ordered view option.

## Tech Stack

- **Frontend**: React, Vite, TypeScript, Tailwind CSS
- **Backend**: FastAPI, Uvicorn, Pydantic
- **Retrieval & Indexing**: Chroma, BM25 (`rank-bm25`), `sentence-transformers` (`BAAI/bge-small-en-v1.5`), hybrid retrieval using reciprocal rank fusion with heading and page-type boosts plus optional query rewriting

## How to Run It Locally

1. Install backend and frontend dependencies:

```bash
pip install -r requirements.txt
npm --prefix frontend install
```

2. Download and index the official SQLite documentation:

```bash
python -m backend.ingestion.download_docs
python -m backend.ingestion.indexer
```

3. Create `.env` from `.env.example` and set `LLM_PROVIDER`, `LLM_API_KEY`, and `LLM_MODEL` (for example `gemini`, `openai`, or `anthropic`).

4. Start the backend and frontend servers in separate terminals:

```bash
python -m backend.main
```

```bash
npm --prefix frontend run dev
```

The backend runs on `http://127.0.0.1:8000` and the frontend dev server runs on `http://localhost:5173`.

## Evaluation

Results come from [eval/results/EVAL_REPORT.md](eval/results/EVAL_REPORT.md), [eval/results/retrieval_report.md](eval/results/retrieval_report.md), and the 92-question baseline snapshot in [eval/results/baseline_v1/](eval/results/baseline_v1/).

### Retrieval Configurations

| Configuration | Covered N | Hit@k | MRR@k | Source |
| :--- | :---: | :---: | :---: | :--- |
| BM25-only | 80 | 0.850 | 0.700 | [retrieval_report.md](eval/results/retrieval_report.md) |
| Hybrid (No Boosts) | 80 | 0.887 | 0.755 | [retrieval_report.md](eval/results/retrieval_report.md) |
| Vector-only | 80 | 0.950 | 0.779 | [retrieval_report.md](eval/results/retrieval_report.md) |
| Hybrid + Boosts (App Default without Rewrite) | 80 | 0.925 | 0.753 | [retrieval_report.md](eval/results/retrieval_report.md) |
| Hybrid + Boosts + Query Rewrite (Selected App Default) | 80 | 0.975 | 0.808 | [retrieval_report.md](eval/results/retrieval_report.md) |
| Hybrid + Boosts + Query Rewrite + Diversity (MMR) | 80 | 0.988 | 0.811 | [retrieval_report.md](eval/results/retrieval_report.md) |
| Baseline Hybrid + Reranker (`BAAI/bge-reranker-base`) | 70 | 0.914 | 0.801 | [baseline_v1/retrieval_report.md](eval/results/baseline_v1/retrieval_report.md) |

### End-to-End Q&A Metrics

| Metric | Baseline (92 questions) | Current Run (102 questions) | Notes |
| :--- | :---: | :---: | :--- |
| False-refusal rate | `0.057` (`4/70`) | `0.013` (`1/80`) | Answerable questions refused |
| Over-answer rate (`not_covered`) | `0.045` (`1/22`) | `0.045` (`1/22`) | Preserves original count (`nm-05`) |
| `correct_by_correction` (`nm-05`) | `1` (`nm-05`) | `1` (`nm-05`) | Stated SQLite lacks `TRUNCATE TABLE`, pointed to `DELETE` |
| Key-facts coverage | `0.802` | `0.806` | Mean fraction of reference key facts present |
| Judge faithfulness (rough indicator) | `0.985` (`66/67`) | `0.975` (`78/80`) | `covered=true` answers checked by automated judge |

### Limitations

- **Small benchmark**: The initial benchmark has 92 questions (70 answerable, 22 not covered), later expanded to 102 questions with a 10-question `heldout2` split.
- **Split structure**: Results are divided across `dev`, `fresh`, and `heldout` splits (`heldout2` added after baseline).
- **Heading-level scoring on three items**: Three aggregate-function questions (`cmp-04`, `cmp-08`, `det-06`) were initially scored at heading level across five chunks before being tightened to their specific function sub-headings; other parent-level labels still match sub-chunks by prefix.
- **Automated faithfulness judge**: Faithfulness scores come from an automated judge (`gemini-3.1-flash-lite` at `temperature=0.0`) rather than full human annotation. Checked against 25 frozen reference labels in [eval/human_labels.json](eval/human_labels.json), the judge agreed on 22 of 25 answers (`88.0%`) in the main evaluation run (and 21 of 25 under the stricter prompt), so faithfulness scores should be read as a rough indicator.
