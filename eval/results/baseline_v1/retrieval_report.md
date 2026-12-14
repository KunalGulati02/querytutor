# Phase 2 Retrieval-Only Evaluation Report

## 1. Retrieval Ablation Summary (All Items, 0 LLM Calls)

| Run | Covered N | Hit@k | Recall@k | MRR@k | Misses | Time (s) |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| Vector-only | 70 | 0.929 | 0.852 | 0.774 | 5 | 3.91 |
| BM25-only | 70 | 0.843 | 0.748 | 0.692 | 11 | 0.10 |
| Hybrid (No Boosts) | 70 | 0.900 | 0.812 | 0.735 | 7 | 1.79 |
| Hybrid + Boosts (App Default, chunk=450) | 70 | 0.914 | 0.833 | 0.710 | 6 | 2.12 |
| Hybrid + Reranker (BAAI/bge-reranker-base) | 70 | 0.914 | 0.852 | 0.801 | 6 | 482.45 |
| Hybrid + Boosts (chunk=250, 511 chunks) | 70 | 0.929 | 0.836 | 0.770 | 5 | 2.84 |
| Hybrid + Boosts (chunk=700, 221 chunks) | 70 | 0.886 | 0.821 | 0.720 | 8 | 3.30 |
| Deliberate Break: 50% Index Removed (149 chunks) | 70 | 0.729 | 0.595 | 0.573 | 19 | 3.34 |

## 2. App Default Hybrid Retrieval by Split (dev / fresh / heldout) & Category

### Split: `dev` (N=14, Hit@k=1.000, Recall@k=0.869, MRR@k=0.681)

| Category | Covered N | Hit@k | Recall@k | MRR@k |
| :--- | :---: | :---: | :---: | :---: |
| `beginner_how_to` | 8 | 1.000 | 0.896 | 0.713 |
| `comparison` | 2 | 1.000 | 1.000 | 0.625 |
| `definition` | 3 | 1.000 | 0.667 | 0.528 |
| `detailed_behavior` | 1 | 1.000 | 1.000 | 1.000 |

### Split: `fresh` (N=46, Hit@k=0.913, Recall@k=0.841, MRR@k=0.750)

| Category | Covered N | Hit@k | Recall@k | MRR@k |
| :--- | :---: | :---: | :---: | :---: |
| `beginner_how_to` | 12 | 0.833 | 0.736 | 0.572 |
| `comparison` | 9 | 0.889 | 0.796 | 0.685 |
| `definition` | 11 | 1.000 | 0.879 | 0.768 |
| `detailed_behavior` | 14 | 0.929 | 0.929 | 0.929 |

### Split: `heldout` (N=10, Hit@k=0.800, Recall@k=0.750, MRR@k=0.570)

| Category | Covered N | Hit@k | Recall@k | MRR@k |
| :--- | :---: | :---: | :---: | :---: |
| `beginner_how_to` | 9 | 0.778 | 0.722 | 0.522 |
| `definition` | 1 | 1.000 | 1.000 | 1.000 |

### App Default Retrieval Misses (Hit@k = 0)

- `bht-17` (`fresh` / `beginner_how_to`): missed ['CREATE TABLE — 5. ROWIDs and the INTEGER PRIMARY KEY']
- `cmp-04` (`fresh` / `comparison`): missed ['Built-in Aggregate Functions — 3. Descriptions of built-in aggregate functions']
- `det-01` (`fresh` / `detailed_behavior`): missed ['SELECT — 2. Simple Select Processing > 2.3. WHERE clause filtering.']
- `typ-03` (`fresh` / `beginner_how_to`): missed ['SELECT — 2. Simple Select Processing > 2.6. Removal of duplicate rows (DISTINCT processing)', 'SELECT — 3. Compound Select Statements']
- `hold-02` (`heldout` / `beginner_how_to`): missed ['CREATE TABLE — 3. Column Definitions > 3.8. NOT NULL constraints']
- `hold-04` (`heldout` / `beginner_how_to`): missed ['CREATE TABLE — 3. Column Definitions > 3.7. CHECK constraints']

## 3. LLM Stage Call Budget & Rate-Limit Plan

- Total benchmark questions: `92`
- QA calls: `0` uncached (`92` cached)
- Judge calls: `0` uncached (`67` cached; covered=false items checked deterministically without judge: `25`) — Separate judge model 'gemini-3.1-flash-lite' vs generator 'gemini-3.5-flash-lite'
- Total LLM requests required: `0`
- Pacing: `14` RPM (below free-tier `15` RPM cap; daily cap ~200-1500 RPD depending on model (Google AI Studio free tier))
- Estimated duration: `~0.0 minutes`
