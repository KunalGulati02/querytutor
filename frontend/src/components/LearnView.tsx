import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Check,
  CheckCircle2,
  Code2,
  RefreshCw,
  RotateCcw,
} from "lucide-react";
import type {
  Citation,
  CurriculumTopic,
  LessonResponse,
  LessonVariant,
} from "../types/api";
import { MarkdownWithCitations } from "./MarkdownWithCitations";
import { TopoMap } from "./TopoMap";
import { Button, Card, Chip } from "./ui";

export function toggleTopicCompleted(
  completedIds: string[],
  topicId: string
): string[] {
  if (completedIds.includes(topicId)) {
    return completedIds;
  }
  return [...completedIds, topicId];
}

export function getNextTopic(
  topics: CurriculumTopic[],
  currentTopicId: string
): CurriculumTopic | null {
  const idx = topics.findIndex((t) => t.id === currentTopicId);
  if (idx === -1 || idx + 1 >= topics.length) return null;
  return topics[idx + 1];
}

interface LearnViewProps {
  topics: CurriculumTopic[];
  curriculumLoading: boolean;
  curriculumError: string | null;
  onRetryCurriculum: () => void;
  selectedTopicId: string | null;
  onSelectTopic: (topicId: string | null) => void;
  completedTopicIds: string[];
  onCompleteTopic: (topicId: string) => void;
  lessonVariant: LessonVariant;
  lessonData: LessonResponse | null;
  lessonLoading: boolean;
  lessonError: string | null;
  onRetryLesson: () => void;
  onToggleVariant: () => void;
  onPracticeTopic?: (topicId: string) => void;
  onOpenCitation: (
    citation: Citation,
    allCitations: Citation[],
    answerText: string
  ) => void;
  activeCitation: Citation | null;
}

export function LearnView({
  topics,
  curriculumLoading,
  curriculumError,
  onRetryCurriculum,
  selectedTopicId,
  onSelectTopic,
  completedTopicIds,
  onCompleteTopic,
  lessonVariant,
  lessonData,
  lessonLoading,
  lessonError,
  onRetryLesson,
  onToggleVariant,
  onPracticeTopic,
  onOpenCitation,
  activeCitation,
}: LearnViewProps) {
  const completedSet = new Set(completedTopicIds);
  const selectedTopic =
    topics.find((t) => t.id === selectedTopicId) ?? null;

  if (selectedTopic) {
    const isCompleted = completedSet.has(selectedTopic.id);
    const nextTopic = getNextTopic(topics, selectedTopic.id);
    const titleById = new Map(topics.map((t) => [t.id, t.title]));
    const citations = lessonData?.citations ?? [];

    return (
      <div className="flex-1 overflow-y-auto px-4 py-6 sm:px-6">
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-6">
          <div className="flex items-center justify-between gap-2">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => onSelectTopic(null)}
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              <span>All topics</span>
            </Button>

            <div className="flex items-center gap-2 shrink-0">
              <Chip tone="neutral">
                {selectedTopic.order}/{topics.length}
              </Chip>
              {isCompleted ? (
                <Chip tone="success">
                  <Check className="h-3 w-3" aria-hidden="true" />
                  <span>Completed</span>
                </Chip>
              ) : (
                <Chip tone="accent">
                  {lessonVariant === "alternative"
                    ? "Simpler view"
                    : "In progress"}
                </Chip>
              )}
            </div>
          </div>

          <Card padded={false} className="overflow-hidden flex flex-col">
            <div className="h-24 w-full border-b border-border">
              <TopoMap
                seed={selectedTopic.id}
                width={768}
                height={96}
                density={10}
                showMarker={isCompleted}
                markerPosition={{ x: 0.85, y: 0.45 }}
                variant="card"
                className="h-full w-full"
              />
            </div>

            <div className="flex flex-col gap-4 p-4 sm:p-6">
              <div className="flex flex-col gap-2">
                <h1 className="text-headline-lg text-ink break-words">
                  {selectedTopic.order}. {selectedTopic.title}
                </h1>
                <p className="text-body-sm text-ink-muted break-words">
                  {selectedTopic.summary}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-label-sm uppercase text-ink-subtle">
                  Prerequisites
                </span>
                {selectedTopic.prerequisites.length === 0 ? (
                  <Chip tone="neutral">None</Chip>
                ) : (
                  selectedTopic.prerequisites.map((pid) => (
                    <Chip
                      key={pid}
                      tone={completedSet.has(pid) ? "success" : "neutral"}
                    >
                      {completedSet.has(pid) && (
                        <Check className="h-3 w-3" aria-hidden="true" />
                      )}
                      <span>{titleById.get(pid) ?? pid}</span>
                    </Chip>
                  ))
                )}
              </div>
            </div>
          </Card>

          {lessonLoading && (
            <div className="overflow-hidden rounded-lg border border-border bg-surface-card shadow-sm">
              <div className="h-36 w-full">
                <TopoMap
                  seed={`${selectedTopic.id}-${lessonVariant}`}
                  width={768}
                  height={144}
                  density={10}
                  animated
                  showMarker
                  variant="loading"
                  className="h-full w-full"
                />
              </div>
              <div className="border-t border-border bg-surface-card px-4 py-3 flex items-center gap-2">
                <span className="h-2 w-2 rounded-full bg-accent animate-pulse" />
                <span className="text-body-sm font-medium text-ink">
                  {lessonVariant === "alternative"
                    ? `Rewording ${selectedTopic.title} lesson from SQLite docs...`
                    : `Preparing ${selectedTopic.title} lesson from SQLite docs...`}
                </span>
              </div>
            </div>
          )}

          {!lessonLoading && lessonError && (
            <div
              role="alert"
              className="rounded-lg border border-error bg-error-tint p-4 text-error-tint-text"
            >
              <div className="flex items-start gap-3">
                <AlertCircle
                  className="mt-0.5 h-4 w-4 shrink-0"
                  aria-hidden="true"
                />
                <div className="flex flex-1 flex-col gap-3 min-w-0">
                  <p className="text-body-sm font-medium break-words">
                    {lessonError}
                  </p>
                  <div>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={onRetryLesson}
                    >
                      <RotateCcw className="h-4 w-4" aria-hidden="true" />
                      <span>Retry</span>
                    </Button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {!lessonLoading && !lessonError && lessonData && (
            <Card className="p-4 sm:p-6 flex flex-col gap-4">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <BookOpen
                    className="h-4 w-4 shrink-0 text-accent"
                    aria-hidden="true"
                  />
                  <span className="text-headline-sm text-ink">
                    {lessonVariant === "alternative" ? (
                      <>
                        <span className="sm:hidden">Simpler View</span>
                        <span className="hidden sm:inline">Simpler Explanation</span>
                      </>
                    ) : (
                      <>
                        <span className="sm:hidden">Lesson</span>
                        <span className="hidden sm:inline">Step-by-Step Lesson</span>
                      </>
                    )}
                  </span>
                </div>
                <Chip tone="success" className="shrink-0">
                  {citations.length}{" "}
                  {citations.length === 1 ? "source" : "sources"}
                </Chip>
              </div>

              <MarkdownWithCitations
                content={lessonData.content}
                citations={citations}
                activeCitation={activeCitation}
                onOpenCitation={onOpenCitation}
              />

              {citations.length > 0 && (
                <div className="border-t border-border pt-3 flex flex-wrap items-center gap-2">
                  <span className="font-mono text-label-sm uppercase text-ink-subtle">
                    Sources
                  </span>
                  {citations.map((cit) => (
                    <button
                      key={`${cit.index}-${cit.label}`}
                      type="button"
                      onClick={() =>
                        onOpenCitation(cit, citations, lessonData.content)
                      }
                      className="inline-flex min-h-10 sm:min-h-0 max-w-full items-center gap-1 rounded-full border border-border bg-surface px-3 py-2 sm:py-1 text-left font-mono text-label-sm text-ink-muted hover:bg-surface-high hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                    >
                      <span className="shrink-0 font-semibold text-accent">
                        [{cit.index}]
                      </span>
                      <span className="break-words">{cit.label}</span>
                    </button>
                  ))}
                </div>
              )}

              <div className="border-t border-border pt-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <Button
                  variant="secondary"
                  size="md"
                  onClick={onToggleVariant}
                  className="w-full sm:w-auto"
                >
                  <RefreshCw className="h-4 w-4" aria-hidden="true" />
                  <span>
                    {lessonVariant === "alternative"
                      ? "Standard lesson"
                      : "Explain differently"}
                  </span>
                </Button>

                <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                  <Button
                    variant={isCompleted ? "secondary" : "primary"}
                    size="md"
                    onClick={() => onCompleteTopic(selectedTopic.id)}
                    disabled={isCompleted}
                    className="w-full sm:w-auto"
                  >
                    <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                    <span>
                      {isCompleted ? "Completed" : "Mark completed"}
                    </span>
                  </Button>

                  {onPracticeTopic && (
                    <Button
                      variant="secondary"
                      size="md"
                      onClick={() => onPracticeTopic(selectedTopic.id)}
                      className="w-full sm:w-auto"
                    >
                      <Code2 className="h-4 w-4" aria-hidden="true" />
                      <span>Practice this topic</span>
                    </Button>
                  )}

                  {nextTopic && (
                    <Button
                      variant={isCompleted ? "primary" : "secondary"}
                      size="md"
                      onClick={() => onSelectTopic(nextTopic.id)}
                      className="w-full sm:w-auto"
                    >
                      <span>Next topic</span>
                      <ArrowRight className="h-4 w-4" aria-hidden="true" />
                    </Button>
                  )}
                </div>
              </div>
            </Card>
          )}
        </div>
      </div>
    );
  }

  const titleById = new Map(topics.map((t) => [t.id, t.title]));

  return (
    <div className="flex-1 overflow-y-auto px-4 py-6 sm:px-6">
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-6">
        <div className="overflow-hidden rounded-lg border border-border bg-surface-card shadow-sm">
          <div className="flex flex-col gap-4 p-4 sm:p-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-col gap-1">
                <h1 className="text-headline-lg text-ink">
                  SQLite Curriculum
                </h1>
                <p className="text-body-sm text-ink-muted">
                  Step-by-step lessons grounded in official SQLite documentation
                  sections.
                </p>
              </div>
              <Chip tone={completedTopicIds.length > 0 ? "success" : "neutral"}>
                {completedTopicIds.length} of {topics.length || 10} completed
              </Chip>
            </div>

            {topics.length > 0 && (
              <div
                className="grid grid-cols-10 gap-1"
                aria-label={`${completedTopicIds.length} of ${topics.length} topics completed`}
              >
                {topics.map((t) => (
                  <div
                    key={t.id}
                    className={`h-2 rounded-full transition-colors ${
                      completedSet.has(t.id)
                        ? "bg-success"
                        : "bg-surface-highest"
                    }`}
                  />
                ))}
              </div>
            )}
          </div>
        </div>

        {curriculumLoading && (
          <Card className="p-6 flex items-center gap-3">
            <span className="h-2 w-2 rounded-full bg-accent animate-pulse" />
            <span className="text-body-sm text-ink-muted">
              Loading SQLite curriculum...
            </span>
          </Card>
        )}

        {!curriculumLoading && curriculumError && (
          <div
            role="alert"
            className="rounded-lg border border-error bg-error-tint p-4 text-error-tint-text"
          >
            <div className="flex items-start gap-3">
              <AlertCircle
                className="mt-0.5 h-4 w-4 shrink-0"
                aria-hidden="true"
              />
              <div className="flex flex-1 flex-col gap-3">
                <p className="text-body-sm font-medium">{curriculumError}</p>
                <div>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={onRetryCurriculum}
                  >
                    <RotateCcw className="h-4 w-4" aria-hidden="true" />
                    <span>Retry</span>
                  </Button>
                </div>
              </div>
            </div>
          </div>
        )}

        {!curriculumLoading && !curriculumError && (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {topics.map((topic) => {
              const isDone = completedSet.has(topic.id);
              const prereqsDone = topic.prerequisites.every((pid) =>
                completedSet.has(pid)
              );

              return (
                <button
                  key={topic.id}
                  type="button"
                  onClick={() => onSelectTopic(topic.id)}
                  className="group flex flex-col overflow-hidden rounded-lg border border-border bg-surface-card text-left shadow-sm transition-colors hover:border-accent hover:bg-surface-low focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                >
                  <div className="h-24 w-full border-b border-border">
                    <TopoMap
                      seed={topic.id}
                      width={420}
                      height={96}
                      density={8}
                      showMarker={isDone}
                      markerPosition={{ x: 0.82, y: 0.42 }}
                      variant="thumbnail"
                      className="h-full w-full"
                    />
                  </div>

                  <div className="flex flex-1 flex-col justify-between gap-3 p-4">
                    <div className="flex flex-col gap-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-mono text-label-sm text-ink-subtle">
                          Topic {topic.order}
                        </span>
                        {isDone ? (
                          <Chip tone="success">
                            <Check className="h-3 w-3" aria-hidden="true" />
                            <span>Completed</span>
                          </Chip>
                        ) : (
                          <Chip tone="neutral">Not completed</Chip>
                        )}
                      </div>

                      <h2 className="text-headline-sm text-ink group-hover:text-accent transition-colors">
                        {topic.title}
                      </h2>

                      <p className="text-body-sm text-ink-muted break-words">
                        {topic.summary}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
                      <span className="font-mono text-label-sm text-ink-subtle truncate">
                        {topic.prerequisites.length === 0
                          ? "No prerequisites"
                          : `Prereq: ${topic.prerequisites
                              .map((pid) => titleById.get(pid) ?? pid)
                              .join(", ")}`}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 font-mono text-label-sm shrink-0 ${
                          prereqsDone || topic.prerequisites.length === 0
                            ? "text-accent"
                            : "text-ink-muted"
                        }`}
                      >
                        <span>{isDone ? "Review" : "Start"}</span>
                        <ArrowRight className="h-3 w-3" aria-hidden="true" />
                      </span>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
