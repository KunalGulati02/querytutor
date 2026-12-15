import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it } from 'vitest';
import initSqlJs, { type SqlJsStatic } from 'sql.js';
import {
  PracticeResultPanel,
  describeAllowedStatements,
} from '../components/PracticeResultPanel';
import { MarkdownWithCitations } from '../components/MarkdownWithCitations';
import { SqlText, splitSqlTextSegments } from '../components/SqlText';
import { findOverflowViolators } from './domAudit';
import { getDatasetSql } from './datasets';
import exercisesJson from './exercises.json';
import { extractDatasetSchemaSync } from './grader';
import {
  getExerciseRecord,
  getFirstUnsolvedForTopic,
  loadPracticeProgress,
  recordSubmissionAttempt,
  revealNextHint,
  savePracticeProgress,
} from './progress';
import type { Exercise } from './types';

const exercises = exercisesJson as Exercise[];

function makeMemoryStorage() {
  const store = new Map<string, string>();
  return {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, v);
    },
  };
}

let SQL: SqlJsStatic;

beforeAll(async () => {
  SQL = await initSqlJs();
});

describe('practice progress state logic & persistence', () => {
  it('reveals hints one at a time and marks solved_with_help when solution hint revealed', () => {
    const ex = exercises[0];
    let progress = revealNextHint({}, ex.id, ex.hints);
    expect(getExerciseRecord(progress, ex.id).hintsRevealed).toBe(1);
    expect(getExerciseRecord(progress, ex.id).usedSolutionHint).toBe(false);
    expect(getExerciseRecord(progress, ex.id).status).toBe('unsolved');

    progress = revealNextHint(progress, ex.id, ex.hints);
    expect(getExerciseRecord(progress, ex.id).hintsRevealed).toBe(2);
    expect(getExerciseRecord(progress, ex.id).usedSolutionHint).toBe(false);

    // 3rd hint has reveals_solution: true
    progress = revealNextHint(progress, ex.id, ex.hints);
    const recAfter3 = getExerciseRecord(progress, ex.id);
    expect(recAfter3.hintsRevealed).toBe(3);
    expect(recAfter3.usedSolutionHint).toBe(true);
    expect(recAfter3.status).toBe('solved_with_help');

    // Submitting a passing query after viewing solution hint preserves solved_with_help (not 'solved')
    progress = recordSubmissionAttempt(progress, ex.id, true, ex.reference_solution);
    expect(getExerciseRecord(progress, ex.id).status).toBe('solved_with_help');
    expect(getExerciseRecord(progress, ex.id).attempts).toBe(1);

    // Further revealNextHint past length is a no-op
    const unchanged = revealNextHint(progress, ex.id, ex.hints);
    expect(unchanged).toBe(progress);
  });

  it('records clean solved state, failed attempt counts, and persists across reload', () => {
    const ex1 = exercises[0];
    const ex2 = exercises[1];
    const storage = makeMemoryStorage();

    let progress = recordSubmissionAttempt({}, ex1.id, false, 'SELECT 1;');
    expect(getExerciseRecord(progress, ex1.id).status).toBe('unsolved');
    expect(getExerciseRecord(progress, ex1.id).attempts).toBe(1);

    progress = recordSubmissionAttempt(progress, ex1.id, true, ex1.reference_solution);
    expect(getExerciseRecord(progress, ex1.id).status).toBe('solved');
    expect(getExerciseRecord(progress, ex1.id).attempts).toBe(2);

    savePracticeProgress(progress, storage);
    const reloaded = loadPracticeProgress(storage);
    expect(getExerciseRecord(reloaded, ex1.id)).toEqual(getExerciseRecord(progress, ex1.id));

    // getFirstUnsolvedForTopic advances from ex-01 to ex-02 in 'select'
    expect(getFirstUnsolvedForTopic(exercises, 'select', reloaded)?.id).toBe(ex2.id);

    const bothSolved = recordSubmissionAttempt(reloaded, ex2.id, true, ex2.reference_solution);
    expect(getFirstUnsolvedForTopic(exercises, 'select', bothSolved)?.id).toBe(ex1.id);
  });
});

describe('schema viewer extraction', () => {
  it('extracts tables, column types, primary keys, indexes, and 5 preview rows', () => {
    const schema = extractDatasetSchemaSync(SQL, getDatasetSql('school'), 'school');
    expect(schema.tables.map((t) => t.name)).toEqual(['students', 'courses', 'enrollments']);
    const students = schema.tables[0];
    expect(students.rowCount).toBe(14);
    expect(students.sampleRows).toHaveLength(5);
    expect(students.columns[0]).toEqual({ name: 'id', type: 'INTEGER', notnull: false, pk: true });
    expect(students.indexes.some((idx) => idx.name === 'idx_students_major')).toBe(true);
  });
});

describe('PracticeResultPanel renders all required states cleanly', () => {
  const ex = exercises[0];
  const dmlEx = exercises.find((e) => e.id === 'ex-19')!;
  const ddlEx = exercises.find((e) => e.id === 'ex-22')!;
  const noopSource = () => {};

  it('renders empty state', () => {
    const html = renderToStaticMarkup(
      createElement(PracticeResultPanel, {
        exercise: ex,
        state: { kind: 'empty' },
        onOpenSource: noopSource,
      }),
    );
    expect(html).toContain('Ready to run');
    expect(html).toContain('Ctrl+Enter');
  });

  it('renders running state with loading motif', () => {
    const html = renderToStaticMarkup(
      createElement(PracticeResultPanel, {
        exercise: ex,
        state: { kind: 'running', mode: 'submit' },
        onOpenSource: noopSource,
      }),
    );
    expect(html).toContain('Grading submission');
    expect(html).toContain('svg');
  });

  it('renders SQL error state with error position', () => {
    const html = renderToStaticMarkup(
      createElement(PracticeResultPanel, {
        exercise: ex,
        state: {
          kind: 'grade',
          gradeResult: {
            status: 'sql_error',
            passed: false,
            message: 'SQL error: no such column: bogus.',
            errorPosition: { line: 1, column: 8, near: 'bogus' },
            durationMs: 4,
          },
        },
        onOpenSource: noopSource,
      }),
    );
    expect(html).toContain('SQL Error');
    expect(html).toContain('no such column: bogus');
    expect(html).toContain('Line 1, column 8 (near &quot;bogus&quot;)');
  });

  it('renders blocked statement state explaining allowed statements per exercise mode', () => {
    const selectBlocked = renderToStaticMarkup(
      createElement(PracticeResultPanel, {
        exercise: ex,
        state: {
          kind: 'grade',
          gradeResult: {
            status: 'blocked',
            passed: false,
            message: 'Only SELECT queries are allowed.',
            durationMs: 1,
          },
        },
        onOpenSource: noopSource,
      }),
    );
    expect(selectBlocked).toContain('Blocked Statement');
    expect(selectBlocked).toContain('single SELECT');
    expect(describeAllowedStatements(dmlEx)).toContain('INSERT, UPDATE, DELETE');
    expect(describeAllowedStatements(ddlEx)).toContain('CREATE INDEX');
  });

  it('renders timeout state', () => {
    const html = renderToStaticMarkup(
      createElement(PracticeResultPanel, {
        exercise: ex,
        state: {
          kind: 'grade',
          gradeResult: {
            status: 'timeout',
            passed: false,
            message: 'Query timed out after 3 seconds.',
            durationMs: 3001,
          },
        },
        onOpenSource: noopSource,
      }),
    );
    expect(html).toContain('Query Timed Out');
    expect(html).toContain('timed out after 3 seconds');
  });

  it('renders correct state with explanation and citation chip', () => {
    const html = renderToStaticMarkup(
      createElement(PracticeResultPanel, {
        exercise: ex,
        state: {
          kind: 'grade',
          gradeResult: {
            status: 'passed',
            passed: true,
            message: 'Correct! Your query output matches the expected result.',
            actual: {
              columns: ['full_name'],
              rows: [['Maya Lin']],
              rowCount: 14,
            },
            durationMs: 6,
          },
        },
        onOpenSource: noopSource,
      }),
    );
    expect(html).toContain('Correct');
    expect(html).toContain('Why this works');
    expect(html).toContain(ex.source.heading_path);
    expect(html).toContain('[1]');
    expect(html).toContain('First 1 of 14 rows');
  });

  it('renders incorrect state with expected vs actual tables and captions', () => {
    const html = renderToStaticMarkup(
      createElement(PracticeResultPanel, {
        exercise: ex,
        state: {
          kind: 'grade',
          gradeResult: {
            status: 'wrong_answer',
            passed: false,
            message: 'Expected 3 column(s), but your query returned 2.',
            expected: {
              columns: ['full_name', 'major', 'gpa'],
              rows: [['Maya Lin', 'Computer Science', 3.9]],
              rowCount: 14,
            },
            actual: {
              columns: ['full_name', 'major'],
              rows: [['Maya Lin', 'Computer Science']],
              rowCount: 14,
            },
            durationMs: 5,
          },
        },
        onOpenSource: noopSource,
      }),
    );
    expect(html).toContain('Incorrect');
    expect(html).toContain('Expected output (first 10 rows)');
    expect(html).toContain('Actual output (first 10 rows)');
    expect(html).toContain('<caption');
    expect(html).toContain('First 1 of 14 rows');
  });

  it('renders run preview state with affected tables for DML', () => {
    const html = renderToStaticMarkup(
      createElement(PracticeResultPanel, {
        exercise: dmlEx,
        state: {
          kind: 'run',
          runResult: {
            status: 'ok',
            message: 'Executed on a fresh dataset copy. Modified 1 table(s).',
            affectedTables: [
              {
                tableName: 'courses',
                columns: ['id', 'code'],
                rows: [[11, 'CS401']],
                rowCount: 11,
              },
            ],
            durationMs: 8,
          },
        },
        onOpenSource: noopSource,
      }),
    );
    expect(html).toContain('Run preview');
    expect(html).toContain('Table: courses');
    expect(html).toContain('CS401');
    expect(html).toContain('tabindex="0"');
    expect(html).toContain('role="region"');
    expect(html).toContain('overflow-x-auto');
    expect(html).toContain('max-w-full');
  });

  it('wraps MarkdownWithCitations code blocks and tables in focusable overflow-x-auto regions', () => {
    const lessonMd =
      '1. Query rows cleanly:\n\n```sql\nSELECT full_name, email, grad_year, gpa FROM students WHERE major = \'Computer Science\';\n```\n\n| col_a | col_b | col_c |\n| --- | --- | --- |\n| one | two | three |';
    const html = renderToStaticMarkup(
      createElement(MarkdownWithCitations, {
        content: lessonMd,
        citations: [],
        activeCitation: null,
        onOpenCitation: () => {},
      }),
    );
    expect(html).toContain('role="region"');
    expect(html).toContain('aria-label="sql code block"');
    expect(html).toContain('aria-label="Documentation data table"');
    expect(html).toContain('tabindex="0"');
    expect(html).toContain('overflow-x-auto');
    expect(html).toContain('max-w-full');
  });
});

describe('SqlText plain-text & code-span rendering', () => {
  it('keeps multiple COUNT(*) occurrences intact without interpreting asterisks as emphasis', () => {
    const sample =
      'Compare COUNT(*) per major against COUNT(*) over the whole students table using GROUP BY major.';
    const segments = splitSqlTextSegments(sample);
    const countCodes = segments.filter((s) => s.kind === 'code' && s.value === 'COUNT(*)');
    expect(countCodes).toHaveLength(2);

    const html = renderToStaticMarkup(createElement(SqlText, { text: sample }));
    const matches = html.match(/<code[^>]*>COUNT\(\*\)<\/code>/g) ?? [];
    expect(matches).toHaveLength(2);
    expect(html).not.toContain('<em>');
    expect(html).not.toContain('<i>');

    // Verify ex-11 COUNT(*) hint renders intact with zero emphasis tags
    const ex11 = exercises.find((e) => e.id === 'ex-11')!;
    const hintHtml = renderToStaticMarkup(createElement(SqlText, { text: ex11.hints[1].text }));
    expect(hintHtml).toContain('COUNT(*)');
    expect(hintHtml).not.toContain('<em>');
  });
});

describe('findOverflowViolators component check', () => {
  it('flags elements with scrollWidth > clientWidth unless overflow-x is auto or scroll', () => {
    const makeFakeEl = (opts: {
      tagName: string;
      scrollWidth: number;
      clientWidth: number;
      overflowX: string;
      children?: Element[];
    }): Element =>
      ({
        tagName: opts.tagName,
        id: '',
        className: 'test-el',
        scrollWidth: opts.scrollWidth,
        clientWidth: opts.clientWidth,
        textContent: 'wide content sample',
        querySelectorAll: () => opts.children ?? [],
      }) as unknown as Element;

    const badVisible = makeFakeEl({
      tagName: 'DIV',
      scrollWidth: 420,
      clientWidth: 320,
      overflowX: 'visible',
    });
    const badHidden = makeFakeEl({
      tagName: 'DIV',
      scrollWidth: 420,
      clientWidth: 320,
      overflowX: 'hidden',
    });
    const goodAuto = makeFakeEl({
      tagName: 'DIV',
      scrollWidth: 420,
      clientWidth: 320,
      overflowX: 'auto',
    });
    const goodScroll = makeFakeEl({
      tagName: 'PRE',
      scrollWidth: 500,
      clientWidth: 320,
      overflowX: 'scroll',
    });

    const styleMap = new Map<Element, { overflowX: string }>([
      [badVisible, { overflowX: 'visible' }],
      [badHidden, { overflowX: 'hidden' }],
      [goodAuto, { overflowX: 'auto' }],
      [goodScroll, { overflowX: 'scroll' }],
    ]);

    const root = makeFakeEl({
      tagName: 'MAIN',
      scrollWidth: 320,
      clientWidth: 320,
      overflowX: 'visible',
      children: [badVisible, badHidden, goodAuto, goodScroll],
    });
    styleMap.set(root, { overflowX: 'visible' });

    const violators = findOverflowViolators(
      root,
      (el) => styleMap.get(el) ?? { overflowX: 'visible' },
    );
    expect(violators).toHaveLength(2);
    expect(violators.map((v) => v.overflowX)).toEqual(['visible', 'hidden']);
  });
});
