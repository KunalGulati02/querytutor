import {
  AlertCircle,
  BookOpen,
  CheckCircle2,
  Clock,
  ShieldAlert,
  Terminal,
  XCircle,
} from "lucide-react";
import type { Exercise, GradeResult, ResultPreview, RunResult, SqlCellValue } from "../practice/types";
import { SqlText } from "./SqlText";
import { TopoMap } from "./TopoMap";
import { Chip, ScrollableRegion } from "./ui";

export type PracticePanelState =
  | { kind: "empty" }
  | { kind: "running"; mode: "run" | "submit" }
  | { kind: "run"; runResult: RunResult }
  | { kind: "grade"; gradeResult: GradeResult };

interface PracticeResultPanelProps {
  exercise: Exercise;
  state: PracticePanelState;
  onOpenSource: (exercise: Exercise) => void;
  sourceLoading?: boolean;
}

export function formatCellValue(cell: SqlCellValue): string {
  if (cell === null) return "NULL";
  if (cell instanceof Uint8Array) return `<BLOB ${cell.length}B>`;
  return String(cell);
}

export function describeAllowedStatements(exercise: Exercise): string {
  if (exercise.allowed_ddl && exercise.allowed_ddl.length > 0 && !exercise.allow_mutation) {
    return `Allowed in this exercise: ${exercise.allowed_ddl.join(", ")}. Schema drops, table alterations, and PRAGMA are blocked.`;
  }
  if (exercise.allow_mutation) {
    return "Allowed in this exercise: INSERT, UPDATE, DELETE, and transaction statements (BEGIN, COMMIT, ROLLBACK, SAVEPOINT, RELEASE). DDL and PRAGMA are blocked.";
  }
  return "Allowed in this exercise: a single SELECT (or WITH ... SELECT) query. Data changes, DDL, and PRAGMA statements are blocked.";
}

function ResultPreviewTable({
  preview,
  caption,
}: {
  preview: ResultPreview;
  caption: string;
}) {
  const regionLabel = preview.tableName
    ? `${preview.tableName} result, scrollable table`
    : `${caption}, scrollable table`;
  return (
    <div className="rounded-md border border-border bg-surface-card min-w-0 w-full max-w-full shrink-0">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-surface-low px-3 py-2 rounded-t-md">
        <span className="text-label-md text-ink break-words">
          {preview.tableName ? `Table: ${preview.tableName}` : caption}
        </span>
        <span className="font-mono text-label-sm text-ink-subtle shrink-0">
          {preview.rows.length < preview.rowCount
            ? `First ${preview.rows.length} of ${preview.rowCount} rows`
            : `${preview.rowCount} ${preview.rowCount === 1 ? "row" : "rows"}`}
        </span>
      </div>
      <ScrollableRegion ariaLabel={regionLabel} fadeSurface="card" maxHeightClassName="max-h-64">
        <table className="w-max min-w-full border-collapse text-left font-mono text-code-md">
          <caption className="sr-only">{caption}</caption>
          <thead className="sticky top-0 bg-surface-low border-b border-border">
            <tr>
              {preview.columns.map((col, idx) => (
                <th
                  key={`${col}-${idx}`}
                  scope="col"
                  className="px-3 py-2 text-label-sm font-semibold text-ink whitespace-nowrap border-r last:border-r-0 border-border"
                >
                  {col}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {preview.rows.length === 0 ? (
              <tr>
                <td
                  colSpan={Math.max(preview.columns.length, 1)}
                  className="px-3 py-3 text-body-sm font-sans text-ink-subtle"
                >
                  0 rows returned
                </td>
              </tr>
            ) : (
              preview.rows.map((row, rIdx) => (
                <tr
                  key={rIdx}
                  className="border-b last:border-b-0 border-border hover:bg-surface-low"
                >
                  {row.map((cell, cIdx) => (
                    <td
                      key={cIdx}
                      className={`px-3 py-1 whitespace-nowrap border-r last:border-r-0 border-border ${
                        cell === null ? "italic text-ink-subtle" : "text-ink"
                      }`}
                    >
                      {formatCellValue(cell)}
                    </td>
                  ))}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </ScrollableRegion>
    </div>
  );
}

export function PracticeResultPanel({
  exercise,
  state,
  onOpenSource,
  sourceLoading = false,
}: PracticeResultPanelProps) {
  if (state.kind === "empty") {
    return (
      <div className="rounded-lg border border-border bg-surface-low p-6 flex flex-col items-start gap-2">
        <div className="flex items-center gap-2 text-ink">
          <Terminal className="h-4 w-4 text-ink-muted" aria-hidden="true" />
          <span className="text-headline-sm">Ready to run</span>
        </div>
        <p className="text-body-sm text-ink-muted">
          Click Run (or press Ctrl+Enter) to preview query output on the visible dataset, or Submit to grade against all test cases.
        </p>
      </div>
    );
  }

  if (state.kind === "running") {
    return (
      <div className="overflow-hidden rounded-lg border border-border bg-surface-card shadow-sm">
        <div className="h-28 w-full">
          <TopoMap
            seed={`${exercise.id}-${state.mode}`}
            width={640}
            height={112}
            density={8}
            animated
            showMarker
            variant="loading"
            className="h-full w-full"
          />
        </div>
        <div className="border-t border-border bg-surface-card px-4 py-3 flex items-center gap-2">
          <span className="h-2 w-2 rounded-full bg-accent animate-pulse" aria-hidden="true" />
          <span className="text-body-sm font-medium text-ink">
            {state.mode === "submit"
              ? "Grading submission against visible and hidden datasets..."
              : "Executing SQL against fresh sample data..."}
          </span>
        </div>
      </div>
    );
  }

  // Normalize run vs grade error states cleanly
  const status = state.kind === "run" ? state.runResult.status : state.gradeResult.status;
  const message = state.kind === "run" ? state.runResult.message : state.gradeResult.message;
  const errorPosition =
    state.kind === "run" ? state.runResult.errorPosition : state.gradeResult.errorPosition;
  const durationMs =
    state.kind === "run" ? state.runResult.durationMs : state.gradeResult.durationMs;

  if (status === "sql_error") {
    return (
      <div
        role="alert"
        className="rounded-lg border border-error bg-error-tint p-4 text-error-tint-text flex flex-col gap-2"
      >
        <div className="flex items-center justify-between gap-2">
          <span className="flex items-center gap-2 text-headline-sm">
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>SQL Error</span>
          </span>
          <span className="font-mono text-label-sm">{durationMs} ms</span>
        </div>
        <p className="text-body-sm font-medium break-words">{message}</p>
        {errorPosition && (
          <p className="font-mono text-label-sm">
            Line {errorPosition.line}, column {errorPosition.column}
            {errorPosition.near ? ` (near "${errorPosition.near}")` : ""}
          </p>
        )}
      </div>
    );
  }

  if (status === "blocked") {
    return (
      <div
        role="alert"
        className="rounded-lg border border-error bg-error-tint p-4 text-error-tint-text flex flex-col gap-2"
      >
        <div className="flex items-center gap-2 text-headline-sm">
          <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>Blocked Statement</span>
        </div>
        <p className="text-body-sm font-medium break-words">{message}</p>
        <p className="text-body-sm">{describeAllowedStatements(exercise)}</p>
      </div>
    );
  }

  if (status === "timeout") {
    return (
      <div
        role="alert"
        className="rounded-lg border border-error bg-error-tint p-4 text-error-tint-text flex flex-col gap-2"
      >
        <div className="flex items-center justify-between gap-2">
          <span className="flex items-center gap-2 text-headline-sm">
            <Clock className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>Query Timed Out</span>
          </span>
          <span className="font-mono text-label-sm">{durationMs} ms</span>
        </div>
        <p className="text-body-sm font-medium">{message}</p>
      </div>
    );
  }

  if (state.kind === "run") {
    const { result, affectedTables } = state.runResult;
    return (
      <div className="flex flex-col gap-3 min-w-0">
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-surface-low px-4 py-2">
          <span className="text-body-sm font-medium text-ink">{message}</span>
          <div className="flex items-center gap-2">
            <Chip tone="neutral">Run preview</Chip>
            <span className="font-mono text-label-sm text-ink-subtle">{durationMs} ms</span>
          </div>
        </div>
        {result && <ResultPreviewTable preview={result} caption="Query preview results" />}
        {affectedTables &&
          affectedTables.map((tbl) => (
            <ResultPreviewTable
              key={tbl.tableName ?? "table"}
              preview={tbl}
              caption={`Resulting rows for ${tbl.tableName ?? "table"}`}
            />
          ))}
      </div>
    );
  }

  const grade = state.gradeResult;
  if (grade.passed) {
    return (
      <div className="flex flex-col gap-4 min-w-0">
        <div className="rounded-lg border border-success bg-success-tint p-4 text-success-tint-text flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="flex items-center gap-2 text-headline-sm">
              <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>Correct</span>
            </span>
            <span className="font-mono text-label-sm">{durationMs} ms</span>
          </div>
          <p className="text-body-sm font-medium">{grade.message}</p>
        </div>

        <div className="rounded-lg border border-border bg-surface-low p-4 flex flex-col gap-3">
          <div className="flex items-center gap-2 text-headline-sm text-ink">
            <BookOpen className="h-4 w-4 text-accent shrink-0" aria-hidden="true" />
            <span>Why this works</span>
          </div>
          <p className="text-body-sm text-ink leading-relaxed break-words">
            <SqlText text={exercise.explanation} />
          </p>
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <span className="font-mono text-label-sm uppercase text-ink-subtle">Source</span>
            <button
              type="button"
              disabled={sourceLoading}
              onClick={() => onOpenSource(exercise)}
              className="inline-flex min-h-10 sm:min-h-0 max-w-full items-center gap-1 rounded-full border border-border bg-surface-card px-3 py-2 sm:py-1 text-left font-mono text-label-sm text-ink-muted hover:bg-surface-high hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              <span className="shrink-0 font-semibold text-accent">[1]</span>
              <span className="break-words">
                {exercise.source.page_title} — {exercise.source.heading_path}
              </span>
            </button>
          </div>
        </div>

        {grade.actual && (
          <ResultPreviewTable preview={grade.actual} caption="Your query output" />
        )}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4 min-w-0">
      <div
        role="alert"
        className="rounded-lg border border-error bg-error-tint p-4 text-error-tint-text flex flex-col gap-2"
      >
        <div className="flex items-center justify-between gap-2">
          <span className="flex items-center gap-2 text-headline-sm">
            <XCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>Incorrect</span>
          </span>
          <span className="font-mono text-label-sm">{durationMs} ms</span>
        </div>
        <p className="text-body-sm font-medium break-words">{grade.message}</p>
      </div>

      {(grade.expected || grade.actual) && (
        <div className="grid grid-cols-1 2xl:grid-cols-2 gap-3 min-w-0">
          {grade.expected && (
            <ResultPreviewTable
              preview={grade.expected}
              caption="Expected output (first 10 rows)"
            />
          )}
          {grade.actual && (
            <ResultPreviewTable
              preview={grade.actual}
              caption="Actual output (first 10 rows)"
            />
          )}
        </div>
      )}
    </div>
  );
}
