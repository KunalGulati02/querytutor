import type { ReactNode } from "react";

export interface SqlTextSegment {
  kind: "text" | "code";
  value: string;
}

// Match explicit backtick code spans, SQL aggregate/function calls (e.g. COUNT(*)),
// uppercase multi-word or single SQL keywords, string literals, and snake_case identifiers.
// Never interprets '*' or '_' as Markdown emphasis.
const SQL_FRAGMENT_RE =
  /(`[^`\n]+`|\b(?:COUNT|SUM|AVG|MIN|MAX|TOTAL|COALESCE)\s*\([^)\n]*\)|'(?:[^'\n]|'')*'|\b(?:CREATE UNIQUE INDEX|CREATE INDEX|ROLLBACK TO SAVEPOINT|ROLLBACK TO|INSERT INTO|DELETE FROM|ORDER BY|GROUP BY|LEFT JOIN|INNER JOIN|CROSS JOIN|IS NOT NULL|IS NULL|NOT NULL|NOT IN|NOT EXISTS|IF NOT EXISTS|INDEXED BY|SELECT DISTINCT)\b|\b(?:SELECT|FROM|WHERE|HAVING|JOIN|LIMIT|OFFSET|BETWEEN|DISTINCT|UNION|WITH|INSERT|UPDATE|DELETE|BEGIN|COMMIT|ROLLBACK|SAVEPOINT|RELEASE|VALUES|SET|ASC|DESC|NULL|IN|IS|AND|OR|AS|ON)\b|\b[a-z][a-z0-9]*(?:_[a-z0-9]+)+\b)/g;

export function splitSqlTextSegments(text: string): SqlTextSegment[] {
  if (!text) return [];
  const segments: SqlTextSegment[] = [];
  let lastIndex = 0;

  for (const match of text.matchAll(SQL_FRAGMENT_RE)) {
    const idx = match.index ?? 0;
    const raw = match[0];
    if (idx > lastIndex) {
      segments.push({ kind: "text", value: text.slice(lastIndex, idx) });
    }
    const cleanCode =
      raw.startsWith("`") && raw.endsWith("`") && raw.length >= 2
        ? raw.slice(1, -1)
        : raw;
    segments.push({ kind: "code", value: cleanCode });
    lastIndex = idx + raw.length;
  }

  if (lastIndex < text.length) {
    segments.push({ kind: "text", value: text.slice(lastIndex) });
  }

  return segments;
}

export function SqlText({ text, className }: { text: string; className?: string }): ReactNode {
  const segments = splitSqlTextSegments(text);
  return (
    <span className={className}>
      {segments.map((seg, i) =>
        seg.kind === "code" ? (
          <code
            key={i}
            className="rounded-sm border border-border bg-surface px-1 font-mono text-code-md text-accent"
          >
            {seg.value}
          </code>
        ) : (
          <span key={i}>{seg.value}</span>
        ),
      )}
    </span>
  );
}
