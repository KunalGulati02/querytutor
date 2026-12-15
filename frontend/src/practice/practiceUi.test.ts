import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it } from 'vitest';
import initSqlJs, { type SqlJsStatic } from 'sql.js';
import {
  PracticeResultPanel,
  describeAllowedStatements,
} from '../components/PracticeResultPanel';
import { MarkdownWithCitations } from '../components/MarkdownWithCitations';
import { ChatView } from '../components/ChatView';
import { SourceDrawer } from '../components/SourceDrawer';
import { PracticeView } from '../components/PracticeView';
import { SqlText, splitSqlTextSegments } from '../components/SqlText';
import {
  ScrollableRegion,
  applyScrollableKeyDown,
  applyScrollableWheel,
  computeDraggedScrollLeft,
} from '../components/ui/ScrollableRegion';
import {
  findContainmentViolators,
  findOverflowViolators,
  findOverlappingElements,
  runLayoutAudit,
  type AuditRect,
  type AuditStyle,
} from './domAudit';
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
  const noopSource = () => { };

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
    expect(html).toContain('role="status"');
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
        onOpenCitation: () => { },
      }),
    );
    expect(html).toContain('role="region"');
    expect(html).toContain('aria-label="sql code block, scrollable region"');
    expect(html).toContain('aria-label="Documentation data table, scrollable table"');
    expect(html).toContain('tabindex="0"');
    expect(html).toContain('overflow-x-auto');
    expect(html).toContain('max-w-full');
    expect(html).not.toContain('Scroll for more columns');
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

describe('extended DOM audit checks (overlap & containment fixtures)', () => {
  function makeMockNode(opts: {
    tagName: string;
    rect: AuditRect;
    text?: string;
    ariaLabel?: string;
    style?: AuditStyle;
    scrollWidth?: number;
    clientWidth?: number;
    parent?: Element | null;
    children?: Element[];
    matches?: string[];
  }): Element {
    const childList = opts.children ?? [];
    const el: Record<string, unknown> = {
      tagName: opts.tagName,
      id: '',
      className: '',
      scrollWidth: opts.scrollWidth ?? opts.rect.width,
      clientWidth: opts.clientWidth ?? opts.rect.width,
      textContent: opts.text ?? '',
      parentElement: opts.parent ?? null,
      childNodes: opts.text ? [{ nodeType: 3, textContent: opts.text }] : [],
      classList: { contains: () => false },
      hasAttribute: () => false,
      getAttribute: (k: string) => (k === 'aria-label' ? (opts.ariaLabel ?? null) : null),
      closest: () => null,
      matches: (sel: string) => (opts.matches ?? []).some((m) => sel.includes(m)),
      contains: (other: Element) => {
        if (other === (el as unknown as Element)) return true;
        return childList.some((c) => c === other || c.contains(other));
      },
      querySelectorAll: () => childList,
    };
    for (const c of childList) {
      const cRec = c as unknown as Record<string, unknown>;
      if (!cRec.parentElement) {
        cRec.parentElement = el;
      }
    }
    return el as unknown as Element;
  }

  it('fails when two visible elements overlap, and passes when separated', () => {
    const btnA = makeMockNode({
      tagName: 'BUTTON',
      text: 'SQLite',
      rect: { left: 180, top: 12, right: 240, bottom: 38, width: 60, height: 26 },
      matches: ['button'],
      style: { overflowX: 'visible', display: 'inline-flex' },
    });
    const btnB = makeMockNode({
      tagName: 'BUTTON',
      ariaLabel: 'Close menu',
      rect: { left: 210, top: 8, right: 250, bottom: 48, width: 40, height: 40 },
      matches: ['button'],
      style: { overflowX: 'visible', display: 'flex' },
    });
    const rootBad = makeMockNode({
      tagName: 'HEADER',
      rect: { left: 0, top: 0, right: 288, bottom: 64, width: 288, height: 64 },
      style: { overflowX: 'visible', display: 'flex' },
      children: [btnA, btnB],
    });
    const rectMap = new Map<Element, AuditRect>([
      [rootBad, { left: 0, top: 0, right: 288, bottom: 64, width: 288, height: 64 }],
      [btnA, { left: 180, top: 12, right: 240, bottom: 38, width: 60, height: 26 }],
      [btnB, { left: 210, top: 8, right: 250, bottom: 48, width: 40, height: 40 }],
    ]);
    const styleMap = new Map<Element, AuditStyle>([
      [rootBad, { overflowX: 'visible', display: 'flex' }],
      [btnA, { overflowX: 'visible', display: 'inline-flex' }],
      [btnB, { overflowX: 'visible', display: 'flex' }],
    ]);

    const overlaps = findOverlappingElements(rootBad, {
      getRect: (el) => rectMap.get(el)!,
      getStyle: (el) => styleMap.get(el)!,
    });
    expect(overlaps).toHaveLength(1);
    expect(overlaps[0].overlapW).toBe(30);
    expect(overlaps[0].overlapH).toBe(26);

    // Move btnB beside btnA (no overlap)
    rectMap.set(btnB, { left: 244, top: 8, right: 284, bottom: 48, width: 40, height: 40 });
    expect(
      findOverlappingElements(rootBad, {
        getRect: (el) => rectMap.get(el)!,
        getStyle: (el) => styleMap.get(el)!,
      }),
    ).toHaveLength(0);
  });

  it('fails when a child extends past a clipped parent, and allows wider children in scroll containers', () => {
    const wideChild = makeMockNode({
      tagName: 'TABLE',
      rect: { left: 0, top: 0, right: 590, bottom: 120, width: 590, height: 120 },
      scrollWidth: 590,
      clientWidth: 590,
    });
    const clippedParent = makeMockNode({
      tagName: 'DIV',
      rect: { left: 0, top: 0, right: 280, bottom: 120, width: 280, height: 120 },
      scrollWidth: 590,
      clientWidth: 280,
      children: [wideChild],
    });
    const rectMap = new Map<Element, AuditRect>([
      [clippedParent, { left: 0, top: 0, right: 280, bottom: 120, width: 280, height: 120 }],
      [wideChild, { left: 0, top: 0, right: 590, bottom: 120, width: 590, height: 120 }],
    ]);
    const styleMap = new Map<Element, AuditStyle>([
      [clippedParent, { overflowX: 'hidden', display: 'block' }],
      [wideChild, { overflowX: 'visible', display: 'table' }],
    ]);

    const rootBad = makeMockNode({
      tagName: 'SECTION',
      rect: { left: 0, top: 0, right: 280, bottom: 120, width: 280, height: 120 },
      children: [clippedParent, wideChild],
    });
    rectMap.set(rootBad, { left: 0, top: 0, right: 280, bottom: 120, width: 280, height: 120 });
    styleMap.set(rootBad, { overflowX: 'visible', display: 'block' });

    const badContainment = findContainmentViolators(rootBad, {
      getRect: (el) => rectMap.get(el)!,
      getStyle: (el) => styleMap.get(el)!,
      viewportWidth: 360,
    });
    expect(badContainment).toHaveLength(1);

    const badReport = runLayoutAudit(rootBad, {
      getRect: (el) => rectMap.get(el)!,
      getStyle: (el) => styleMap.get(el)!,
      viewportWidth: 360,
    });
    expect(badReport.overflow).toHaveLength(1);
    expect(badReport.containment).toHaveLength(1);

    // Switching parent container to overflow-x: auto resolves both checks
    styleMap.set(clippedParent, { overflowX: 'auto', display: 'block' });
    const cleanReport = runLayoutAudit(rootBad, {
      getRect: (el) => rectMap.get(el)!,
      getStyle: (el) => styleMap.get(el)!,
      viewportWidth: 360,
    });
    expect(cleanReport.overflow).toHaveLength(0);
    expect(cleanReport.containment).toHaveLength(0);
    expect(
      findContainmentViolators(rootBad, {
        getRect: (el) => rectMap.get(el)!,
        getStyle: (el) => styleMap.get(el)!,
        viewportWidth: 360,
      }),
    ).toHaveLength(0);
  });
});

describe('ScrollableRegion real wheel, keyboard, and drag input behavior', () => {
  it('scrolls horizontally on deltaX wheel, Shift+deltaY wheel, ArrowRight/Left, and drag', () => {
    const region = { scrollLeft: 0, scrollWidth: 620, clientWidth: 280 };
    let prevented = 0;
    const preventDefault = () => {
      prevented += 1;
    };

    // Trackpad / wheel deltaX
    expect(applyScrollableWheel(region, { deltaX: 120, deltaY: 0, shiftKey: false, preventDefault })).toBe(true);
    expect(region.scrollLeft).toBe(120);

    // Shift + vertical wheel
    expect(applyScrollableWheel(region, { deltaX: 0, deltaY: 80, shiftKey: true, preventDefault })).toBe(true);
    expect(region.scrollLeft).toBe(200);

    // Unshifted vertical wheel passes through without hijacking vertical scroll
    expect(applyScrollableWheel(region, { deltaX: 0, deltaY: 80, shiftKey: false, preventDefault })).toBe(false);
    expect(region.scrollLeft).toBe(200);

    // ArrowRight & ArrowLeft keyboard navigation
    expect(applyScrollableKeyDown(region, { key: 'ArrowRight', preventDefault })).toBe(true);
    expect(region.scrollLeft).toBe(248);
    expect(applyScrollableKeyDown(region, { key: 'ArrowLeft', preventDefault })).toBe(true);
    expect(region.scrollLeft).toBe(200);

    // Drag content leftwards increases scrollLeft and clamps to max scroll
    expect(computeDraggedScrollLeft(region, 200, 150, 70)).toBe(280);
    expect(computeDraggedScrollLeft(region, 280, 150, -400)).toBe(340);
    expect(prevented).toBe(4);
  });

  it('wires qt-scroll-region on schema preview, Run result, Expected, and Actual tables and wraps long citations', () => {
    const schemaHtml = renderToStaticMarkup(
      createElement(ScrollableRegion, {
        ariaLabel: 'Schema preview for students table',
        children: createElement(
          'table',
          null,
          createElement('tbody', null, createElement('tr', null, createElement('td', null, 'gpa'))),
        ),
      }),
    );
    expect(schemaHtml).toContain('qt-scroll-region');
    expect(schemaHtml).toContain('tabindex="0"');
    expect(schemaHtml).not.toContain('Scroll for more columns');

    const ex = exercises[0];
    const runHtml = renderToStaticMarkup(
      createElement(PracticeResultPanel, {
        exercise: ex,
        state: {
          kind: 'run',
          runResult: {
            status: 'ok',
            message: 'Returned 14 rows',
            result: {
              columns: ['id', 'full_name', 'email', 'major', 'grad_year', 'gpa'],
              rows: [[1, 'Maya Lin', 'maya@school.edu', 'Computer Science', 2026, 3.9]],
              rowCount: 14,
            },
            durationMs: 3,
          },
        },
        onOpenSource: () => { },
      }),
    );
    expect(runHtml).toContain('qt-scroll-region');
    expect(runHtml).toContain('aria-label="Query preview results, scrollable table"');
    expect(runHtml).not.toContain('Scroll for more columns');

    const chatHtml = renderToStaticMarkup(
      createElement(ChatView, {
        messages: [
          {
            id: 'a1',
            role: 'assistant',
            content: 'Answer [1]',
            timestamp: '10:00',
            covered: true,
            citations: [
              {
                index: 1,
                label: 'SELECT — 2. Simple Select Processing > 2.1. Determination of input data (FROM clause processing)',
                page_title: 'SELECT',
                heading_path: '2. Simple Select Processing',
                excerpt: 'Excerpt',
                source_url: 'https://sqlite.org/lang_select.html',
              },
            ],
          },
        ],
        draft: '',
        onDraftChange: () => { },
        loading: false,
        onSubmit: () => { },
        onRetry: () => { },
        onOpenCitation: () => { },
        activeCitation: null,
      }),
    );
    expect(chatHtml).toContain('break-words');
    expect(chatHtml).not.toContain('truncate max-w-xs');

    const drawerHtml = renderToStaticMarkup(
      createElement(SourceDrawer, {
        citation: {
          index: 1,
          label: 'SELECT — 2. Simple Select Processing > 2.1. Determination of input data (FROM clause processing)',
          page_title: 'SELECT',
          heading_path: '2. Simple Select Processing',
          excerpt: 'Excerpt',
          source_url: 'https://sqlite.org/lang_select.html',
        },
        allCitations: [
          {
            index: 1,
            label: 'SELECT — 2. Simple Select Processing > 2.1. Determination of input data (FROM clause processing)',
            page_title: 'SELECT',
            heading_path: '2. Simple Select Processing',
            excerpt: 'Excerpt',
            source_url: 'https://sqlite.org/lang_select.html',
          },
          {
            index: 2,
            label: 'Window Functions — 2. Aggregate Window Functions > 2.2.2. Frame Boundaries',
            page_title: 'Window Functions',
            heading_path: '2.2.2. Frame Boundaries',
            excerpt: 'Frame',
            source_url: 'https://sqlite.org/windowfunctions.html',
          },
        ],
        answerText: 'Answer',
        onSelectCitation: () => { },
        onClose: () => { },
      }),
    );
    expect(drawerHtml).toContain('break-words');
    expect(drawerHtml).not.toContain('text-body-sm text-ink truncate');

    const pvHtml = renderToStaticMarkup(
      createElement(PracticeView, {
        exercises,
        topics: [],
        selectedExerciseId: 'ex-01',
        onSelectExercise: () => { },
        progress: {},
        onProgressChange: () => { },
        onBackToLesson: () => { },
        onOpenSource: () => { },
      }),
    );
    expect(pvHtml).toContain('Schema: school');
    expect(pvHtml).toContain('shrink-0');
  });
});
