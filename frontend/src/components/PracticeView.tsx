import { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronRight,
  Database,
  Eye,
  HelpCircle,
  LayoutGrid,
  Play,
  RotateCcw,
  Send,
} from "lucide-react";
import {
  DEFAULT_TIMEOUT_MS,
  PracticeQueryRunner,
} from "../practice/runner";
import {
  getExerciseRecord,
  recordSubmissionAttempt,
  revealNextHint,
  saveDraftSql,
  type AttemptLogEntry,
  type PracticeProgressMap,
} from "../practice/progress";
import type { DatasetSchemaInfo, Exercise } from "../practice/types";
import type { CurriculumTopic } from "../types/api";
import { formatCellValue, PracticeResultPanel, type PracticePanelState } from "./PracticeResultPanel";
import { SqlCodeEditor } from "./SqlCodeEditor";
import { SqlText } from "./SqlText";
import { Button, Card, Chip, ScrollableRegion } from "./ui";

interface PracticeViewProps {
  exercises: Exercise[];
  topics: CurriculumTopic[];
  selectedExerciseId: string;
  onSelectExercise: (exerciseId: string) => void;
  progress: PracticeProgressMap;
  onProgressChange: (nextProgress: PracticeProgressMap) => void;
  onSubmissionGraded?: (entry: AttemptLogEntry) => void;
  onBackToLesson: (topicId: string) => void;
  onOpenSource: (exercise: Exercise) => void;
  sourceLoading?: boolean;
  initialShowPicker?: boolean;
}

function difficultyTone(diff: Exercise["difficulty"]): "success" | "accent" | "neutral" {
  if (diff === "easy") return "success";
  if (diff === "hard") return "accent";
  return "neutral";
}

function statusLabel(status: "unsolved" | "solved" | "solved_with_help"): string {
  if (status === "solved") return "Solved";
  if (status === "solved_with_help") return "Solved with help";
  return "Unsolved";
}

export function PracticeView({
  exercises,
  topics,
  selectedExerciseId,
  onSelectExercise,
  progress,
  onProgressChange,
  onSubmissionGraded,
  onBackToLesson,
  onOpenSource,
  sourceLoading = false,
  initialShowPicker = false,
}: PracticeViewProps) {
  const currentExercise =
    exercises.find((e) => e.id === selectedExerciseId) ?? exercises[0];

  const [showPicker, setShowPicker] = useState(initialShowPicker);
  const [schemaOpen, setSchemaOpen] = useState(true);
  const [previewSampleRows, setPreviewSampleRows] = useState(false);
  const [confirmSolutionHint, setConfirmSolutionHint] = useState(false);
  const [panelState, setPanelState] = useState<PracticePanelState>({ kind: "empty" });
  const [schemaInfo, setSchemaInfo] = useState<DatasetSchemaInfo | null>(null);
  const [schemaError, setSchemaError] = useState<string | null>(null);
  const [schemaRefreshTick, setSchemaRefreshTick] = useState(0);

  const savedRecord = getExerciseRecord(progress, currentExercise.id);
  const [sql, setSql] = useState<string>(savedRecord.lastSql || "");

  const runnerRef = useRef<PracticeQueryRunner | null>(null);
  function getRunner(): PracticeQueryRunner {
    if (!runnerRef.current) {
      runnerRef.current = new PracticeQueryRunner();
    }
    return runnerRef.current;
  }

  useEffect(() => {
    return () => {
      runnerRef.current?.dispose();
      runnerRef.current = null;
    };
  }, []);

  // Reset transient editor/result state when switching exercises
  useEffect(() => {
    const rec = getExerciseRecord(progress, currentExercise.id);
    setSql(rec.lastSql || "");
    setPanelState({ kind: "empty" });
    setConfirmSolutionHint(false);
  }, [currentExercise.id]);

  // Load dataset schema cleanly inside the Web Worker
  useEffect(() => {
    let cancelled = false;
    setSchemaError(null);
    getRunner()
      .getSchema(currentExercise.dataset_id, DEFAULT_TIMEOUT_MS)
      .then((info) => {
        if (!cancelled) {
          setSchemaInfo(info);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setSchemaError(err instanceof Error ? err.message : "Failed to load schema.");
        }
      });
    return () => {
      cancelled = true;
    };
  }, [currentExercise.dataset_id, schemaRefreshTick]);

  const handleSqlChange = (nextSql: string) => {
    setSql(nextSql);
    onProgressChange(saveDraftSql(progress, currentExercise.id, nextSql));
  };

  const handleRun = async () => {
    if (panelState.kind === "running") return;
    setPanelState({ kind: "running", mode: "run" });
    const runResult = await getRunner().preview(currentExercise, sql, DEFAULT_TIMEOUT_MS);
    setPanelState({ kind: "run", runResult });
  };

  const handleSubmit = async () => {
    if (panelState.kind === "running") return;
    setPanelState({ kind: "running", mode: "submit" });
    const recordAtSubmit = getExerciseRecord(progress, currentExercise.id);
    const gradeResult = await getRunner().run(currentExercise, sql, DEFAULT_TIMEOUT_MS);
    onProgressChange(
      recordSubmissionAttempt(progress, currentExercise.id, gradeResult.passed, sql),
    );
    onSubmissionGraded?.({
      exerciseId: currentExercise.id,
      topicId: currentExercise.topic,
      timestamp: new Date().toISOString(),
      status: gradeResult.status,
      hintsRevealed: recordAtSubmit.hintsRevealed,
      usedSolutionHint: recordAtSubmit.usedSolutionHint,
    });
    setPanelState({ kind: "grade", gradeResult });
  };

  const handleResetData = () => {
    setPanelState({ kind: "empty" });
    setSchemaRefreshTick((t) => t + 1);
  };

  const handleRequestNextHint = () => {
    const idx = savedRecord.hintsRevealed;
    if (idx >= currentExercise.hints.length) return;
    const nextHint = currentExercise.hints[idx];
    if (nextHint.reveals_solution) {
      setConfirmSolutionHint(true);
      return;
    }
    onProgressChange(revealNextHint(progress, currentExercise.id, currentExercise.hints));
  };

  const handleConfirmSolutionHint = () => {
    setConfirmSolutionHint(false);
    onProgressChange(revealNextHint(progress, currentExercise.id, currentExercise.hints));
  };

  const solvedCount = exercises.filter(
    (ex) => getExerciseRecord(progress, ex.id).status !== "unsolved",
  ).length;
  const topicTitleMap = new Map(topics.map((t) => [t.id, `${t.order}. ${t.title}`]));
  const topicOrderIds = topics.length > 0
    ? topics.map((t) => t.id)
    : Array.from(new Set(exercises.map((e) => e.topic)));

  const currentTopicTitle = topicTitleMap.get(currentExercise.topic) ?? currentExercise.topic;
  const revealedHints = currentExercise.hints.slice(0, savedRecord.hintsRevealed);
  const hasMoreHints = savedRecord.hintsRevealed < currentExercise.hints.length;
  const nextHintIndex = savedRecord.hintsRevealed;
  const nextHintIsSolution = Boolean(
    hasMoreHints && currentExercise.hints[nextHintIndex]?.reveals_solution,
  );
  const isRunning = panelState.kind === "running";
  const isCorrectResult = panelState.kind === "grade" && panelState.gradeResult.passed;

  if (showPicker) {
    return (
      <div className="flex-1 overflow-y-auto px-4 py-6 sm:px-6">
        <div className="mx-auto flex w-full max-w-4xl flex-col gap-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-col gap-1">
              <h1 className="text-headline-lg text-ink">Practice Arena Exercises</h1>
              <p className="text-body-sm text-ink-muted">
                All 25 SQLite exercises grouped by curriculum topic. Solved progress stays local to your browser.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <Chip tone={solvedCount > 0 ? "success" : "neutral"}>
                {solvedCount} of {exercises.length} solved
              </Chip>
              <Button variant="secondary" size="sm" onClick={() => setShowPicker(false)}>
                <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                <span>Back to editor</span>
              </Button>
            </div>
          </div>

          <div className="flex flex-col gap-6">
            {topicOrderIds.map((tid) => {
              const items = exercises.filter((e) => e.topic === tid);
              if (items.length === 0) return null;
              return (
                <Card key={tid} className="p-4 sm:p-6 flex flex-col gap-3">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-headline-sm text-ink">
                      {topicTitleMap.get(tid) ?? tid}
                    </h2>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => onBackToLesson(tid)}
                    >
                      <span>View lesson</span>
                    </Button>
                  </div>
                  <div className="flex flex-col gap-2">
                    {items.map((ex) => {
                      const rec = getExerciseRecord(progress, ex.id);
                      const active = ex.id === currentExercise.id;
                      return (
                        <button
                          key={ex.id}
                          type="button"
                          onClick={() => {
                            onSelectExercise(ex.id);
                            setShowPicker(false);
                          }}
                          className={`flex min-h-10 w-full flex-col gap-2 sm:flex-row sm:items-center sm:justify-between rounded-md border p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                            active
                              ? "border-accent bg-accent-tint/20"
                              : "border-border bg-surface-card hover:bg-surface-high"
                          }`}
                        >
                          <div className="flex flex-col gap-1 min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-mono text-label-sm font-semibold text-accent">
                                {ex.id}
                              </span>
                              <Chip tone={difficultyTone(ex.difficulty)}>{ex.difficulty}</Chip>
                              <Chip tone="neutral">{ex.dataset_id}</Chip>
                            </div>
                            <span className="text-body-sm text-ink break-words">
                              <SqlText text={ex.prompt} />
                            </span>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            {rec.attempts > 0 && (
                              <span className="font-mono text-label-sm text-ink-subtle">
                                {rec.attempts} {rec.attempts === 1 ? "try" : "tries"}
                              </span>
                            )}
                            <Chip
                              tone={
                                rec.status === "solved"
                                  ? "success"
                                  : rec.status === "solved_with_help"
                                    ? "accent"
                                    : "neutral"
                              }
                            >
                              {rec.status === "solved" && (
                                <Check className="h-3 w-3" aria-hidden="true" />
                              )}
                              <span>{statusLabel(rec.status)}</span>
                            </Chip>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </Card>
              );
            })}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="practice-split flex-1 min-h-0 overflow-y-auto">
      {/* Left pane (~42% desktop): navigation, prompt, schema viewer, progressive hints */}
      <section
        aria-label="Exercise prompt and reference schema"
        className="practice-pane-left flex flex-col gap-4 bg-surface-low p-4 sm:p-6 min-w-0"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => onBackToLesson(currentExercise.topic)}
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            <span>Back to lesson</span>
          </Button>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => setShowPicker(true)}
          >
            <LayoutGrid className="h-4 w-4" aria-hidden="true" />
            <span>Exercises ({solvedCount}/{exercises.length})</span>
          </Button>
        </div>

        <Card className="p-4 flex flex-col gap-3 shrink-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <Chip tone="accent">{currentExercise.id}</Chip>
              <Chip tone="neutral">{currentTopicTitle}</Chip>
              <Chip tone={difficultyTone(currentExercise.difficulty)}>
                {currentExercise.difficulty}
              </Chip>
            </div>
            <Chip
              tone={
                savedRecord.status === "solved"
                  ? "success"
                  : savedRecord.status === "solved_with_help"
                    ? "accent"
                    : "neutral"
              }
            >
              {savedRecord.status === "solved" && (
                <Check className="h-3 w-3" aria-hidden="true" />
              )}
              <span>{statusLabel(savedRecord.status)}</span>
            </Chip>
          </div>

          <h1 className="text-headline-md text-ink break-words">
            <SqlText text={currentExercise.prompt} />
          </h1>

          <div className="flex flex-wrap items-center gap-2 text-label-sm font-mono text-ink-subtle">
            <span>Dataset: {currentExercise.dataset_id}</span>
            {currentExercise.ordered && <span>| Ordered output required</span>}
            {currentExercise.check_column_aliases && <span>| Exact column aliases required</span>}
            {currentExercise.allow_mutation && <span>| Data changes permitted</span>}
            {currentExercise.allowed_ddl?.length ? (
              <span>| DDL: {currentExercise.allowed_ddl.join(", ")}</span>
            ) : null}
          </div>
        </Card>

        {/* Collapsible Schema Viewer */}
        <Card padded={false} className="shrink-0">
          <button
            type="button"
            aria-expanded={schemaOpen}
            onClick={() => setSchemaOpen((v) => !v)}
            className="flex min-h-10 w-full items-center justify-between gap-2 px-4 py-3 text-left hover:bg-surface-high focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            <span className="flex items-center gap-2 text-headline-sm text-ink">
              <Database className="h-4 w-4 text-accent" aria-hidden="true" />
              <span>Schema: {currentExercise.dataset_id}</span>
            </span>
            {schemaOpen ? (
              <ChevronDown className="h-4 w-4 text-ink-muted" aria-hidden="true" />
            ) : (
              <ChevronRight className="h-4 w-4 text-ink-muted" aria-hidden="true" />
            )}
          </button>

          {schemaOpen && (
            <div className="border-t border-border p-4 flex flex-col gap-3 min-w-0">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-label-sm text-ink-subtle">
                  {schemaInfo ? `${schemaInfo.tables.length} tables` : "Loading schema..."}
                </span>
                <Button
                  variant={previewSampleRows ? "primary" : "secondary"}
                  size="sm"
                  aria-pressed={previewSampleRows}
                  onClick={() => setPreviewSampleRows((v) => !v)}
                >
                  <Eye className="h-4 w-4" aria-hidden="true" />
                  <span>{previewSampleRows ? "Hide 5-row preview" : "Preview 5 rows"}</span>
                </Button>
              </div>

              {schemaError && (
                <p className="text-body-sm text-error">{schemaError}</p>
              )}

              {schemaInfo &&
                schemaInfo.tables.map((tbl) => (
                  <div
                    key={tbl.name}
                    className="rounded-md border border-border bg-surface-card p-3 flex flex-col gap-2 min-w-0"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-label-md font-semibold text-ink">
                        {tbl.name}
                      </span>
                      <span className="font-mono text-label-sm text-ink-subtle">
                        {tbl.rowCount} rows
                      </span>
                    </div>

                    <div className="flex flex-wrap gap-1">
                      {tbl.columns.map((col) => (
                        <span
                          key={col.name}
                          className="inline-flex items-center gap-1 rounded-sm border border-border bg-surface px-2 py-1 font-mono text-label-sm text-ink"
                        >
                          <span>{col.name}</span>
                          <span className="text-ink-subtle">{col.type}</span>
                          {col.pk && <span className="text-accent font-semibold">PK</span>}
                        </span>
                      ))}
                    </div>

                    {tbl.indexes.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1 pt-1">
                        <span className="font-mono text-label-sm text-ink-subtle">Indexes:</span>
                        {tbl.indexes.map((idx) => (
                          <span
                            key={idx.name}
                            className="rounded-sm bg-surface-low px-2 py-1 font-mono text-label-sm text-ink-muted border border-border max-w-full break-words"
                          >
                            {idx.name} ({idx.columns.join(", ")})
                            {idx.unique ? " UNIQUE" : ""}
                          </span>
                        ))}
                      </div>
                    )}

                    {previewSampleRows && (
                      <ScrollableRegion
                        ariaLabel={`${tbl.name} preview, scrollable table`}
                        fadeSurface="card"
                        maxHeightClassName="max-h-64"
                        className="mt-1 rounded-sm border border-border bg-surface-card"
                      >
                        <table className="w-max min-w-full border-collapse text-left font-mono text-label-sm">
                          <caption className="sr-only">
                            First 5 rows of {tbl.name}
                          </caption>
                          <thead className="bg-surface-low border-b border-border">
                            <tr>
                              {tbl.columns.map((c) => (
                                <th
                                  key={c.name}
                                  scope="col"
                                  className="px-2 py-1 text-ink whitespace-nowrap border-r last:border-r-0 border-border"
                                >
                                  {c.name}
                                </th>
                              ))}
                            </tr>
                          </thead>
                          <tbody>
                            {tbl.sampleRows.map((row, rIdx) => (
                              <tr
                                key={rIdx}
                                className="border-b last:border-b-0 border-border"
                              >
                                {row.map((val, cIdx) => (
                                  <td
                                    key={cIdx}
                                    className={`px-2 py-1 whitespace-nowrap border-r last:border-r-0 border-border ${
                                      val === null ? "italic text-ink-subtle" : "text-ink"
                                    }`}
                                  >
                                    {formatCellValue(val)}
                                  </td>
                                ))}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </ScrollableRegion>
                    )}
                  </div>
                ))}
            </div>
          )}
        </Card>

        {/* Progressive Hints */}
        <Card className="p-4 flex flex-col gap-3 shrink-0">
          <div className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-2 text-headline-sm text-ink">
              <HelpCircle className="h-4 w-4 text-accent" aria-hidden="true" />
              <span>Hints</span>
            </span>
            <span className="font-mono text-label-sm text-ink-subtle">
              {revealedHints.length} of {currentExercise.hints.length} revealed
            </span>
          </div>

          {revealedHints.length > 0 && (
            <ol className="flex flex-col gap-2 list-none p-0 m-0">
              {revealedHints.map((hint, idx) => (
                <li
                  key={idx}
                  className="rounded-md border border-border bg-surface-card p-3 flex flex-col gap-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-label-sm uppercase text-ink-subtle">
                      Hint {idx + 1}
                    </span>
                    {hint.reveals_solution && <Chip tone="accent">Solution hint</Chip>}
                  </div>
                  {hint.reveals_solution ? (
                    <code className="font-mono text-code-md text-ink break-words">
                      {hint.text}
                    </code>
                  ) : (
                    <p className="text-body-sm text-ink break-words">
                      <SqlText text={hint.text} />
                    </p>
                  )}
                </li>
              ))}
            </ol>
          )}

          {confirmSolutionHint && (
            <div
              role="alertdialog"
              aria-labelledby="solution-hint-warning"
              className="rounded-md border border-accent bg-accent-tint/20 p-3 flex flex-col gap-3"
            >
              <div className="flex items-start gap-2">
                <AlertTriangle className="h-4 w-4 text-accent shrink-0 mt-0.5" aria-hidden="true" />
                <p id="solution-hint-warning" className="text-body-sm text-ink">
                  This hint reveals the full solution. Revealing it records this exercise as Solved with help rather than Solved.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => setConfirmSolutionHint(false)}
                >
                  <span>Cancel</span>
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  onClick={handleConfirmSolutionHint}
                >
                  <span>Confirm reveal</span>
                </Button>
              </div>
            </div>
          )}

          {hasMoreHints && !confirmSolutionHint && (
            <div>
              <Button
                variant="secondary"
                size="sm"
                onClick={handleRequestNextHint}
              >
                <HelpCircle className="h-4 w-4" aria-hidden="true" />
                <span>
                  {nextHintIsSolution ? "Reveal solution hint" : "Reveal next hint"}
                </span>
              </Button>
            </div>
          )}
        </Card>
      </section>

      {/* Right pane (~58% desktop): SQL editor above results */}
      <section
        aria-label="SQL editor and execution results"
        className="practice-pane-right flex flex-col gap-4 bg-bg p-4 sm:p-6 min-w-0"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h2 className="text-headline-sm text-ink">SQL Editor</h2>
            <span className="hidden sm:inline font-mono text-label-sm text-ink-subtle">
              Ctrl+Enter to run
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {!isCorrectResult && (
              <Button
                variant="ghost"
                size="sm"
                onClick={handleResetData}
                disabled={isRunning}
              >
                <RotateCcw className="h-4 w-4" aria-hidden="true" />
                <span>Reset data</span>
              </Button>
            )}
            <Button
              variant="secondary"
              size="md"
              onClick={handleRun}
              disabled={isRunning}
            >
              <Play className="h-4 w-4" aria-hidden="true" />
              <span>Run</span>
            </Button>
            <Button
              variant="primary"
              size="md"
              onClick={handleSubmit}
              disabled={isRunning}
            >
              <Send className="h-4 w-4" aria-hidden="true" />
              <span>Submit</span>
            </Button>
          </div>
        </div>

        <SqlCodeEditor
          value={sql}
          onChange={handleSqlChange}
          onRun={handleRun}
          disabled={isRunning}
        />

        <PracticeResultPanel
          exercise={currentExercise}
          state={panelState}
          onOpenSource={onOpenSource}
          sourceLoading={sourceLoading}
        />
      </section>
    </div>
  );
}
