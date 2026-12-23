import type { DatasetSchemaInfo, SchemaTableInfo } from './types';

function stripSqlCommentsAndStrings(sql: string): string {
  let out = '';
  let i = 0;
  const n = sql.length;
  while (i < n) {
    const ch = sql[i];
    if (sql.startsWith('--', i)) {
      const nl = sql.indexOf('\n', i);
      i = nl === -1 ? n : nl + 1;
      out += ' ';
      continue;
    }
    if (sql.startsWith('/*', i)) {
      const end = sql.indexOf('*/', i + 2);
      i = end === -1 ? n : end + 2;
      out += ' ';
      continue;
    }
    if (ch === "'") {
      i += 1;
      while (i < n) {
        if (sql[i] === "'") {
          if (sql[i + 1] === "'") {
            i += 2;
            continue;
          }
          i += 1;
          break;
        }
        i += 1;
      }
      out += ' ';
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

/** Extract dataset tables referenced by a read-only SQL query in appearance order. */
export function extractReadTablesForSql(
  sql: string,
  schema: DatasetSchemaInfo,
): SchemaTableInfo[] {
  const byName = new Map(schema.tables.map((t) => [t.name.toLowerCase(), t]));
  const stripped = stripSqlCommentsAndStrings(sql);
  const tokens = stripped.match(/[A-Za-z_][A-Za-z0-9_]*/g) ?? [];
  const seen = new Set<string>();
  const matched: SchemaTableInfo[] = [];

  for (let i = 0; i < tokens.length; i += 1) {
    const lower = tokens[i].toLowerCase();
    const tbl = byName.get(lower);
    if (!tbl || seen.has(lower)) {
      continue;
    }
    seen.add(lower);
    matched.push(tbl);
  }
  return matched;
}
