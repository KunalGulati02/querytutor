# Curriculum Lesson Check

- Judge: Separate judge model 'gemini-3.1-flash-lite' vs generator 'gemini-3.5-flash-lite' (`temperature=0.0`)
- Calibration note: On the 25 frozen reference answers, this judge agrees on **21 of 25** answers; it flags uncited syntax templates (`bht-03`, `bht-09`) but does not catch true statements missing from the cited text (such as `nm-05`). Lesson scores are a rough indicator.
- Generated & judged: `10` / `10` topics (faithful: `10/10` = `100.0%`)

| Order | Topic | Words | Cited Sections | Faithful | Score | Flagged Sentences & Reasoning |
| :---: | :--- | :---: | :---: | :---: | :---: | :--- |
| 1 | `select` (SELECT) | 183 | 5 | `True` | `1.00` | All sentences are directly supported by the provided documentation excerpts. |
| 2 | `where` (WHERE) | 196 | 4 | `True` | `1.00` | All sentences are directly supported by the provided documentation excerpts [1], [2], [3], and [4]. |
| 3 | `order-limit` (ORDER BY and LIMIT) | 205 | 3 | `True` | `1.00` | All sentences are directly supported by the provided documentation excerpts [1], [2], and [3]. |
| 4 | `aggregates` (Aggregates) | 205 | 6 | `True` | `1.00` | All claims are directly supported by the provided documentation excerpts [1-6]. |
| 5 | `group-by-having` (GROUP BY and HAVING) | 167 | 3 | `True` | `1.00` | All claims are directly supported by the provided documentation excerpts [1], [2], and [3]. |
| 6 | `joins` (JOINs) | 211 | 3 | `True` | `1.00` | All sentences are directly supported by the provided documentation excerpts [1], [2], and [3]. |
| 7 | `subqueries` (Subqueries and CTEs) | 187 | 4 | `True` | `1.00` | All sentences are directly supported by the provided documentation excerpts [1], [2], [3], and [4]. |
| 8 | `dml` (INSERT UPDATE DELETE) | 190 | 4 | `True` | `1.00` | All claims are directly supported by the provided documentation excerpts [1], [2], [3], and [4]. |
| 9 | `indexes` (Indexes) | 186 | 5 | `True` | `1.00` | All sentences are directly supported by the provided documentation excerpts [1], [2], [3], [4], and [5]. |
| 10 | `transactions` (Transactions) | 168 | 4 | `True` | `1.00` | All sentences are directly supported by the provided documentation excerpts. |
