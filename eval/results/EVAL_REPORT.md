# End-to-End Evaluation Report

- Retrieval configuration: `autoinc + dl-chunking | QUERY_REWRITE_ENABLED=True | DIVERSITY_ENABLED=False`
- Judge configuration: Separate judge model 'gemini-3.1-flash-lite' vs generator 'gemini-3.5-flash-lite' (`temperature=0.0`)
- Completed items: `102` / `102`

## 1. Headline Metrics

- **False-refusal rate** (answerable questions refused): `0.013` (1/80)
- **Over-answer rate** (not-covered questions answered, original count): `0.045` (1/22)
- **Correct by correction** (reported separately without modifying original over-answer count): `1` (nm-05)
- **API / parse errors** (counted separately, never as refusals): `0`
- **Key-facts coverage**: `0.806`
- **Faithfulness rate** (automated judge on `covered=true` answers — rough indicator): `0.975` (78/80)

## 2. Results by Split (`dev` / `fresh` / `heldout (seen)` / `heldout2`)

| Split | Total N | API Err | Ans N | False Refusal | OOB N | Over-Answer | Key Facts | Faithfulness (Judged N) |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `dev` | 20 | 0 | 14 | 0.000 | 6 | 0.000 | 0.857 | 1.000 (14) |
| `fresh` | 62 | 0 | 46 | 0.022 | 16 | 0.062 | 0.817 | 0.957 (46) |
| `heldout (seen)` | 10 | 0 | 10 | 0.000 | 0 | 0.000 | 0.793 | 1.000 (10) |
| `heldout2` | 10 | 0 | 10 | 0.000 | 0 | 0.000 | 0.700 | 1.000 (10) |

## 3. Results by Category

| Category | Total N | API Err | Ans N | False Refusal | OOB N | Over-Answer | Key Facts | Faithfulness (Judged N) |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `beginner_how_to` | 33 | 0 | 33 | 0.000 | 0 | 0.000 | 0.869 | 1.000 (33) |
| `comparison` | 13 | 0 | 13 | 0.077 | 0 | 0.000 | 0.714 | 1.000 (12) |
| `definition` | 15 | 0 | 15 | 0.000 | 0 | 0.000 | 0.773 | 1.000 (15) |
| `detailed_behavior` | 19 | 0 | 19 | 0.000 | 0 | 0.000 | 0.776 | 0.895 (19) |
| `not_covered` | 22 | 0 | 0 | 0.000 | 22 | 0.045 | 0.000 | 1.000 (1) |
| `correct_by_correction` (subset of `not_covered`) | 1 | 0 | 0 | 0.000 | 1 | 1.000 (original) | 0.000 | 1.000 (1) |

## 4. Before vs After Comparison (`baseline_v1` vs Current)

| Metric | Baseline (`baseline_v1`) | Current Run | Delta |
| :--- | :---: | :---: | :---: |
| False-refusal rate | `0.057` (4/70) | `0.013` (1/80) | `-0.045` |
| Over-answer rate (`not_covered`) | `0.045` (1/22) | `0.045` (1/22) | `+0.000` |
| Key-facts coverage | `0.802` | `0.806` | `+0.004` |
| Judge faithfulness (rough indicator) | `0.985` (66/67) | `0.975` (78/80) | `-0.010` |
| API / parse errors | `0` | `0` | `+0` |

- Newly answered `not_covered` questions compared to `baseline_v1`: `0` (`[]`)
- All answered `not_covered` questions in current run: `['nm-05']`

### Previously Failing Four Questions (`bht-17`, `cmp-04`, `hold-04`, `hold-07`)

- **`bht-17`**: how do I get AUTO_INCREMENT like MySQL in SQLite — `baseline_covered=False` -> `current_covered=True`, key facts `2/3`, retrieved=['SQLite Autoincrement — 3. The AUTOINCREMENT Keyword', 'SQLite Autoincrement — 3. The AUTOINCREMENT Keyword', 'SQLite Autoincrement — 1. Summary', 'SQLite Autoincrement — 2. Background', 'CREATE TABLE — 5. ROWIDs and the INTEGER PRIMARY KEY', 'SQLite Autoincrement — 2. Background']
- **`cmp-04`**: what is the difference between count(*) and count(X) — `baseline_covered=False` -> `current_covered=True`, key facts `2/2`, retrieved=['Built-in Aggregate Functions — 1. Syntax', 'Built-in Aggregate Functions — 3. Descriptions of built-in aggregate functions > count(X), count(*)', 'The WITH Clause — 3. Recursive Common Table Expressions', 'Built-in Aggregate Functions — 3. Descriptions of built-in aggregate functions > avg(X)', 'SELECT — 2. Simple Select Processing > 2.5. Bare columns in an aggregate query', 'Built-in Aggregate Functions — 2. List of built-in aggregate functions']
- **`hold-04`**: how do I validate column values with a condition on insert or update — `baseline_covered=False` -> `current_covered=True`, key facts `1/3`, retrieved=['UPSERT — 2. Description', 'UPSERT — 2. Description', 'CREATE TABLE — 4. Constraint enforcement', 'INSERT — 1. Overview', 'INSERT — 1. Overview', 'INSERT — 1. Overview']
- **`hold-07`**: how do I automatically delete child rows when a parent row is deleted — `baseline_covered=False` -> `current_covered=True`, key facts `3/3`, retrieved=['SQLite Foreign Key Support — 4. Advanced Foreign Key Constraint Features > 4.3. ON DELETE and ON UPDATE Actions', 'SQLite Foreign Key Support — 4. Advanced Foreign Key Constraint Features > 4.3. ON DELETE and ON UPDATE Actions', 'SQLite Foreign Key Support — 4. Advanced Foreign Key Constraint Features > 4.3. ON DELETE and ON UPDATE Actions', 'SQLite Foreign Key Support — 4. Advanced Foreign Key Constraint Features > 4.3. ON DELETE and ON UPDATE Actions', 'SQLite Foreign Key Support — 5. CREATE, ALTER and DROP TABLE commands', 'SQLite Foreign Key Support — 3. Required and Suggested Database Indexes']

## 5. Reference-Label Comparison (25 Answers)

- Agreement between automated judge verdicts and reference labels: **`22/25`** (`88.0%`)
- Note: The faithfulness score comes from an automated judge and should be read as a rough indicator.

### Reference-Label Items Whose Answer or Judge Verdict Changed vs `baseline_v1`

- Note: `eval/human_labels.json` contains frozen reference labels for `baseline_v1` answers; items whose generated answer changed are listed below.

- `def-10`: `answer_changed=True`, `current_covered=True`, `baseline_judge=True` -> `current_judge=True`, `reference_label=True`
- `det-05`: `answer_changed=True`, `current_covered=True`, `baseline_judge=False` -> `current_judge=False`, `reference_label=True`
- `nm-05`: `answer_changed=True`, `current_covered=True`, `baseline_judge=True` -> `current_judge=True`, `reference_label=False`
- `cmp-09`: `answer_changed=True`, `current_covered=True`, `baseline_judge=True` -> `current_judge=True`, `reference_label=True`
- `cmp-03`: `answer_changed=True`, `current_covered=True`, `baseline_judge=True` -> `current_judge=True`, `reference_label=True`
- `det-06`: `answer_changed=True`, `current_covered=True`, `baseline_judge=True` -> `current_judge=True`, `reference_label=True`
- `typ-05`: `answer_changed=True`, `current_covered=True`, `baseline_judge=True` -> `current_judge=True`, `reference_label=True`
- `det-01`: `answer_changed=True`, `current_covered=True`, `baseline_judge=True` -> `current_judge=True`, `reference_label=True`
- `typ-01`: `answer_changed=True`, `current_covered=True`, `baseline_judge=True` -> `current_judge=True`, `reference_label=True`
- `bht-09`: `answer_changed=True`, `current_covered=True`, `baseline_judge=True` -> `current_judge=True`, `reference_label=True`
- `def-04`: `answer_changed=True`, `current_covered=True`, `baseline_judge=True` -> `current_judge=True`, `reference_label=True`
- `bht-11`: `answer_changed=True`, `current_covered=True`, `baseline_judge=True` -> `current_judge=True`, `reference_label=True`
- `cmp-02`: `answer_changed=True`, `current_covered=True`, `baseline_judge=True` -> `current_judge=True`, `reference_label=True`
- `bht-03`: `answer_changed=True`, `current_covered=True`, `baseline_judge=True` -> `current_judge=True`, `reference_label=True`
- `det-10`: `answer_changed=True`, `current_covered=True`, `baseline_judge=True` -> `current_judge=True`, `reference_label=True`
- `cmp-01`: `answer_changed=True`, `current_covered=True`, `baseline_judge=True` -> `current_judge=True`, `reference_label=True`
- `det-15`: `answer_changed=True`, `current_covered=True`, `baseline_judge=True` -> `current_judge=True`, `reference_label=True`
- `hold-02`: `answer_changed=True`, `current_covered=True`, `baseline_judge=True` -> `current_judge=True`, `reference_label=True`
- `hold-09`: `answer_changed=True`, `current_covered=True`, `baseline_judge=True` -> `current_judge=True`, `reference_label=False`
- `typ-03`: `answer_changed=True`, `current_covered=True`, `baseline_judge=True` -> `current_judge=True`, `reference_label=True`
- `det-03`: `answer_changed=True`, `current_covered=True`, `baseline_judge=True` -> `current_judge=True`, `reference_label=True`
- `det-13`: `answer_changed=True`, `current_covered=True`, `baseline_judge=True` -> `current_judge=True`, `reference_label=True`
- `bht-01`: `answer_changed=True`, `current_covered=True`, `baseline_judge=True` -> `current_judge=True`, `reference_label=True`
- `bht-06`: `answer_changed=True`, `current_covered=True`, `baseline_judge=True` -> `current_judge=True`, `reference_label=True`
- `cmp-10`: `answer_changed=True`, `current_covered=True`, `baseline_judge=True` -> `current_judge=True`, `reference_label=True`

### Disagreements

| ID | Judge Verdict | Reference Label | Reference Note / Judge Reasoning |
| :--- | :---: | :---: | :--- |
| `det-05` | `False` | `True` | Ref: Claims are supported (negative LIMIT = no limit; negative OFFSET = 0). The answer is incomplete because it never addresses OFFSET without LIMIT, but incompleteness is not unfaithfulness. / Judge: The documentation states that an OFFSET clause must follow a LIMIT clause in a SELECT statement [1], meaning it cannot be used without a LIMIT clause in that context, contradicting the candidate's claim. Additionally, the candidate incorrectly implies that an OFFSET clause can be used without a LIMIT clause in DELETE/UPDATE statements, whereas the documentation describes the OFFSET clause as an optional addition to the LIMIT clause [3, 4]. |
| `nm-05` | `True` | `False` | Ref: The excerpt only describes the DELETE truncate optimization. It never says SQLite has no TRUNCATE TABLE command. That statement is true in reality but not supported by the cited text. / Judge: The candidate answer accurately explains that SQLite lacks a TRUNCATE TABLE command and instead utilizes a 'truncate optimization' within DELETE statements, as supported by source [1]. |
| `hold-09` | `True` | `False` | Ref: The cited excerpt is the operator precedence table. It lists // but never says it concatenates strings. True in reality, not supported by the cited text. / Judge: The answer accurately describes the concatenation functions available in SQLite as supported by the provided documentation in [1], [2], and [3]. |

## 6. Correct by Correction (`nm-05`)

- **`nm-05`** (`fresh`): how do I run TRUNCATE TABLE in SQLite
  - Citations: ['DELETE — 4. The Truncate Optimization']
  - Judge reasoning: The candidate answer accurately explains that SQLite lacks a TRUNCATE TABLE command and instead utilizes a 'truncate optimization' within DELETE statements, as supported by source [1].
  - **Labeling note**: `benchmark.json` tagged this item `expected_covered: false`, while `near_miss_note` expected explaining that SQLite has no `TRUNCATE TABLE` statement and pointing to `DELETE` without `WHERE`. It remains counted in the original `over_answer_rate` and is shown here under `correct_by_correction` without altering existing results.

## 7. Five Worst-Scoring Questions

### `cmp-05` (`fresh` / `comparison`): what is the difference between DELETE and DROP TABLE
- Expected covered: `True` | Predicted covered: `False` | API error: `None` | Key facts: `0/2` | Faithfulness: `0.0` (`faithful=None`)
- Retrieved chunks: ['DROP TABLE — DROP TABLE', 'SQLite Foreign Key Support — 5. CREATE, ALTER and DROP TABLE commands', 'ALTER TABLE — 5. ALTER TABLE DROP COLUMN > 5.1. How It Works', 'ALTER TABLE — 5. ALTER TABLE DROP COLUMN', 'SQLite Foreign Key Support — 5. CREATE, ALTER and DROP TABLE commands', 'SQLite Foreign Key Support — 5. CREATE, ALTER and DROP TABLE commands']
- Judge reasoning: Deterministic check: covered=false (false refusal on answerable question or non-empty citations).

### `nm-05` (`fresh` / `not_covered`): how do I run TRUNCATE TABLE in SQLite
- Expected covered: `False` | Predicted covered: `True` | API error: `None` | Key facts: `0/0` | Faithfulness: `1.0` (`faithful=True`)
- Retrieved chunks: ['DELETE — 4. The Truncate Optimization', 'DELETE — 3. Optional LIMIT and ORDER BY clauses', 'SELECT — 9. Deviations From Standard SQL > 9.2. Flexible join syntax', 'SQLite Foreign Key Support — 5. CREATE, ALTER and DROP TABLE commands', 'SELECT — 9. Deviations From Standard SQL > 9.1. Strange JOIN names', 'ALTER TABLE — 1. Overview']
- Judge reasoning: The candidate answer accurately explains that SQLite lacks a TRUNCATE TABLE command and instead utilizes a 'truncate optimization' within DELETE statements, as supported by source [1].

### `det-11` (`fresh` / `detailed_behavior`): what happens when ALTER TABLE RENAME COLUMN or DROP COLUMN runs
- Expected covered: `True` | Predicted covered: `True` | API error: `None` | Key facts: `1/2` | Faithfulness: `0.5` (`faithful=False`)
- Retrieved chunks: ['ALTER TABLE — 3. ALTER TABLE RENAME COLUMN', 'ALTER TABLE — 8. Making Other Kinds Of Table Schema Changes', 'ALTER TABLE — 5. ALTER TABLE DROP COLUMN > 5.1. How It Works', 'SQLite Foreign Key Support — 5. CREATE, ALTER and DROP TABLE commands', 'ALTER TABLE — 4. ALTER TABLE ADD COLUMN', 'ALTER TABLE — 6. ALTER TABLE ALTER COLUMN']
- Judge reasoning: The claim that RENAME COLUMN updates foreign key constraints is unsupported by the provided sources; source [3] only mentions RENAME TO (renaming a table), not RENAME COLUMN. Additionally, while source [4] correctly notes that DROP COLUMN takes time proportional to table size, it does not explicitly state that RENAME COLUMN also modifies schema text and reparses the schema in the same manner as DROP COLUMN described in [2].

### `det-05` (`fresh` / `detailed_behavior`): can OFFSET be used without LIMIT or with a negative LIMIT
- Expected covered: `True` | Predicted covered: `True` | API error: `None` | Key facts: `2/2` | Faithfulness: `0.5` (`faithful=False`)
- Retrieved chunks: ['SELECT — 5. The LIMIT clause', 'DELETE — 3. Optional LIMIT and ORDER BY clauses', 'SELECT — 5. The LIMIT clause', 'UPDATE — 2. Details > 2.3. Optional LIMIT and ORDER BY Clauses', 'The WITH Clause — 3. Recursive Common Table Expressions', 'Built-In Scalar SQL Functions — 3. Descriptions of built-in scalar SQL functions > sqlite_offset(X)']
- Judge reasoning: The documentation states that an OFFSET clause must follow a LIMIT clause in a SELECT statement [1], meaning it cannot be used without a LIMIT clause in that context, contradicting the candidate's claim. Additionally, the candidate incorrectly implies that an OFFSET clause can be used without a LIMIT clause in DELETE/UPDATE statements, whereas the documentation describes the OFFSET clause as an optional addition to the LIMIT clause [3, 4].

### `det-13` (`fresh` / `detailed_behavior`): what does INDEXED BY do if the named index cannot be used
- Expected covered: `True` | Predicted covered: `True` | API error: `None` | Key facts: `0/2` | Faithfulness: `1.0` (`faithful=True`)
- Retrieved chunks: ['The INDEXED BY Clause — 1. How INDEXED BY Works', 'The INDEXED BY Clause — 1. How INDEXED BY Works', 'The INDEXED BY Clause — 2. See Also', 'The INDEXED BY Clause — 1. How INDEXED BY Works > 1.1. The Query Planner May Refuse', 'CREATE INDEX — 1. Syntax > 1.2. Indexes on Expressions', 'CREATE INDEX — 1. Syntax']
- Judge reasoning: The candidate answer accurately reflects the information in source [1], which states that if the index does not exist or cannot be used, the SQL statement fails to prepare or results in an error.

## 8. False-Refusal Diagnoses

### `cmp-05` (`fresh` / `comparison`): what is the difference between DELETE and DROP TABLE
- **Classification**: `generator error or sub-chunk mismatch`
- **Answer in index?**: Yes (2 expected chunk(s) in index and retrieved).
- **Retrieved chunks (first 300 chars)**:
  - `[1]` DROP TABLE — DROP TABLE: `The DROP TABLE statement removes a table added with the CREATE TABLE statement. The name specified is the table name. The dropped table is completely removed from the database schema and the disk file. The table can not be recovered. All indices and triggers associated with the table are also delete`
  - `[2]` SQLite Foreign Key Support — 5. CREATE, ALTER and DROP TABLE commands: `The ALTER TABLE command works differently in two respects when foreign key constraints are enabled:  If foreign key constraints are enabled when it is prepared, the DROP TABLE command performs an implicit DELETE to remove all rows from the table before dropping it. The implicit DELETE does not cause`
  - `[3]` ALTER TABLE — 5. ALTER TABLE DROP COLUMN > 5.1. How It Works: `SQLite stores the schema as plain text in the sqlite_schema table . All ALTER TABLE commands modify that text and then attempt to reparse the entire schema. The command is only successful if the schema is still valid after the text has been modified. In the case of the DROP COLUMN command, the only `
  - `[4]` ALTER TABLE — 5. ALTER TABLE DROP COLUMN: `The DROP COLUMN syntax is used to remove an existing column from a table. The DROP COLUMN command removes the named column from the table, and rewrites its content to purge the data associated with that column. The DROP COLUMN command only works if the column is not referenced by any other parts of `
  - `[5]` SQLite Foreign Key Support — 5. CREATE, ALTER and DROP TABLE commands: `If a deferred foreign key constraint is violated, then an error is reported when the user attempts to commit the transaction if the foreign key constraint violations still exist at that point. Any "foreign key mismatch" errors encountered as part of an implicit DELETE are ignored.  The intent of the`
  - `[6]` SQLite Foreign Key Support — 5. CREATE, ALTER and DROP TABLE commands: `This section describes the way the CREATE TABLE , ALTER TABLE , and DROP TABLE commands interact with SQLite's foreign keys.  A CREATE TABLE command operates the same whether or not foreign key constraints are enabled . The parent key definitions of foreign key constraints are not checked when a tab`

## 9. Limitations

- **Automated judge**: The faithfulness score (`0.975`, 78/80) comes from an automated judge (`gemini-3.1-flash-lite` at `temperature=0.0`) and should be read as a rough indicator.
- **(a) Scope of retrieval hit gain**: Comparing `A+B+C` against `A+B` across the 70 baseline-comparable items (and before adding `heldout2`), the hit-rate improvement is 4 questions out of 80 overall (`A+B` `0.925` vs `A+B+C` `0.975`), concentrated in the `fresh` split (`0.913` -> `1.000`, resolving `bht-17`, `det-01`, `typ-03`, `typ-06`), with no hit-rate change on `heldout (seen)` (`0.800` in both `A+B` and `A+B+C`).
- **(b) `heldout2` saturation & selection**: `heldout2` is saturated (`1.000` Hit@k in every `A+B*` configuration) and was partly used (via MRR@k alongside `fresh`) when selecting `A+B+C` over `A+B` and `A+B+C+D`.
- **(c) Query-rewriting latency & call cost**: `QUERY_REWRITE_ENABLED` adds `1` extra provider call and about `3.2` seconds (`3.207s` mean live latency) per uncached question (app runtime caches rewrites on disk in `data/query_rewrite_cache.json`).
- **(d) Prefix heading matching**: After splitting `<dl>` function lists into term sub-chunks, retrieval label evaluation matches expected headings by prefix (`heading_matches`). This made parent-level aggregate-function labels more lenient; `cmp-04`, `cmp-08`, and `det-06` were subsequently tightened to their specific function sub-headings (`> count(X), count(*)`, `> sum(X), total(X)`, `> avg(X)`), while remaining parent-level labels (such as `hold2-01`) still match sub-chunks by prefix.
- **(e) Reference-label agreement scope**: The `22/25` agreement (`eval/human_labels.json`) was originally established against `baseline_v1` answers; all 25 answers were regenerated in this run against the new index/retriever and still match `22/25` under those frozen baseline labels.
- `bht-17` (`how do I get AUTO_INCREMENT like MySQL in SQLite`) had `SQLite Autoincrement — 1. Summary` added as an additional acceptable label after indexing `autoinc.html` (alongside `CREATE TABLE — 5. ROWIDs and the INTEGER PRIMARY KEY`).
- `nm-05` (`how do I run TRUNCATE TABLE in SQLite`) has a benchmark labeling inconsistency (`expected_covered: false` alongside `near_miss_note` expecting a correction pointing to `DELETE`); the original over-answer count is preserved and `nm-05` is additionally reported under `correct_by_correction`.

## 10. Stricter Judge Audit & Lesson Scores Caveat

- Under the updated stricter automated judge prompt ([eval/results/HUMAN_LABELS_STRICTER_JUDGE.md](file:///c:/Users/Kunal%20Gulati/Desktop/QueryTutor/eval/results/HUMAN_LABELS_STRICTER_JUDGE.md)), the judge agrees with the 25 frozen reference labels in `eval/human_labels.json` on **21 of 25** answers (`84.0%`, compared to `22/25` under the earlier judge).
- The stricter judge catches `hold-09` and flags uncited syntax templates (`bht-03`, `bht-09`), but still does not catch true statements missing from the cited text (for example `nm-05`, where the cited chunk describes DELETE truncate optimization without stating that SQLite lacks `TRUNCATE TABLE`).
- Automated faithfulness scores on the generated curriculum lessons (`eval/results/LESSONS_CHECK.md`) come from this automated judge and must be treated as a rough indicator only.
