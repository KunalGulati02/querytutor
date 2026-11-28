import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import {
  AlertCircle,
  ArrowUp,
  BookOpen,
  Check,
  Copy,
  Database,
  RotateCcw,
} from "lucide-react";
import type { ChatMessage, Citation } from "../types/api";
import { TopoMap } from "./TopoMap";
import { Button, Card, Chip, CitationChip, Textarea } from "./ui";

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

function renderInlineWithCitations(
  text: string,
  citations: Citation[] | undefined,
  activeCitation: Citation | null,
  onOpenCitation: (citation: Citation, allCitations: Citation[], answerText: string) => void,
  answerText: string
): ReactNode[] {
  // Split around inline code (`...`) and citation markers ([1]).
  const tokens = text.split(/(`[^`\n]+`|\[\d+\])/g);
  return tokens.map((token, idx) => {
    if (token.startsWith("`") && token.endsWith("`") && token.length >= 2) {
      return (
        <code
          key={idx}
          className="rounded-sm border border-border bg-surface px-1 py-0.5 font-mono text-code-md text-accent"
        >
          {token.slice(1, -1)}
        </code>
      );
    }
    const citMatch = token.match(/^\[(\d+)\]$/);
    if (citMatch && citations && citations.length > 0) {
      const citNum = Number(citMatch[1]);
      const found = citations.find((c) => c.index === citNum);
      if (found) {
        return (
          <CitationChip
            key={idx}
            index={found.index}
            label={found.label}
            active={
              activeCitation?.index === found.index &&
              activeCitation?.label === found.label
            }
            onClick={() => onOpenCitation(found, citations, answerText)}
            className="mx-1 align-baseline"
          />
        );
      }
    }
    // Support simple **bold** inline segments.
    const boldParts = token.split(/(\*\*[^*]+\*\*)/g);
    return (
      <span key={idx}>
        {boldParts.map((part, bIdx) =>
          part.startsWith("**") && part.endsWith("**") ? (
            <strong key={bIdx} className="font-semibold text-ink">
              {part.slice(2, -2)}
            </strong>
          ) : (
            part
          )
        )}
      </span>
    );
  });
}

function CodeBlock({ code, lang }: { code: string; lang: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // Ignore clipboard failures in restricted environments.
    }
  };

  return (
    <div className="my-3 overflow-hidden rounded-lg border border-border bg-surface-card">
      <div className="flex items-center justify-between border-b border-border bg-surface px-3 py-2">
        <span className="font-mono text-label-sm uppercase text-ink-muted">
          {lang || "sql"}
        </span>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1 rounded-sm px-2 py-1 font-mono text-label-sm text-ink-muted hover:bg-surface-high hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          {copied ? (
            <>
              <Check className="h-3 w-3 text-success" aria-hidden="true" />
              <span>Copied</span>
            </>
          ) : (
            <>
              <Copy className="h-3 w-3" aria-hidden="true" />
              <span>Copy</span>
            </>
          )}
        </button>
      </div>
      <pre className="overflow-x-auto p-4 font-mono text-code-md text-ink">
        <code>{code}</code>
      </pre>
    </div>
  );
}

function AssistantMarkdown({
  content,
  citations,
  activeCitation,
  onOpenCitation,
}: {
  content: string;
  citations?: Citation[];
  activeCitation: Citation | null;
  onOpenCitation: (citation: Citation, allCitations: Citation[], answerText: string) => void;
}) {
  const blocks = content.split(/(```[\s\S]*?```)/g);

  return (
    <div className="flex flex-col gap-3 text-body-md text-ink leading-relaxed">
      {blocks.map((block, bIdx) => {
        if (block.startsWith("```") && block.endsWith("```")) {
          const inner = block.slice(3, -3);
          const firstNewline = inner.indexOf("\n");
          const lang = firstNewline === -1 ? "sql" : inner.slice(0, firstNewline).trim();
          const code = firstNewline === -1 ? inner : inner.slice(firstNewline + 1).trim();
          return <CodeBlock key={bIdx} code={code} lang={lang} />;
        }

        const lines = block
          .split(/\n{2,}/)
          .map((l) => l.trim())
          .filter(Boolean);

        return lines.map((para, pIdx) => {
          const listLines = para.split("\n").map((l) => l.trim());
          const isList = listLines.every((l) => l.startsWith("- ") || l.startsWith("* "));
          if (isList) {
            return (
              <ul key={`${bIdx}-${pIdx}`} className="list-disc pl-6 flex flex-col gap-1">
                {listLines.map((item, lIdx) => (
                  <li key={lIdx}>
                    {renderInlineWithCitations(
                      item.slice(2),
                      citations,
                      activeCitation,
                      onOpenCitation,
                      content
                    )}
                  </li>
                ))}
              </ul>
            );
          }

          if (para.startsWith("### ")) {
            return (
              <h4 key={`${bIdx}-${pIdx}`} className="text-headline-sm text-ink mt-1">
                {para.slice(4)}
              </h4>
            );
          }

          return (
            <p key={`${bIdx}-${pIdx}`} className="break-words">
              {renderInlineWithCitations(para, citations, activeCitation, onOpenCitation, content)}
            </p>
          );
        });
      })}
    </div>
  );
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

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      if (!loading && draft.trim()) {
        onSubmit(draft.trim());
      }
    }
  };

  const composer = (
    <div className="rounded-lg border border-border bg-surface-card p-4 shadow-sm focus-within:border-accent">
      <Textarea
        id="tutor-prompt"
        rows={messages.length === 0 ? 3 : 2}
        value={draft}
        onChange={(e) => onDraftChange(e.target.value)}
        onKeyDown={handleKeyDown}
        disabled={loading}
        placeholder="Ask anything about SQLite syntax, functions, indexes, or transactions..."
        aria-label="Ask a SQLite documentation question"
      />
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
        <div className="flex items-center gap-2 text-ink-subtle min-w-0">
          <Database className="h-4 w-4 shrink-0 text-accent" aria-hidden="true" />
          <span className="font-mono text-label-sm truncate">
            Grounded in sqlite.org docs
          </span>
        </div>
        <div className="flex items-center gap-3 ml-auto">
          <span className="hidden sm:inline font-mono text-label-sm text-ink-subtle">
            Enter to send
          </span>
          <Button
            variant="primary"
            size="sm"
            disabled={loading || !draft.trim()}
            onClick={() => onSubmit(draft.trim())}
          >
            <span>Ask Tutor</span>
            <ArrowUp className="h-4 w-4" aria-hidden="true" />
          </Button>
        </div>
      </div>
    </div>
  );

  if (messages.length === 0 && !loading) {
    return (
      <div className="flex-1 overflow-y-auto px-4 py-6 sm:px-6 sm:py-12">
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 min-w-0">
          {/* Home Hero with Topographic Map motif and opaque AA-contrast text card */}
          <div className="relative overflow-hidden rounded-lg border border-border shadow-sm min-w-0">
            <TopoMap
              seed="querytutor-home-hero"
              width={768}
              height={240}
              density={14}
              scale={1}
              showMarker
              markerPosition={{ x: 0.86, y: 0.28 }}
              variant="hero"
              className="h-32 w-full sm:h-48"
            />
            <div className="relative z-10 -mt-8 mx-3 mb-3 sm:-mt-12 sm:mx-6 sm:mb-6 rounded-lg border border-border bg-surface-card p-4 sm:p-6 shadow-sm">
              <div className="mb-2 flex flex-wrap items-center gap-2">
                <Chip tone="accent">SQLite Reference</Chip>
                <span className="font-mono text-label-sm text-ink-subtle">
                  Cited Documentation Q&A
                </span>
              </div>
              <h1 className="text-headline-md sm:text-headline-xl text-ink break-words">
                Learn SQL from the official SQLite docs
              </h1>
              <p className="mt-2 text-body-sm sm:text-body-md text-ink-muted">
                Ask conceptual questions, inspect syntax details, and click citation chips to read the exact source section.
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
                  <div className="max-w-xl rounded-lg border border-border bg-surface-card p-4 shadow-sm">
                    <div className="mb-1 flex items-center justify-between gap-4">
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
              <Card key={msg.id} className="flex flex-col gap-4">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <BookOpen className="h-4 w-4 text-accent" aria-hidden="true" />
                    <span className="text-headline-sm text-ink">QueryTutor</span>
                  </div>
                  <Chip tone={msg.covered === false ? "neutral" : "success"}>
                    {msg.covered === false ? "Not covered" : "Cited SQLite Docs"}
                  </Chip>
                </div>

                <AssistantMarkdown
                  content={msg.content}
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
                        key={cit.index}
                        type="button"
                        onClick={() => onOpenCitation(cit, citations, msg.content)}
                        className="inline-flex min-h-10 sm:min-h-0 items-center gap-2 rounded-full border border-border bg-surface-card px-3 py-1 text-body-sm text-ink-muted transition-colors hover:border-accent hover:text-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                      >
                        <span className="font-mono text-label-sm font-semibold text-accent">
                          [{cit.index}]
                        </span>
                        <span className="truncate max-w-xs">{cit.label}</span>
                      </button>
                    ))}
                  </div>
                )}
              </Card>
            );
          })}

          {loading && (
            <div className="overflow-hidden rounded-lg border border-border bg-surface-card shadow-sm">
              <div className="relative h-24 w-full">
                <TopoMap
                  seed="querytutor-thinking"
                  width={720}
                  height={96}
                  density={10}
                  animated
                  variant="loading"
                  className="h-full w-full"
                />
                <div className="absolute inset-0 flex items-center justify-center p-4">
                  <div className="rounded-md border border-border bg-surface-card px-4 py-2 shadow-sm">
                    <span className="font-mono text-label-sm text-ink">
                      Searching SQLite documentation...
                    </span>
                  </div>
                </div>
              </div>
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
