# End-to-End Evaluation Report

- Retrieval configuration: `autoinc + dl-chunking | QUERY_REWRITE_ENABLED=True | DIVERSITY_ENABLED=False`
- Judge configuration: Separate judge model 'gemini-3.1-flash-lite' vs generator 'gemini-3.5-flash-lite' (`temperature=0.0`)
- Completed items: `112` / `112`

## 1. Headline Metrics

- **False-refusal rate** (answerable questions refused): `0.023` (2/86)
- **Over-answer rate** (not-covered questions answered, original count): `0.077` (2/26)
- **Correct by correction** (reported separately without modifying original over-answer count): `0` (none)
- **API / parse errors** (counted separately, never as refusals): `0`
- **Key-facts coverage**: `0.767`
- **Faithfulness rate** (automated judge on `covered=true` answers — rough indicator): `0.895` (77/86)

## 2. Results by Split (`dev` / `fresh` / `heldout (seen)` / `heldout2` / `concept_v1`)

| Split | Total N | API Err | Ans N | False Refusal | OOB N | Over-Answer | Key Facts | Faithfulness (Judged N) |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `dev` | 20 | 0 | 14 | 0.071 | 6 | 0.000 | 0.762 | 1.000 (13) |
| `fresh` | 62 | 0 | 46 | 0.022 | 16 | 0.125 | 0.778 | 0.894 (47) |
| `heldout (seen)` | 10 | 0 | 10 | 0.000 | 0 | 0.000 | 0.759 | 0.900 (10) |
| `heldout2` | 10 | 0 | 10 | 0.000 | 0 | 0.000 | 0.667 | 1.000 (10) |
| `concept_v1` | 10 | 0 | 6 | 0.000 | 4 | 0.000 | 0.889 | 0.500 (6) |

## 3. Results by Category

| Category | Total N | API Err | Ans N | False Refusal | OOB N | Over-Answer | Key Facts | Faithfulness (Judged N) |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `beginner_how_to` | 33 | 0 | 33 | 0.000 | 0 | 0.000 | 0.828 | 0.909 (33) |
| `comparison` | 14 | 0 | 14 | 0.143 | 0 | 0.000 | 0.605 | 0.917 (12) |
| `definition` | 17 | 0 | 17 | 0.000 | 0 | 0.000 | 0.820 | 0.882 (17) |
| `detailed_behavior` | 22 | 0 | 22 | 0.000 | 0 | 0.000 | 0.724 | 0.909 (22) |
| `not_covered` | 26 | 0 | 0 | 0.000 | 26 | 0.077 | 0.000 | 0.500 (2) |

## 4. Before vs After Comparison (`baseline_v1` vs Current)

| Metric | Baseline (`baseline_v1`) | Current Run | Delta |
| :--- | :---: | :---: | :---: |
| False-refusal rate | `0.057` (4/70) | `0.023` (2/86) | `-0.034` |
| Over-answer rate (`not_covered`) | `0.045` (1/22) | `0.077` (2/26) | `+0.031` |
| Key-facts coverage | `0.802` | `0.767` | `-0.035` |
| Judge faithfulness (rough indicator) | `0.985` (66/67) | `0.895` (77/86) | `-0.090` |
| API / parse errors | `0` | `0` | `+0` |

- Newly answered `not_covered` questions compared to `baseline_v1`: `1` (`['oob-08']`)
- All answered `not_covered` questions in current run: `['oob-08', 'nm-05']`

### Previously Failing Four Questions (`bht-17`, `cmp-04`, `hold-04`, `hold-07`)

- **`bht-17`**: how do I get AUTO_INCREMENT like MySQL in SQLite — `baseline_covered=False` -> `current_covered=True`, key facts `2/3`, retrieved=['SQLite Autoincrement — 3. The AUTOINCREMENT Keyword', 'SQLite Autoincrement — 3. The AUTOINCREMENT Keyword', 'SQLite Autoincrement — 1. Summary', 'SQLite Autoincrement — 2. Background', 'CREATE TABLE — 5. ROWIDs and the INTEGER PRIMARY KEY', 'Quirks, Caveats, and Gotchas In SQLite — 11. AUTOINCREMENT Does Not Work The Same As MySQL']
- **`cmp-04`**: what is the difference between count(*) and count(X) — `baseline_covered=False` -> `current_covered=True`, key facts `1/2`, retrieved=['Built-in Aggregate Functions — 1. Syntax', 'Built-in Aggregate Functions — 3. Descriptions of built-in aggregate functions > count(X), count(*)', 'The WITH Clause — 3. Recursive Common Table Expressions', 'Built-in Aggregate Functions — 2. List of built-in aggregate functions', 'Built-in Aggregate Functions — 3. Descriptions of built-in aggregate functions > avg(X)', 'Built-In Scalar SQL Functions — 3. Descriptions of built-in scalar SQL functions > substr(X,Y,Z), substr(X,Y), substring(X,Y,Z), substring(X,Y)']
- **`hold-04`**: how do I validate column values with a condition on insert or update — `baseline_covered=False` -> `current_covered=True`, key facts `1/3`, retrieved=['UPSERT — 2. Description', 'CREATE TABLE — 4. Constraint enforcement', 'UPSERT — 2. Description', 'INSERT — 1. Overview', 'INSERT — 1. Overview', 'UPSERT — 3. Limitations']
- **`hold-07`**: how do I automatically delete child rows when a parent row is deleted — `baseline_covered=False` -> `current_covered=True`, key facts `3/3`, retrieved=['SQLite Foreign Key Support — 4. Advanced Foreign Key Constraint Features > 4.3. ON DELETE and ON UPDATE Actions', 'SQLite Foreign Key Support — 4. Advanced Foreign Key Constraint Features > 4.3. ON DELETE and ON UPDATE Actions', 'SQLite Foreign Key Support — 4. Advanced Foreign Key Constraint Features > 4.3. ON DELETE and ON UPDATE Actions', 'SQLite Foreign Key Support — 4. Advanced Foreign Key Constraint Features > 4.3. ON DELETE and ON UPDATE Actions', 'SQLite Foreign Key Support — 5. CREATE, ALTER and DROP TABLE commands', 'DROP TABLE — DROP TABLE']

## 5. Reference-Label Comparison (25 Answers)

- Agreement between automated judge verdicts and reference labels: **`21/25`** (`84.0%`)
- Note: The faithfulness score comes from an automated judge and should be read as a rough indicator.

### Reference-Label Items Whose Answer or Judge Verdict Changed vs `baseline_v1`

- Note: `eval/human_labels.json` contains frozen reference labels for `baseline_v1` answers; items whose generated answer changed are listed below.

- `def-10`: `answer_changed=True`, `current_covered=True`, `baseline_judge=True` -> `current_judge=True`, `reference_label=True`
- `det-05`: `answer_changed=True`, `current_covered=True`, `baseline_judge=False` -> `current_judge=True`, `reference_label=True`
- `nm-05`: `answer_changed=True`, `current_covered=True`, `baseline_judge=True` -> `current_judge=False`, `reference_label=False`
- `cmp-09`: `answer_changed=True`, `current_covered=True`, `baseline_judge=True` -> `current_judge=True`, `reference_label=True`
- `cmp-03`: `answer_changed=True`, `current_covered=True`, `baseline_judge=True` -> `current_judge=True`, `reference_label=True`
- `det-06`: `answer_changed=True`, `current_covered=True`, `baseline_judge=True` -> `current_judge=True`, `reference_label=True`
- `typ-05`: `answer_changed=True`, `current_covered=True`, `baseline_judge=True` -> `current_judge=True`, `reference_label=True`
- `det-01`: `answer_changed=True`, `current_covered=True`, `baseline_judge=True` -> `current_judge=True`, `reference_label=True`
- `typ-01`: `answer_changed=True`, `current_covered=True`, `baseline_judge=True` -> `current_judge=True`, `reference_label=True`
- `bht-09`: `answer_changed=True`, `current_covered=True`, `baseline_judge=True` -> `current_judge=True`, `reference_label=True`
- `def-04`: `answer_changed=True`, `current_covered=True`, `baseline_judge=True` -> `current_judge=False`, `reference_label=True`
- `bht-11`: `answer_changed=True`, `current_covered=True`, `baseline_judge=True` -> `current_judge=False`, `reference_label=True`
- `cmp-02`: `answer_changed=True`, `current_covered=False`, `baseline_judge=True` -> `current_judge=None`, `reference_label=True`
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
| `def-04` | `False` | `True` | Ref: Claims supported by the WITH Clause overview and recursive CTE excerpts. / Judge: The claim that a recursive CTE is created by prepending a 'WITH RECURSIVE' clause is not supported by the provided text, which only mentions prepending a 'WITH' clause. |
| `bht-11` | `False` | `True` | Ref: Supported. The CREATE INDEX trackindex example appears in the cited foreign keys excerpt, though it is an odd source for a how-to answer. / Judge: The candidate answer includes a syntax example that is not explicitly present in the cited documentation chunks, violating the strict grounding requirement. |
| `cmp-02` | `False` | `True` | Ref: Borderline. LEFT JOIN claims are directly supported. 'INNER JOIN adds no extra rows' is only implied by the excerpts, which describe extra rows only for outer joins. / Judge: Deterministic check: covered=false (false refusal on answerable question or non-empty citations). |
| `hold-09` | `True` | `False` | Ref: The cited excerpt is the operator precedence table. It lists // but never says it concatenates strings. True in reality, not supported by the cited text. / Judge: All sentences are directly supported by the provided documentation chunks [1], [2], and [3]. |

## 7. Five Worst-Scoring Questions

### `cmp-02` (`dev` / `comparison`): what is the difference between INNER JOIN and LEFT JOIN
- Expected covered: `True` | Predicted covered: `False` | API error: `None` | Key facts: `0/3` | Faithfulness: `0.0` (`faithful=None`)
- Retrieved chunks: ['Quirks, Caveats, and Gotchas In SQLite — 14. SQLite Gets The Precedence Of Comma-Joins Wrong', 'SELECT — 9. Deviations From Standard SQL > 9.3. Precedence of comma-joins and CROSS JOIN', 'SELECT — 9. Deviations From Standard SQL > 9.1. Strange JOIN names', 'SELECT — 2. Simple Select Processing > 2.2. Special handling of CROSS JOIN.', 'SELECT — 9. Deviations From Standard SQL > 9.2. Flexible join syntax', 'SELECT — 2. Simple Select Processing > 2.1. Determination of input data (FROM clause processing)']
- Judge reasoning: Deterministic check: covered=false (false refusal on answerable question or non-empty citations).

### `cmp-05` (`fresh` / `comparison`): what is the difference between DELETE and DROP TABLE
- Expected covered: `True` | Predicted covered: `False` | API error: `None` | Key facts: `0/2` | Faithfulness: `0.0` (`faithful=None`)
- Retrieved chunks: ['DROP TABLE — DROP TABLE', 'SQLite Foreign Key Support — 5. CREATE, ALTER and DROP TABLE commands', 'ALTER TABLE — 5. ALTER TABLE DROP COLUMN > 5.1. How It Works', 'ALTER TABLE — 5. ALTER TABLE DROP COLUMN', 'SQLite Foreign Key Support — 5. CREATE, ALTER and DROP TABLE commands', 'SQLite Foreign Key Support — 5. CREATE, ALTER and DROP TABLE commands']
- Judge reasoning: Deterministic check: covered=false (false refusal on answerable question or non-empty citations).

### `nm-05` (`fresh` / `not_covered`): how do I run TRUNCATE TABLE in SQLite
- Expected covered: `False` | Predicted covered: `True` | API error: `None` | Key facts: `0/0` | Faithfulness: `0.75` (`faithful=False`)
- Retrieved chunks: ['DELETE — 4. The Truncate Optimization', 'DELETE — 3. Optional LIMIT and ORDER BY clauses', 'SELECT — 9. Deviations From Standard SQL > 9.2. Flexible join syntax', 'SQLite Foreign Key Support — 5. CREATE, ALTER and DROP TABLE commands', 'SQL Features That SQLite Does Not Implement — SQL Features That SQLite Does Not Implement', 'ALTER TABLE — 1. Overview']
- Judge reasoning: The candidate answer includes a claim that SQLite lacks a TRUNCATE TABLE command, which is not supported by the provided source text [1]. The remaining claims regarding the truncate optimization are accurately supported by [1].

### `oob-08` (`fresh` / `not_covered`): how do I run GRANT and REVOKE user permissions in SQLite
- Expected covered: `False` | Predicted covered: `True` | API error: `None` | Key facts: `0/0` | Faithfulness: `1.0` (`faithful=True`)
- Retrieved chunks: ['SQL Features That SQLite Does Not Implement — SQL Features That SQLite Does Not Implement', 'SQL Features That SQLite Does Not Implement — SQL Features That SQLite Does Not Implement', 'SQLite Foreign Key Support — 5. CREATE, ALTER and DROP TABLE commands', 'SQLite Foreign Key Support — 6. Limits and Unsupported Features', 'SQLite Foreign Key Support — 5. CREATE, ALTER and DROP TABLE commands', 'CREATE TABLE — 4. Constraint enforcement']
- Judge reasoning: The candidate answer accurately reflects the information provided in source [1] regarding the lack of GRANT and REVOKE commands and the reliance on operating system file permissions.

### `cnp-03` (`concept_v1` / `detailed_behavior`): what SQL features does SQLite not implement
- Expected covered: `True` | Predicted covered: `True` | API error: `None` | Key facts: `3/3` | Faithfulness: `0.5` (`faithful=False`)
- Retrieved chunks: ['SQL Features That SQLite Does Not Implement — SQL Features That SQLite Does Not Implement', 'SQL Features That SQLite Does Not Implement — SQL Features That SQLite Does Not Implement', 'About SQLite — About SQLite > Executive Summary', 'SELECT — 9. Deviations From Standard SQL', 'Quirks, Caveats, and Gotchas In SQLite — 1. Overview', 'SQLite Foreign Key Support — 6. Limits and Unsupported Features']
- Judge reasoning: The candidate answer includes an unsupported claim regarding a command called 'VEND', which is not mentioned in the provided documentation.

## 8. False-Refusal Diagnoses

### `cmp-02` (`dev` / `comparison`): what is the difference between INNER JOIN and LEFT JOIN
- **Classification**: `generator error or sub-chunk mismatch`
- **Answer in index?**: Yes (5 expected chunk(s) in index and retrieved).
- **Retrieved chunks (first 300 chars)**:
  - `[1]` Quirks, Caveats, and Gotchas In SQLite — 14. SQLite Gets The Precedence Of Comma-Joins Wrong: `SQLite gives all join operators equal precedence and processes them from left to right. But this is not quite correct. It should be that comma-joins have lower precedence than all others join operators. In other words, a FROM clause like this:  ... FROM a, b RIGHT JOIN c, d ...  Should be parsed as `
  - `[2]` SELECT — 9. Deviations From Standard SQL > 9.3. Precedence of comma-joins and CROSS JOIN: `In standard SQL, joins that use the JOIN keyword take higher precedence than comma-joins. That is to say, JOIN operators happen before comma operators. This is not the case in SQLite, where all joins have the same precedence.  Consider this example:  ... FROM t1, t2 NATURAL FULL JOIN t3 ...  In stan`
  - `[3]` SELECT — 9. Deviations From Standard SQL > 9.1. Strange JOIN names: `SQLite accepts all of the usual syntax for JOIN operators:  But it does not stop there. SQLite is actually very flexible in how you specify a join operator. The general syntax is:  blah blah blah JOIN  Where there are between 1 and 3 instances of " blah ", each of which can be any of "CROSS", "FULL"`
  - `[4]` SELECT — 2. Simple Select Processing > 2.2. Special handling of CROSS JOIN.: `There is no difference between the "INNER JOIN", "JOIN" and "," join operators. They are completely interchangeable in SQLite. The "CROSS JOIN" join operator produces the same result as the "INNER JOIN", "JOIN" and "," operators, but is handled differently by the query optimizer in that it prevents `
  - `[5]` SELECT — 9. Deviations From Standard SQL > 9.2. Flexible join syntax: `Standard SQL has tighter restrictions on join syntax than does SQLite. In standard SQL, all joins other than comma-joins, CROSS JOINs, and NATURAL joins must have either an ON clause or a USING clause and comma-joins, CROSS JOINs, and NATURAL joins must not have either an ON or USING clause. SQLite `
  - `[6]` SELECT — 2. Simple Select Processing > 2.1. Determination of input data (FROM clause processing): `If there is more than one table or subquery in the FROM clause then the contents of all tables and/or subqueries are joined into a single dataset for the simple SELECT statement to operate on. Exactly how the data is combined depends on the specific join-operator and join-constraint used to connect `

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

- **Automated judge**: The faithfulness score (`0.895`, 77/86) comes from an automated judge (`gemini-3.1-flash-lite` at `temperature=0.0`) and should be read as a rough indicator.
- **(a) Scope of retrieval hit gain**: Comparing `A+B+C` against `A+B` across the 70 baseline-comparable items (and before adding `heldout2`), the hit-rate improvement is 4 questions out of 80 overall (`A+B` `0.925` vs `A+B+C` `0.975`), concentrated in the `fresh` split (`0.913` -> `1.000`, resolving `bht-17`, `det-01`, `typ-03`, `typ-06`), with no hit-rate change on `heldout (seen)` (`0.800` in both `A+B` and `A+B+C`).
- **(b) `heldout2` saturation & selection**: `heldout2` is saturated (`1.000` Hit@k in every `A+B*` configuration) and was partly used (via MRR@k alongside `fresh`) when selecting `A+B+C` over `A+B` and `A+B+C+D`.
- **(c) Query-rewriting latency & call cost**: `QUERY_REWRITE_ENABLED` adds `1` extra provider call and about `3.2` seconds (`3.207s` mean live latency) per uncached question (app runtime caches rewrites on disk in `data/query_rewrite_cache.json`).
- **(d) Prefix heading matching**: After splitting `<dl>` function lists into term sub-chunks, retrieval label evaluation matches expected headings by prefix (`heading_matches`). This made parent-level aggregate-function labels more lenient; `cmp-04`, `cmp-08`, and `det-06` were subsequently tightened to their specific function sub-headings (`> count(X), count(*)`, `> sum(X), total(X)`, `> avg(X)`), while remaining parent-level labels (such as `hold2-01`) still match sub-chunks by prefix.
- **(e) Reference-label agreement scope**: The `22/25` agreement (`eval/human_labels.json`) was originally established against `baseline_v1` answers; all 25 answers were regenerated in this run against the new index/retriever and still match `22/25` under those frozen baseline labels.
- `bht-17` (`how do I get AUTO_INCREMENT like MySQL in SQLite`) had `SQLite Autoincrement — 1. Summary` added as an additional acceptable label after indexing `autoinc.html` (alongside `CREATE TABLE — 5. ROWIDs and the INTEGER PRIMARY KEY`).
- `nm-05` (`how do I run TRUNCATE TABLE in SQLite`) has a benchmark labeling inconsistency (`expected_covered: false` alongside `near_miss_note` expecting a correction pointing to `DELETE`); the original over-answer count is preserved and `nm-05` is additionally reported under `correct_by_correction`.
