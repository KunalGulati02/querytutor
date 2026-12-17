"""Schema DDL loading and lightweight read-only SQL validation for QA examples."""

from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path
import re
from typing import Any, List, Optional, Tuple

DATASET_IDS: Tuple[str, ...] = ("school", "shop", "film")
_DATASETS_DIR = (
    Path(__file__).resolve().parents[2]
    / "frontend"
    / "src"
    / "practice"
    / "datasets"
)

_CREATE_TABLE_RE = re.compile(
    r"CREATE\s+TABLE\s+[A-Za-z_][A-Za-z0-9_]*\s*\(.*?\)\s*;",
    re.IGNORECASE | re.DOTALL,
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


@dataclass(frozen=True)
class QAExample:
    """Validated read-only SQL example bound to one of the practice datasets."""

    dataset_id: str
    sql: str


@dataclass(frozen=True)
class DatasetSchemas:
    """Public CREATE TABLE DDL prompt text for the practice datasets."""

    ddl_prompt: str


@lru_cache(maxsize=1)
def get_dataset_schemas() -> DatasetSchemas:
    """Read CREATE TABLE definitions strictly from school.sql, shop.sql, and film.sql."""
    prompt_sections: List[str] = []
    for dataset_id in DATASET_IDS:
        sql_path = _DATASETS_DIR / f"{dataset_id}.sql"
        content = sql_path.read_text(encoding="utf-8")
        ddl_blocks = [m.group(0).strip() for m in _CREATE_TABLE_RE.finditer(content)]
        prompt_sections.append(f'Dataset "{dataset_id}":\n' + "\n\n".join(ddl_blocks))
    return DatasetSchemas(ddl_prompt="\n\n".join(prompt_sections))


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
        if sql.startswith("--", i):
            nl = sql.find("\n", i)
            i = n if nl == -1 else nl + 1
            continue
        if sql.startswith("/*", i):
            end = sql.find("*/", i + 2)
            if end == -1:
                return None
            i = end + 2
            continue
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
                    tokens.append(("IDENT", sql[start:i]))
                    i += 1
                    break
                i += 1
            if not closed:
                return None
            continue
        if ch == "[":
            end = sql.find("]", i + 1)
            if end == -1:
                return None
            tokens.append(("IDENT", sql[i + 1 : end]))
            i = end + 1
            continue
        if ch.isdigit() or (ch == "." and i + 1 < n and sql[i + 1].isdigit()):
            m = re.match(r"\d+(?:\.\d+)?|\.\d+", sql[i:])
            assert m is not None
            tokens.append(("NUMBER", m.group(0)))
            i += len(m.group(0))
            continue
        if ch.isalpha() or ch == "_":
            m = re.match(r"[A-Za-z_][A-Za-z0-9_]*", sql[i:])
            assert m is not None
            tokens.append(("WORD", m.group(0)))
            i += len(m.group(0))
            continue
        if ch == ";":
            tokens.append(("SEMI", ";"))
            i += 1
            continue
        if ch == "(":
            tokens.append(("LPAREN", "("))
            i += 1
            continue
        if ch in (".", ",", ")", "*") or ch in ("+", "-", "/", "%", "=", "<", ">", "!", "~", "&", "|"):
            tokens.append(("OTHER", ch))
            i += 1
            continue
        return None
    return tokens


def validate_sql_example(
    raw_example: Any,
    schemas: Optional[DatasetSchemas] = None,
) -> Optional[QAExample]:
    """Validate dataset_id, single SELECT/WITH statement, and absence of write/schema/admin keywords."""
    del schemas  # Table/column checks happen safely in the browser's read-only sqlite runtime.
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

    if tokens[-1][0] == "SEMI":
        tokens = tokens[:-1]
    if not tokens or any(kind == "SEMI" for kind, _ in tokens):
        return None

    first_kind, first_val = tokens[0]
    if first_kind != "WORD" or first_val.upper() not in ("SELECT", "WITH"):
        return None

    has_select = False
    for idx, (kind, val) in enumerate(tokens):
        if kind != "WORD":
            continue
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

    return QAExample(dataset_id=dataset_id, sql=clean_sql)
