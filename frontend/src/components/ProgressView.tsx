import { useEffect, useState } from "react";
import {
  AlertTriangle,
  BookOpen,
  Check,
  CheckCircle2,
  Code2,
  Compass,
  History,
  RotateCcw,
  Trash2,
} from "lucide-react";
import {
  deriveNeedsReview,
  deriveTopicProgress,
  formatPercentOrDash,
  getCurrentTopic,
  getTopicMapPosition,
  type AttemptLogEntry,
  type PracticeProgressMap,
} from "../practice/progress";
import type { Exercise, GradeStatus } from "../practice/types";
import type { CurriculumTopic } from "../types/api";
import { DEFAULT_TOPICS } from "./AppShell";
import { TopoMap } from "./TopoMap";
import { Button, Card, Chip, ScrollableRegion } from "./ui";

const PAGE_SIZE = 20;

interface ProgressViewProps {
  topics: CurriculumTopic[];
  exercises: Exercise[];
  completedTopicIds: string[];
  practiceProgress: PracticeProgressMap;
  attemptLog: AttemptLogEntry[];
  storageAvailable: boolean;
  storageCorrupted: boolean;
  onOpenLesson: (topicId: string) => void;
  onPracticeTopic: (topicId: string) => void;
  onOpenExercise: (exerciseId: string) => void;
  onClearHistory: () => void;
  onResetAllProgress: () => void;
}

function buildFallbackCurriculumTopics(): CurriculumTopic[] {
  return DEFAULT_TOPICS.map((t, idx) => {
    const dot = t.label.indexOf(". ");
    return {
      id: t.id,
      order: idx + 1,
      title: dot === -1 ? t.label : t.label.slice(dot + 2),
      summary: "",
      prerequisites: [],
      sections: [],
    };
  });
}

function gradeStatusLabel(status: GradeStatus): string {
  switch (status) {
    case "passed":
      return "Passed";
    case "wrong_answer":
      return "Wrong answer";
    case "sql_error":
      return "SQL error";
    case "blocked":
      return "Blocked";
    case "timeout":
      return "Timed out";
  }
}

export function ProgressConfirmDialog({
  dialog,
  attemptCount,
  onCancel,
  onConfirm,
}: {
  dialog: "clear_history" | "reset_all";
  attemptCount: number;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 p-4"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="progress-confirm-title"
      onClick={onCancel}
    >
      <div
        className="w-full max-w-md rounded-lg border border-border bg-surface-card p-6 shadow-md flex flex-col gap-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start gap-3">
          <AlertTriangle className="h-5 w-5 text-error shrink-0 mt-0.5" aria-hidden="true" />
          <div className="flex flex-col gap-2 min-w-0">
            <h2 id="progress-confirm-title" className="text-headline-sm text-ink">
              {dialog === "clear_history"
                ? "Clear submission history?"
                : "Reset all local progress?"}
            </h2>
            <p className="text-body-sm text-ink-muted">
              {dialog === "clear_history"
                ? `This will permanently delete all ${attemptCount} submission history entries from browser local storage. Your completed lessons and solved exercise statuses will be kept.`
                : "This will permanently delete all completed lessons, all solved exercise records and saved SQL drafts, and all submission history entries from browser local storage."}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="secondary" size="sm" onClick={onCancel}>
            <span>Cancel</span>
          </Button>
          <Button variant="primary" size="sm" onClick={onConfirm}>
            <span>
              {dialog === "clear_history"
                ? "Confirm clear history"
                : "Confirm reset all"}
            </span>
          </Button>
        </div>
      </div>
    </div>
  );
}

export function formatReadableTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  return date.toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function ProgressView({
  topics,
  exercises,
  completedTopicIds,
  practiceProgress,
  attemptLog,
  storageAvailable,
  storageCorrupted,
  onOpenLesson,
  onPracticeTopic,
  onOpenExercise,
  onClearHistory,
  onResetAllProgress,
}: ProgressViewProps) {
  const [topicFilter, setTopicFilter] = useState<string>("all");
  const [resultFilter, setResultFilter] = useState<string>("all");
  const [visibleCount, setVisibleCount] = useState<number>(PAGE_SIZE);
  const [confirmDialog, setConfirmDialog] = useState<"clear_history" | "reset_all" | null>(
    null,
  );

  useEffect(() => {
    if (!confirmDialog) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setConfirmDialog(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [confirmDialog]);

  const effectiveTopics = topics.length > 0 ? topics : buildFallbackCurriculumTopics();
  const topicSummaries = deriveTopicProgress(
    effectiveTopics,
    exercises,
    completedTopicIds,
    practiceProgress,
    attemptLog,
  );
  const currentTopic = getCurrentTopic(topicSummaries);
  const needsReview = deriveNeedsReview(
    topicSummaries,
    exercises,
    practiceProgress,
    attemptLog,
  );

  const completedTopicsCount = topicSummaries.filter((t) => t.isComplete).length;
  const completedMarkers = topicSummaries
    .filter((t) => t.isComplete)
    .map((t) => ({ id: t.topicId, ...getTopicMapPosition(t.topicId) }));
  const markerPosition = currentTopic
    ? getTopicMapPosition(currentTopic.topicId)
    : { x: 0.5, y: 0.5 };

  const totalExercisesSolved = topicSummaries.reduce(
    (sum, t) => sum + t.exercisesSolved,
    0,
  );
  const totalExercises = topicSummaries.reduce(
    (sum, t) => sum + t.exercisesTotal,
    0,
  );
  const totalSubmissions = attemptLog.length;
  const totalPassed = attemptLog.filter((a) => a.status === "passed").length;
  const allComplete = topicSummaries.length > 0 && currentTopic === null;

  const topicTitleMap = new Map(topicSummaries.map((t) => [t.topicId, `${t.order}. ${t.title}`]));
  const exerciseMap = new Map(exercises.map((ex) => [ex.id, ex]));

  const filteredAttempts = attemptLog.filter((entry) => {
    if (topicFilter !== "all" && entry.topicId !== topicFilter) return false;
    if (resultFilter !== "all" && entry.status !== resultFilter) return false;
    return true;
  });
  const displayedAttempts = filteredAttempts.slice(0, visibleCount);
  const hasMoreAttempts = filteredAttempts.length > visibleCount;

  const hasAnyStoredData =
    attemptLog.length > 0 ||
    completedTopicIds.length > 0 ||
    Object.keys(practiceProgress).length > 0;

  return (
    <div className="flex-1 overflow-y-auto px-4 py-6 sm:px-6">
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-6 min-w-0">
        {!storageAvailable && (
          <div
            role="status"
            className="rounded-lg border border-border bg-surface-low p-4 text-body-sm text-ink flex items-start gap-3"
          >
            <AlertTriangle className="h-4 w-4 text-accent shrink-0 mt-0.5" aria-hidden="true" />
            <span>
              Browser local storage is unavailable. Your progress during this session will not be saved.
            </span>
          </div>
        )}

        {storageCorrupted && (
          <div
            role="status"
            className="rounded-lg border border-error bg-error-tint p-4 text-body-sm text-error-tint-text flex items-start gap-3"
          >
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>
              Saved browser progress was corrupted and could not be read. Progress has been restored to empty defaults.
            </span>
          </div>
        )}

        {/* Map Card at top: decorative TopoMap + solid side/bottom info panel */}
        <Card padded={false} className="overflow-hidden">
          <div className="grid grid-cols-1 md:grid-cols-12">
            <div className="md:col-span-6 min-h-48 bg-topo-paper">
              <TopoMap
                seed="querytutor-progress-map"
                width={520}
                height={240}
                density={14}
                scale={1}
                variant="card"
                animated={false}
                completedMarkers={completedMarkers}
                showMarker={currentTopic !== null}
                markerPosition={markerPosition}
                className="h-48 sm:h-56 md:h-full w-full"
              />
            </div>

            <div className="md:col-span-6 bg-surface-card p-4 sm:p-6 flex flex-col justify-between gap-4 border-t md:border-t-0 md:border-l border-border min-w-0">
              {allComplete ? (
                <div className="flex flex-col gap-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <Chip tone="success">
                      <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>All complete</span>
                    </Chip>
                  </div>
                  <h1 className="text-headline-lg text-ink break-words">
                    All {topicSummaries.length} topics complete
                  </h1>
                  <p className="text-body-sm text-ink-muted">
                    Every lesson is marked complete and every practice exercise has been solved.
                  </p>
                </div>
              ) : currentTopic ? (
                <div className="flex flex-col gap-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <Chip tone="accent">
                      <Compass className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Current focus</span>
                    </Chip>
                    <Chip tone={completedTopicsCount > 0 ? "success" : "neutral"}>
                      {completedTopicsCount} of {topicSummaries.length} complete
                    </Chip>
                  </div>
                  <h1 className="text-headline-md sm:text-headline-lg text-ink break-words">
                    Topic {currentTopic.order} of {topicSummaries.length}: {currentTopic.title}.{" "}
                    {completedTopicsCount} {completedTopicsCount === 1 ? "topic" : "topics"} complete.
                  </h1>
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <Button
                      variant="primary"
                      size="sm"
                      onClick={() => onOpenLesson(currentTopic.topicId)}
                    >
                      <BookOpen className="h-4 w-4" aria-hidden="true" />
                      <span>Open lesson</span>
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => onPracticeTopic(currentTopic.topicId)}
                    >
                      <Code2 className="h-4 w-4" aria-hidden="true" />
                      <span>Practice topic</span>
                    </Button>
                  </div>
                </div>
              ) : null}

              <div className="flex flex-col gap-3 border-t border-border pt-3">
                <div className="grid grid-cols-3 gap-2 text-left">
                  <div className="min-w-0">
                    <div className="font-mono text-label-sm uppercase text-ink-subtle">Lessons</div>
                    <div className="text-headline-sm text-ink">
                      {topicSummaries.filter((t) => t.lessonDone).length}/{topicSummaries.length}
                    </div>
                  </div>
                  <div className="min-w-0">
                    <div className="font-mono text-label-sm uppercase text-ink-subtle">Exercises</div>
                    <div className="text-headline-sm text-ink">
                      {totalExercisesSolved}/{totalExercises}
                    </div>
                  </div>
                  <div className="min-w-0">
                    <div className="font-mono text-label-sm uppercase text-ink-subtle">Pass rate</div>
                    <div className="text-headline-sm text-ink">
                      {formatPercentOrDash(totalPassed, totalSubmissions)}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-4 font-mono text-label-sm text-ink-subtle">
                  <span className="inline-flex items-center gap-2">
                    <span className="inline-block h-2.5 w-2.5 rounded-full border-2 border-accent" aria-hidden="true" />
                    <span>You are here</span>
                  </span>
                  <span className="inline-flex items-center gap-2">
                    <span className="inline-block h-2.5 w-2.5 rounded-full bg-accent" aria-hidden="true" />
                    <span>Completed topic</span>
                  </span>
                </div>
              </div>
            </div>
          </div>
        </Card>

        {/* Practice these topics again */}
        <Card className="p-4 sm:p-6 flex flex-col gap-4 min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-headline-md text-ink">Practice these topics again</h2>
            <Chip tone={needsReview.length > 0 ? "accent" : "neutral"}>
              {needsReview.length} flagged
            </Chip>
          </div>

          {needsReview.length > 0 ? (
            <div className="flex flex-col gap-2">
              {needsReview.map((item) => (
                <div
                  key={`${item.topicId}-${item.exerciseId}`}
                  className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between rounded-md border border-border bg-surface-card p-3 min-w-0"
                >
                  <div className="flex flex-col gap-1 min-w-0">
                    <span className="text-label-md font-medium text-ink break-words">
                      {item.topicOrder}. {item.topicTitle}
                    </span>
                    <span className="font-mono text-label-sm text-ink-muted break-words">
                      {item.reason}
                    </span>
                  </div>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => onOpenExercise(item.exerciseId)}
                    className="self-start sm:self-center shrink-0"
                  >
                    <Code2 className="h-4 w-4" aria-hidden="true" />
                    <span>Open {item.exerciseId}</span>
                  </Button>
                </div>
              ))}
            </div>
          ) : totalSubmissions > 0 ? (
            <p className="rounded-md border border-border bg-surface-card p-4 text-body-sm text-ink-muted">
              Nothing to review right now. All recent submissions passed without solution hints.
            </p>
          ) : (
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 rounded-md border border-border bg-surface-card p-4">
              <p className="text-body-sm text-ink-muted">
                Make your first attempt in Practice to see topics that need another look.
              </p>
              <Button
                variant="primary"
                size="sm"
                onClick={() => onPracticeTopic(currentTopic?.topicId ?? effectiveTopics[0]?.id ?? "select")}
                className="self-start sm:self-center shrink-0"
              >
                <Code2 className="h-4 w-4" aria-hidden="true" />
                <span>Go to Practice</span>
              </Button>
            </div>
          )}
        </Card>

        {/* Per-topic progress list */}
        <Card className="p-4 sm:p-6 flex flex-col gap-4 min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-headline-md text-ink">Topics</h2>
            <span className="font-mono text-label-sm text-ink-subtle">
              {completedTopicsCount} of {topicSummaries.length} complete
            </span>
          </div>

          <ScrollableRegion
            ariaLabel="Topic progress, scrollable table"
            fadeSurface="card"
            maxHeightClassName=""
            className="rounded-md border border-border bg-surface-card"
          >
            <table className="w-max min-w-full border-collapse text-left text-body-sm">
              <caption className="sr-only">Per-topic lesson and exercise progress</caption>
              <thead className="bg-surface-low border-b border-border font-mono text-label-sm uppercase text-ink-subtle">
                <tr>
                  <th scope="col" className="px-3 py-2 whitespace-nowrap">Topic</th>
                  <th scope="col" className="px-3 py-2 whitespace-nowrap">Lesson</th>
                  <th scope="col" className="px-3 py-2 whitespace-nowrap">Exercises</th>
                  <th scope="col" className="px-3 py-2 whitespace-nowrap">With help</th>
                  <th scope="col" className="px-3 py-2 whitespace-nowrap">Submissions</th>
                  <th scope="col" className="px-3 py-2 whitespace-nowrap">Actions</th>
                </tr>
              </thead>
              <tbody>
                {topicSummaries.map((topic) => (
                  <tr key={topic.topicId} className="border-b last:border-b-0 border-border">
                    <td className="px-3 py-2 whitespace-nowrap">
                      <div className="flex items-center gap-2">
                        <span className="font-medium text-ink">
                          {topic.order}. {topic.title}
                        </span>
                        {topic.isComplete ? (
                          <Chip tone="success">
                            <Check className="h-3 w-3" aria-hidden="true" />
                            <span>Complete</span>
                          </Chip>
                        ) : currentTopic?.topicId === topic.topicId ? (
                          <Chip tone="accent">Current</Chip>
                        ) : null}
                      </div>
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap font-mono text-label-sm text-ink-muted">
                      {topic.lessonDone ? "Done" : "Not done"}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap font-mono text-label-sm text-ink">
                      {topic.exercisesSolved}/{topic.exercisesTotal}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap font-mono text-label-sm text-ink-muted">
                      {topic.exercisesSolvedWithHelp}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap font-mono text-label-sm text-ink-muted">
                      {topic.submissionsMade > 0
                        ? `${topic.submissionsPassed}/${topic.submissionsMade} (${formatPercentOrDash(
                            topic.submissionsPassed,
                            topic.submissionsMade,
                          )})`
                        : "—"}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap">
                      <div className="flex items-center gap-2">
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => onOpenLesson(topic.topicId)}
                        >
                          <span>Open lesson</span>
                        </Button>
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => onPracticeTopic(topic.topicId)}
                        >
                          <span>Practice</span>
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </ScrollableRegion>
        </Card>

        {/* Attempt history */}
        <Card className="p-4 sm:p-6 flex flex-col gap-4 min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <History className="h-4 w-4 text-accent shrink-0" aria-hidden="true" />
              <h2 className="text-headline-md text-ink">Attempt history</h2>
              <Chip tone="neutral">{filteredAttempts.length}</Chip>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="secondary"
                size="sm"
                disabled={attemptLog.length === 0}
                onClick={() => setConfirmDialog("clear_history")}
              >
                <Trash2 className="h-4 w-4" aria-hidden="true" />
                <span>Clear history</span>
              </Button>
              <Button
                variant="ghost"
                size="sm"
                disabled={!hasAnyStoredData}
                onClick={() => setConfirmDialog("reset_all")}
              >
                <RotateCcw className="h-4 w-4" aria-hidden="true" />
                <span>Reset all progress</span>
              </Button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <label className="flex flex-col gap-1 min-w-0">
              <span className="font-mono text-label-sm uppercase text-ink-subtle">Topic</span>
              <select
                aria-label="Filter attempts by topic"
                value={topicFilter}
                onChange={(e) => {
                  setTopicFilter(e.target.value);
                  setVisibleCount(PAGE_SIZE);
                }}
                className="min-h-10 rounded-md border border-border bg-surface-card px-3 py-1 text-body-sm text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                <option value="all">All topics</option>
                {topicSummaries.map((t) => (
                  <option key={t.topicId} value={t.topicId}>
                    {t.order}. {t.title}
                  </option>
                ))}
              </select>
            </label>

            <label className="flex flex-col gap-1 min-w-0">
              <span className="font-mono text-label-sm uppercase text-ink-subtle">Result</span>
              <select
                aria-label="Filter attempts by result"
                value={resultFilter}
                onChange={(e) => {
                  setResultFilter(e.target.value);
                  setVisibleCount(PAGE_SIZE);
                }}
                className="min-h-10 rounded-md border border-border bg-surface-card px-3 py-1 text-body-sm text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                <option value="all">All results</option>
                <option value="passed">Passed</option>
                <option value="wrong_answer">Wrong answer</option>
                <option value="sql_error">SQL error</option>
                <option value="blocked">Blocked</option>
                <option value="timeout">Timed out</option>
              </select>
            </label>
          </div>

          {displayedAttempts.length === 0 ? (
            <p className="rounded-md border border-border bg-surface-card p-4 text-body-sm text-ink-muted">
              {attemptLog.length === 0
                ? "No graded submissions yet. Submitting an exercise in Practice records an entry here."
                : "No attempts match the selected topic and result filters."}
            </p>
          ) : (
            <ScrollableRegion
              ariaLabel="Attempt history, scrollable table"
              fadeSurface="card"
              maxHeightClassName=""
              className="rounded-md border border-border bg-surface-card"
            >
              <table className="w-max min-w-full border-collapse text-left text-body-sm">
                <caption className="sr-only">Recent graded Practice submissions</caption>
                <thead className="bg-surface-low border-b border-border font-mono text-label-sm uppercase text-ink-subtle">
                  <tr>
                    <th scope="col" className="px-3 py-2 whitespace-nowrap">Exercise</th>
                    <th scope="col" className="px-3 py-2 whitespace-nowrap">Topic</th>
                    <th scope="col" className="px-3 py-2 whitespace-nowrap">Result</th>
                    <th scope="col" className="px-3 py-2 whitespace-nowrap">Hints</th>
                    <th scope="col" className="px-3 py-2 whitespace-nowrap">Submitted</th>
                  </tr>
                </thead>
                <tbody>
                  {displayedAttempts.map((entry, idx) => {
                    const ex = exerciseMap.get(entry.exerciseId);
                    const promptPreview = ex
                      ? `${entry.exerciseId}: ${ex.prompt.slice(0, 48)}${ex.prompt.length > 48 ? "..." : ""}`
                      : entry.exerciseId;
                    return (
                      <tr
                        key={`${entry.exerciseId}-${entry.timestamp}-${idx}`}
                        className="border-b last:border-b-0 border-border hover:bg-surface-low"
                      >
                        <td className="px-3 py-2 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => onOpenExercise(entry.exerciseId)}
                            className="inline-flex min-h-10 sm:min-h-0 items-center font-mono text-label-sm font-medium text-accent hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                          >
                            {promptPreview}
                          </button>
                        </td>
                        <td className="px-3 py-2 whitespace-nowrap text-ink-muted">
                          {topicTitleMap.get(entry.topicId) ?? entry.topicId}
                        </td>
                        <td className="px-3 py-2 whitespace-nowrap">
                          <Chip tone={entry.status === "passed" ? "success" : "error"}>
                            {gradeStatusLabel(entry.status)}
                          </Chip>
                        </td>
                        <td className="px-3 py-2 whitespace-nowrap font-mono text-label-sm text-ink-muted">
                          {entry.usedSolutionHint
                            ? `${entry.hintsRevealed} (solution hint)`
                            : `${entry.hintsRevealed}`}
                        </td>
                        <td className="px-3 py-2 whitespace-nowrap font-mono text-label-sm text-ink-subtle">
                          {formatReadableTimestamp(entry.timestamp)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </ScrollableRegion>
          )}

          {hasMoreAttempts && (
            <div>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setVisibleCount((n) => n + PAGE_SIZE)}
              >
                <span>
                  Show more ({filteredAttempts.length - visibleCount} remaining)
                </span>
              </Button>
            </div>
          )}
        </Card>
      </div>

      {confirmDialog && (
        <ProgressConfirmDialog
          dialog={confirmDialog}
          attemptCount={attemptLog.length}
          onCancel={() => setConfirmDialog(null)}
          onConfirm={() => {
            const action = confirmDialog;
            setConfirmDialog(null);
            if (action === "clear_history") {
              onClearHistory();
            } else {
              onResetAllProgress();
            }
          }}
        />
      )}
    </div>
  );
}
