import type { CurriculumTopic } from '../types/api';
import type {
  Exercise,
  ExerciseHint,
  GradeStatus,
  PracticeExerciseRecord,
  PracticeExerciseStatus,
} from './types';

/** Deterministic FNV-1a hash from string or number seed to 32-bit unsigned int. */
export function hashSeed(seed: string | number): number {
  const s = String(seed);
  let h = 2166136261;
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Add a topic id to completedIds if not already present. */
export function toggleTopicCompleted(
  completedIds: string[],
  topicId: string,
): string[] {
  if (completedIds.includes(topicId)) {
    return completedIds;
  }
  return [...completedIds, topicId];
}

export const PRACTICE_PROGRESS_STORAGE_KEY = 'qt-practice-progress';
export const COMPLETED_TOPICS_STORAGE_KEY = 'qt-completed-topics';
export const LEARNER_STATE_STORAGE_KEY = 'qt-learner-state';
export const CURRENT_STORAGE_VERSION = 1;
export const MAX_ATTEMPT_LOG_ENTRIES = 500;

export type PracticeProgressMap = Record<string, PracticeExerciseRecord>;

export interface AttemptLogEntry {
  exerciseId: string;
  topicId: string;
  timestamp: string;
  status: GradeStatus;
  hintsRevealed: number;
  usedSolutionHint: boolean;
}

export interface StoredLearnerState {
  version: number;
  completedTopicIds: string[];
  practiceProgress: PracticeProgressMap;
  attemptLog: AttemptLogEntry[];
}

export interface LoadLearnerStateResult {
  state: StoredLearnerState;
  migrated: boolean;
  corrupted: boolean;
  storageAvailable: boolean;
}

export interface SaveLearnerStateResult {
  saved: boolean;
  storageAvailable: boolean;
}

export type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export interface TopicProgressSummary {
  topicId: string;
  order: number;
  title: string;
  lessonDone: boolean;
  exercisesSolved: number;
  exercisesTotal: number;
  exercisesSolvedClean: number;
  exercisesSolvedWithHelp: number;
  submissionsMade: number;
  submissionsPassed: number;
  isComplete: boolean;
}

export interface NeedsReviewItem {
  topicId: string;
  topicOrder: number;
  topicTitle: string;
  exerciseId: string;
  reasonKind: 'failed' | 'with_help';
  reason: string;
}

export const DEFAULT_EXERCISE_RECORD: PracticeExerciseRecord = {
  status: 'unsolved',
  hintsRevealed: 0,
  usedSolutionHint: false,
  attempts: 0,
  lastSql: '',
};

export function createEmptyLearnerState(): StoredLearnerState {
  return {
    version: CURRENT_STORAGE_VERSION,
    completedTopicIds: [],
    practiceProgress: {},
    attemptLog: [],
  };
}

function isValidStatus(value: unknown): value is PracticeExerciseStatus {
  return value === 'unsolved' || value === 'solved' || value === 'solved_with_help';
}

function isValidGradeStatus(value: unknown): value is GradeStatus {
  return (
    value === 'passed' ||
    value === 'wrong_answer' ||
    value === 'sql_error' ||
    value === 'blocked' ||
    value === 'timeout'
  );
}

function sanitizePracticeProgressMap(parsed: unknown): PracticeProgressMap | null {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return null;
  }
  const clean: PracticeProgressMap = {};
  for (const [id, val] of Object.entries(parsed as Record<string, unknown>)) {
    if (!val || typeof val !== 'object' || Array.isArray(val)) continue;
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
}

function sanitizeCompletedTopicIds(parsed: unknown): string[] | null {
  if (!Array.isArray(parsed)) return null;
  const seen = new Set<string>();
  const clean: string[] = [];
  for (const item of parsed) {
    if (typeof item === 'string' && item && !seen.has(item)) {
      seen.add(item);
      clean.push(item);
    }
  }
  return clean;
}

function sanitizeAttemptLog(parsed: unknown): AttemptLogEntry[] | null {
  if (!Array.isArray(parsed)) return null;
  const clean: AttemptLogEntry[] = [];
  for (const item of parsed) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const obj = item as Record<string, unknown>;
    if (
      typeof obj.exerciseId !== 'string' ||
      typeof obj.topicId !== 'string' ||
      typeof obj.timestamp !== 'string' ||
      !isValidGradeStatus(obj.status)
    ) {
      continue;
    }
    clean.push({
      exerciseId: obj.exerciseId,
      topicId: obj.topicId,
      timestamp: obj.timestamp,
      status: obj.status,
      hintsRevealed:
        typeof obj.hintsRevealed === 'number' && obj.hintsRevealed >= 0
          ? Math.floor(obj.hintsRevealed)
          : 0,
      usedSolutionHint: Boolean(obj.usedSolutionHint),
    });
    if (clean.length >= MAX_ATTEMPT_LOG_ENTRIES) {
      break;
    }
  }
  return clean;
}

export function checkStorageAvailable(
  storage: StorageLike | undefined = typeof window !== 'undefined'
    ? window.localStorage
    : undefined,
): boolean {
  if (!storage) return false;
  try {
    const probeKey = '__qt_storage_probe__';
    storage.setItem(probeKey, '1');
    storage.removeItem(probeKey);
    return true;
  } catch {
    return false;
  }
}

export function loadLearnerState(
  storage: StorageLike | undefined = typeof window !== 'undefined'
    ? window.localStorage
    : undefined,
): LoadLearnerStateResult {
  const storageAvailable = checkStorageAvailable(storage);
  if (!storage) {
    return {
      state: createEmptyLearnerState(),
      migrated: false,
      corrupted: false,
      storageAvailable: false,
    };
  }

  let versionedRaw: string | null = null;
  try {
    versionedRaw = storage.getItem(LEARNER_STATE_STORAGE_KEY);
  } catch {
    return {
      state: createEmptyLearnerState(),
      migrated: false,
      corrupted: false,
      storageAvailable: false,
    };
  }

  if (versionedRaw !== null) {
    try {
      const parsed = JSON.parse(versionedRaw) as Record<string, unknown>;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return {
          state: createEmptyLearnerState(),
          migrated: false,
          corrupted: true,
          storageAvailable,
        };
      }
      const completed = sanitizeCompletedTopicIds(parsed.completedTopicIds);
      const practice = sanitizePracticeProgressMap(parsed.practiceProgress);
      const attempts = sanitizeAttemptLog(parsed.attemptLog);
      if (
        typeof parsed.version !== 'number' ||
        completed === null ||
        practice === null ||
        attempts === null
      ) {
        return {
          state: createEmptyLearnerState(),
          migrated: false,
          corrupted: true,
          storageAvailable,
        };
      }
      return {
        state: {
          version: CURRENT_STORAGE_VERSION,
          completedTopicIds: completed,
          practiceProgress: practice,
          attemptLog: attempts,
        },
        migrated: parsed.version !== CURRENT_STORAGE_VERSION,
        corrupted: false,
        storageAvailable,
      };
    } catch {
      return {
        state: createEmptyLearnerState(),
        migrated: false,
        corrupted: true,
        storageAvailable,
      };
    }
  }

  // Legacy format migration: read qt-completed-topics + qt-practice-progress.
  let legacyCorrupted = false;
  let hasLegacyData = false;
  let completedTopicIds: string[] = [];
  let practiceProgress: PracticeProgressMap = {};

  try {
    const legacyCompletedRaw = storage.getItem(COMPLETED_TOPICS_STORAGE_KEY);
    if (legacyCompletedRaw !== null) {
      hasLegacyData = true;
      const parsedCompleted = sanitizeCompletedTopicIds(JSON.parse(legacyCompletedRaw));
      if (parsedCompleted === null) {
        legacyCorrupted = true;
      } else {
        completedTopicIds = parsedCompleted;
      }
    }
  } catch {
    legacyCorrupted = true;
  }

  try {
    const legacyPracticeRaw = storage.getItem(PRACTICE_PROGRESS_STORAGE_KEY);
    if (legacyPracticeRaw !== null) {
      hasLegacyData = true;
      const parsedPractice = sanitizePracticeProgressMap(JSON.parse(legacyPracticeRaw));
      if (parsedPractice === null) {
        legacyCorrupted = true;
      } else {
        practiceProgress = parsedPractice;
      }
    }
  } catch {
    legacyCorrupted = true;
  }

  const state: StoredLearnerState = {
    version: CURRENT_STORAGE_VERSION,
    completedTopicIds,
    practiceProgress,
    attemptLog: [],
  };

  if (hasLegacyData && !legacyCorrupted) {
    saveLearnerState(state, storage);
  }

  return {
    state,
    migrated: hasLegacyData && !legacyCorrupted,
    corrupted: legacyCorrupted,
    storageAvailable,
  };
}

export function saveLearnerState(
  state: StoredLearnerState,
  storage: Pick<Storage, 'setItem'> | undefined = typeof window !== 'undefined'
    ? window.localStorage
    : undefined,
): SaveLearnerStateResult {
  if (!storage) {
    return { saved: false, storageAvailable: false };
  }
  try {
    const normalized: StoredLearnerState = {
      version: CURRENT_STORAGE_VERSION,
      completedTopicIds: state.completedTopicIds,
      practiceProgress: state.practiceProgress,
      attemptLog: state.attemptLog.slice(0, MAX_ATTEMPT_LOG_ENTRIES),
    };
    storage.setItem(LEARNER_STATE_STORAGE_KEY, JSON.stringify(normalized));
    return { saved: true, storageAvailable: true };
  } catch {
    return { saved: false, storageAvailable: false };
  }
}

export function appendAttemptLog(
  attemptLog: AttemptLogEntry[],
  entry: AttemptLogEntry,
): AttemptLogEntry[] {
  return [entry, ...attemptLog].slice(0, MAX_ATTEMPT_LOG_ENTRIES);
}

export function clearAttemptHistory(state: StoredLearnerState): StoredLearnerState {
  return {
    ...state,
    attemptLog: [],
  };
}

export function resetAllProgressState(
  storage: Pick<Storage, 'setItem' | 'removeItem'> | undefined = typeof window !== 'undefined'
    ? window.localStorage
    : undefined,
): StoredLearnerState {
  const empty = createEmptyLearnerState();
  if (storage) {
    try {
      storage.removeItem(COMPLETED_TOPICS_STORAGE_KEY);
      storage.removeItem(PRACTICE_PROGRESS_STORAGE_KEY);
      storage.setItem(LEARNER_STATE_STORAGE_KEY, JSON.stringify(empty));
    } catch {
      // Ignore storage errors gracefully.
    }
  }
  return empty;
}

export function loadPracticeProgress(
  storage: Pick<Storage, 'getItem'> | undefined = typeof window !== 'undefined'
    ? window.localStorage
    : undefined,
): PracticeProgressMap {
  if (!storage) return {};
  try {
    const vRaw = storage.getItem(LEARNER_STATE_STORAGE_KEY);
    if (vRaw) {
      const parsed = JSON.parse(vRaw) as Record<string, unknown>;
      const map = sanitizePracticeProgressMap(parsed?.practiceProgress);
      if (map) return map;
    }
    const raw = storage.getItem(PRACTICE_PROGRESS_STORAGE_KEY);
    if (!raw) return {};
    return sanitizePracticeProgressMap(JSON.parse(raw)) ?? {};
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

export function getDerivedExerciseState(
  progress: PracticeProgressMap,
  exerciseId: string,
): PracticeExerciseStatus {
  return getExerciseRecord(progress, exerciseId).status;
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

export function deriveTopicProgress(
  topics: CurriculumTopic[],
  exercises: Exercise[],
  completedTopicIds: string[],
  progress: PracticeProgressMap,
  attemptLog: AttemptLogEntry[],
): TopicProgressSummary[] {
  const completedSet = new Set(completedTopicIds);
  const ordered = [...topics].sort((a, b) => a.order - b.order);

  return ordered.map((topic) => {
    const topicExercises = exercises.filter((ex) => ex.topic === topic.id);
    let exercisesSolved = 0;
    let exercisesSolvedClean = 0;
    let exercisesSolvedWithHelp = 0;

    for (const ex of topicExercises) {
      const status = getDerivedExerciseState(progress, ex.id);
      if (status === 'solved') {
        exercisesSolved += 1;
        exercisesSolvedClean += 1;
      } else if (status === 'solved_with_help') {
        exercisesSolved += 1;
        exercisesSolvedWithHelp += 1;
      }
    }

    const topicAttempts = attemptLog.filter((a) => a.topicId === topic.id);
    const submissionsMade = topicAttempts.length;
    const submissionsPassed = topicAttempts.filter((a) => a.status === 'passed').length;
    const lessonDone = completedSet.has(topic.id);
    const exercisesTotal = topicExercises.length;
    const isComplete =
      lessonDone && (exercisesTotal === 0 || exercisesSolved === exercisesTotal);

    return {
      topicId: topic.id,
      order: topic.order,
      title: topic.title,
      lessonDone,
      exercisesSolved,
      exercisesTotal,
      exercisesSolvedClean,
      exercisesSolvedWithHelp,
      submissionsMade,
      submissionsPassed,
      isComplete,
    };
  });
}

export function getCurrentTopic(
  topicSummaries: TopicProgressSummary[],
): TopicProgressSummary | null {
  return topicSummaries.find((t) => !t.isComplete) ?? null;
}

export function deriveNeedsReview(
  topicSummaries: TopicProgressSummary[],
  exercises: Exercise[],
  progress: PracticeProgressMap,
  attemptLog: AttemptLogEntry[],
): NeedsReviewItem[] {
  // Latest submission per exerciseId (attemptLog is kept newest-first; tie-break by ISO timestamp).
  const latestByExercise = new Map<string, AttemptLogEntry>();
  for (const entry of attemptLog) {
    const existing = latestByExercise.get(entry.exerciseId);
    if (!existing || entry.timestamp > existing.timestamp) {
      latestByExercise.set(entry.exerciseId, entry);
    }
  }

  const flagged: NeedsReviewItem[] = [];
  for (const topic of topicSummaries) {
    const topicExercises = exercises.filter((ex) => ex.topic === topic.topicId);
    let picked: NeedsReviewItem | null = null;

    for (const ex of topicExercises) {
      const latest = latestByExercise.get(ex.id);
      if (latest && latest.status !== 'passed') {
        picked = {
          topicId: topic.topicId,
          topicOrder: topic.order,
          topicTitle: topic.title,
          exerciseId: ex.id,
          reasonKind: 'failed',
          reason: `last attempt failed on ${ex.id}`,
        };
        break;
      }
    }

    if (!picked) {
      for (const ex of topicExercises) {
        if (getDerivedExerciseState(progress, ex.id) === 'solved_with_help') {
          picked = {
            topicId: topic.topicId,
            topicOrder: topic.order,
            topicTitle: topic.title,
            exerciseId: ex.id,
            reasonKind: 'with_help',
            reason: `solved with help on ${ex.id}`,
          };
          break;
        }
      }
    }

    if (picked) {
      flagged.push(picked);
    }
  }

  return flagged;
}

export function formatPercentOrDash(numerator: number, denominator: number): string {
  if (denominator <= 0) return '—';
  return `${Math.round((numerator / denominator) * 100)}%`;
}

export function getTopicMapPosition(topicId: string): { x: number; y: number } {
  const h = hashSeed(topicId);
  const hx = h & 0xffff;
  const hy = (h >>> 16) & 0xffff;
  return {
    x: 0.1 + (hx / 65535) * 0.8,
    y: 0.16 + (hy / 65535) * 0.68,
  };
}
