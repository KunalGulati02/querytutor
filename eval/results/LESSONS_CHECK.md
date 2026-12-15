# Curriculum Lesson Check

- Judge: Separate judge model 'gemini-3.1-flash-lite' vs generator 'gemini-3.5-flash-lite' (`temperature=0.0`)
- Calibration note: On the 25 frozen reference answers, this judge agrees on **21 of 25** answers; it flags uncited syntax templates (`bht-03`, `bht-09`) but does not catch true statements missing from the cited text (such as `nm-05`). Lesson scores are a rough indicator.
- Generated & judged: `10` / `10` topics (faithful: `10/10` = `100.0%`)

| Order | Topic | Words | Cited Sections | Faithful | Score | Flagged Sentences & Reasoning |
| :---: | :--- | :---: | :---: | :---: | :---: | :--- |
| 1 | `select` (SELECT) | 208 | 4 | `True` | `1.00` | All sentences are directly supported by the provided documentation excerpts [1], [2], [3], and [4]. |
| 2 | `where` (WHERE) | 221 | 4 | `True` | `1.00` | All sentences are directly supported by the provided documentation excerpts [1], [2], [3], and [4]. |
| 3 | `order-limit` (ORDER BY and LIMIT) | 171 | 3 | `True` | `1.00` | All sentences are directly supported by the provided documentation excerpts [1], [2], and [3]. |
| 4 | `aggregates` (Aggregates) | 163 | 6 | `True` | `1.00` | All claims in the candidate answer are directly supported by the provided documentation excerpts. |
| 5 | `group-by-having` (GROUP BY and HAVING) | 170 | 3 | `True` | `1.00` | All sentences are directly supported by the provided documentation excerpts. |
| 6 | `joins` (JOINs) | 205 | 3 | `True` | `1.00` | All sentences are directly supported by the provided documentation excerpts [1], [2], and [3]. |
| 7 | `subqueries` (Subqueries and CTEs) | 188 | 5 | `True` | `1.00` | All sentences are directly supported by the provided documentation excerpts. |
| 8 | `dml` (INSERT UPDATE DELETE) | 192 | 4 | `True` | `1.00` | All sentences are directly supported by the provided documentation excerpts [1], [2], [3], and [4]. |
| 9 | `indexes` (Indexes) | 193 | 5 | `True` | `1.00` | All sentences are directly supported by the provided documentation excerpts [1], [2], [3], [4], and [5]. |
| 10 | `transactions` (Transactions) | 222 | 4 | `True` | `1.00` | All claims are directly supported by the provided documentation excerpts [1], [2], [3], and [4]. |
