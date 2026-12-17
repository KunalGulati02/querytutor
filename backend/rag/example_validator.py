"""Schema loading and read-only SQL example validation for QA responses."""

from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path
import re
from typing import Any, Dict, FrozenSet, List, Optional, Set, Tuple

DATASET_IDS: Tuple[str, ...] = ("school", "shop", "film")
_DATASETS_DIR = (
    Path(__file__).resolve().parents[2]
    / "frontend"
    / "src"
    / "practice"
    / "datasets"
)

_CREATE_TABLE_RE = re.compile(
    r"CREATE\s+TABLE\s+([A-Za-z_][A-Za-z0-9_]*)\s*\((.*?)\)\s*;",
    re.IGNORECASE | re.DOTALL,
)
_TABLE_CONSTRAINT_PREFIXES = (
    "PRIMARY KEY",
    "FOREIGN KEY",
    "UNIQUE",
    "CHECK",
    "CONSTRAINT",
)

FORBIDDEN_SQL_KEYWORDS = frozenset({
    "INSERT",
    "UPDATE",
    "DELETE",
    "CREATE",
    "DROP",
    "ALTER",
    "ATTACH",
    "DETACH",
    "PRAGMA",
    "VACUUM",
    "REINDEX",
    "ANALYZE",
    "BEGIN",
    "COMMIT",
    "ROLLBACK",
    "SAVEPOINT",
    "RELEASE",
    "EXPLAIN",
    "GRANT",
    "REVOKE",
})

_CLAUSE_STOPWORDS = frozenset({
    "WHERE",
    "JOIN",
    "INNER",
    "LEFT",
    "RIGHT",
    "FULL",
    "OUTER",
    "CROSS",
    "NATURAL",
    "ON",
    "USING",
    "GROUP",
    "HAVING",
    "ORDER",
    "LIMIT",
    "OFFSET",
    "UNION",
    "INTERSECT",
    "EXCEPT",
    "WINDOW",
    "VALUES",
    "SET",
})

_SQL_KEYWORDS = frozenset({
    "SELECT",
    "DISTINCT",
    "ALL",
    "FROM",
    "AS",
    "JOIN",
    "INNER",
    "LEFT",
    "RIGHT",
    "FULL",
    "OUTER",
    "CROSS",
    "NATURAL",
    "ON",
    "USING",
    "WHERE",
    "AND",
    "OR",
    "NOT",
    "IS",
    "NULL",
    "TRUE",
    "FALSE",
    "IN",
    "BETWEEN",
    "LIKE",
    "GLOB",
    "MATCH",
    "REGEXP",
    "ESCAPE",
    "CASE",
    "WHEN",
    "THEN",
    "ELSE",
    "END",
    "CAST",
    "EXISTS",
    "GROUP",
    "BY",
    "HAVING",
    "ORDER",
    "ASC",
    "DESC",
    "NULLS",
    "FIRST",
    "LAST",
    "LIMIT",
    "OFFSET",
    "UNION",
    "INTERSECT",
    "EXCEPT",
    "WITH",
    "RECURSIVE",
    "MATERIALIZED",
    "OVER",
    "PARTITION",
    "WINDOW",
    "ROWS",
    "RANGE",
    "GROUPS",
    "UNBOUNDED",
    "PRECEDING",
    "FOLLOWING",
    "CURRENT",
    "ROW",
    "EXCLUDE",
    "TIES",
    "NO",
    "OTHERS",
    "FILTER",
    "COLLATE",
    "NOCASE",
    "BINARY",
    "RTRIM",
    "ISNULL",
    "NOTNULL",
    "INTEGER",
    "INT",
    "REAL",
    "TEXT",
    "BLOB",
    "NUMERIC",
    "FLOAT",
    "DOUBLE",
    "BOOLEAN",
    "VARCHAR",
    "CHAR",
    "DATE",
    "TIME",
    "TIMESTAMP",
    "DATETIME",
    "ANY",
})


@dataclass(frozen=True)
class QAExample:
    """Validated read-only SQL example bound to one of the practice datasets."""

    dataset_id: str
    sql: str


@dataclass(frozen=True)
class DatasetSchemas:
    """Loaded DDL text and table->columns map for the public practice datasets."""

    ddl_prompt: str
    tables: Dict[str, Dict[str, FrozenSet[str]]]


def _parse_columns(body: str) -> FrozenSet[str]:
    cols: Set[str] = set()
    for raw_line in body.splitlines():
        line = raw_line.strip().rstrip(",").strip()
        if not line:
            continue
        upper = line.upper()
        if any(upper.startswith(pref) for pref in _TABLE_CONSTRAINT_PREFIXES):
            continue
        match = re.match(r'^["`\[]?([A-Za-z_][A-Za-z0-9_]*)["`\]]?', line)
        if match:
            cols.add(match.group(1).lower())
    return frozenset(cols)


@lru_cache(maxsize=1)
def get_dataset_schemas() -> DatasetSchemas:
    """Read CREATE TABLE definitions strictly from school.sql, shop.sql, and film.sql."""
    prompt_sections: List[str] = []
    tables_by_dataset: Dict[str, Dict[str, FrozenSet[str]]] = {}

    for dataset_id in DATASET_IDS:
        sql_path = _DATASETS_DIR / f"{dataset_id}.sql"
        content = sql_path.read_text(encoding="utf-8")
        ddl_blocks: List[str] = []
        table_map: Dict[str, FrozenSet[str]] = {}
        for match in _CREATE_TABLE_RE.finditer(content):
            ddl_blocks.append(match.group(0).strip())
            tbl_name = match.group(1).lower()
            table_map[tbl_name] = _parse_columns(match.group(2))
        tables_by_dataset[dataset_id] = table_map
        prompt_sections.append(f'Dataset "{dataset_id}":\n' + "\n\n".join(ddl_blocks))

    return DatasetSchemas(
        ddl_prompt="\n\n".join(prompt_sections),
        tables=tables_by_dataset,
    )


Token = Tuple[str, str]


def _tokenize_sql(sql: str) -> Optional[List[Token]]:
    """Lex SQLite SQL into tokens without executing it. Returns None on malformed syntax."""
    tokens: List[Token] = []
    i = 0
    n = len(sql)
    while i < n:
        ch = sql[i]
        if ch.isspace():
            i += 1
            continue
        # Line comment
        if sql.startswith("--", i):
            nl = sql.find("\n", i)
            i = n if nl == -1 else nl + 1
            continue
        # Block comment
        if sql.startswith("/*", i):
            end = sql.find("*/", i + 2)
            if end == -1:
                return None
            i = end + 2
            continue
        # Single-quoted string literal
        if ch == "'":
            i += 1
            start = i
            closed = False
            while i < n:
                if sql[i] == "'":
                    if i + 1 < n and sql[i + 1] == "'":
                        i += 2
                        continue
                    closed = True
                    tokens.append(("STRING", sql[start:i]))
                    i += 1
                    break
                i += 1
            if not closed:
                return None
            continue
        # Double-quoted or backtick identifier
        if ch in ('"', "`"):
            quote = ch
            i += 1
            start = i
            closed = False
            while i < n:
                if sql[i] == quote:
                    if i + 1 < n and sql[i + 1] == quote:
                        i += 2
                        continue
                    closed = True
                    ident = sql[start:i].strip()
                    if not ident:
                        return None
                    tokens.append(("IDENT", ident))
                    i += 1
                    break
                i += 1
            if not closed:
                return None
            continue
        # Bracketed identifier
        if ch == "[":
            end = sql.find("]", i + 1)
            if end == -1:
                return None
            ident = sql[i + 1 : end].strip()
            if not ident:
                return None
            tokens.append(("IDENT", ident))
            i = end + 1
            continue
        # Number
        if ch.isdigit() or (ch == "." and i + 1 < n and sql[i + 1].isdigit()):
            m = re.match(r"\d+(?:\.\d+)?|\.\d+", sql[i:])
            assert m is not None
            tokens.append(("NUMBER", m.group(0)))
            i += len(m.group(0))
            continue
        # Word
        if ch.isalpha() or ch == "_":
            m = re.match(r"[A-Za-z_][A-Za-z0-9_]*", sql[i:])
            assert m is not None
            tokens.append(("WORD", m.group(0)))
            i += len(m.group(0))
            continue
        # Punctuation and operators
        if ch == ";":
            tokens.append(("SEMI", ";"))
            i += 1
            continue
        if ch == ".":
            tokens.append(("DOT", "."))
            i += 1
            continue
        if ch == ",":
            tokens.append(("COMMA", ","))
            i += 1
            continue
        if ch == "(":
            tokens.append(("LPAREN", "("))
            i += 1
            continue
        if ch == ")":
            tokens.append(("RPAREN", ")"))
            i += 1
            continue
        if ch == "*":
            tokens.append(("STAR", "*"))
            i += 1
            continue
        if sql[i : i + 2] in ("<=", ">=", "<>", "!=", "||", "->"):
            tokens.append(("OP", sql[i : i + 2]))
            i += 2
            continue
        if ch in ("+", "-", "/", "%", "=", "<", ">", "~", "&", "|"):
            tokens.append(("OP", ch))
            i += 1
            continue
        return None
    return tokens


def validate_sql_example(
    raw_example: Any,
    schemas: Optional[DatasetSchemas] = None,
) -> Optional[QAExample]:
    """Validate that raw_example is a single read-only SELECT over a known dataset schema."""
    if not isinstance(raw_example, dict):
        return None
    dataset_id = raw_example.get("dataset_id")
    sql = raw_example.get("sql")
    if not isinstance(dataset_id, str) or dataset_id not in DATASET_IDS:
        return None
    if not isinstance(sql, str):
        return None
    clean_sql = sql.strip()
    if not clean_sql:
        return None

    tokens = _tokenize_sql(clean_sql)
    if not tokens:
        return None

    # Allow at most a single trailing semicolon; reject multiple statements.
    if tokens[-1][0] == "SEMI":
        tokens = tokens[:-1]
    if not tokens or any(kind == "SEMI" for kind, _ in tokens):
        return None

    first_kind, first_val = tokens[0]
    if first_kind != "WORD" or first_val.upper() not in ("SELECT", "WITH"):
        return None

    # Reject any DML, DDL, transaction, or admin keyword outside literals.
    has_select = False
    for idx, (kind, val) in enumerate(tokens):
        if kind == "WORD":
            up = val.upper()
            if up == "SELECT":
                has_select = True
            if up in FORBIDDEN_SQL_KEYWORDS:
                return None
            if up == "REPLACE" and not (
                idx + 1 < len(tokens) and tokens[idx + 1][0] == "LPAREN"
            ):
                return None
    if not has_select:
        return None

    loaded_schemas = schemas or get_dataset_schemas()
    dataset_tables = loaded_schemas.tables.get(dataset_id, {})

    cte_names: Set[str] = set()
    referenced_tables: Set[str] = set()
    alias_to_table: Dict[str, str] = {}
    output_aliases: Set[str] = set()
    table_decl_indices: Set[int] = set()
    alias_decl_indices: Set[int] = set()

    n = len(tokens)

    def _consume_table_ref(pos: int) -> Optional[int]:
        """Parse `<table_name> [[AS] alias]` starting at pos; return index after ref or None."""
        if pos >= n:
            return None
        kind, val = tokens[pos]
        if kind not in ("WORD", "IDENT"):
            return None
        tbl_lower = val.lower()
        if tbl_lower not in dataset_tables and tbl_lower not in cte_names:
            return None
        if tbl_lower in dataset_tables:
            referenced_tables.add(tbl_lower)
        table_decl_indices.add(pos)
        pos += 1
        if pos < n and tokens[pos][0] == "WORD" and tokens[pos][1].upper() == "AS":
            pos += 1
            if pos >= n or tokens[pos][0] not in ("WORD", "IDENT"):
                return None
            alias_to_table[tokens[pos][1].lower()] = tbl_lower
            alias_decl_indices.add(pos)
            pos += 1
        elif pos < n and tokens[pos][0] in ("WORD", "IDENT"):
            cand_up = tokens[pos][1].upper()
            if cand_up not in _CLAUSE_STOPWORDS and cand_up not in _SQL_KEYWORDS:
                alias_to_table[tokens[pos][1].lower()] = tbl_lower
                alias_decl_indices.add(pos)
                pos += 1
        return pos

    # Parse top-level CTE declarations: WITH [RECURSIVE] cte AS (...), ...
    idx = 0
    if tokens[0][1].upper() == "WITH":
        idx = 1
        if idx < n and tokens[idx][0] == "WORD" and tokens[idx][1].upper() == "RECURSIVE":
            idx += 1
        while idx < n:
            if tokens[idx][0] not in ("WORD", "IDENT"):
                return None
            cte_name = tokens[idx][1].lower()
            cte_names.add(cte_name)
            table_decl_indices.add(idx)
            idx += 1
            if idx < n and tokens[idx][0] == "LPAREN":
                depth = 1
                idx += 1
                while idx < n and depth > 0:
                    if tokens[idx][0] == "WORD" or tokens[idx][0] == "IDENT":
                        alias_decl_indices.add(idx)
                    elif tokens[idx][0] == "LPAREN":
                        depth += 1
                    elif tokens[idx][0] == "RPAREN":
                        depth -= 1
                    idx += 1
            if idx >= n or tokens[idx][0] != "WORD" or tokens[idx][1].upper() != "AS":
                return None
            idx += 1
            if idx >= n or tokens[idx][0] != "LPAREN":
                return None
            depth = 1
            idx += 1
            while idx < n and depth > 0:
                if tokens[idx][0] == "LPAREN":
                    depth += 1
                elif tokens[idx][0] == "RPAREN":
                    depth -= 1
                idx += 1
            if idx < n and tokens[idx][0] == "COMMA":
                idx += 1
                continue
            break

    # Walk FROM / JOIN clauses across all levels (including subqueries and CTE bodies).
    i = 0
    while i < n:
        kind, val = tokens[i]
        if kind == "WORD":
            up = val.upper()
            if up == "JOIN":
                nxt = i + 1
                if nxt < n and tokens[nxt][0] == "LPAREN":
                    i += 1
                    continue
                after = _consume_table_ref(nxt)
                if after is None:
                    return None
                i = after
                continue
            if up == "FROM":
                nxt = i + 1
                while nxt < n:
                    if tokens[nxt][0] == "LPAREN":
                        break
                    after = _consume_table_ref(nxt)
                    if after is None:
                        return None
                    if after < n and tokens[after][0] == "COMMA":
                        nxt = after + 1
                        continue
                    nxt = after
                    break
                i = nxt
                continue
        i += 1

    if not referenced_tables:
        return None

    # Record SELECT projection aliases (`AS alias`) outside CAST(... AS TYPE).
    for idx in range(n - 1):
        if tokens[idx][0] == "WORD" and tokens[idx][1].upper() == "AS":
            if idx + 1 in alias_decl_indices:
                continue
            if tokens[idx + 1][0] in ("WORD", "IDENT"):
                nxt_up = tokens[idx + 1][1].upper()
                if nxt_up not in _SQL_KEYWORDS and idx + 1 not in table_decl_indices:
                    output_aliases.add(tokens[idx + 1][1].lower())
                    alias_decl_indices.add(idx + 1)

    allowed_columns: Set[str] = set()
    for tbl in referenced_tables:
        allowed_columns.update(dataset_tables[tbl])

    # Validate qualified (q.col) and unqualified column references.
    idx = 0
    while idx < n:
        if idx in table_decl_indices or idx in alias_decl_indices:
            idx += 1
            continue
        kind, val = tokens[idx]
        if kind not in ("WORD", "IDENT"):
            idx += 1
            continue

        # Qualified reference: qualifier.column or qualifier.*
        if idx + 2 < n and tokens[idx + 1][0] == "DOT":
            qual = val.lower()
            target_tbl = alias_to_table.get(qual, qual)
            if target_tbl not in referenced_tables and target_tbl not in cte_names:
                return None
            col_kind, col_val = tokens[idx + 2]
            if col_kind == "STAR":
                idx += 3
                continue
            if col_kind not in ("WORD", "IDENT"):
                return None
            if target_tbl in dataset_tables and col_val.lower() not in dataset_tables[target_tbl]:
                return None
            idx += 3
            continue

        # Unqualified function call: func_name(...)
        if kind == "WORD" and idx + 1 < n and tokens[idx + 1][0] == "LPAREN":
            idx += 1
            continue

        up = val.upper()
        low = val.lower()
        if (
            up in _SQL_KEYWORDS
            or low in allowed_columns
            or low in referenced_tables
            or low in alias_to_table
            or low in cte_names
            or low in output_aliases
        ):
            idx += 1
            continue

        return None

    return QAExample(dataset_id=dataset_id, sql=clean_sql)
