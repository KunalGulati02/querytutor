import type { GradeWorkerRequest, GradeWorkerResponse } from './sqlWorker';
import { validateLearnerSql } from './sqlValidation';
import type { DatasetId, DatasetSchemaInfo, Exercise, GradeResult, RunResult } from './types';

export const DEFAULT_TIMEOUT_MS = 3000;

export interface WorkerPortLike {
  postMessage: (message: GradeWorkerRequest) => void;
  terminate: () => void;
  onmessage: ((event: { data: GradeWorkerResponse }) => void) | null;
  onerror: ((event: { message?: string }) => void) | null;
}

export type WorkerFactory = () => WorkerPortLike;

function createBrowserWorker(): WorkerPortLike {
  return new Worker(new URL('./sqlWorker.ts', import.meta.url), {
    type: 'module',
  }) as unknown as WorkerPortLike;
}

export class PracticeQueryRunner {
  private worker: WorkerPortLike | null = null;
  private factory: WorkerFactory;
  private activeTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(factory: WorkerFactory = createBrowserWorker) {
    this.factory = factory;
  }

  private getOrCreateWorker(): WorkerPortLike {
    if (!this.worker) {
      this.worker = this.factory();
    }
    return this.worker;
  }

  public dispose(): void {
    if (this.activeTimer !== null) {
      clearTimeout(this.activeTimer);
      this.activeTimer = null;
    }
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
  }

  private dispatch(
    request: Omit<GradeWorkerRequest, 'requestId'>,
    timeoutMs: number,
  ): Promise<{ response?: GradeWorkerResponse; timedOut: boolean; error?: string; durationMs: number }> {
    const startedAt = performance.now();
    const requestId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

    return new Promise((resolve) => {
      const worker = this.getOrCreateWorker();
      let settled = false;

      const cleanup = (terminateWorker: boolean) => {
        if (this.activeTimer !== null) {
          clearTimeout(this.activeTimer);
          this.activeTimer = null;
        }
        worker.onmessage = null;
        worker.onerror = null;
        if (terminateWorker) {
          worker.terminate();
          if (this.worker === worker) {
            this.worker = null;
          }
        }
      };

      this.activeTimer = setTimeout(() => {
        if (settled) return;
        settled = true;
        cleanup(true);
        resolve({
          timedOut: true,
          durationMs: Math.round(performance.now() - startedAt),
        });
      }, timeoutMs);

      worker.onmessage = (event: { data: GradeWorkerResponse }) => {
        if (settled || event.data.requestId !== requestId) {
          return;
        }
        settled = true;
        cleanup(false);
        resolve({
          timedOut: false,
          response: event.data,
          durationMs: Math.round(performance.now() - startedAt),
        });
      };

      worker.onerror = (event: { message?: string }) => {
        if (settled) return;
        settled = true;
        cleanup(true);
        resolve({
          timedOut: false,
          error: event.message || 'SQL execution worker crashed.',
          durationMs: Math.round(performance.now() - startedAt),
        });
      };

      worker.postMessage({ requestId, ...request });
    });
  }

  public async run(
    exercise: Exercise,
    learnerSql: string,
    timeoutMs: number = DEFAULT_TIMEOUT_MS,
  ): Promise<GradeResult> {
    const outcome = await this.dispatch({ action: 'grade', exercise, learnerSql }, timeoutMs);
    if (outcome.timedOut) {
      return {
        status: 'timeout',
        passed: false,
        message: `Query timed out after ${Math.round(timeoutMs / 1000)} seconds. Check for infinite loops or missing join conditions.`,
        durationMs: outcome.durationMs,
      };
    }
    if (outcome.response?.result) {
      return outcome.response.result;
    }
    return {
      status: 'sql_error',
      passed: false,
      message: outcome.response?.error ?? outcome.error ?? 'Unexpected worker failure.',
      durationMs: outcome.durationMs,
    };
  }

  public async preview(
    exercise: Exercise,
    learnerSql: string,
    timeoutMs: number = DEFAULT_TIMEOUT_MS,
  ): Promise<RunResult> {
    const outcome = await this.dispatch({ action: 'run', exercise, learnerSql }, timeoutMs);
    if (outcome.timedOut) {
      return {
        status: 'timeout',
        message: `Query timed out after ${Math.round(timeoutMs / 1000)} seconds. Check for infinite loops or missing join conditions.`,
        durationMs: outcome.durationMs,
      };
    }
    if (outcome.response?.runResult) {
      return outcome.response.runResult;
    }
    return {
      status: 'sql_error',
      message: outcome.response?.error ?? outcome.error ?? 'Unexpected worker failure.',
      durationMs: outcome.durationMs,
    };
  }

  public async getSchema(
    datasetId: DatasetId,
    timeoutMs: number = DEFAULT_TIMEOUT_MS,
  ): Promise<DatasetSchemaInfo> {
    const outcome = await this.dispatch({ action: 'schema', datasetId }, timeoutMs);
    if (outcome.response?.schemaResult) {
      return outcome.response.schemaResult;
    }
    throw new Error(outcome.response?.error ?? outcome.error ?? 'Unable to load dataset schema.');
  }
}

export async function runDatasetExample(
  datasetId: DatasetId,
  sql: string,
  options?: { timeoutMs?: number; factory?: WorkerFactory },
): Promise<RunResult> {
  const startedAt = performance.now();
  const validation = validateLearnerSql(sql, { allowMutation: false });
  if (!validation.ok) {
    return {
      status: 'blocked',
      message: validation.message ?? 'Statement is not allowed.',
      durationMs: Math.round(performance.now() - startedAt),
    };
  }

  const timeoutMs = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const factory = options?.factory ?? createBrowserWorker;
  const requestId = `ex-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  let worker: WorkerPortLike;
  try {
    worker = factory();
  } catch (err) {
    return {
      status: 'sql_error',
      message: err instanceof Error ? err.message : 'Unable to initialize SQL worker.',
      durationMs: Math.round(performance.now() - startedAt),
    };
  }

  return new Promise((resolve) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const cleanup = () => {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      worker.onmessage = null;
      worker.onerror = null;
      worker.terminate();
    };

    timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve({
        status: 'timeout',
        message: `Query timed out after ${Math.round(timeoutMs / 1000)} seconds.`,
        durationMs: Math.round(performance.now() - startedAt),
      });
    }, timeoutMs);

    worker.onmessage = (event: { data: GradeWorkerResponse }) => {
      if (settled || event.data.requestId !== requestId) {
        return;
      }
      settled = true;
      cleanup();
      if (event.data.runResult) {
        resolve(event.data.runResult);
        return;
      }
      resolve({
        status: 'sql_error',
        message: event.data.error ?? 'Unexpected worker failure.',
        durationMs: Math.round(performance.now() - startedAt),
      });
    };

    worker.onerror = (event: { message?: string }) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve({
        status: 'sql_error',
        message: event.message || 'SQL execution worker crashed.',
        durationMs: Math.round(performance.now() - startedAt),
      });
    };

    worker.postMessage({ requestId, action: 'example', datasetId, learnerSql: sql });
  });
}
