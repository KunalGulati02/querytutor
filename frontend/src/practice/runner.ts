import type { GradeWorkerRequest, GradeWorkerResponse } from './sqlWorker';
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
