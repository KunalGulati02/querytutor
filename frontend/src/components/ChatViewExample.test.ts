import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it } from 'vitest';
import initSqlJs, { type SqlJsStatic } from 'sql.js';
import { ChatView } from './ChatView';
import { getDatasetSql } from '../practice/datasets';
import { previewDatasetSqlSync } from '../practice/grader';
import { PracticeQueryRunner, runDatasetExample, type WorkerPortLike } from '../practice/runner';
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
    // school.sql has 14 students; capped at 10 rows for Ask preview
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

  it('runDatasetExample validates before launching worker and isolates concurrent/practice workers', async () => {
    let spawned = 0;
    const blockedRes = await runDatasetExample('school', 'DROP TABLE students', {
      factory: () => {
        spawned += 1;
        throw new Error('should not spawn worker for blocked SQL');
      },
    });
    expect(blockedRes.status).toBe('blocked');
    expect(spawned).toBe(0);

    // Practice worker + two concurrent Ask example calls resolving out of order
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

    const [pRes, aRes1, aRes2] = await Promise.all([
      practiceRunner.preview(dummyExercise, 'SELECT id FROM students'),
      runDatasetExample('school', 'SELECT full_name FROM students', { factory: makeAskFactory(40, 'full_name') }),
      runDatasetExample('film', 'SELECT title FROM films', { factory: makeAskFactory(10, 'title') }),
    ]);

    expect(pRes.result?.columns).toEqual(['id']);
    expect(practiceTerminated).toBe(false);
    expect(aRes1.result?.columns).toEqual(['full_name']);
    expect(aRes2.result?.columns).toEqual(['title']);
    expect(askWorkers).toHaveLength(2);
    expect(askWorkers[0].posted[0].action).toBe('example');
    expect(askWorkers[0].posted[0].exercise).toBeUndefined();
    expect(askWorkers[0].terminated).toBe(true);
    expect(askWorkers[1].terminated).toBe(true);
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

  it('ChatView shows example SQL and max 10 rows when ready, and hides section on empty/not-covered', () => {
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
      timestamp: '16:25',
    };

    const htmlValid = renderToStaticMarkup(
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
    expect(htmlValid).toContain('Example on the practice dataset, not from the documentation');
    expect(htmlValid).toContain('Dataset: school');
    expect(htmlValid).toContain('SELECT full_name, gpa FROM students ORDER BY gpa DESC');
    expect(htmlValid).toContain('Student 10');
    expect(htmlValid).not.toContain('Student 11');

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
    expect(htmlEmpty).not.toContain('Example on the practice dataset, not from the documentation');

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
    expect(htmlNotCovered).not.toContain('Example on the practice dataset, not from the documentation');
  });
});
