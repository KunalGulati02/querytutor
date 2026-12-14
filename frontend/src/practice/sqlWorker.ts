import initSqlJs, { type SqlJsStatic } from 'sql.js';
import wasmUrl from 'sql.js/dist/sql-wasm.wasm?url';
import { getDatasetSql, getHiddenDatasetSql } from './datasets';
import { gradeExerciseSync, previewSqlSync } from './grader';
import type { Exercise, GradeResult, RunResult } from './types';

export interface GradeWorkerRequest {
  requestId: string;
  action?: 'grade' | 'run';
  exercise: Exercise;
  learnerSql: string;
}

export interface GradeWorkerResponse {
  requestId: string;
  result?: GradeResult;
  runResult?: RunResult;
  error?: string;
}

let sqlPromise: Promise<SqlJsStatic> | null = null;

function getSqlInstance(): Promise<SqlJsStatic> {
  if (!sqlPromise) {
    sqlPromise = initSqlJs({
      locateFile: () => wasmUrl,
    });
  }
  return sqlPromise;
}

interface WorkerLikeScope {
  onmessage: ((event: MessageEvent<GradeWorkerRequest>) => void) | null;
  postMessage: (message: GradeWorkerResponse) => void;
}

const workerScope = self as unknown as WorkerLikeScope;

workerScope.onmessage = async (event: MessageEvent<GradeWorkerRequest>) => {
  const { requestId, action = 'grade', exercise, learnerSql } = event.data;
  try {
    const SQL = await getSqlInstance();
    const visibleSql = getDatasetSql(exercise.dataset_id);
    if (action === 'run') {
      const runResult = previewSqlSync(SQL, visibleSql, exercise, learnerSql);
      workerScope.postMessage({ requestId, runResult });
      return;
    }
    const hiddenSql = getHiddenDatasetSql(exercise.dataset_id);
    const result = gradeExerciseSync(SQL, visibleSql, exercise, learnerSql, hiddenSql);
    workerScope.postMessage({ requestId, result });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    workerScope.postMessage({ requestId, error: message });
  }
};
