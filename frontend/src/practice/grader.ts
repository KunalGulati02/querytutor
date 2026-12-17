import type { Database, SqlJsStatic } from 'sql.js';
import { findMissingRequiredStatement, validateLearnerSql } from './sqlValidation';
import type {
  DatasetId,
  DatasetSchemaInfo,
  Exercise,
  GradeMode,
  GradeResult,
  ResultPreview,
  RunResult,
  SchemaColumnInfo,
  SchemaIndexInfo,
  SchemaTableInfo,
  SqlCellValue,
  SqlErrorPosition,
} from './types';

const MAX_GRADE_PREVIEW_ROWS = 10;
const MAX_RUN_PREVIEW_ROWS = 50;

interface TableResult {
  columns: string[];
  rows: SqlCellValue[][];
}

interface IndexDefinition {
  name: string;
  table: string;
  unique: number;
  columns: string[];
}

export function extractSqlErrorPosition(message: string, sql: string): SqlErrorPosition | undefined {
  const tokenMatch =
    /near\s+"([^"]+)"/i.exec(message) ??
    /no such column:\s*([^\s.]+)/i.exec(message) ??
    /no such table:\s*([^\s.]+)/i.exec(message);
  if (!tokenMatch) {
    return undefined;
  }
  const near = tokenMatch[1].replace(/[.;,]+$/, '');
  const idx = sql.toLowerCase().indexOf(near.toLowerCase());
  if (idx === -1) {
    return { line: 1, column: 1, near };
  }
  const prefix = sql.slice(0, idx);
  const lines = prefix.split('\n');
  return {
    line: lines.length,
    column: lines[lines.length - 1].length + 1,
    near,
  };
}

export function formatSqlError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  const cleaned = raw.replace(/^Error:\s*/i, '').trim();
  if (!cleaned) {
    return 'SQL execution failed with an unknown syntax or runtime error.';
  }
  if (/no such column:\s*(.+)/i.test(cleaned)) {
    return `SQL error: ${cleaned}. Check the table columns in the schema.`;
  }
  if (/no such table:\s*(.+)/i.test(cleaned)) {
    return `SQL error: ${cleaned}. Check the table names for this dataset.`;
  }
  if (/syntax error/i.test(cleaned)) {
    return `SQL syntax error: ${cleaned}.`;
  }
  return `SQL error: ${cleaned}`;
}

export function valuesEqual(a: SqlCellValue, b: SqlCellValue): boolean {
  if (a === null || b === null) {
    return a === null && b === null;
  }
  if (typeof a === 'number' && typeof b === 'number') {
    if (Number.isNaN(a) && Number.isNaN(b)) {
      return true;
    }
    return Math.abs(a - b) <= 1e-9;
  }
  if (a instanceof Uint8Array && b instanceof Uint8Array) {
    if (a.length !== b.length) {
      return false;
    }
    for (let i = 0; i < a.length; i += 1) {
      if (a[i] !== b[i]) {
        return false;
      }
    }
    return true;
  }
  return a === b;
}

function compareCellsForSort(a: SqlCellValue, b: SqlCellValue): number {
  const rank = (v: SqlCellValue): number => {
    if (v === null) return 0;
    if (typeof v === 'number') return 1;
    if (typeof v === 'string') return 2;
    return 3;
  };
  const ra = rank(a);
  const rb = rank(b);
  if (ra !== rb) {
    return ra - rb;
  }
  if (a === null && b === null) {
    return 0;
  }
  if (typeof a === 'number' && typeof b === 'number') {
    if (Math.abs(a - b) <= 1e-9) {
      return 0;
    }
    return a < b ? -1 : 1;
  }
  if (typeof a === 'string' && typeof b === 'string') {
    return a < b ? -1 : a > b ? 1 : 0;
  }
  if (a instanceof Uint8Array && b instanceof Uint8Array) {
    const len = Math.min(a.length, b.length);
    for (let i = 0; i < len; i += 1) {
      if (a[i] !== b[i]) {
        return a[i] - b[i];
      }
    }
    return a.length - b.length;
  }
  return 0;
}

function compareRowsForSort(a: SqlCellValue[], b: SqlCellValue[]): number {
  const len = Math.min(a.length, b.length);
  for (let i = 0; i < len; i += 1) {
    const cmp = compareCellsForSort(a[i], b[i]);
    if (cmp !== 0) {
      return cmp;
    }
  }
  return a.length - b.length;
}

function sortRowsCanonically(rows: SqlCellValue[][]): SqlCellValue[][] {
  return [...rows].sort(compareRowsForSort);
}

function makePreview(
  result: TableResult,
  tableName?: string,
  maxRows: number = MAX_GRADE_PREVIEW_ROWS,
): ResultPreview {
  return {
    ...(tableName ? { tableName } : {}),
    columns: [...result.columns],
    rows: result.rows.slice(0, maxRows),
    rowCount: result.rows.length,
  };
}

function executeSelectQuery(db: Database, sql: string): TableResult {
  const stmt = db.prepare(sql);
  try {
    const columns = stmt.getColumnNames();
    const rows: SqlCellValue[][] = [];
    while (stmt.step()) {
      rows.push(stmt.get());
    }
    return { columns, rows };
  } finally {
    stmt.free();
  }
}

function snapshotTables(db: Database): Map<string, TableResult> {
  const meta = executeSelectQuery(
    db,
    "SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name ASC;",
  );
  const snapshots = new Map<string, TableResult>();
  for (const row of meta.rows) {
    const tableName = String(row[0]);
    const escaped = tableName.replace(/"/g, '""');
    const data = executeSelectQuery(db, `SELECT * FROM "${escaped}";`);
    snapshots.set(tableName, {
      columns: data.columns,
      rows: sortRowsCanonically(data.rows),
    });
  }
  return snapshots;
}

function extractIndexDefinitions(db: Database): IndexDefinition[] {
  const idxRows = executeSelectQuery(
    db,
    "SELECT name, tbl_name FROM sqlite_schema WHERE type = 'index' AND tbl_name NOT LIKE 'sqlite_%' ORDER BY name ASC;",
  );
  const uniquenessByName = new Map<string, number>();
  const seenTables = new Set<string>();
  for (const row of idxRows.rows) {
    const table = String(row[1]);
    if (seenTables.has(table)) continue;
    seenTables.add(table);
    const escapedTable = table.replace(/"/g, '""');
    const listRes = executeSelectQuery(db, `PRAGMA index_list("${escapedTable}");`);
    const nameCol = listRes.columns.indexOf('name');
    const uniqueCol = listRes.columns.indexOf('unique');
    for (const item of listRes.rows) {
      if (nameCol >= 0 && uniqueCol >= 0) {
        uniquenessByName.set(String(item[nameCol]), Number(item[uniqueCol]));
      }
    }
  }

  const defs: IndexDefinition[] = [];
  for (const row of idxRows.rows) {
    const name = String(row[0]);
    const table = String(row[1]);
    const escapedName = name.replace(/"/g, '""');
    const infoRes = executeSelectQuery(db, `PRAGMA index_info("${escapedName}");`);
    const colNameIdx = infoRes.columns.indexOf('name');
    const seqNoIdx = infoRes.columns.indexOf('seqno');
    const sortedCols = [...infoRes.rows].sort(
      (a, b) => Number(a[seqNoIdx] ?? 0) - Number(b[seqNoIdx] ?? 0),
    );
    const columns = sortedCols.map((c) => (c[colNameIdx] === null ? '(expr)' : String(c[colNameIdx])));
    defs.push({
      name,
      table,
      unique: uniquenessByName.get(name) ?? 0,
      columns,
    });
  }

  return defs;
}

function indexDefsToTable(defs: IndexDefinition[]): TableResult {
  return {
    columns: ['name', 'table', 'unique', 'columns'],
    rows: defs.map((d) => [d.name, d.table, d.unique ? 'UNIQUE' : 'NON-UNIQUE', d.columns.join(', ')]),
  };
}

function rowsMatch(
  expectedRows: SqlCellValue[][],
  actualRows: SqlCellValue[][],
  ordered: boolean,
): boolean {
  if (expectedRows.length !== actualRows.length) {
    return false;
  }
  const left = ordered ? expectedRows : sortRowsCanonically(expectedRows);
  const right = ordered ? actualRows : sortRowsCanonically(actualRows);
  for (let i = 0; i < left.length; i += 1) {
    const lRow = left[i];
    const rRow = right[i];
    if (lRow.length !== rRow.length) {
      return false;
    }
    for (let j = 0; j < lRow.length; j += 1) {
      if (!valuesEqual(lRow[j], rRow[j])) {
        return false;
      }
    }
  }
  return true;
}

function createFreshDatabase(SQL: SqlJsStatic, datasetSql: string): Database {
  const db = new SQL.Database();
  db.exec(datasetSql);
  return db;
}

function hasOpenTransaction(db: Database): boolean {
  try {
    db.exec('BEGIN; ROLLBACK;');
    return false;
  } catch {
    return true;
  }
}

function resolveGradeMode(exercise: Exercise): GradeMode {
  if (exercise.grade_mode) {
    return exercise.grade_mode;
  }
  if (!exercise.allow_mutation && exercise.allowed_ddl && exercise.allowed_ddl.length > 0) {
    return 'index_definitions';
  }
  if (exercise.allow_mutation) {
    return 'table_state';
  }
  return 'result_set';
}

function checkRequiredStatements(
  exercise: Exercise,
  learnerSql: string,
  startedAt: number,
  expectedPreview?: ResultPreview,
): GradeResult | null {
  if (!exercise.required_statements || exercise.required_statements.length === 0) {
    return null;
  }
  const missing = findMissingRequiredStatement(learnerSql, exercise.required_statements);
  if (!missing) {
    return null;
  }
  return {
    status: 'wrong_answer',
    passed: false,
    missingStatement: missing,
    message: `Missing required statement: ${missing}. Include ${exercise.required_statements.join(', ')} in order.`,
    ...(expectedPreview ? { expected: expectedPreview } : {}),
    durationMs: Math.round(performance.now() - startedAt),
  };
}

function gradeSelectSingle(
  SQL: SqlJsStatic,
  datasetSql: string,
  exercise: Exercise,
  learnerSql: string,
  startedAt: number,
): GradeResult {
  let expected: TableResult;
  const refDb = createFreshDatabase(SQL, datasetSql);
  try {
    expected = executeSelectQuery(refDb, exercise.reference_solution);
  } finally {
    refDb.close();
  }

  let actual: TableResult;
  const learnerDb = createFreshDatabase(SQL, datasetSql);
  try {
    actual = executeSelectQuery(learnerDb, learnerSql);
  } catch (err) {
    const message = formatSqlError(err);
    return {
      status: 'sql_error',
      passed: false,
      message,
      errorPosition: extractSqlErrorPosition(message, learnerSql),
      expected: makePreview(expected),
      durationMs: Math.round(performance.now() - startedAt),
    };
  } finally {
    learnerDb.close();
  }

  const reqFailure = checkRequiredStatements(exercise, learnerSql, startedAt, makePreview(expected));
  if (reqFailure) {
    return reqFailure;
  }

  const expectedPreview = makePreview(expected);
  const actualPreview = makePreview(actual);

  if (actual.columns.length !== expected.columns.length) {
    return {
      status: 'wrong_answer',
      passed: false,
      message: `Expected ${expected.columns.length} column(s), but your query returned ${actual.columns.length}.`,
      expected: expectedPreview,
      actual: actualPreview,
      durationMs: Math.round(performance.now() - startedAt),
    };
  }

  if (exercise.check_column_aliases) {
    const mismatch = expected.columns.some((col, idx) => actual.columns[idx] !== col);
    if (mismatch) {
      return {
        status: 'wrong_answer',
        passed: false,
        message: `Column names do not match expected aliases (${expected.columns.join(', ')}).`,
        expected: expectedPreview,
        actual: actualPreview,
        durationMs: Math.round(performance.now() - startedAt),
      };
    }
  }

  if (actual.rows.length !== expected.rows.length) {
    return {
      status: 'wrong_answer',
      passed: false,
      message: `Expected ${expected.rows.length} row(s), but your query returned ${actual.rows.length}.`,
      expected: expectedPreview,
      actual: actualPreview,
      durationMs: Math.round(performance.now() - startedAt),
    };
  }

  if (!rowsMatch(expected.rows, actual.rows, exercise.ordered)) {
    const reason = exercise.ordered
      ? 'Row values or row ordering do not match the expected output.'
      : 'Row values or duplicate row counts do not match the expected output.';
    return {
      status: 'wrong_answer',
      passed: false,
      message: reason,
      expected: expectedPreview,
      actual: actualPreview,
      durationMs: Math.round(performance.now() - startedAt),
    };
  }

  return {
    status: 'passed',
    passed: true,
    message: 'Correct! Your query output matches the expected result.',
    actual: actualPreview,
    durationMs: Math.round(performance.now() - startedAt),
  };
}

function gradeMutationSingle(
  SQL: SqlJsStatic,
  datasetSql: string,
  exercise: Exercise,
  learnerSql: string,
  startedAt: number,
): GradeResult {
  let expectedTables: Map<string, TableResult>;
  const refDb = createFreshDatabase(SQL, datasetSql);
  try {
    refDb.exec(exercise.reference_solution);
    expectedTables = snapshotTables(refDb);
  } finally {
    refDb.close();
  }

  let actualTables: Map<string, TableResult>;
  const learnerDb = createFreshDatabase(SQL, datasetSql);
  try {
    learnerDb.exec(learnerSql);
    if (hasOpenTransaction(learnerDb)) {
      return {
        status: 'wrong_answer',
        passed: false,
        message: 'Transaction was left open. End your transaction with COMMIT or ROLLBACK.',
        durationMs: Math.round(performance.now() - startedAt),
      };
    }
    actualTables = snapshotTables(learnerDb);
  } catch (err) {
    const message = formatSqlError(err);
    return {
      status: 'sql_error',
      passed: false,
      message,
      errorPosition: extractSqlErrorPosition(message, learnerSql),
      durationMs: Math.round(performance.now() - startedAt),
    };
  } finally {
    learnerDb.close();
  }

  const reqFailure = checkRequiredStatements(exercise, learnerSql, startedAt);
  if (reqFailure) {
    return reqFailure;
  }

  for (const [tableName, expectedTable] of expectedTables.entries()) {
    const actualTable = actualTables.get(tableName);
    if (!actualTable) {
      return {
        status: 'wrong_answer',
        passed: false,
        message: `Table "${tableName}" is missing after running your statements.`,
        expected: makePreview(expectedTable, tableName),
        durationMs: Math.round(performance.now() - startedAt),
      };
    }
    if (!rowsMatch(expectedTable.rows, actualTable.rows, false)) {
      return {
        status: 'wrong_answer',
        passed: false,
        message: `Table "${tableName}" contents do not match the expected final state.`,
        expected: makePreview(expectedTable, tableName),
        actual: makePreview(actualTable, tableName),
        durationMs: Math.round(performance.now() - startedAt),
      };
    }
  }

  return {
    status: 'passed',
    passed: true,
    message: 'Correct! Resulting database tables match the expected state.',
    durationMs: Math.round(performance.now() - startedAt),
  };
}

function gradeIndexDefinitionsSingle(
  SQL: SqlJsStatic,
  datasetSql: string,
  exercise: Exercise,
  learnerSql: string,
  startedAt: number,
): GradeResult {
  let baselineDefs: IndexDefinition[];
  const baseDb = createFreshDatabase(SQL, datasetSql);
  try {
    baselineDefs = extractIndexDefinitions(baseDb);
  } finally {
    baseDb.close();
  }

  let expectedDefs: IndexDefinition[];
  const refDb = createFreshDatabase(SQL, datasetSql);
  try {
    refDb.exec(exercise.reference_solution);
    expectedDefs = extractIndexDefinitions(refDb);
  } finally {
    refDb.close();
  }

  let actualDefs: IndexDefinition[];
  const learnerDb = createFreshDatabase(SQL, datasetSql);
  try {
    learnerDb.exec(learnerSql);
    actualDefs = extractIndexDefinitions(learnerDb);
  } catch (err) {
    const message = formatSqlError(err);
    return {
      status: 'sql_error',
      passed: false,
      message,
      errorPosition: extractSqlErrorPosition(message, learnerSql),
      expected: makePreview(indexDefsToTable(expectedDefs), 'sqlite_schema (indexes)'),
      durationMs: Math.round(performance.now() - startedAt),
    };
  } finally {
    learnerDb.close();
  }

  const reqFailure = checkRequiredStatements(
    exercise,
    learnerSql,
    startedAt,
    makePreview(indexDefsToTable(expectedDefs), 'sqlite_schema (indexes)'),
  );
  if (reqFailure) {
    return reqFailure;
  }

  const expectedTable = indexDefsToTable(expectedDefs);
  const actualTable = indexDefsToTable(actualDefs);
  const expectedPreview = makePreview(expectedTable, 'sqlite_schema (indexes)');
  const actualPreview = makePreview(actualTable, 'sqlite_schema (indexes)');

  const baselineSig = JSON.stringify(baselineDefs);
  const actualSig = JSON.stringify(actualDefs);
  if (actualSig === baselineSig && actualSig !== JSON.stringify(expectedDefs)) {
    return {
      status: 'wrong_answer',
      passed: false,
      message: 'No new index was created in the schema.',
      expected: expectedPreview,
      actual: actualPreview,
      durationMs: Math.round(performance.now() - startedAt),
    };
  }

  const matches =
    expectedDefs.length === actualDefs.length &&
    expectedDefs.every((exp, i) => {
      const act = actualDefs[i];
      return (
        exp.name === act.name &&
        exp.table === act.table &&
        exp.unique === act.unique &&
        exp.columns.length === act.columns.length &&
        exp.columns.every((c, j) => c === act.columns[j])
      );
    });

  if (!matches) {
    return {
      status: 'wrong_answer',
      passed: false,
      message: 'Schema index definitions (name, table, columns, or uniqueness) do not match the expected indexes.',
      expected: expectedPreview,
      actual: actualPreview,
      durationMs: Math.round(performance.now() - startedAt),
    };
  }

  return {
    status: 'passed',
    passed: true,
    message: 'Correct! Schema index definitions match the expected indexes.',
    actual: actualPreview,
    durationMs: Math.round(performance.now() - startedAt),
  };
}

function gradeSingleVariant(
  SQL: SqlJsStatic,
  datasetSql: string,
  exercise: Exercise,
  learnerSql: string,
  startedAt: number,
): GradeResult {
  const mode = resolveGradeMode(exercise);
  if (mode === 'index_definitions') {
    return gradeIndexDefinitionsSingle(SQL, datasetSql, exercise, learnerSql, startedAt);
  }
  if (mode === 'table_state') {
    return gradeMutationSingle(SQL, datasetSql, exercise, learnerSql, startedAt);
  }
  return gradeSelectSingle(SQL, datasetSql, exercise, learnerSql, startedAt);
}

export function gradeExerciseSync(
  SQL: SqlJsStatic,
  visibleDatasetSql: string,
  exercise: Exercise,
  learnerSql: string,
  hiddenDatasetSql?: string,
): GradeResult {
  const startedAt = performance.now();
  const validation = validateLearnerSql(learnerSql, {
    allowMutation: exercise.allow_mutation,
    allowedDdl: exercise.allowed_ddl,
  });
  if (!validation.ok) {
    return {
      status: 'blocked',
      passed: false,
      message: validation.message ?? 'Statement is not allowed.',
      durationMs: Math.round(performance.now() - startedAt),
    };
  }

  const visibleResult = gradeSingleVariant(SQL, visibleDatasetSql, exercise, learnerSql, startedAt);
  if (!visibleResult.passed || !hiddenDatasetSql) {
    return visibleResult;
  }

  const hiddenResult = gradeSingleVariant(SQL, hiddenDatasetSql, exercise, learnerSql, startedAt);
  if (!hiddenResult.passed) {
    return {
      status: hiddenResult.status === 'sql_error' ? 'sql_error' : 'wrong_answer',
      passed: false,
      missingStatement: hiddenResult.missingStatement,
      message:
        hiddenResult.status === 'sql_error'
          ? `Your SQL failed on a hidden verification dataset (${hiddenResult.message}).`
          : 'Your SQL matched the visible sample data, but failed on a hidden test case. Make sure your query works generally rather than relying on sample values.',
      durationMs: Math.round(performance.now() - startedAt),
    };
  }

  return visibleResult;
}

export function previewDatasetSqlSync(
  SQL: SqlJsStatic,
  visibleDatasetSql: string,
  sql: string,
  maxRows: number = 10,
): RunResult {
  const startedAt = performance.now();
  const validation = validateLearnerSql(sql, { allowMutation: false });
  if (!validation.ok) {
    return {
      status: 'blocked',
      message: validation.message ?? 'Statement is not allowed.',
      durationMs: Math.round(performance.now() - startedAt),
    };
  }

  const db = createFreshDatabase(SQL, visibleDatasetSql);
  try {
    const res = executeSelectQuery(db, sql);
    return {
      status: 'ok',
      message: `Returned ${res.rows.length} row(s).`,
      result: makePreview(res, undefined, maxRows),
      durationMs: Math.round(performance.now() - startedAt),
    };
  } catch (err) {
    const message = formatSqlError(err);
    return {
      status: 'sql_error',
      message,
      errorPosition: extractSqlErrorPosition(message, sql),
      durationMs: Math.round(performance.now() - startedAt),
    };
  } finally {
    db.close();
  }
}

export function previewSqlSync(
  SQL: SqlJsStatic,
  visibleDatasetSql: string,
  exercise: Exercise,
  learnerSql: string,
): RunResult {
  const startedAt = performance.now();
  const validation = validateLearnerSql(learnerSql, {
    allowMutation: exercise.allow_mutation,
    allowedDdl: exercise.allowed_ddl,
  });
  if (!validation.ok) {
    return {
      status: 'blocked',
      message: validation.message ?? 'Statement is not allowed.',
      durationMs: Math.round(performance.now() - startedAt),
    };
  }

  const mode = resolveGradeMode(exercise);
  const db = createFreshDatabase(SQL, visibleDatasetSql);
  try {
    if (mode === 'index_definitions') {
      db.exec(learnerSql);
      const defs = indexDefsToTable(extractIndexDefinitions(db));
      return {
        status: 'ok',
        message: 'Statements executed on a fresh copy of the dataset (not graded yet).',
        result: makePreview(defs, 'sqlite_schema (indexes)', MAX_RUN_PREVIEW_ROWS),
        durationMs: Math.round(performance.now() - startedAt),
      };
    }

    if (mode === 'table_state') {
      const before = snapshotTables(createFreshDatabaseForDiff(SQL, visibleDatasetSql));
      db.exec(learnerSql);
      if (hasOpenTransaction(db)) {
        return {
          status: 'sql_error',
          message: 'Transaction was left open without COMMIT or ROLLBACK.',
          durationMs: Math.round(performance.now() - startedAt),
        };
      }
      const after = snapshotTables(db);
      const affected: ResultPreview[] = [];
      for (const [name, afterTable] of after.entries()) {
        const beforeTable = before.get(name);
        if (!beforeTable || !rowsMatch(beforeTable.rows, afterTable.rows, false)) {
          affected.push(makePreview(afterTable, name, MAX_RUN_PREVIEW_ROWS));
        }
      }
      const tablesToShow =
        affected.length > 0
          ? affected
          : Array.from(after.entries()).map(([name, t]) => makePreview(t, name, MAX_RUN_PREVIEW_ROWS));
      return {
        status: 'ok',
        message:
          affected.length > 0
            ? `Executed on a fresh dataset copy. Modified ${affected.length} table(s).`
            : 'Executed on a fresh dataset copy. No rows changed.',
        affectedTables: tablesToShow,
        durationMs: Math.round(performance.now() - startedAt),
      };
    }

    const res = executeSelectQuery(db, learnerSql);
    return {
      status: 'ok',
      message: `Returned ${res.rows.length} row(s).`,
      result: makePreview(res, undefined, MAX_RUN_PREVIEW_ROWS),
      durationMs: Math.round(performance.now() - startedAt),
    };
  } catch (err) {
    const message = formatSqlError(err);
    return {
      status: 'sql_error',
      message,
      errorPosition: extractSqlErrorPosition(message, learnerSql),
      durationMs: Math.round(performance.now() - startedAt),
    };
  } finally {
    db.close();
  }
}

function createFreshDatabaseForDiff(SQL: SqlJsStatic, datasetSql: string): Database {
  return createFreshDatabase(SQL, datasetSql);
}

export function extractDatasetSchemaSync(
  SQL: SqlJsStatic,
  visibleDatasetSql: string,
  datasetId: DatasetId,
): DatasetSchemaInfo {
  const db = createFreshDatabase(SQL, visibleDatasetSql);
  try {
    const tableMeta = executeSelectQuery(
      db,
      "SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY rowid ASC;",
    );
    const tables: SchemaTableInfo[] = [];

    for (const row of tableMeta.rows) {
      const tableName = String(row[0]);
      const escapedTable = tableName.replace(/"/g, '""');

      const colInfoRes = executeSelectQuery(db, `PRAGMA table_info("${escapedTable}");`);
      const nameIdx = colInfoRes.columns.indexOf('name');
      const typeIdx = colInfoRes.columns.indexOf('type');
      const notnullIdx = colInfoRes.columns.indexOf('notnull');
      const pkIdx = colInfoRes.columns.indexOf('pk');

      const columns: SchemaColumnInfo[] = colInfoRes.rows.map((c) => ({
        name: String(c[nameIdx] ?? ''),
        type: String(c[typeIdx] ?? 'TEXT'),
        notnull: Number(c[notnullIdx] ?? 0) > 0,
        pk: Number(c[pkIdx] ?? 0) > 0,
      }));

      const idxListRes = executeSelectQuery(db, `PRAGMA index_list("${escapedTable}");`);
      const idxNameCol = idxListRes.columns.indexOf('name');
      const idxUniqueCol = idxListRes.columns.indexOf('unique');
      const indexes: SchemaIndexInfo[] = [];

      for (const idxRow of idxListRes.rows) {
        const idxName = String(idxRow[idxNameCol] ?? '');
        const unique = Number(idxRow[idxUniqueCol] ?? 0) > 0;
        const escapedIdx = idxName.replace(/"/g, '""');
        const idxColsRes = executeSelectQuery(db, `PRAGMA index_info("${escapedIdx}");`);
        const seqCol = idxColsRes.columns.indexOf('seqno');
        const colNameCol = idxColsRes.columns.indexOf('name');
        const idxCols = [...idxColsRes.rows]
          .sort((a, b) => Number(a[seqCol] ?? 0) - Number(b[seqCol] ?? 0))
          .map((ic) => (ic[colNameCol] === null ? '(expr)' : String(ic[colNameCol])));
        indexes.push({
          name: idxName,
          unique,
          columns: idxCols,
        });
      }

      const countRes = executeSelectQuery(db, `SELECT COUNT(*) FROM "${escapedTable}";`);
      const rowCount = Number(countRes.rows[0]?.[0] ?? 0);
      const sampleRes = executeSelectQuery(db, `SELECT * FROM "${escapedTable}" LIMIT 5;`);

      tables.push({
        name: tableName,
        columns,
        indexes,
        sampleRows: sampleRes.rows,
        rowCount,
      });
    }

    return { datasetId, tables };
  } finally {
    db.close();
  }
}
