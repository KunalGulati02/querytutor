import { beforeAll, describe, expect, it } from 'vitest';
import initSqlJs, { type SqlJsStatic } from 'sql.js';
import exercisesJson from './exercises.json';
import { DATASETS, HIDDEN_DATASETS, getDatasetSql, getHiddenDatasetSql } from './datasets';
import { gradeExerciseSync, previewSqlSync } from './grader';
import { validateLearnerSql } from './sqlValidation';
import { DEFAULT_TIMEOUT_MS, PracticeQueryRunner, type WorkerPortLike } from './runner';
import type { GradeWorkerRequest, GradeWorkerResponse } from './sqlWorker';
import type { Exercise } from './types';

const exercises = exercisesJson as Exercise[];

const CURRICULUM_TOPICS = [
  'select',
  'where',
  'order-limit',
  'aggregates',
  'group-by-having',
  'joins',
  'subqueries',
  'dml',
  'indexes',
  'transactions',
];

let SQL: SqlJsStatic;

beforeAll(async () => {
  SQL = await initSqlJs();
});

function stripLimitOffsetClause(sql: string): {
  baseSql: string;
  orderByExprs: string[];
  limit: number | null;
  offset: number;
} {
  const clean = sql.trim().replace(/;+$/, '');
  const limitMatch = /\s+LIMIT\s+(\d+)(?:\s+OFFSET\s+(\d+))?$/i.exec(clean);
  let body = clean;
  let limit: number | null = null;
  let offset = 0;
  if (limitMatch) {
    limit = Number(limitMatch[1]);
    offset = limitMatch[2] ? Number(limitMatch[2]) : 0;
    body = clean.slice(0, limitMatch.index).trim();
  } else {
    const commaLimit = /\s+LIMIT\s+(\d+)\s*,\s*(\d+)$/i.exec(clean);
    if (commaLimit) {
      offset = Number(commaLimit[1]);
      limit = Number(commaLimit[2]);
      body = clean.slice(0, commaLimit.index).trim();
    }
  }
  const orderMatch = /\bORDER\s+BY\s+([\s\S]+)$/i.exec(body);
  const orderClause = orderMatch ? orderMatch[1].trim() : '';
  const orderByExprs = orderClause
    ? orderClause
        .split(',')
        .map((part) => part.trim().replace(/\s+(ASC|DESC)(\s+NULLS\s+(FIRST|LAST))?$/i, '').trim())
    : [];
  return { baseSql: body, orderByExprs, limit, offset };
}

function isOrderedQueryDeterministic(datasetSql: string, sql: string): boolean {
  const { baseSql, orderByExprs, limit, offset } = stripLimitOffsetClause(sql);
  if (orderByExprs.length === 0) {
    return false;
  }
  const db = new SQL.Database();
  try {
    db.exec(datasetSql);
    const full = db.exec(baseSql)[0];
    if (!full) return true;

    const projOrder = orderByExprs.map((expr) =>
      /^\d+$/.test(expr) ? full.columns[Number(expr) - 1] : expr,
    );
    // Find the main top-level FROM keyword outside CTE/subquery parentheses (and skip FROM inside CTE headers)
    let depth = 0;
    let inSingle = false;
    let mainSelectSeen = false;
    let mainFromIdx = -1;
    for (let p = 0; p < baseSql.length; p += 1) {
      const ch = baseSql[p];
      if (ch === "'") {
        inSingle = !inSingle;
        continue;
      }
      if (inSingle) continue;
      if (ch === '(') {
        depth += 1;
        continue;
      }
      if (ch === ')') {
        depth = Math.max(0, depth - 1);
        continue;
      }
      if (depth === 0 && /[A-Za-z_]/.test(ch)) {
        const rest = baseSql.slice(p);
        const wordMatch = /^[A-Za-z_]+/.exec(rest);
        if (wordMatch) {
          const word = wordMatch[0].toUpperCase();
          if (word === 'SELECT') mainSelectSeen = true;
          if (word === 'FROM' && mainSelectSeen) {
            mainFromIdx = p;
            break;
          }
          p += word.length - 1;
        }
      }
    }
    if (mainFromIdx === -1) return true;

    const keyAugmentedSql = `${baseSql.slice(0, mainFromIdx)}, ${projOrder.map((k, i) => `${k} AS _det_k${i}`).join(', ')} ${baseSql.slice(mainFromIdx)}`;
    const aug = db.exec(keyAugmentedSql)[0];
    if (!aug) return true;

    const numOutCols = full.columns.length;
    const rows = aug.values.map((r) => ({
      out: r.slice(0, numOutCols),
      keys: JSON.stringify(r.slice(numOutCols)),
    }));

    // Reverse every contiguous group of rows with equal ORDER BY keys
    const flipped: typeof rows = [];
    let i = 0;
    while (i < rows.length) {
      let j = i + 1;
      while (j < rows.length && rows[j].keys === rows[i].keys) {
        j += 1;
      }
      const group = rows.slice(i, j).reverse();
      flipped.push(...group);
      i = j;
    }

    const sliceOrig = limit === null ? rows.slice(offset) : rows.slice(offset, offset + limit);
    const sliceFlip = limit === null ? flipped.slice(offset) : flipped.slice(offset, offset + limit);
    return JSON.stringify(sliceOrig.map((r) => r.out)) === JSON.stringify(sliceFlip.map((r) => r.out));
  } finally {
    db.close();
  }
}

function sqlLiteral(v: unknown): string {
  if (v === null) return 'NULL';
  if (typeof v === 'number') return String(v);
  return `'${String(v).replace(/'/g, "''")}'`;
}

function buildHardcodedLiteralQuery(datasetSql: string, refSql: string): string {
  const db = new SQL.Database();
  try {
    db.exec(datasetSql);
    const res = db.exec(refSql)[0];
    if (!res || res.values.length === 0) {
      throw new Error('Reference query returned 0 rows for hardcoded literal builder');
    }
    const selects = res.values.map(
      (row) =>
        'SELECT ' +
        row.map((val, idx) => `${sqlLiteral(val)} AS "${res.columns[idx]}"`).join(', '),
    );
    return selects.join(' UNION ALL ') + ';';
  } finally {
    db.close();
  }
}

describe('practice datasets (visible & hidden) in real sql.js', () => {
  it('loads sqlite_version() cleanly and validates both visible and hidden table/row counts', () => {
    const versionDb = new SQL.Database();
    const versionRes = versionDb.exec('SELECT sqlite_version();');
    const sqliteVersion = String(versionRes[0]?.values[0]?.[0] ?? '');
    versionDb.close();
    expect(sqliteVersion).toMatch(/^\d+\.\d+\.\d+$/);

    for (const variant of ['visible', 'hidden'] as const) {
      let totalTables = 0;
      for (const datasetId of ['school', 'shop', 'film'] as const) {
        const db = new SQL.Database();
        db.exec(variant === 'visible' ? DATASETS[datasetId] : HIDDEN_DATASETS[datasetId]);
        const tables =
          db
            .exec("SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name;")
            [0]?.values.map((r) => String(r[0])) ?? [];

        totalTables += tables.length;
        for (const table of tables) {
          const count = Number(db.exec(`SELECT COUNT(*) FROM "${table}";`)[0]?.values[0]?.[0] ?? 0);
          expect(count).toBeGreaterThanOrEqual(10);
          expect(count).toBeLessThanOrEqual(40);
        }
        db.close();
      }
      expect(totalTables).toBeGreaterThanOrEqual(5);
      expect(totalTables).toBeLessThanOrEqual(8);
    }
  });

  it('includes NULLs, duplicates, and unmatched rows in both visible and hidden variants', () => {
    for (const ds of [DATASETS.film, HIDDEN_DATASETS.film]) {
      const filmDb = new SQL.Database();
      filmDb.exec(ds);
      const dupTitles = Number(
        filmDb.exec('SELECT COUNT(*) - COUNT(DISTINCT title) FROM films;')[0].values[0][0],
      );
      const nullRatings = Number(
        filmDb.exec('SELECT COUNT(*) FROM films WHERE rating IS NULL;')[0].values[0][0],
      );
      const unmatchedDirs = Number(
        filmDb
          .exec('SELECT COUNT(*) FROM directors d LEFT JOIN films f ON f.director_id = d.id WHERE f.id IS NULL;')
          [0].values[0][0],
      );
      filmDb.close();
      expect(dupTitles).toBeGreaterThan(0);
      expect(nullRatings).toBeGreaterThan(0);
      expect(unmatchedDirs).toBeGreaterThan(0);
    }
  });
});

describe('practice exercises catalog integrity', () => {
  it('covers all 10 topics (>= 2 each), difficulties, progressive hints, alternates, and wrongs', () => {
    expect(exercises).toHaveLength(25);
    const countsByTopic = new Map<string, number>();
    const countsByDifficulty = new Map<string, number>();

    for (const ex of exercises) {
      countsByTopic.set(ex.topic, (countsByTopic.get(ex.topic) ?? 0) + 1);
      countsByDifficulty.set(ex.difficulty, (countsByDifficulty.get(ex.difficulty) ?? 0) + 1);
      expect(ex.hints).toHaveLength(3);
      expect(ex.hints[0].reveals_solution).toBe(false);
      expect(ex.hints[1].reveals_solution).toBe(false);
      expect(ex.hints[2].reveals_solution).toBe(true);
      expect(ex.alternate_solutions.length).toBeGreaterThanOrEqual(1);
      expect(ex.wrong_solutions.length).toBeGreaterThanOrEqual(2);
      expect(ex.explanation.length).toBeGreaterThan(20);
      expect(ex.source.page_slug.length).toBeGreaterThan(0);
      expect(ex.source.heading_path.length).toBeGreaterThan(0);
      expect(JSON.stringify(ex)).not.toContain('COUNT()');
    }

    for (const topic of CURRICULUM_TOPICS) {
      expect(countsByTopic.get(topic) ?? 0).toBeGreaterThanOrEqual(2);
    }
    expect(countsByDifficulty.get('easy') ?? 0).toBeGreaterThan(0);
    expect(countsByDifficulty.get('medium') ?? 0).toBeGreaterThan(0);
    expect(countsByDifficulty.get('hard') ?? 0).toBeGreaterThan(0);
  });
});

describe('all 25 exercises grade reference, alternates, and wrong solutions on both visible & hidden variants', () => {
  it.each(exercises)('$id ($topic / $difficulty): passes ref+alts and fails wrongs on visible+hidden', (ex) => {
    const visibleSql = getDatasetSql(ex.dataset_id);
    const hiddenSql = getHiddenDatasetSql(ex.dataset_id);

    const refDual = gradeExerciseSync(SQL, visibleSql, ex, ex.reference_solution, hiddenSql);
    expect(refDual.passed, `${ex.id} dual reference failed: ${refDual.message}`).toBe(true);
    expect(refDual.status).toBe('passed');

    const refHiddenOnly = gradeExerciseSync(SQL, hiddenSql, ex, ex.reference_solution);
    expect(refHiddenOnly.passed, `${ex.id} hidden-only reference failed`).toBe(true);

    for (const [idx, altSql] of ex.alternate_solutions.entries()) {
      const altDual = gradeExerciseSync(SQL, visibleSql, ex, altSql, hiddenSql);
      expect(altDual.passed, `${ex.id} alternate #${idx + 1} dual failed: ${altDual.message}`).toBe(true);
    }

    for (const [idx, wrongSql] of ex.wrong_solutions.entries()) {
      const wrongDual = gradeExerciseSync(SQL, visibleSql, ex, wrongSql, hiddenSql);
      expect(wrongDual.passed, `${ex.id} wrong #${idx + 1} unexpectedly passed dual`).toBe(false);

      const wrongHiddenOnly = gradeExerciseSync(SQL, hiddenSql, ex, wrongSql);
      expect(wrongHiddenOnly.passed, `${ex.id} wrong #${idx + 1} unexpectedly passed hidden-only`).toBe(false);
    }
  });
});

describe('grading engine Part A & edge-case checks', () => {
  const byId = (id: string): Exercise => {
    const found = exercises.find((e) => e.id === id);
    if (!found) throw new Error(`Missing exercise ${id}`);
    return found;
  };

  it('rejects hard-coded literal SELECT answers on multiple exercises via hidden variant', () => {
    for (const id of ['ex-01', 'ex-03', 'ex-06', 'ex-14']) {
      const ex = byId(id);
      const visibleSql = getDatasetSql(ex.dataset_id);
      const hiddenSql = getHiddenDatasetSql(ex.dataset_id);
      const literalQuery = buildHardcodedLiteralQuery(visibleSql, ex.reference_solution);

      // Visible-only matches, proving hidden variant catches hard-coded answers without leaking hidden rows
      expect(gradeExerciseSync(SQL, visibleSql, ex, literalQuery).passed).toBe(true);
      const dualResult = gradeExerciseSync(SQL, visibleSql, ex, literalQuery, hiddenSql);
      expect(dualResult.passed).toBe(false);
      expect(dualResult.status).toBe('wrong_answer');
      expect(dualResult.expected).toBeUndefined();
      expect(dualResult.actual).toBeUndefined();
    }
  });

  it('enforces determinism across all ordered exercises and catches under-specified tied ORDER BY', () => {
    for (const ex of exercises.filter((e) => e.ordered)) {
      expect(
        isOrderedQueryDeterministic(getDatasetSql(ex.dataset_id), ex.reference_solution),
        `${ex.id} reference has ambiguous tie ordering on visible data`,
      ).toBe(true);
      expect(
        isOrderedQueryDeterministic(getHiddenDatasetSql(ex.dataset_id), ex.reference_solution),
        `${ex.id} reference has ambiguous tie ordering on hidden data`,
      ).toBe(true);
    }

    // Synthetic under-specified ordered LIMIT query fails determinism check when tied boundary rows flip
    const tiedDataSql = `
      CREATE TABLE items (name TEXT NOT NULL, price INTEGER NOT NULL);
      INSERT INTO items VALUES ('Monitor', 200), ('Mouse', 150), ('Keyboard', 50), ('Stand', 50);
    `;
    const ambiguousSql = 'SELECT name, price FROM items ORDER BY price DESC LIMIT 3;';
    expect(isOrderedQueryDeterministic(tiedDataSql, ambiguousSql)).toBe(false);
    expect(
      isOrderedQueryDeterministic(tiedDataSql, 'SELECT name, price FROM items ORDER BY price DESC, name ASC LIMIT 3;'),
    ).toBe(true);
  });

  it('enforces required_statements on transaction exercises even when final table state matches', () => {
    const ex24 = byId('ex-24');
    const ex24Bypass = 'UPDATE students SET gpa = 3.1 WHERE id = 6; UPDATE enrollments SET grade = 78.0 WHERE id = 12;';
    const res24 = gradeExerciseSync(SQL, getDatasetSql(ex24.dataset_id), ex24, ex24Bypass, getHiddenDatasetSql(ex24.dataset_id));
    expect(res24.passed).toBe(false);
    expect(res24.missingStatement).toBe('BEGIN');
    expect(res24.message).toContain('Missing required statement: BEGIN');

    const ex25 = byId('ex-25');
    const ex25UpdateOnly = 'UPDATE products SET stock_qty = 10 WHERE id = 9;';
    const r1 = gradeExerciseSync(SQL, getDatasetSql(ex25.dataset_id), ex25, ex25UpdateOnly, getHiddenDatasetSql(ex25.dataset_id));
    expect(r1.passed).toBe(false);
    expect(r1.missingStatement).toBe('BEGIN');
    expect(r1.message).toContain('Missing required statement: BEGIN');

    const ex25NoSavepoint = 'BEGIN; UPDATE products SET stock_qty = 10 WHERE id = 9; COMMIT;';
    const r2 = gradeExerciseSync(SQL, getDatasetSql(ex25.dataset_id), ex25, ex25NoSavepoint, getHiddenDatasetSql(ex25.dataset_id));
    expect(r2.passed).toBe(false);
    expect(r2.missingStatement).toBe('SAVEPOINT');
    expect(r2.message).toContain('Missing required statement: SAVEPOINT');

    const ex25NoRollbackTo =
      'BEGIN; UPDATE products SET stock_qty = 10 WHERE id = 9; SAVEPOINT sp1; DELETE FROM orders WHERE id = 12; COMMIT;';
    const r3 = gradeExerciseSync(SQL, getDatasetSql(ex25.dataset_id), ex25, ex25NoRollbackTo, getHiddenDatasetSql(ex25.dataset_id));
    expect(r3.passed).toBe(false);
    expect(r3.missingStatement).toBe('ROLLBACK TO');
    expect(r3.message).toContain('Missing required statement: ROLLBACK TO');
  });

  it('validates CREATE INDEX grading and still blocks DROP TABLE/ALTER TABLE/PRAGMA on ex-22', () => {
    const ex22 = byId('ex-22');
    const ds = getDatasetSql(ex22.dataset_id);
    const hds = getHiddenDatasetSql(ex22.dataset_id);

    for (const disallowed of [
      'DROP TABLE products;',
      'ALTER TABLE products ADD COLUMN extra TEXT;',
      'PRAGMA index_list(products);',
      'DROP INDEX idx_orders_status;',
    ]) {
      const blocked = gradeExerciseSync(SQL, ds, ex22, disallowed, hds);
      expect(blocked.passed).toBe(false);
      expect(blocked.status).toBe('blocked');
    }

    // Wrong uniqueness / column fails index definition comparison
    const uniqueWrong = gradeExerciseSync(
      SQL,
      ds,
      ex22,
      'CREATE UNIQUE INDEX idx_products_category ON products(sku);',
      hds,
    );
    expect(uniqueWrong.passed).toBe(false);
    expect(uniqueWrong.status).toBe('wrong_answer');

    // No new index created reports specific message
    const noopWrong = gradeExerciseSync(
      SQL,
      ds,
      ex22,
      'CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status);',
      hds,
    );
    expect(noopWrong.passed).toBe(false);
    expect(noopWrong.message).toContain('No new index was created');
  });

  it('provides previewSqlSync for Run without grading (first 50 rows or affected tables)', () => {
    const ex01 = byId('ex-01');
    const previewSelect = previewSqlSync(SQL, getDatasetSql(ex01.dataset_id), ex01, ex01.reference_solution);
    expect(previewSelect.status).toBe('ok');
    expect(previewSelect.result?.rowCount).toBe(14);

    const ex20 = byId('ex-20');
    const previewMut = previewSqlSync(SQL, getDatasetSql(ex20.dataset_id), ex20, ex20.reference_solution);
    expect(previewMut.status).toBe('ok');
    expect(previewMut.affectedTables?.some((t) => t.tableName === 'products')).toBe(true);
  });

  it('respects ordered vs unordered comparison on exact same multiset of rows', () => {
    const orderedEx = byId('ex-06');
    const reversedSameRows =
      'WITH top3 AS (SELECT name, price_cents FROM products ORDER BY price_cents DESC, name ASC LIMIT 3) ' +
      'SELECT name, price_cents FROM top3 ORDER BY price_cents ASC;';
    const orderedFail = gradeExerciseSync(SQL, getDatasetSql(orderedEx.dataset_id), orderedEx, reversedSameRows);
    expect(orderedFail.passed).toBe(false);
    expect(orderedFail.status).toBe('wrong_answer');

    const unorderedEx = byId('ex-01');
    const sortedDifferently = 'SELECT full_name, major, gpa FROM students ORDER BY id DESC;';
    const unorderedPass = gradeExerciseSync(
      SQL,
      getDatasetSql(unorderedEx.dataset_id),
      unorderedEx,
      sortedDifferently,
      getHiddenDatasetSql(unorderedEx.dataset_id),
    );
    expect(unorderedPass.passed).toBe(true);
  });

  it('compares rows as a multiset, handles NULLs, checks columns & aliases, and blocks non-SELECT', () => {
    const ex02 = byId('ex-02');
    const withDupes = gradeExerciseSync(SQL, getDatasetSql(ex02.dataset_id), ex02, 'SELECT title FROM films;');
    expect(withDupes.passed).toBe(false);
    expect(withDupes.expected?.rowCount).toBe(17);
    expect(withDupes.actual?.rowCount).toBe(18);

    const nullEx = byId('ex-04');
    const eqNullRes = gradeExerciseSync(
      SQL,
      getDatasetSql(nullEx.dataset_id),
      nullEx,
      'SELECT id, full_name FROM students WHERE email = NULL;',
    );
    expect(eqNullRes.passed).toBe(false);
    expect(eqNullRes.actual?.columns).toEqual(['id', 'full_name']);
    expect(eqNullRes.actual?.rowCount).toBe(0);

    const studentsEx = byId('ex-01');
    const extraCol = gradeExerciseSync(
      SQL,
      getDatasetSql(studentsEx.dataset_id),
      studentsEx,
      'SELECT full_name, major, gpa, email FROM students;',
    );
    expect(extraCol.passed).toBe(false);
    expect(extraCol.expected?.rowCount).toBe(14);
    expect(extraCol.expected?.rows).toHaveLength(10);

    const missingAlias = gradeExerciseSync(
      SQL,
      getDatasetSql(byId('ex-09').dataset_id),
      byId('ex-09'),
      'SELECT MIN(grade), MAX(grade), AVG(grade) FROM enrollments;',
    );
    expect(missingAlias.passed).toBe(false);

    for (const blockedSql of [
      "INSERT INTO students (id, full_name, major, grad_year) VALUES (99, 'X', 'CS', 2028);",
      'DROP TABLE students;',
      'PRAGMA table_info(students);',
      'SELECT full_name, major, gpa FROM students; DROP TABLE students;',
      'WITH x AS (SELECT 1) DELETE FROM students;',
    ]) {
      const res = gradeExerciseSync(SQL, getDatasetSql(studentsEx.dataset_id), studentsEx, blockedSql);
      expect(res.passed).toBe(false);
      expect(res.status).toBe('blocked');
    }

    const errRes = gradeExerciseSync(SQL, getDatasetSql(studentsEx.dataset_id), studentsEx, 'SELECT nope FROM students;');
    expect(errRes.passed).toBe(false);
    expect(errRes.status).toBe('sql_error');
    expect(errRes.message).toContain('no such column');
    expect(errRes.errorPosition).toBeDefined();
  });

  it('allows CASE ... END in read-only SELECT while blocking statements starting with END', () => {
    const schoolSql = getDatasetSql('school');
    const readOnlyEx = byId('ex-01');
    const caseQuery =
      "SELECT full_name, CASE WHEN gpa >= 3.5 THEN 'High' ELSE 'Standard' END AS tier FROM students;";
    expect(validateLearnerSql(caseQuery, false)).toEqual({ ok: true });
    const casePreview = previewSqlSync(SQL, schoolSql, readOnlyEx, caseQuery);
    expect(casePreview.status).toBe('ok');

    const nestedCaseQuery =
      "SELECT CASE WHEN gpa IS NULL THEN 'Unknown' ELSE CASE WHEN gpa >= 3.5 THEN 'High' ELSE 'Other' END END FROM students;";
    expect(validateLearnerSql(nestedCaseQuery, false)).toEqual({ ok: true });

    expect(validateLearnerSql('END;', false).ok).toBe(false);
    expect(validateLearnerSql('END TRANSACTION;', false).ok).toBe(false);
    expect(validateLearnerSql('SELECT 1; END;', false).ok).toBe(false);
  });

  it('allows replace() in read-only SELECT while blocking REPLACE INTO and DML after WITH', () => {
    const schoolSql = getDatasetSql('school');
    const readOnlyEx = byId('ex-01');
    const replaceFnQuery = "SELECT replace(full_name, 'a', 'A') AS updated_name FROM students;";
    expect(validateLearnerSql(replaceFnQuery, false)).toEqual({ ok: true });
    const replacePreview = previewSqlSync(SQL, schoolSql, readOnlyEx, replaceFnQuery);
    expect(replacePreview.status).toBe('ok');

    const replaceWithSpaceAndCte =
      "WITH base AS (SELECT full_name FROM students) SELECT replace (full_name, ' ', '_') FROM base;";
    expect(validateLearnerSql(replaceWithSpaceAndCte, false)).toEqual({ ok: true });

    for (const blockedSql of [
      "REPLACE INTO students (id, full_name, major, grad_year) VALUES (99, 'X', 'CS', 2028);",
      "WITH cte AS (SELECT 1) INSERT INTO students (id, full_name, major, grad_year) VALUES (99, 'X', 'CS', 2028);",
      'WITH cte AS (SELECT 1) UPDATE students SET gpa = 4.0;',
      'WITH cte AS (SELECT 1) DELETE FROM students;',
      "WITH cte AS (SELECT 1) REPLACE INTO students (id, full_name, major, grad_year) VALUES (99, 'X', 'CS', 2028);",
      'SELECT full_name FROM students; SELECT major FROM students;',
    ]) {
      expect(validateLearnerSql(blockedSql, false).ok).toBe(false);
    }
  });

  it('terminates a runaway infinite recursive query via 3-second worker timeout and recovers', async () => {
    const wtModuleId = 'node:worker_threads';
    const { Worker: NodeWorker } = (await import(/* @vite-ignore */ wtModuleId)) as {
      Worker: new (filename: string, options: { eval: boolean }) => {
        on: (event: string, cb: (arg: unknown) => void) => void;
        postMessage: (msg: unknown) => void;
        terminate: () => Promise<number>;
      };
    };

    const workerScript = `
      const { parentPort } = require('node:worker_threads');
      const initSqlJs = require('sql.js');
      let sqlPromise = null;
      parentPort.on('message', async ({ requestId, datasetSql, sql }) => {
        try {
          if (!sqlPromise) sqlPromise = initSqlJs();
          const SQL = await sqlPromise;
          const db = new SQL.Database();
          db.exec(datasetSql);
          const stmt = db.prepare(sql);
          const columns = stmt.getColumnNames();
          const rows = [];
          while (stmt.step()) rows.push(stmt.get());
          stmt.free();
          db.close();
          parentPort.postMessage({
            requestId,
            result: { status: 'passed', passed: true, message: 'OK', actual: { columns, rows: rows.slice(0, 10), rowCount: rows.length }, durationMs: 1 }
          });
        } catch (err) {
          parentPort.postMessage({ requestId, error: String(err) });
        }
      });
    `;

    const runner = new PracticeQueryRunner(() => {
      const nw = new NodeWorker(workerScript, { eval: true });
      const port: WorkerPortLike = {
        onmessage: null,
        onerror: null,
        postMessage: (msg: GradeWorkerRequest) => {
          nw.postMessage({
            requestId: msg.requestId,
            datasetSql: getDatasetSql(msg.exercise!.dataset_id),
            sql: msg.learnerSql ?? '',
          });
        },
        terminate: () => {
          void nw.terminate();
        },
      };
      nw.on('message', (data) => {
        port.onmessage?.({ data: data as GradeWorkerResponse });
      });
      nw.on('error', (err) => {
        port.onerror?.({ message: err instanceof Error ? err.message : String(err) });
      });
      return port;
    });

    const ex = byId('ex-01');
    const infiniteCte =
      'WITH RECURSIVE r(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM r) SELECT n, n, n FROM r;';

    const timedOut = await runner.run(ex, infiniteCte, DEFAULT_TIMEOUT_MS);
    expect(timedOut.status).toBe('timeout');
    expect(timedOut.passed).toBe(false);
    expect(timedOut.message).toContain('timed out after 3 seconds');

    const recovered = await runner.run(ex, ex.reference_solution, DEFAULT_TIMEOUT_MS);
    expect(recovered.passed).toBe(true);
    runner.dispose();
  }, 15000);
});
