import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { DEFAULT_TOPICS } from '../components/AppShell';
import { ProgressConfirmDialog, ProgressView } from '../components/ProgressView';
import type { CurriculumTopic } from '../types/api';
import exercisesJson from './exercises.json';
import {
  COMPLETED_TOPICS_STORAGE_KEY,
  CURRENT_STORAGE_VERSION,
  LEARNER_STATE_STORAGE_KEY,
  MAX_ATTEMPT_LOG_ENTRIES,
  PRACTICE_PROGRESS_STORAGE_KEY,
  appendAttemptLog,
  clearAttemptHistory,
  deriveNeedsReview,
  deriveTopicProgress,
  formatPercentOrDash,
  getCurrentTopic,
  getDerivedExerciseState,
  getTopicMapPosition,
  loadLearnerState,
  resetAllProgressState,
  saveLearnerState,
  type AttemptLogEntry,
  type PracticeProgressMap,
  type StorageLike,
} from './progress';
import type { Exercise } from './types';

const exercises = exercisesJson as Exercise[];

const TOPICS: CurriculumTopic[] = DEFAULT_TOPICS.map((t, idx) => {
  const dot = t.label.indexOf('. ');
  return {
    id: t.id,
    order: idx + 1,
    title: dot === -1 ? t.label : t.label.slice(dot + 2),
    summary: '',
    prerequisites: [],
    sections: [],
  };
});

function makeStorage(initial: Record<string, string> = {}): StorageLike {
  const map = new Map<string, string>(Object.entries(initial));
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
    removeItem: (k: string) => {
      map.delete(k);
    },
  };
}

describe('learner storage versioned migration, attempt cap, and fallbacks', () => {
  it('migrates legacy completed topics and practice progress without losing any fields', () => {
    const legacyProgress: PracticeProgressMap = {
      'ex-01': {
        status: 'solved',
        hintsRevealed: 1,
        usedSolutionHint: false,
        attempts: 2,
        lastSql: 'SELECT full_name, major, gpa FROM students;',
      },
      'ex-07': {
        status: 'solved_with_help',
        hintsRevealed: 3,
        usedSolutionHint: true,
        attempts: 4,
        lastSql: 'SELECT 1;',
      },
    };
    const storage = makeStorage({
      [COMPLETED_TOPICS_STORAGE_KEY]: JSON.stringify(['select', 'where']),
      [PRACTICE_PROGRESS_STORAGE_KEY]: JSON.stringify(legacyProgress),
    });

    const loaded = loadLearnerState(storage);
    expect(loaded.migrated).toBe(true);
    expect(loaded.corrupted).toBe(false);
    expect(loaded.storageAvailable).toBe(true);
    expect(loaded.state.version).toBe(CURRENT_STORAGE_VERSION);
    expect(loaded.state.completedTopicIds).toEqual(['select', 'where']);
    expect(loaded.state.practiceProgress).toEqual(legacyProgress);
    expect(loaded.state.attemptLog).toEqual([]);

    // Persisted cleanly to versioned storage key
    expect(storage.getItem(LEARNER_STATE_STORAGE_KEY)).toBeTruthy();
  });

  it('caps attempt log at the most recent 500 entries, newest first', () => {
    let log: AttemptLogEntry[] = [];
    for (let i = 1; i <= 525; i += 1) {
      log = appendAttemptLog(log, {
        exerciseId: `ex-${((i - 1) % 25) + 1}`.replace(/^ex-(\d)$/, 'ex-0$1'),
        topicId: 'select',
        timestamp: new Date(1700000000000 + i * 1000).toISOString(),
        status: i % 2 === 0 ? 'passed' : 'wrong_answer',
        hintsRevealed: 0,
        usedSolutionHint: false,
      });
    }
    expect(log).toHaveLength(MAX_ATTEMPT_LOG_ENTRIES);
    expect(log[0].timestamp).toBe(new Date(1700000000000 + 525 * 1000).toISOString());
    expect(log[MAX_ATTEMPT_LOG_ENTRIES - 1].timestamp).toBe(
      new Date(1700000000000 + 26 * 1000).toISOString(),
    );

    const storage = makeStorage();
    saveLearnerState(
      {
        version: CURRENT_STORAGE_VERSION,
        completedTopicIds: ['select'],
        practiceProgress: {},
        attemptLog: log,
      },
      storage,
    );
    const reloaded = loadLearnerState(storage);
    expect(reloaded.state.attemptLog).toHaveLength(500);
  });

  it('falls back safely without throwing on corrupted JSON or unavailable storage', () => {
    const corruptedStorage = makeStorage({
      [LEARNER_STATE_STORAGE_KEY]: '{not-valid-json',
    });
    const resCorrupt = loadLearnerState(corruptedStorage);
    expect(resCorrupt.corrupted).toBe(true);
    expect(resCorrupt.storageAvailable).toBe(true);
    expect(resCorrupt.state.completedTopicIds).toEqual([]);
    expect(resCorrupt.state.attemptLog).toEqual([]);

    const wrongShapeStorage = makeStorage({
      [LEARNER_STATE_STORAGE_KEY]: JSON.stringify({ version: 'bad', completedTopicIds: 'oops' }),
    });
    expect(loadLearnerState(wrongShapeStorage).corrupted).toBe(true);

    const throwingStorage: StorageLike = {
      getItem: () => {
        throw new Error('SecurityError');
      },
      setItem: () => {
        throw new Error('SecurityError');
      },
      removeItem: () => {
        throw new Error('SecurityError');
      },
    };
    const resUnavailable = loadLearnerState(throwingStorage);
    expect(resUnavailable.storageAvailable).toBe(false);
    expect(resUnavailable.corrupted).toBe(false);
    expect(saveLearnerState(resUnavailable.state, throwingStorage)).toEqual({
      saved: false,
      storageAvailable: false,
    });
  });

  it('clears history without erasing solved records, and resets all progress cleanly', () => {
    const storage = makeStorage();
    const populated = {
      version: CURRENT_STORAGE_VERSION,
      completedTopicIds: ['select'],
      practiceProgress: {
        'ex-01': {
          status: 'solved' as const,
          hintsRevealed: 0,
          usedSolutionHint: false,
          attempts: 1,
          lastSql: 'SELECT 1;',
        },
      },
      attemptLog: [
        {
          exerciseId: 'ex-01',
          topicId: 'select',
          timestamp: '2026-12-15T12:00:00.000Z',
          status: 'passed' as const,
          hintsRevealed: 0,
          usedSolutionHint: false,
        },
      ],
    };

    const cleared = clearAttemptHistory(populated);
    expect(cleared.attemptLog).toEqual([]);
    expect(cleared.completedTopicIds).toEqual(['select']);
    expect(cleared.practiceProgress['ex-01']?.status).toBe('solved');

    const reset = resetAllProgressState(storage);
    expect(reset.completedTopicIds).toEqual([]);
    expect(reset.practiceProgress).toEqual({});
    expect(reset.attemptLog).toEqual([]);
    expect(loadLearnerState(storage).state).toEqual(reset);
  });
});

describe('pure derived progress functions', () => {
  it('computes exercise states, topic progress, topic completeness, current topic, and percentages', () => {
    const emptySummaries = deriveTopicProgress(TOPICS, exercises, [], {}, []);
    expect(emptySummaries).toHaveLength(10);
    expect(getCurrentTopic(emptySummaries)?.topicId).toBe('select');
    expect(formatPercentOrDash(0, 0)).toBe('—');
    expect(formatPercentOrDash(2, 4)).toBe('50%');

    const selectEx = exercises.filter((e) => e.topic === 'select');
    const progress: PracticeProgressMap = {};
    for (const ex of selectEx) {
      progress[ex.id] = {
        status: ex.id === selectEx[0].id ? 'solved' : 'solved_with_help',
        hintsRevealed: 1,
        usedSolutionHint: ex.id !== selectEx[0].id,
        attempts: 1,
        lastSql: ex.reference_solution,
      };
    }

    expect(getDerivedExerciseState(progress, selectEx[0].id)).toBe('solved');
    expect(getDerivedExerciseState(progress, selectEx[selectEx.length - 1].id)).toBe(
      'solved_with_help',
    );
    expect(getDerivedExerciseState(progress, 'ex-99')).toBe('unsolved');

    // Lesson not finished yet -> topic NOT complete
    const partialSummaries = deriveTopicProgress(TOPICS, exercises, [], progress, []);
    expect(partialSummaries[0].isComplete).toBe(false);
    expect(partialSummaries[0].exercisesSolved).toBe(selectEx.length);
    expect(partialSummaries[0].exercisesSolvedWithHelp).toBe(selectEx.length - 1);
    expect(getCurrentTopic(partialSummaries)?.topicId).toBe('select');

    // Lesson finished + all exercises solved (including with help) -> topic complete, advances to 'where'
    const doneSelectSummaries = deriveTopicProgress(TOPICS, exercises, ['select'], progress, []);
    expect(doneSelectSummaries[0].isComplete).toBe(true);
    expect(getCurrentTopic(doneSelectSummaries)?.topicId).toBe('where');

    // All topics complete -> currentTopic is null
    const allCompletedProgress: PracticeProgressMap = {};
    for (const ex of exercises) {
      allCompletedProgress[ex.id] = {
        status: 'solved',
        hintsRevealed: 0,
        usedSolutionHint: false,
        attempts: 1,
        lastSql: ex.reference_solution,
      };
    }
    const allCompleteSummaries = deriveTopicProgress(
      TOPICS,
      exercises,
      TOPICS.map((t) => t.id),
      allCompletedProgress,
      [],
    );
    expect(allCompleteSummaries.every((t) => t.isComplete)).toBe(true);
    expect(getCurrentTopic(allCompleteSummaries)).toBeNull();
  });

  it('flags needs-review topics with exact failure and solved-with-help reasons', () => {
    const progress: PracticeProgressMap = {
      'ex-07': {
        status: 'solved_with_help',
        hintsRevealed: 3,
        usedSolutionHint: true,
        attempts: 1,
        lastSql: 'SELECT 1;',
      },
      'ex-12': {
        status: 'unsolved',
        hintsRevealed: 0,
        usedSolutionHint: false,
        attempts: 2,
        lastSql: 'SELECT *',
      },
    };
    const log: AttemptLogEntry[] = [
      // Latest submission for ex-12 failed
      {
        exerciseId: 'ex-12',
        topicId: 'aggregates',
        timestamp: '2026-12-15T12:05:00.000Z',
        status: 'wrong_answer',
        hintsRevealed: 0,
        usedSolutionHint: false,
      },
      // Earlier passed attempt is superseded by failure above
      {
        exerciseId: 'ex-12',
        topicId: 'aggregates',
        timestamp: '2026-12-15T12:01:00.000Z',
        status: 'passed',
        hintsRevealed: 0,
        usedSolutionHint: false,
      },
      // ex-07 latest passed, but solved_with_help still flags it
      {
        exerciseId: 'ex-07',
        topicId: 'order-limit',
        timestamp: '2026-12-15T12:04:00.000Z',
        status: 'passed',
        hintsRevealed: 3,
        usedSolutionHint: true,
      },
    ];

    const summaries = deriveTopicProgress(TOPICS, exercises, [], progress, log);
    const review = deriveNeedsReview(summaries, exercises, progress, log);

    expect(review.some((r) => r.reason === 'solved with help on ex-07')).toBe(true);
    expect(review.some((r) => r.reason === 'last attempt failed on ex-12')).toBe(true);
  });

  it('computes deterministic map coordinates strictly inside bounds from topic id', () => {
    const p1 = getTopicMapPosition('aggregates');
    const p2 = getTopicMapPosition('aggregates');
    expect(p1).toEqual(p2);
    expect(p1.x).toBeGreaterThanOrEqual(0.1);
    expect(p1.x).toBeLessThanOrEqual(0.9);
    expect(p1.y).toBeGreaterThanOrEqual(0.16);
    expect(p1.y).toBeLessThanOrEqual(0.84);
  });
});

describe('ProgressView component states and confirmation dialogs', () => {
  const baseHandlers = {
    onOpenLesson: () => {},
    onPracticeTopic: () => {},
    onOpenExercise: () => {},
    onClearHistory: () => {},
    onResetAllProgress: () => {},
  };

  it('renders empty state with dash pass rate and first-attempt prompt', () => {
    const html = renderToStaticMarkup(
      createElement(ProgressView, {
        topics: TOPICS,
        exercises,
        completedTopicIds: [],
        practiceProgress: {},
        attemptLog: [],
        storageAvailable: true,
        storageCorrupted: false,
        ...baseHandlers,
      }),
    );
    expect(html).toContain('Topic 1 of 10: SELECT. 0 topics complete.');
    expect(html).toContain('Make your first attempt in Practice');
    expect(html).toContain('aria-hidden="true"');
    expect(html).not.toContain('data-topo-current="true"');
    expect(html).not.toContain('0%');
    expect(html).toContain('—');
    expect(html).toContain('Topic progress, scrollable table');
    expect(html).not.toContain('Scroll for more columns');
  });

  it('renders partial progress with review reasons, completed map dots, and Show more pagination', () => {
    const selectEx = exercises.filter((e) => e.topic === 'select');
    const progress: PracticeProgressMap = {};
    for (const ex of selectEx) {
      progress[ex.id] = {
        status: 'solved',
        hintsRevealed: 0,
        usedSolutionHint: false,
        attempts: 1,
        lastSql: ex.reference_solution,
      };
    }
    const log: AttemptLogEntry[] = Array.from({ length: 24 }, (_, idx) => ({
      exerciseId: idx === 0 ? 'ex-07' : 'ex-01',
      topicId: idx === 0 ? 'order-limit' : 'select',
      timestamp: new Date(1700000000000 + (24 - idx) * 60000).toISOString(),
      status: idx === 0 ? 'sql_error' : 'passed',
      hintsRevealed: idx === 0 ? 1 : 0,
      usedSolutionHint: false,
    }));

    const html = renderToStaticMarkup(
      createElement(ProgressView, {
        topics: TOPICS,
        exercises,
        completedTopicIds: ['select'],
        practiceProgress: progress,
        attemptLog: log,
        storageAvailable: true,
        storageCorrupted: false,
        ...baseHandlers,
      }),
    );
    expect(html).toContain('Topic 2 of 10: WHERE. 1 topic complete.');
    expect(html).not.toContain('data-topo-completed="select"');
    expect(html).not.toContain('data-topo-current="true"');
    expect(html).toContain('last attempt failed on ex-07');
    expect(html).toContain('Show more (4 remaining)');
    expect(html).toContain('Attempt history, scrollable table');
  });

  it('renders all-complete state, Nothing to review right now, and storage warning states', () => {
    const allSolved: PracticeProgressMap = {};
    for (const ex of exercises) {
      allSolved[ex.id] = {
        status: 'solved',
        hintsRevealed: 0,
        usedSolutionHint: false,
        attempts: 1,
        lastSql: ex.reference_solution,
      };
    }
    const html = renderToStaticMarkup(
      createElement(ProgressView, {
        topics: TOPICS,
        exercises,
        completedTopicIds: TOPICS.map((t) => t.id),
        practiceProgress: allSolved,
        attemptLog: [
          {
            exerciseId: 'ex-01',
            topicId: 'select',
            timestamp: '2026-12-15T12:00:00.000Z',
            status: 'passed',
            hintsRevealed: 0,
            usedSolutionHint: false,
          },
        ],
        storageAvailable: false,
        storageCorrupted: true,
        ...baseHandlers,
      }),
    );
    expect(html).toContain('All 10 topics complete');
    expect(html).toContain('Nothing to review right now');
    expect(html).toContain('Browser local storage is unavailable');
    expect(html).toContain('Saved browser progress was corrupted');
    expect(html).not.toContain('data-topo-current="true"');
    for (const t of TOPICS) {
      expect(html).not.toContain(`data-topo-completed="${t.id}"`);
    }
  });

  it('renders exact deletion details in Clear history and Reset all progress confirmation dialogs', () => {
    const clearHtml = renderToStaticMarkup(
      createElement(ProgressConfirmDialog, {
        dialog: 'clear_history',
        attemptCount: 12,
        onCancel: () => {},
        onConfirm: () => {},
      }),
    );
    expect(clearHtml).toContain('Clear submission history?');
    expect(clearHtml).toContain('12 submission history entries');
    expect(clearHtml).toContain('completed lessons and solved exercise statuses will be kept');

    const resetHtml = renderToStaticMarkup(
      createElement(ProgressConfirmDialog, {
        dialog: 'reset_all',
        attemptCount: 12,
        onCancel: () => {},
        onConfirm: () => {},
      }),
    );
    expect(resetHtml).toContain('Reset all local progress?');
    expect(resetHtml).toContain('all completed lessons, all solved exercise records and saved SQL drafts, and all submission history entries');
  });
});
