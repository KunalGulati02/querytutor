import initSqlJs, { type SqlJsStatic } from 'sql.js';
import wasmUrl from 'sql.js/dist/sql-wasm.wasm?url';
import { getDatasetSql, getHiddenDatasetSql } from './datasets';
import { extractDatasetSchemaSync, gradeExerciseSync, previewDatasetSqlSync, previewSqlSync } from './grader';
import type { DatasetId, DatasetSchemaInfo, Exercise, GradeResult, RunResult } from './types';

export interface GradeWorkerRequest {
  requestId: string;
  action?: 'grade' | 'run' | 'schema' | 'example';
  exercise?: Exercise;
  learnerSql?: string;
  datasetId?: DatasetId;
}

export interface GradeWorkerResponse {
  requestId: string;
  result?: GradeResult;
  runResult?: RunResult;
  schemaResult?: DatasetSchemaInfo;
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
  const { requestId, action = 'grade', exercise, learnerSql = '', datasetId } = event.data;
  try {
    const SQL = await getSqlInstance();
    if (action === 'schema') {
      const targetDataset = datasetId ?? exercise?.dataset_id;
      if (!targetDataset) {
        throw new Error('Missing datasetId for schema inspection.');
      }
      const visibleSql = getDatasetSql(targetDataset);
      const schemaResult = extractDatasetSchemaSync(SQL, visibleSql, targetDataset);
      workerScope.postMessage({ requestId, schemaResult });
      return;
    }

    if (action === 'example') {
      if (!datasetId) {
        throw new Error('Missing datasetId for example execution.');
      }
      const visibleSql = getDatasetSql(datasetId);
      const runResult = previewDatasetSqlSync(SQL, visibleSql, learnerSql, 10);
      workerScope.postMessage({ requestId, runResult });
      return;
    }

    if (!exercise) {
      throw new Error('Missing exercise payload.');
    }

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
