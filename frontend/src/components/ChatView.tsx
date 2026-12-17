import { useEffect, useRef } from "react";
import {
  AlertCircle,
  BookOpen,
  Database,
  RotateCcw,
} from "lucide-react";
import type { ChatMessage, Citation } from "../types/api";
import { MarkdownWithCitations } from "./MarkdownWithCitations";
import { ResultPreviewTable } from "./PracticeResultPanel";
import PromptBar from "./PromptBar";
import LatticeLoader from "./LatticeLoader";
import { ScannerBackground } from "./ScannerBackground";
import { Button, Card, Chip, ScrollableRegion } from "./ui";

const QUICK_PROMPTS = [
  {
    title: "What are indexes?",
    subtitle: "CREATE INDEX & binary search",
  },
  {
    title: "What is a CTE?",
    subtitle: "WITH clauses & recursion",
  },
  {
    title: "How do I roll back a transaction?",
    subtitle: "ROLLBACK & savepoints",
  },
  {
    title: "How does UPSERT work?",
    subtitle: "ON CONFLICT syntax",
  },
];

interface ChatViewProps {
  messages: ChatMessage[];
  draft: string;
  onDraftChange: (value: string) => void;
  loading: boolean;
  onSubmit: (question: string) => void;
  onRetry: (question: string) => void;
  onOpenCitation: (citation: Citation, allCitations: Citation[], answerText: string) => void;
  activeCitation: Citation | null;
}

export function ChatView({
  messages,
  draft,
  onDraftChange,
  loading,
  onSubmit,
  onRetry,
  onOpenCitation,
  activeCitation,
}: ChatViewProps) {
  const scrollEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    scrollEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, loading]);

  const composer = (
    <PromptBar
      inputId="tutor-prompt"
      inputAriaLabel="Ask a SQLite documentation question"
      placeholder="Ask anything about SQLite syntax, functions, indexes, or transactions..."
      value={draft}
      onValueChange={onDraftChange}
      disabled={loading}
      busy={loading}
      sources={[]}
      commands={[]}
      models={[]}
      efforts={[]}
      width={768}
      radius={12}
      background="var(--color-surface-card)"
      color="var(--color-text)"
      menuBackground="var(--color-surface-low)"
      sparkColor="var(--color-accent)"
      onSend={(text) => {
        if (text.trim()) {
          onSubmit(text.trim());
        }
      }}
      footerHint={
        <div className="flex items-center gap-2 text-ink-subtle min-w-0">
          <Database className="h-4 w-4 shrink-0 text-accent" aria-hidden="true" />
          <span className="font-mono text-label-sm truncate">
            Grounded in sqlite.org docs
          </span>
        </div>
      }
    />
  );

  if (messages.length === 0 && !loading) {
    return (
      <div className="flex-1 overflow-y-auto px-4 py-6 sm:px-6 sm:py-12">
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 min-w-0">
          {/* Home Hero with full-bleed Scanner background and AA-contrast card */}
          <div className="relative overflow-hidden rounded-lg border border-border shadow-sm min-w-0">
            <ScannerBackground
              seed="querytutor-home-hero"
              width={768}
              height={260}
              variant="hero"
              scanDirection="diagonal"
              className="pointer-events-none absolute inset-0 h-full w-full"
            />
            <div className="relative z-10 m-3 sm:m-6 rounded-lg border border-border bg-surface-card/90 backdrop-blur-sm p-4 sm:p-6 shadow-sm">
              <h1 className="text-headline-md sm:text-headline-xl text-ink break-words">
                Learn SQL from the official SQLite docs
              </h1>
              <p className="mt-2 text-body-sm sm:text-body-md text-ink-muted">
                Ask questions about SQL syntax and behavior, and view the exact documentation source behind every answer.
              </p>
            </div>
          </div>

          {composer}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {QUICK_PROMPTS.map((item) => (
              <button
                key={item.title}
                type="button"
                onClick={() => onSubmit(item.title)}
                className="flex min-h-10 flex-col gap-1 rounded-lg border border-border bg-surface-low p-4 text-left transition-colors hover:bg-surface-high focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                <span className="text-label-md font-medium text-ink">
                  {item.title}
                </span>
                <span className="font-mono text-label-sm text-ink-subtle">
                  {item.subtitle}
                </span>
              </button>
            ))}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* Independent scrollable chat stream */}
      <div className="flex-1 overflow-y-auto px-4 py-6 sm:px-6">
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-6">
          {messages.map((msg, idx) => {
            if (msg.role === "user") {
              return (
                <div key={msg.id} className="flex justify-end">
                  <div className="min-w-0 max-w-full sm:max-w-xl rounded-lg border border-border bg-surface-card p-4 shadow-sm">
                    <div className="mb-1 flex flex-wrap items-center justify-between gap-2 sm:gap-4">
                      <span className="font-mono text-label-sm uppercase text-ink-subtle">
                        You
                      </span>
                      <span className="font-mono text-label-sm text-ink-subtle">
                        {msg.timestamp}
                      </span>
                    </div>
                    <p className="text-body-md text-ink break-words">{msg.content}</p>
                  </div>
                </div>
              );
            }

            if (msg.error) {
              const prevUser = [...messages.slice(0, idx)]
                .reverse()
                .find((m) => m.role === "user");
              return (
                <div
                  key={msg.id}
                  className="rounded-lg border border-error bg-error-tint p-4 text-error-tint-text"
                >
                  <div className="flex items-start gap-3">
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                    <div className="flex-1 flex flex-col gap-2">
                      <p className="text-body-sm font-medium">{msg.content}</p>
                      {prevUser && (
                        <div>
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => onRetry(prevUser.content)}
                          >
                            <RotateCcw className="h-4 w-4" aria-hidden="true" />
                            <span>Retry</span>
                          </Button>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              );
            }

            const citations = msg.citations ?? [];

            return (
              <Card key={msg.id} className="flex flex-col gap-4 min-w-0">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <BookOpen className="h-4 w-4 text-accent" aria-hidden="true" />
                    <span className="text-headline-sm text-ink">QueryTutor</span>
                  </div>
                  <Chip tone={msg.covered === false ? "neutral" : "success"}>
                    {msg.covered === false ? "Not covered" : "Cited SQLite Docs"}
                  </Chip>
                </div>

                <MarkdownWithCitations
                  content={msg.content}
                  citations={citations}
                  activeCitation={activeCitation}
                  onOpenCitation={onOpenCitation}
                />

                {citations.length > 0 && (
                  <div className="border-t border-border pt-3 flex flex-wrap items-center gap-2 min-w-0">
                    <span className="font-mono text-label-sm uppercase text-ink-subtle">
                      Sources
                    </span>
                    {citations.map((cit) => (
                      <button
                        key={cit.index}
                        type="button"
                        onClick={() => onOpenCitation(cit, citations, msg.content)}
                        className="inline-flex min-h-10 sm:min-h-0 max-w-full items-start gap-2 rounded-lg sm:rounded-full border border-border bg-surface-card px-3 py-2 sm:py-1 text-left text-body-sm text-ink-muted transition-colors hover:border-accent hover:text-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                      >
                        <span className="shrink-0 font-mono text-label-sm font-semibold text-accent">
                          [{cit.index}]
                        </span>
                        <span className="min-w-0 break-words">{cit.label}</span>
                      </button>
                    ))}
                  </div>
                )}

                {msg.covered !== false &&
                  msg.example &&
                  msg.exampleResult &&
                  msg.exampleResult.rows.length > 0 && (
                    <div className="border-t border-border pt-3 flex flex-col gap-3 min-w-0">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-label-md text-ink-muted">
                          Example on the practice dataset, not from the documentation
                        </span>
                        <span className="font-mono text-label-sm text-ink-subtle">
                          Dataset: {msg.example.dataset_id}
                        </span>
                      </div>
                      <div className="rounded-md border border-border bg-surface-low min-w-0">
                        <ScrollableRegion ariaLabel="SQL example query" fadeSurface="low">
                          <pre className="p-3 font-mono text-code-md text-ink whitespace-pre">
                            <code>{msg.example.sql}</code>
                          </pre>
                        </ScrollableRegion>
                      </div>
                      <ResultPreviewTable
                        preview={{
                          ...msg.exampleResult,
                          rows: msg.exampleResult.rows.slice(0, 10),
                        }}
                        caption={`Example result on the ${msg.example.dataset_id} dataset`}
                      />
                    </div>
                  )}
              </Card>
            );
          })}

          {loading && (
            <div className="flex justify-start py-1">
              <LatticeLoader label="Thinking" showTimer={false} className="text-ink" />
            </div>
          )}

          <div ref={scrollEndRef} />
        </div>
      </div>

      {/* Fixed bottom composer */}
      <div className="shrink-0 border-t border-border bg-bg px-4 py-4 sm:px-6">
        <div className="mx-auto w-full max-w-3xl">{composer}</div>
      </div>
    </div>
  );
}
