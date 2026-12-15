# Retrieval Evaluation Report

## 1. Retrieval Ablation Summary

| Run | Covered N | Hit@k | Recall@k | MRR@k | Misses | Time (s) |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| A+B: Hybrid + Boosts (Rewrite=off, Div=off) | 86 | 0.942 | 0.847 | 0.764 | 5 | 45.35 |
| A+B+D: Hybrid + Boosts (Rewrite=off, Div=on) | 86 | 0.930 | 0.831 | 0.753 | 6 | 38.16 |
| A+B+C: Hybrid + Boosts (Rewrite=on, Div=off) | 86 | 0.977 | 0.909 | 0.800 | 2 | 46.87 |
| A+B+C+D: Hybrid + Boosts (Rewrite=on, Div=on) | 86 | 0.988 | 0.907 | 0.808 | 1 | 50.10 |
| Vector-only | 86 | 0.953 | 0.868 | 0.769 | 4 | 22.28 |
| BM25-only | 86 | 0.860 | 0.783 | 0.704 | 12 | 0.85 |
| Hybrid (No Boosts) | 86 | 0.895 | 0.816 | 0.776 | 9 | 28.50 |

## 2. Split Breakdown Across Matrix Runs (`dev` / `fresh` / `heldout (seen)` / `heldout2` / `concept_v1`)

| Run | Split | Covered N | Hit@k | Recall@k | MRR@k |
| :--- | :--- | :---: | :---: | :---: | :---: |
| A+B: Hybrid + Boosts (Rewrite=off, Div=off) | `dev` | 14 | 1.000 | 0.845 | 0.677 |
| A+B: Hybrid + Boosts (Rewrite=off, Div=off) | `fresh` | 46 | 0.935 | 0.855 | 0.799 |
| A+B: Hybrid + Boosts (Rewrite=off, Div=off) | `heldout (seen)` | 10 | 0.800 | 0.700 | 0.633 |
| A+B: Hybrid + Boosts (Rewrite=off, Div=off) | `heldout2` | 10 | 1.000 | 0.950 | 0.767 |
| A+B: Hybrid + Boosts (Rewrite=off, Div=off) | `concept_v1` | 6 | 1.000 | 0.861 | 0.917 |
| A+B+D: Hybrid + Boosts (Rewrite=off, Div=on) | `dev` | 14 | 1.000 | 0.810 | 0.690 |
| A+B+D: Hybrid + Boosts (Rewrite=off, Div=on) | `fresh` | 46 | 0.913 | 0.837 | 0.784 |
| A+B+D: Hybrid + Boosts (Rewrite=off, Div=on) | `heldout (seen)` | 10 | 0.800 | 0.700 | 0.603 |
| A+B+D: Hybrid + Boosts (Rewrite=off, Div=on) | `heldout2` | 10 | 1.000 | 0.950 | 0.750 |
| A+B+D: Hybrid + Boosts (Rewrite=off, Div=on) | `concept_v1` | 6 | 1.000 | 0.861 | 0.917 |
| A+B+C: Hybrid + Boosts (Rewrite=on, Div=off) | `dev` | 14 | 1.000 | 0.845 | 0.804 |
| A+B+C: Hybrid + Boosts (Rewrite=on, Div=off) | `fresh` | 46 | 1.000 | 0.942 | 0.820 |
| A+B+C: Hybrid + Boosts (Rewrite=on, Div=off) | `heldout (seen)` | 10 | 0.800 | 0.750 | 0.675 |
| A+B+C: Hybrid + Boosts (Rewrite=on, Div=off) | `heldout2` | 10 | 1.000 | 0.950 | 0.758 |
| A+B+C: Hybrid + Boosts (Rewrite=on, Div=off) | `concept_v1` | 6 | 1.000 | 1.000 | 0.917 |
| A+B+C+D: Hybrid + Boosts (Rewrite=on, Div=on) | `dev` | 14 | 1.000 | 0.810 | 0.810 |
| A+B+C+D: Hybrid + Boosts (Rewrite=on, Div=on) | `fresh` | 46 | 1.000 | 0.946 | 0.826 |
| A+B+C+D: Hybrid + Boosts (Rewrite=on, Div=on) | `heldout (seen)` | 10 | 0.900 | 0.800 | 0.717 |
| A+B+C+D: Hybrid + Boosts (Rewrite=on, Div=on) | `heldout2` | 10 | 1.000 | 0.950 | 0.750 |
| A+B+C+D: Hybrid + Boosts (Rewrite=on, Div=on) | `concept_v1` | 6 | 1.000 | 0.944 | 0.917 |
| Vector-only | `dev` | 14 | 1.000 | 0.833 | 0.735 |
| Vector-only | `fresh` | 46 | 0.957 | 0.906 | 0.803 |
| Vector-only | `heldout (seen)` | 10 | 0.900 | 0.800 | 0.717 |
| Vector-only | `heldout2` | 10 | 0.900 | 0.850 | 0.628 |
| Vector-only | `concept_v1` | 6 | 1.000 | 0.806 | 0.917 |
| BM25-only | `dev` | 14 | 0.929 | 0.738 | 0.702 |
| BM25-only | `fresh` | 46 | 0.870 | 0.812 | 0.758 |
| BM25-only | `heldout (seen)` | 10 | 0.700 | 0.600 | 0.428 |
| BM25-only | `heldout2` | 10 | 0.800 | 0.800 | 0.608 |
| BM25-only | `concept_v1` | 6 | 1.000 | 0.944 | 0.917 |
| Hybrid (No Boosts) | `dev` | 14 | 0.929 | 0.798 | 0.702 |
| Hybrid (No Boosts) | `fresh` | 46 | 0.935 | 0.866 | 0.841 |
| Hybrid (No Boosts) | `heldout (seen)` | 10 | 0.800 | 0.700 | 0.620 |
| Hybrid (No Boosts) | `heldout2` | 10 | 0.700 | 0.650 | 0.650 |
| Hybrid (No Boosts) | `concept_v1` | 6 | 1.000 | 0.944 | 0.917 |

### Query Reformulation Overhead (`QUERY_REWRITE_ENABLED`)

- Extra provider calls per question: `1.00` (`0` live / `112` total questions; cached between C and C+D runs)
- Mean extra latency per rewritten query (live calls): `3.122s`

## 3. Overall by Category Across Matrix Runs

| Run | Category | Covered N | Hit@k | Recall@k | MRR@k |
| :--- | :--- | :---: | :---: | :---: | :---: |
| A+B: Hybrid + Boosts (Rewrite=off, Div=off) | `beginner_how_to` | 33 | 0.848 | 0.742 | 0.653 |
| A+B: Hybrid + Boosts (Rewrite=off, Div=off) | `comparison` | 14 | 1.000 | 0.929 | 0.776 |
| A+B: Hybrid + Boosts (Rewrite=off, Div=off) | `definition` | 17 | 1.000 | 0.814 | 0.755 |
| A+B: Hybrid + Boosts (Rewrite=off, Div=off) | `detailed_behavior` | 22 | 1.000 | 0.977 | 0.932 |
| A+B+D: Hybrid + Boosts (Rewrite=off, Div=on) | `beginner_how_to` | 33 | 0.848 | 0.742 | 0.637 |
| A+B+D: Hybrid + Boosts (Rewrite=off, Div=on) | `comparison` | 14 | 0.929 | 0.798 | 0.750 |
| A+B+D: Hybrid + Boosts (Rewrite=off, Div=on) | `definition` | 17 | 1.000 | 0.814 | 0.750 |
| A+B+D: Hybrid + Boosts (Rewrite=off, Div=on) | `detailed_behavior` | 22 | 1.000 | 1.000 | 0.932 |
| A+B+C: Hybrid + Boosts (Rewrite=on, Div=off) | `beginner_how_to` | 33 | 0.939 | 0.864 | 0.778 |
| A+B+C: Hybrid + Boosts (Rewrite=on, Div=off) | `comparison` | 14 | 1.000 | 0.893 | 0.764 |
| A+B+C: Hybrid + Boosts (Rewrite=on, Div=off) | `definition` | 17 | 1.000 | 0.892 | 0.799 |
| A+B+C: Hybrid + Boosts (Rewrite=on, Div=off) | `detailed_behavior` | 22 | 1.000 | 1.000 | 0.856 |
| A+B+C+D: Hybrid + Boosts (Rewrite=on, Div=on) | `beginner_how_to` | 33 | 0.970 | 0.879 | 0.788 |
| A+B+C+D: Hybrid + Boosts (Rewrite=on, Div=on) | `comparison` | 14 | 1.000 | 0.905 | 0.792 |
| A+B+C+D: Hybrid + Boosts (Rewrite=on, Div=on) | `definition` | 17 | 1.000 | 0.843 | 0.814 |
| A+B+C+D: Hybrid + Boosts (Rewrite=on, Div=on) | `detailed_behavior` | 22 | 1.000 | 1.000 | 0.845 |

## 4. Chosen Configuration Split & Category Breakdown

Selected configuration: **`A+B+C: Hybrid + Boosts (Rewrite=on, Div=off)`**

### Split: `dev` (N=14, Hit@k=1.000, Recall@k=0.845, MRR@k=0.804)

| Category | Covered N | Hit@k | Recall@k | MRR@k |
| :--- | :---: | :---: | :---: | :---: |
| `beginner_how_to` | 8 | 1.000 | 0.854 | 0.844 |
| `comparison` | 2 | 1.000 | 0.750 | 0.583 |
| `definition` | 3 | 1.000 | 0.833 | 0.778 |
| `detailed_behavior` | 1 | 1.000 | 1.000 | 1.000 |

### Split: `fresh` (N=46, Hit@k=1.000, Recall@k=0.942, MRR@k=0.820)

| Category | Covered N | Hit@k | Recall@k | MRR@k |
| :--- | :---: | :---: | :---: | :---: |
| `beginner_how_to` | 12 | 1.000 | 0.972 | 0.819 |
| `comparison` | 9 | 1.000 | 0.889 | 0.726 |
| `definition` | 11 | 1.000 | 0.879 | 0.818 |
| `detailed_behavior` | 14 | 1.000 | 1.000 | 0.881 |

### Split: `heldout (seen)` (N=10, Hit@k=0.800, Recall@k=0.750, MRR@k=0.675)

| Category | Covered N | Hit@k | Recall@k | MRR@k |
| :--- | :---: | :---: | :---: | :---: |
| `beginner_how_to` | 9 | 0.778 | 0.722 | 0.722 |
| `definition` | 1 | 1.000 | 1.000 | 0.250 |

### Split: `heldout2` (N=10, Hit@k=1.000, Recall@k=0.950, MRR@k=0.758)

| Category | Covered N | Hit@k | Recall@k | MRR@k |
| :--- | :---: | :---: | :---: | :---: |
| `beginner_how_to` | 4 | 1.000 | 0.875 | 0.646 |
| `comparison` | 2 | 1.000 | 1.000 | 1.000 |
| `detailed_behavior` | 4 | 1.000 | 1.000 | 0.750 |

### Split: `concept_v1` (N=6, Hit@k=1.000, Recall@k=1.000, MRR@k=0.917)

| Category | Covered N | Hit@k | Recall@k | MRR@k |
| :--- | :---: | :---: | :---: | :---: |
| `comparison` | 1 | 1.000 | 1.000 | 1.000 |
| `definition` | 2 | 1.000 | 1.000 | 1.000 |
| `detailed_behavior` | 3 | 1.000 | 1.000 | 0.833 |

### Overall by Category (Chosen Configuration)

| Category | Covered N | Hit@k | Recall@k | MRR@k |
| :--- | :---: | :---: | :---: | :---: |
| `beginner_how_to` | 33 | 0.939 | 0.864 | 0.778 |
| `comparison` | 14 | 1.000 | 0.893 | 0.764 |
| `definition` | 17 | 1.000 | 0.892 | 0.799 |
| `detailed_behavior` | 22 | 1.000 | 1.000 | 0.856 |

### Chosen Configuration Retrieval Misses (Hit@k = 0)

- `hold-04` (`heldout (seen)` / `beginner_how_to`): missed ['CREATE TABLE — 3. Column Definitions > 3.7. CHECK constraints']
- `hold-09` (`heldout (seen)` / `beginner_how_to`): missed ['SQL Language Expressions — 2. Operators, and Parse-Affecting Attributes', 'Built-In Scalar SQL Functions — 2. List Of Core Functions']

## 5. LLM Stage Call Budget & Rate-Limit Plan

- Total benchmark questions: `112`
- QA calls: `36` uncached (`76` cached)
- Judge calls: `16` uncached (`68` cached; covered=false items checked deterministically without judge: `28`) — Separate judge model 'gemini-3.1-flash-lite' vs generator 'gemini-3.5-flash-lite'
- Total LLM requests required: `52`
- Pacing: `10` RPM (below free-tier `15` RPM cap; daily cap ~200-1500 RPD depending on model (Google AI Studio free tier))
- Estimated duration: `~5.2 minutes`
