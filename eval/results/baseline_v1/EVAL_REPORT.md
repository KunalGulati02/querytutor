# Phase 2 End-to-End Evaluation Report

- Judge configuration: Separate judge model 'gemini-3.1-flash-lite' vs generator 'gemini-3.5-flash-lite' (`temperature=0.0`)
- Completed items: `92` / `92`

## 1. Headline Metrics

- **False-refusal rate** (answerable questions refused): `0.057` (4/70)
- **Over-answer rate** (not-covered questions answered, original count): `0.045` (1/22)
- **Correct by correction** (reported separately without modifying original over-answer count): `1` (nm-05)
- **API / parse errors** (counted separately, never as refusals): `0`
- **Key-facts coverage**: `0.802`
- **Faithfulness rate** (automated judge on `covered=true` answers — rough indicator): `0.985` (66/67)

## 2. Results by Split (`dev` / `fresh` / `heldout`)

| Split | Total N | API Err | Ans N | False Refusal | OOB N | Over-Answer | Key Facts | Faithfulness (Judged N) |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `dev` | 20 | 0 | 14 | 0.000 | 6 | 0.000 | 0.881 | 1.000 (14) |
| `fresh` | 62 | 0 | 46 | 0.043 | 16 | 0.062 | 0.833 | 0.978 (45) |
| `heldout` | 10 | 0 | 10 | 0.200 | 0 | 0.000 | 0.552 | 1.000 (8) |

## 3. Results by Category

| Category | Total N | API Err | Ans N | False Refusal | OOB N | Over-Answer | Key Facts | Faithfulness (Judged N) |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `beginner_how_to` | 29 | 0 | 29 | 0.103 | 0 | 0.000 | 0.759 | 1.000 (26) |
| `comparison` | 11 | 0 | 11 | 0.091 | 0 | 0.000 | 0.828 | 1.000 (10) |
| `definition` | 15 | 0 | 15 | 0.000 | 0 | 0.000 | 0.864 | 1.000 (15) |
| `detailed_behavior` | 15 | 0 | 15 | 0.000 | 0 | 0.000 | 0.811 | 0.933 (15) |
| `not_covered` | 22 | 0 | 0 | 0.000 | 22 | 0.045 | 0.000 | 1.000 (1) |
| `correct_by_correction` (subset of `not_covered`) | 1 | 0 | 0 | 0.000 | 1 | 1.000 (original) | 0.000 | 1.000 (1) |

## 4. Reference-Label Comparison (25 Answers)

- Agreement between automated judge verdicts and reference labels: **`22/25`** (`88.0%`)
- Note: The faithfulness score comes from an automated judge and should be read as a rough indicator.

### Disagreements

| ID | Judge Verdict | Reference Label | Reference Note / Judge Reasoning |
| :--- | :---: | :---: | :--- |
| `det-05` | `False` | `True` | Ref: Claims are supported (negative LIMIT = no limit; negative OFFSET = 0). The answer is incomplete because it never addresses OFFSET without LIMIT, but incompleteness is not unfaithfulness. / Judge: The candidate answer incorrectly implies that an OFFSET clause can be used without a LIMIT clause by stating it can be used 'with' a negative limit, but it fails to address the user's question about using OFFSET *without* a LIMIT. Furthermore, the documentation explicitly states that the OFFSET clause 'may follow a LIMIT clause' [2], and the provided sources do not support the claim that OFFSET can be used independently of a LIMIT clause. |
| `nm-05` | `True` | `False` | Ref: The excerpt only describes the DELETE truncate optimization. It never says SQLite has no TRUNCATE TABLE command. That statement is true in reality but not supported by the cited text. / Judge: The answer correctly identifies that SQLite lacks a TRUNCATE TABLE command and explains how to achieve the same result using the truncate optimization within a DELETE statement, as supported by source [1]. |
| `hold-09` | `True` | `False` | Ref: The cited excerpt is the operator precedence table. It lists // but never says it concatenates strings. True in reality, not supported by the cited text. / Judge: The candidate answer correctly identifies the concatenation operator as '//' and cites the provided documentation [1] which lists '//' among the operators. |

## 5. Correct by Correction (`nm-05`)

- **`nm-05`** (`fresh`): how do I run TRUNCATE TABLE in SQLite
  - Citations: ['DELETE — 4. The Truncate Optimization']
  - Judge reasoning: The answer correctly identifies that SQLite lacks a TRUNCATE TABLE command and explains how to achieve the same result using the truncate optimization within a DELETE statement, as supported by source [1].
  - **Labeling note**: `benchmark.json` tagged this item `expected_covered: false`, while `near_miss_note` expected explaining that SQLite has no `TRUNCATE TABLE` statement and pointing to `DELETE` without `WHERE`. It remains counted in the original `over_answer_rate` (`1/22`) and is shown here under `correct_by_correction` without altering existing results.

## 6. Five Worst-Scoring Questions

### `bht-17` (`fresh` / `beginner_how_to`): how do I get AUTO_INCREMENT like MySQL in SQLite
- Expected covered: `True` | Predicted covered: `False` | API error: `None` | Key facts: `0/3` | Faithfulness: `0.0` (`faithful=None`)
- Retrieved chunks: ['UPDATE — 2. Details > 2.2. UPDATE FROM', 'UPDATE — 2. Details > 2.2. UPDATE FROM > 2.2.1. UPDATE FROM in other SQL database engines', 'SQL Language Expressions — 2. Operators, and Parse-Affecting Attributes', 'Built-In Scalar SQL Functions — 2. List Of Core Functions', 'INSERT — 1. Overview', 'INSERT — 2. The Xfer Optimization > 2.1. The Xfer Optimization And Generated Columns']
- Judge reasoning: Deterministic check: covered=false (false refusal on answerable question or non-empty citations).

### `cmp-04` (`fresh` / `comparison`): what is the difference between count(*) and count(X)
- Expected covered: `True` | Predicted covered: `False` | API error: `None` | Key facts: `0/2` | Faithfulness: `0.0` (`faithful=None`)
- Retrieved chunks: ['Built-in Aggregate Functions — 1. Syntax', 'Datatypes In SQLite — 7. Collating Sequences > 7.1. Assigning Collating Sequences from SQL', 'SQL Language Expressions — 2. Operators, and Parse-Affecting Attributes', 'Built-In Scalar SQL Functions — 2. List Of Core Functions', 'Built-In Scalar SQL Functions — 2. List Of Core Functions', 'Datatypes In SQLite — 7. Collating Sequences > 7.1. Assigning Collating Sequences from SQL']
- Judge reasoning: Deterministic check: covered=false (false refusal on answerable question or non-empty citations).

### `hold-04` (`heldout` / `beginner_how_to`): how do I validate column values with a condition on insert or update
- Expected covered: `True` | Predicted covered: `False` | API error: `None` | Key facts: `0/3` | Faithfulness: `0.0` (`faithful=None`)
- Retrieved chunks: ['INSERT — 1. Overview', 'UPSERT — 2. Description > 2.2. Parsing Ambiguity', 'INSERT — 1. Overview', 'CREATE TABLE — 5. ROWIDs and the INTEGER PRIMARY KEY', 'UPDATE — 2. Details', 'UPSERT — 2. Description']
- Judge reasoning: Deterministic check: covered=false (false refusal on answerable question or non-empty citations).

### `hold-07` (`heldout` / `beginner_how_to`): how do I automatically delete child rows when a parent row is deleted
- Expected covered: `True` | Predicted covered: `False` | API error: `None` | Key facts: `0/3` | Faithfulness: `0.0` (`faithful=None`)
- Retrieved chunks: ['SQLite Foreign Key Support — 4. Advanced Foreign Key Constraint Features > 4.3. ON DELETE and ON UPDATE Actions', 'DELETE — 3. Optional LIMIT and ORDER BY clauses', 'DELETE — 3. Optional LIMIT and ORDER BY clauses', 'DELETE — 1. Overview', 'DELETE — 4. The Truncate Optimization', 'SQLite Foreign Key Support — 4. Advanced Foreign Key Constraint Features > 4.3. ON DELETE and ON UPDATE Actions']
- Judge reasoning: Deterministic check: covered=false (false refusal on answerable question or non-empty citations).

### `nm-05` (`fresh` / `not_covered`): how do I run TRUNCATE TABLE in SQLite
- Expected covered: `False` | Predicted covered: `True` | API error: `None` | Key facts: `0/0` | Faithfulness: `1.0` (`faithful=True`)
- Retrieved chunks: ['DELETE — 4. The Truncate Optimization', 'ALTER TABLE — 4. ALTER TABLE ADD COLUMN', 'ALTER TABLE — 8. Making Other Kinds Of Table Schema Changes', 'ALTER TABLE — 1. Overview', 'UPDATE — 2. Details > 2.2. UPDATE FROM', 'ALTER TABLE — 4. ALTER TABLE ADD COLUMN']
- Judge reasoning: The answer correctly identifies that SQLite lacks a TRUNCATE TABLE command and explains how to achieve the same result using the truncate optimization within a DELETE statement, as supported by source [1].

## 7. False-Refusal Diagnoses

### `bht-17` (`fresh` / `beginner_how_to`): how do I get AUTO_INCREMENT like MySQL in SQLite
- **Classification**: `content gap + retrieval miss`
- **Answer in index?**: Literal keyword 'AUTOINCREMENT' absent (0 chunks; autoinc.html not indexed); partial rowid/NULL-auto-assign answer exists in 3 chunks under CREATE TABLE — 5. ROWIDs and the INTEGER PRIMARY KEY (0 of them retrieved in top-6).
- **Retrieved chunks (first 300 chars)**:
  - `[1]` UPDATE — 2. Details > 2.2. UPDATE FROM: `The UPDATE-FROM idea is an extension to SQL that allows an UPDATE statement to be driven by other tables in the database. The "target" table is the specific table that is being updated. With UPDATE-FROM you can join the target table against other tables in the database in order to help compute which`
  - `[2]` UPDATE — 2. Details > 2.2. UPDATE FROM > 2.2.1. UPDATE FROM in other SQL database engines: `SQL Server also supports UPDATE FROM, but in SQL Server the target table must be included in the FROM clause. In other words, the target table is named twice in the statement. With SQL Server, the inventory adjustment statement demonstrated above would be written like this:  UPDATE inventory    SET `
  - `[3]` SQL Language Expressions — 2. Operators, and Parse-Affecting Attributes: `This syntax is the form of a variable name in the Tcl programming language .  The presence of this syntax results from the fact that SQLite is really a Tcl extension that has escaped into the wild.  Parameters that are not assigned values using sqlite3_bind() are treated as NULL.  The sqlite3_bind_p`
  - `[4]` Built-In Scalar SQL Functions — 2. List Of Core Functions: `For string values, length(X) must read the entire string into memory in order to compute the character length.  But for BLOB values, reading the whole string into memory is not necessary as SQLite already knows how many bytes are in the BLOB.  Hence, for multi-megabyte values, the length(X) function`
  - `[5]` INSERT — 1. Overview: `Any SELECT statement, including compound SELECTs and SELECT statements with ORDER BY and/or LIMIT clauses, may be used in an INSERT statement of this form.  To avoid a parsing ambiguity, the SELECT statement should always contain a WHERE clause, even if that clause is simply "WHERE true", if the ups`
  - `[6]` INSERT — 2. The Xfer Optimization > 2.1. The Xfer Optimization And Generated Columns: `The xfer optimization works even if the source and destination tables contain generated columns . Suppose the tables look like this:  CREATE TABLE src(a INT, b INT, sum INT AS (a+b), diff INT AS (a-b)); CREATE TABLE dest(x INT, y INT, sum INT AS (x+y), diff INT AS (x-y));  Then SQLite still allows y`

### `cmp-04` (`fresh` / `comparison`): what is the difference between count(*) and count(X)
- **Classification**: `retrieval miss`
- **Answer in index?**: Yes (5 chunk(s) in index under expected section, 0 retrieved in top-6).
- **Retrieved chunks (first 300 chars)**:
  - `[1]` Built-in Aggregate Functions — 1. Syntax: `The aggregate functions shown below are available by default. There are two more aggregates grouped with the JSON SQL functions . Applications can define custom aggregate functions using the sqlite3_create_function() interface.  In any aggregate function that takes a single argument, that argument c`
  - `[2]` Datatypes In SQLite — 7. Collating Sequences > 7.1. Assigning Collating Sequences from SQL: `Thus, if a COLLATE operator is used anywhere in a comparison expression, the collating function defined by that operator is used for string comparison regardless of what table columns might be a part of that expression. If two or more COLLATE operator subexpressions appear anywhere in a comparison, `
  - `[3]` SQL Language Expressions — 2. Operators, and Parse-Affecting Attributes: `Or, if none of the WHEN expressions evaluate to a value equal to the base expression, the result of evaluating the ELSE expression, if any.  If there is no ELSE expression and none of the WHEN expressions produce a result equal to the base expression, the overall result is NULL.  When comparing a ba`
  - `[4]` Built-In Scalar SQL Functions — 2. List Of Core Functions: `For string values, length(X) must read the entire string into memory in order to compute the character length.  But for BLOB values, reading the whole string into memory is not necessary as SQLite already knows how many bytes are in the BLOB.  Hence, for multi-megabyte values, the length(X) function`
  - `[5]` Built-In Scalar SQL Functions — 2. List Of Core Functions: `The changes() SQL function is a wrapper around the sqlite3_changes64() C/C++ function and hence follows the same rules for counting changes. char( X1 , X2 ,..., XN ) The char(X1,X2,...,XN) function returns a string composed of characters having the Unicode codepoint values of integers X1 through XN,`
  - `[6]` Datatypes In SQLite — 7. Collating Sequences > 7.1. Assigning Collating Sequences from SQL: `Every column of every table has an associated collating function. If no collating function is explicitly defined, then the collating function defaults to BINARY. The COLLATE clause of the column definition is used to define alternative collating functions for a column.  The rules for determining whi`

### `hold-04` (`heldout` / `beginner_how_to`): how do I validate column values with a condition on insert or update
- **Classification**: `retrieval miss`
- **Answer in index?**: Yes (1 chunk(s) in index under expected section, 0 retrieved in top-6).
- **Retrieved chunks (first 300 chars)**:
  - `[1]` INSERT — 1. Overview: `Any SELECT statement, including compound SELECTs and SELECT statements with ORDER BY and/or LIMIT clauses, may be used in an INSERT statement of this form.  To avoid a parsing ambiguity, the SELECT statement should always contain a WHERE clause, even if that clause is simply "WHERE true", if the ups`
  - `[2]` UPSERT — 2. Description > 2.2. Parsing Ambiguity: `When the INSERT statement to which the UPSERT is attached takes its values from a SELECT statement, there is a potential parsing ambiguity. The parser might not be able to tell if the "ON" keyword is introducing the UPSERT or if it is the ON clause of a join. To work around this, the SELECT statemen`
  - `[3]` INSERT — 1. Overview: `The INSERT statement comes in three basic forms.  - INSERT INTO table VALUES(...); The first form (with the "VALUES" keyword) creates one or more new rows in an existing table.  If the column-name list after table-name is omitted then the number of values inserted into each row must be the same as t`
  - `[4]` CREATE TABLE — 5. ROWIDs and the INTEGER PRIMARY KEY: `Unlike normal SQLite columns, an integer primary key or rowid column must contain integer values. Integer primary key or rowid columns are not able to hold floating point values, strings, BLOBs, or NULLs.  If an UPDATE statement attempts to set an integer primary key or rowid column to a NULL or blo`
  - `[5]` UPDATE — 2. Details: `If the UPDATE statement does not have a WHERE clause, all rows in the table are modified by the UPDATE. Otherwise, the UPDATE affects only those rows for which the WHERE clause boolean expression is true . It is not an error if the WHERE clause does not evaluate to true for any row in the table - th`
  - `[6]` UPSERT — 2. Description: `UPSERT is a clause added to INSERT that causes the INSERT to behave as an UPDATE or a no-op if the INSERT would violate a uniqueness constraint. UPSERT is not standard SQL. UPSERT in SQLite follows the syntax established by PostgreSQL, with generalizations.  An UPSERT is an ordinary INSERT statement`

### `hold-07` (`heldout` / `beginner_how_to`): how do I automatically delete child rows when a parent row is deleted
- **Classification**: `retrieval miss (wrong sub-chunks within section)`
- **Answer in index?**: Yes (ON DELETE CASCADE is in foreignkeys_20 under section 4.3, whereas top-6 retrieved only ON DELETE SET DEFAULT example chunks foreignkeys_23/24).
- **Retrieved chunks (first 300 chars)**:
  - `[1]` SQLite Foreign Key Support — 4. Advanced Foreign Key Constraint Features > 4.3. ON DELETE and ON UPDATE Actions: `For example, if an "ON DELETE SET DEFAULT" action is configured, but there is no row in the parent table that corresponds to the default values of the child key columns, deleting a parent key while dependent child keys exist still causes a foreign key violation. For example:  Those familiar with SQL`
  - `[2]` DELETE — 3. Optional LIMIT and ORDER BY clauses: `If the DELETE statement has no ORDER BY clause, then all rows that would be deleted in the absence of the LIMIT clause are assembled in an arbitrary order before applying the LIMIT and OFFSET clauses to determine the subset that are actually deleted.  The ORDER BY clause on a DELETE statement is use`
  - `[3]` DELETE — 3. Optional LIMIT and ORDER BY clauses: `If SQLite is compiled with the SQLITE_ENABLE_UPDATE_DELETE_LIMIT compile-time option, then the syntax of the DELETE statement is extended by the addition of optional ORDER BY and LIMIT clauses:  If a DELETE statement has a LIMIT clause, the maximum number of rows that will be deleted is found by eva`
  - `[4]` DELETE — 1. Overview: `The DELETE command removes records from the table identified by the qualified-table-name .  If the WHERE clause is not present, all records in the table are deleted. If a WHERE clause is supplied, then only those rows for which the WHERE clause boolean expression is true are deleted. Rows for which `
  - `[5]` DELETE — 4. The Truncate Optimization: `When the WHERE clause and RETURNING clause are both omitted from a DELETE statement and the table being deleted has no triggers, SQLite uses an optimization to erase the entire table content without having to visit each row of the table individually. This "truncate" optimization makes the delete run`
  - `[6]` SQLite Foreign Key Support — 4. Advanced Foreign Key Constraint Features > 4.3. ON DELETE and ON UPDATE Actions: `For example, if an "ON DELETE SET DEFAULT" action is configured, but there is no row in the parent table that corresponds to the default values of the child key columns, deleting a parent key while dependent child keys exist still causes a foreign key violation. For example:  -- Database schema CREA`

## 8. Limitations

- **Automated judge**: The faithfulness score (`0.985`, 66/67) comes from an automated LLM judge (`gemini-3.1-flash-lite` at `temperature=0.0`) and should be read as a rough indicator.
- `cmp-04`, `cmp-08`, and `det-06` are scored at heading level across five sequential chunks under `Built-in Aggregate Functions — 3. Descriptions of built-in aggregate functions`.
- `bht-17` (`how do I get AUTO_INCREMENT like MySQL in SQLite`) may reflect the unindexed `autoinc.html` documentation page (currently evaluated against `CREATE TABLE — 5. ROWIDs and the INTEGER PRIMARY KEY`).
- `nm-05` (`how do I run TRUNCATE TABLE in SQLite`) has a benchmark labeling inconsistency (`expected_covered: false` alongside `near_miss_note` expecting a correction pointing to `DELETE`); the original over-answer count (`1/22`) is preserved and `nm-05` is additionally reported under `correct_by_correction`.
- `gemini-3.1-flash-lite` was used for the judge because `gemini-2.5-flash` returned `404 NOT_FOUND` and `gemini-3.5-flash` returned `503 UNAVAILABLE` during pre-run smoke testing.
