# Retrieval Evaluation Report

## 1. Retrieval Ablation Summary

| Run | Covered N | Hit@k | Recall@k | MRR@k | Misses | Time (s) |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| A+B: Hybrid + Boosts (Rewrite=off, Div=off) | 80 | 0.925 | 0.850 | 0.753 | 6 | 4.47 |
| A+B+D: Hybrid + Boosts (Rewrite=off, Div=on) | 80 | 0.912 | 0.823 | 0.751 | 7 | 3.06 |
| A+B+C: Hybrid + Boosts (Rewrite=on, Div=off) | 80 | 0.975 | 0.906 | 0.808 | 2 | 4.14 |
| A+B+C+D: Hybrid + Boosts (Rewrite=on, Div=on) | 80 | 0.988 | 0.912 | 0.811 | 1 | 5.48 |
| Vector-only | 80 | 0.950 | 0.873 | 0.779 | 4 | 2.27 |
| BM25-only | 80 | 0.850 | 0.758 | 0.700 | 12 | 0.12 |
| Hybrid (No Boosts) | 80 | 0.887 | 0.810 | 0.755 | 9 | 2.17 |

## 2. Split Breakdown Across Matrix Runs (`dev` / `fresh` / `heldout (seen)` / `heldout2`)

| Run | Split | Covered N | Hit@k | Recall@k | MRR@k |
| :--- | :--- | :---: | :---: | :---: | :---: |
| A+B: Hybrid + Boosts (Rewrite=off, Div=off) | `dev` | 14 | 1.000 | 0.869 | 0.729 |
| A+B: Hybrid + Boosts (Rewrite=off, Div=off) | `fresh` | 46 | 0.913 | 0.855 | 0.809 |
| A+B: Hybrid + Boosts (Rewrite=off, Div=off) | `heldout (seen)` | 10 | 0.800 | 0.700 | 0.550 |
| A+B: Hybrid + Boosts (Rewrite=off, Div=off) | `heldout2` | 10 | 1.000 | 0.950 | 0.733 |
| A+B+D: Hybrid + Boosts (Rewrite=off, Div=on) | `dev` | 14 | 1.000 | 0.845 | 0.744 |
| A+B+D: Hybrid + Boosts (Rewrite=off, Div=on) | `fresh` | 46 | 0.913 | 0.837 | 0.809 |
| A+B+D: Hybrid + Boosts (Rewrite=off, Div=on) | `heldout (seen)` | 10 | 0.700 | 0.600 | 0.503 |
| A+B+D: Hybrid + Boosts (Rewrite=off, Div=on) | `heldout2` | 10 | 1.000 | 0.950 | 0.742 |
| A+B+C: Hybrid + Boosts (Rewrite=on, Div=off) | `dev` | 14 | 1.000 | 0.869 | 0.854 |
| A+B+C: Hybrid + Boosts (Rewrite=on, Div=off) | `fresh` | 46 | 1.000 | 0.942 | 0.828 |
| A+B+C: Hybrid + Boosts (Rewrite=on, Div=off) | `heldout (seen)` | 10 | 0.800 | 0.750 | 0.600 |
| A+B+C: Hybrid + Boosts (Rewrite=on, Div=off) | `heldout2` | 10 | 1.000 | 0.950 | 0.858 |
| A+B+C+D: Hybrid + Boosts (Rewrite=on, Div=on) | `dev` | 14 | 1.000 | 0.833 | 0.857 |
| A+B+C+D: Hybrid + Boosts (Rewrite=on, Div=on) | `fresh` | 46 | 1.000 | 0.953 | 0.822 |
| A+B+C+D: Hybrid + Boosts (Rewrite=on, Div=on) | `heldout (seen)` | 10 | 0.900 | 0.800 | 0.633 |
| A+B+C+D: Hybrid + Boosts (Rewrite=on, Div=on) | `heldout2` | 10 | 1.000 | 0.950 | 0.875 |
| Vector-only | `dev` | 14 | 1.000 | 0.869 | 0.744 |
| Vector-only | `fresh` | 46 | 0.957 | 0.895 | 0.843 |
| Vector-only | `heldout (seen)` | 10 | 0.900 | 0.800 | 0.717 |
| Vector-only | `heldout2` | 10 | 0.900 | 0.850 | 0.595 |
| BM25-only | `dev` | 14 | 0.929 | 0.738 | 0.738 |
| BM25-only | `fresh` | 46 | 0.891 | 0.812 | 0.767 |
| BM25-only | `heldout (seen)` | 10 | 0.600 | 0.500 | 0.420 |
| BM25-only | `heldout2` | 10 | 0.800 | 0.800 | 0.617 |
| Hybrid (No Boosts) | `dev` | 14 | 0.929 | 0.821 | 0.714 |
| Hybrid (No Boosts) | `fresh` | 46 | 0.913 | 0.844 | 0.832 |
| Hybrid (No Boosts) | `heldout (seen)` | 10 | 0.800 | 0.700 | 0.550 |
| Hybrid (No Boosts) | `heldout2` | 10 | 0.800 | 0.750 | 0.667 |

### Query Reformulation Overhead (`QUERY_REWRITE_ENABLED`)

- Extra provider calls per question: `1.00` (`0` live / `102` total questions; cached between C and C+D runs)
- Mean extra latency per rewritten query (live calls): `3.207s`

## 3. Overall by Category Across Matrix Runs

| Run | Category | Covered N | Hit@k | Recall@k | MRR@k |
| :--- | :--- | :---: | :---: | :---: | :---: |
| A+B: Hybrid + Boosts (Rewrite=off, Div=off) | `beginner_how_to` | 33 | 0.848 | 0.753 | 0.602 |
| A+B: Hybrid + Boosts (Rewrite=off, Div=off) | `comparison` | 13 | 1.000 | 0.962 | 0.853 |
| A+B: Hybrid + Boosts (Rewrite=off, Div=off) | `definition` | 15 | 1.000 | 0.844 | 0.786 |
| A+B: Hybrid + Boosts (Rewrite=off, Div=off) | `detailed_behavior` | 19 | 0.947 | 0.947 | 0.921 |
| A+B+D: Hybrid + Boosts (Rewrite=off, Div=on) | `beginner_how_to` | 33 | 0.818 | 0.712 | 0.592 |
| A+B+D: Hybrid + Boosts (Rewrite=off, Div=on) | `comparison` | 13 | 1.000 | 0.897 | 0.862 |
| A+B+D: Hybrid + Boosts (Rewrite=off, Div=on) | `definition` | 15 | 1.000 | 0.844 | 0.802 |
| A+B+D: Hybrid + Boosts (Rewrite=off, Div=on) | `detailed_behavior` | 19 | 0.947 | 0.947 | 0.912 |
| A+B+C: Hybrid + Boosts (Rewrite=on, Div=off) | `beginner_how_to` | 33 | 0.939 | 0.874 | 0.755 |
| A+B+C: Hybrid + Boosts (Rewrite=on, Div=off) | `comparison` | 13 | 1.000 | 0.885 | 0.804 |
| A+B+C: Hybrid + Boosts (Rewrite=on, Div=off) | `definition` | 15 | 1.000 | 0.878 | 0.806 |
| A+B+C: Hybrid + Boosts (Rewrite=on, Div=off) | `detailed_behavior` | 19 | 1.000 | 1.000 | 0.904 |
| A+B+C+D: Hybrid + Boosts (Rewrite=on, Div=on) | `beginner_how_to` | 33 | 0.970 | 0.889 | 0.763 |
| A+B+C+D: Hybrid + Boosts (Rewrite=on, Div=on) | `comparison` | 13 | 1.000 | 0.923 | 0.827 |
| A+B+C+D: Hybrid + Boosts (Rewrite=on, Div=on) | `definition` | 15 | 1.000 | 0.844 | 0.800 |
| A+B+C+D: Hybrid + Boosts (Rewrite=on, Div=on) | `detailed_behavior` | 19 | 1.000 | 1.000 | 0.895 |

## 4. Chosen Configuration Split & Category Breakdown

Selected configuration: **`A+B+C: Hybrid + Boosts (Rewrite=on, Div=off)`**

### Split: `dev` (N=14, Hit@k=1.000, Recall@k=0.869, MRR@k=0.854)

| Category | Covered N | Hit@k | Recall@k | MRR@k |
| :--- | :---: | :---: | :---: | :---: |
| `beginner_how_to` | 8 | 1.000 | 0.896 | 0.844 |
| `comparison` | 2 | 1.000 | 0.750 | 0.600 |
| `definition` | 3 | 1.000 | 0.833 | 1.000 |
| `detailed_behavior` | 1 | 1.000 | 1.000 | 1.000 |

### Split: `fresh` (N=46, Hit@k=1.000, Recall@k=0.942, MRR@k=0.828)

| Category | Covered N | Hit@k | Recall@k | MRR@k |
| :--- | :---: | :---: | :---: | :---: |
| `beginner_how_to` | 12 | 1.000 | 0.972 | 0.819 |
| `comparison` | 9 | 1.000 | 0.889 | 0.806 |
| `definition` | 11 | 1.000 | 0.879 | 0.803 |
| `detailed_behavior` | 14 | 1.000 | 1.000 | 0.869 |

### Split: `heldout (seen)` (N=10, Hit@k=0.800, Recall@k=0.750, MRR@k=0.600)

| Category | Covered N | Hit@k | Recall@k | MRR@k |
| :--- | :---: | :---: | :---: | :---: |
| `beginner_how_to` | 9 | 0.778 | 0.722 | 0.639 |
| `definition` | 1 | 1.000 | 1.000 | 0.250 |

### Split: `heldout2` (N=10, Hit@k=1.000, Recall@k=0.950, MRR@k=0.858)

| Category | Covered N | Hit@k | Recall@k | MRR@k |
| :--- | :---: | :---: | :---: | :---: |
| `beginner_how_to` | 4 | 1.000 | 0.875 | 0.646 |
| `comparison` | 2 | 1.000 | 1.000 | 1.000 |
| `detailed_behavior` | 4 | 1.000 | 1.000 | 1.000 |

### Overall by Category (Chosen Configuration)

| Category | Covered N | Hit@k | Recall@k | MRR@k |
| :--- | :---: | :---: | :---: | :---: |
| `beginner_how_to` | 33 | 0.939 | 0.874 | 0.755 |
| `comparison` | 13 | 1.000 | 0.885 | 0.804 |
| `definition` | 15 | 1.000 | 0.878 | 0.806 |
| `detailed_behavior` | 19 | 1.000 | 1.000 | 0.904 |

### Chosen Configuration Retrieval Misses (Hit@k = 0)

- `hold-04` (`heldout (seen)` / `beginner_how_to`): missed ['CREATE TABLE — 3. Column Definitions > 3.7. CHECK constraints']
- `hold-09` (`heldout (seen)` / `beginner_how_to`): missed ['SQL Language Expressions — 2. Operators, and Parse-Affecting Attributes', 'Built-In Scalar SQL Functions — 2. List Of Core Functions']

## 5. LLM Stage Call Budget & Rate-Limit Plan

- Total benchmark questions: `102`
- QA calls: `0` uncached (`102` cached)
- Judge calls: `0` uncached (`80` cached; covered=false items checked deterministically without judge: `22`) — Separate judge model 'gemini-3.1-flash-lite' vs generator 'gemini-3.5-flash-lite'
- Total LLM requests required: `0`
- Pacing: `14` RPM (below free-tier `15` RPM cap; daily cap ~200-1500 RPD depending on model (Google AI Studio free tier))
- Estimated duration: `~0.0 minutes`
