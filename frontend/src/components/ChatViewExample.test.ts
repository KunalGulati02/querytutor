import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it } from 'vitest';
import initSqlJs, { type SqlJsStatic } from 'sql.js';
import { AskExampleBlock, ChatView, copySqlToClipboard } from './ChatView';
import { shouldStartDragScroll } from './ui/ScrollableRegion';
import { getDatasetSql } from '../practice/datasets';
import { extractDatasetSchemaSync, previewDatasetSqlSync } from '../practice/grader';
import {
  extractReadTablesForSql,
  getDatasetSchema,
  PracticeQueryRunner,
  runDatasetExample,
  type WorkerPortLike,
} from '../practice/runner';
import type { GradeWorkerRequest, GradeWorkerResponse } from '../practice/sqlWorker';
import type { Exercise } from '../practice/types';
import type { ChatMessage } from '../types/api';

let SQL: SqlJsStatic;

beforeAll(async () => {
  SQL = await initSqlJs();
});

describe('Ask example SQL runner and UI rendering', () => {
  it('previewDatasetSqlSync runs read-only SELECT on visible dataset and caps at 10 rows', () => {
    const schoolSql = getDatasetSql('school');
    const res = previewDatasetSqlSync(SQL, schoolSql, 'SELECT full_name, gpa FROM students ORDER BY id');
    expect(res.status).toBe('ok');
    expect(res.result?.columns).toEqual(['full_name', 'gpa']);
    expect(res.result?.rows.length).toBe(10);
    expect(res.result?.rowCount).toBe(14);
  });

  it('previewDatasetSqlSync blocks mutations/DDL and catches SQL errors', () => {
    const schoolSql = getDatasetSql('school');
    expect(previewDatasetSqlSync(SQL, schoolSql, 'DELETE FROM students').status).toBe('blocked');
    expect(previewDatasetSqlSync(SQL, schoolSql, 'DROP TABLE students').status).toBe('blocked');
    expect(previewDatasetSqlSync(SQL, schoolSql, 'SELECT * FROM students; SELECT 1;').status).toBe('blocked');
    expect(previewDatasetSqlSync(SQL, schoolSql, 'SELECT nonexistent_col FROM students').status).toBe('sql_error');
  });

  it('extractReadTablesForSql finds read tables and ignores string literals/comments', () => {
    const schoolSchema = extractDatasetSchemaSync(SQL, getDatasetSql('school'), 'school');
    const tables = extractReadTablesForSql(
      "SELECT s.full_name, e.grade FROM students s JOIN enrollments e ON s.id = e.student_id WHERE s.major != 'courses' -- enrollments",
      schoolSchema,
    );
    expect(tables.map((t) => t.name)).toEqual(['students', 'enrollments']);
    expect(tables[0].sampleRows.length).toBeLessThanOrEqual(5);
  });

  it('runDatasetExample and getDatasetSchema use isolated workers and do not interfere with Practice', async () => {
    let spawned = 0;
    const blockedRes = await runDatasetExample('school', 'DROP TABLE students', {
      factory: () => {
        spawned += 1;
        throw new Error('should not spawn worker for blocked SQL');
      },
    });
    expect(blockedRes.status).toBe('blocked');
    expect(spawned).toBe(0);

    const practicePosted: GradeWorkerRequest[] = [];
    let practiceTerminated = false;
    const practiceWorker: WorkerPortLike = {
      onmessage: null,
      onerror: null,
      postMessage(msg) {
        practicePosted.push(msg);
        setTimeout(() => {
          practiceWorker.onmessage?.({
            data: {
              requestId: msg.requestId,
              runResult: {
                status: 'ok',
                message: 'ok',
                result: { columns: ['id'], rows: [[99]], rowCount: 1 },
                durationMs: 1,
              },
            },
          });
        }, 30);
      },
      terminate() {
        practiceTerminated = true;
      },
    };
    const practiceRunner = new PracticeQueryRunner(() => practiceWorker);
    const dummyExercise = { id: 'ex-01', dataset_id: 'school', allow_mutation: false } as Exercise;

    const askWorkers: { terminated: boolean; posted: GradeWorkerRequest[] }[] = [];
    const makeAskFactory = (delayMs: number, colName: string) => () => {
      const state = { terminated: false, posted: [] as GradeWorkerRequest[] };
      askWorkers.push(state);
      const w: WorkerPortLike = {
        onmessage: null,
        onerror: null,
        postMessage(msg) {
          state.posted.push(msg);
          setTimeout(() => {
            if (msg.action === 'schema') {
              w.onmessage?.({
                data: {
                  requestId: msg.requestId,
                  schemaResult: { datasetId: msg.datasetId ?? 'school', tables: [] },
                } as GradeWorkerResponse,
              });
              return;
            }
            w.onmessage?.({
              data: {
                requestId: msg.requestId,
                runResult: {
                  status: 'ok',
                  message: 'ok',
                  result: { columns: [colName], rows: [['v']], rowCount: 1 },
                  durationMs: delayMs,
                },
              } as GradeWorkerResponse,
            });
          }, delayMs);
        },
        terminate() {
          state.terminated = true;
        },
      };
      return w;
    };

    const [pRes, aRes1, aRes2, schemaRes] = await Promise.all([
      practiceRunner.preview(dummyExercise, 'SELECT id FROM students'),
      runDatasetExample('school', 'SELECT full_name FROM students', { factory: makeAskFactory(40, 'full_name') }),
      runDatasetExample('film', 'SELECT title FROM films', { factory: makeAskFactory(10, 'title') }),
      getDatasetSchema('school', { factory: makeAskFactory(15, 'ignored') }),
    ]);

    expect(pRes.result?.columns).toEqual(['id']);
    expect(practiceTerminated).toBe(false);
    expect(aRes1.result?.columns).toEqual(['full_name']);
    expect(aRes2.result?.columns).toEqual(['title']);
    expect(schemaRes.datasetId).toBe('school');
    expect(askWorkers).toHaveLength(3);
    expect(askWorkers[0].posted[0].action).toBe('example');
    expect(askWorkers[2].posted[0].action).toBe('schema');
    expect(askWorkers[2].posted[0].datasetId).toBe('school');
    expect(askWorkers.every((w) => w.terminated)).toBe(true);
  });

  it('runDatasetExample handles timeout cleanly', async () => {
    let terminated = false;
    const hangingWorker: WorkerPortLike = {
      onmessage: null,
      onerror: null,
      postMessage() {
        // Never responds
      },
      terminate() {
        terminated = true;
      },
    };
    const res = await runDatasetExample('school', 'SELECT * FROM students', {
      timeoutMs: 25,
      factory: () => hangingWorker,
    });
    expect(res.status).toBe('timeout');
    expect(terminated).toBe(true);
  });

  it('ChatView renders Example, Dataset, collapsed Tables used, Result, and tolerates missing schema', () => {
    const schoolSchema = extractDatasetSchemaSync(SQL, getDatasetSql('school'), 'school');
    const twelveRows = Array.from({ length: 12 }, (_, idx) => [`Student ${idx + 1}`, 3.5]);
    const validMsg: ChatMessage = {
      id: 'm1',
      role: 'assistant',
      content: 'Sort rows with ORDER BY [1].',
      covered: true,
      citations: [
        {
          index: 1,
          label: 'SELECT — 4. The ORDER BY clause',
          page_title: 'SELECT',
          heading_path: '4. The ORDER BY clause',
          source_url: 'https://www.sqlite.org/lang_select.html',
          excerpt: 'ORDER BY sorts rows.',
        },
      ],
      example: {
        dataset_id: 'school',
        sql: 'SELECT full_name, gpa FROM students ORDER BY gpa DESC',
      },
      exampleResult: {
        columns: ['full_name', 'gpa'],
        rows: twelveRows,
        rowCount: 12,
      },
      exampleSchema: schoolSchema,
      timestamp: '16:25',
    };

    const htmlCollapsed = renderToStaticMarkup(
      createElement(ChatView, {
        messages: [validMsg],
        draft: '',
        onDraftChange: () => {},
        loading: false,
        onSubmit: () => {},
        onRetry: () => {},
        onOpenCitation: () => {},
        activeCitation: null,
      }),
    );
    expect(htmlCollapsed).toContain('>Example<');
    expect(htmlCollapsed).toContain('Dataset: school');
    expect(htmlCollapsed).toContain('Tables used');
    expect(htmlCollapsed).toContain('aria-expanded="false"');
    expect(htmlCollapsed).toContain('>Result<');
    expect(htmlCollapsed).toContain('SELECT full_name, gpa FROM students ORDER BY gpa DESC');
    expect(htmlCollapsed).toContain('Student 10');
    expect(htmlCollapsed).not.toContain('Student 11');
    // Collapsed: sample rows should not be rendered yet; Tables used appears before Result
    expect(htmlCollapsed.indexOf('Tables used')).toBeLessThan(htmlCollapsed.indexOf('>Result<'));
    expect(htmlCollapsed).not.toContain('maya.lin@school.edu');

    // Expanded Tables used shows columns and up to 5 sample rows
    const htmlExpanded = renderToStaticMarkup(
      createElement(AskExampleBlock, {
        example: validMsg.example!,
        result: validMsg.exampleResult!,
        schema: schoolSchema,
        defaultTablesExpanded: true,
      }),
    );
    expect(htmlExpanded).toContain('aria-expanded="true"');
    expect(htmlExpanded).toContain('grad_year');
    expect(htmlExpanded).toContain('maya.lin@school.edu');
    expect(htmlExpanded).toContain('Nadia Hassan');
    expect(htmlExpanded).not.toContain('Owen Brooks'); // 6th row must not appear in 5-row sample

    // Schema unavailable -> still show SQL and Result without Tables used
    const noSchemaMsg: ChatMessage = {
      ...validMsg,
      id: 'm_no_schema',
      exampleSchema: null,
    };
    const htmlNoSchema = renderToStaticMarkup(
      createElement(ChatView, {
        messages: [noSchemaMsg],
        draft: '',
        onDraftChange: () => {},
        loading: false,
        onSubmit: () => {},
        onRetry: () => {},
        onOpenCitation: () => {},
        activeCitation: null,
      }),
    );
    expect(htmlNoSchema).toContain('>Example<');
    expect(htmlNoSchema).toContain('Dataset: school');
    expect(htmlNoSchema).toContain('>Result<');
    expect(htmlNoSchema).not.toContain('Tables used');

    // Empty rows -> hidden
    const emptyRowsMsg: ChatMessage = {
      ...validMsg,
      id: 'm2',
      exampleResult: { columns: ['full_name', 'gpa'], rows: [], rowCount: 0 },
    };
    const htmlEmpty = renderToStaticMarkup(
      createElement(ChatView, {
        messages: [emptyRowsMsg],
        draft: '',
        onDraftChange: () => {},
        loading: false,
        onSubmit: () => {},
        onRetry: () => {},
        onOpenCitation: () => {},
        activeCitation: null,
      }),
    );
    expect(htmlEmpty).not.toContain('Dataset: school');
    expect(htmlEmpty).not.toContain('>Result<');

    // Not covered -> hidden even if example fields are set
    const notCoveredMsg: ChatMessage = {
      ...validMsg,
      id: 'm3',
      covered: false,
      citations: [],
    };
    const htmlNotCovered = renderToStaticMarkup(
      createElement(ChatView, {
        messages: [notCoveredMsg],
        draft: '',
        onDraftChange: () => {},
        loading: false,
        onSubmit: () => {},
        onRetry: () => {},
        onOpenCitation: () => {},
        activeCitation: null,
      }),
    );
    expect(htmlNotCovered).not.toContain('Dataset: school');
    expect(htmlNotCovered).not.toContain('>Result<');
  });

  it('AskExampleBlock Copy button copies exact SQL, renders Copied and clipboard error states, and allows text selection', async () => {
    const sql = 'SELECT students.full_name, courses.title FROM students JOIN enrollments ON students.id = enrollments.student_id;';
    const msg: ChatMessage = {
      id: 'm_copy',
      role: 'assistant',
      content: 'Joins combine matching rows [1].',
      covered: true,
      citations: [
        {
          index: 1,
          label: 'SELECT — 2. Simple Select Processing',
          page_title: 'SELECT',
          heading_path: '2. Simple Select Processing',
          source_url: 'https://www.sqlite.org/lang_select.html',
          excerpt: 'Joins combine rows.',
        },
      ],
      example: { dataset_id: 'school', sql },
      exampleResult: { columns: ['full_name', 'title'], rows: [['Maya Lin', 'Intro to Databases']], rowCount: 1 },
      timestamp: '21:05',
    };

    const htmlIdle = renderToStaticMarkup(
      createElement(AskExampleBlock, {
        example: msg.example!,
        result: msg.exampleResult!,
        initialCopyStatus: 'idle',
      }),
    );
    expect(htmlIdle).toContain('aria-label="Copy SQL query"');
    expect(htmlIdle).toContain('>Copy<');
    expect(htmlIdle).toContain('min-h-10');
    expect(htmlIdle).toContain('focus-visible:ring-2');
    expect(htmlIdle).toContain('select-text');
    expect(htmlIdle).not.toContain('cursor-grab');

    // Clipboard write copies the exact SQL string and returns 'copied'
    let captured = '';
    const okStatus = await copySqlToClipboard(sql, async (text) => {
      captured = text;
    });
    expect(okStatus).toBe('copied');
    expect(captured).toBe(sql);

    const htmlCopied = renderToStaticMarkup(
      createElement(AskExampleBlock, {
        example: msg.example!,
        result: msg.exampleResult!,
        initialCopyStatus: 'copied',
      }),
    );
    expect(htmlCopied).toContain('>Copied<');

    // Clipboard rejection returns 'error' and AskExampleBlock displays a visible fallback error
    const errStatus = await copySqlToClipboard(sql, async () => {
      throw new Error('Clipboard permission denied');
    });
    expect(errStatus).toBe('error');
    const missingClipboardStatus = await copySqlToClipboard(sql);
    expect(missingClipboardStatus).toBe('error');

    const htmlErr = renderToStaticMarkup(
      createElement(AskExampleBlock, {
        example: msg.example!,
        result: msg.exampleResult!,
        initialCopyStatus: 'error',
      }),
    );
    expect(htmlErr).toContain('role="alert"');
    expect(htmlErr).toContain('Unable to access clipboard. Select and copy the SQL manually.');

    // ScrollableRegion does not hijack mouse selection inside code/pre blocks or when drag-scroll is disabled
    const codeTarget = {
      closest: (sel: string) => (sel.includes('code') || sel.includes('pre') ? {} : null),
    };
    const cellTarget = {
      closest: () => null,
    };
    expect(shouldStartDragScroll(codeTarget, true)).toBe(false);
    expect(shouldStartDragScroll(cellTarget, false)).toBe(false);
    expect(shouldStartDragScroll(cellTarget, true)).toBe(true);
  });
});
