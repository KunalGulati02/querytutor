import type {
  Exercise,
  ExerciseHint,
  PracticeExerciseRecord,
  PracticeExerciseStatus,
} from './types';

export const PRACTICE_PROGRESS_STORAGE_KEY = 'qt-practice-progress';

export type PracticeProgressMap = Record<string, PracticeExerciseRecord>;

export const DEFAULT_EXERCISE_RECORD: PracticeExerciseRecord = {
  status: 'unsolved',
  hintsRevealed: 0,
  usedSolutionHint: false,
  attempts: 0,
  lastSql: '',
};

function isValidStatus(value: unknown): value is PracticeExerciseStatus {
  return value === 'unsolved' || value === 'solved' || value === 'solved_with_help';
}

export function loadPracticeProgress(
  storage: Pick<Storage, 'getItem'> | undefined = typeof window !== 'undefined'
    ? window.localStorage
    : undefined,
): PracticeProgressMap {
  if (!storage) return {};
  try {
    const raw = storage.getItem(PRACTICE_PROGRESS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {};
    }
    const clean: PracticeProgressMap = {};
    for (const [id, val] of Object.entries(parsed as Record<string, unknown>)) {
      if (!val || typeof val !== 'object') continue;
      const obj = val as Record<string, unknown>;
      clean[id] = {
        status: isValidStatus(obj.status) ? obj.status : 'unsolved',
        hintsRevealed:
          typeof obj.hintsRevealed === 'number' && obj.hintsRevealed >= 0
            ? Math.floor(obj.hintsRevealed)
            : 0,
        usedSolutionHint: Boolean(obj.usedSolutionHint),
        attempts:
          typeof obj.attempts === 'number' && obj.attempts >= 0
            ? Math.floor(obj.attempts)
            : 0,
        lastSql: typeof obj.lastSql === 'string' ? obj.lastSql : '',
      };
    }
    return clean;
  } catch {
    return {};
  }
}

export function savePracticeProgress(
  progress: PracticeProgressMap,
  storage: Pick<Storage, 'setItem'> | undefined = typeof window !== 'undefined'
    ? window.localStorage
    : undefined,
): void {
  if (!storage) return;
  try {
    storage.setItem(PRACTICE_PROGRESS_STORAGE_KEY, JSON.stringify(progress));
  } catch {
    // Ignore storage quota / private mode failures gracefully.
  }
}

export function getExerciseRecord(
  progress: PracticeProgressMap,
  exerciseId: string,
): PracticeExerciseRecord {
  return progress[exerciseId] ?? { ...DEFAULT_EXERCISE_RECORD };
}

export function revealNextHint(
  progress: PracticeProgressMap,
  exerciseId: string,
  hints: ExerciseHint[],
): PracticeProgressMap {
  const prev = getExerciseRecord(progress, exerciseId);
  if (prev.hintsRevealed >= hints.length) {
    return progress;
  }
  const revealedHint = hints[prev.hintsRevealed];
  const nextCount = prev.hintsRevealed + 1;
  const usedSolutionHint = prev.usedSolutionHint || Boolean(revealedHint?.reveals_solution);
  const nextStatus: PracticeExerciseStatus = usedSolutionHint
    ? 'solved_with_help'
    : prev.status;

  return {
    ...progress,
    [exerciseId]: {
      ...prev,
      hintsRevealed: nextCount,
      usedSolutionHint,
      status: nextStatus,
    },
  };
}

export function recordSubmissionAttempt(
  progress: PracticeProgressMap,
  exerciseId: string,
  passed: boolean,
  sql: string,
): PracticeProgressMap {
  const prev = getExerciseRecord(progress, exerciseId);
  let nextStatus: PracticeExerciseStatus = prev.status;
  if (passed) {
    if (prev.usedSolutionHint || prev.status === 'solved_with_help') {
      nextStatus = 'solved_with_help';
    } else {
      nextStatus = 'solved';
    }
  }
  return {
    ...progress,
    [exerciseId]: {
      ...prev,
      attempts: prev.attempts + 1,
      lastSql: sql,
      status: nextStatus,
    },
  };
}

export function saveDraftSql(
  progress: PracticeProgressMap,
  exerciseId: string,
  sql: string,
): PracticeProgressMap {
  const prev = getExerciseRecord(progress, exerciseId);
  if (prev.lastSql === sql) {
    return progress;
  }
  return {
    ...progress,
    [exerciseId]: {
      ...prev,
      lastSql: sql,
    },
  };
}

export function getFirstUnsolvedForTopic(
  exercises: Exercise[],
  topicId: string,
  progress: PracticeProgressMap,
): Exercise | null {
  const topicExercises = exercises.filter((ex) => ex.topic === topicId);
  if (topicExercises.length === 0) return null;
  const firstUnsolved = topicExercises.find(
    (ex) => getExerciseRecord(progress, ex.id).status === 'unsolved',
  );
  return firstUnsolved ?? topicExercises[0];
}
