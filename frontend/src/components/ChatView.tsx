import { useEffect, useId, useRef, useState } from "react";
import {
  AlertCircle,
  BookOpen,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Database,
  FileText,
  Paperclip,
  RotateCcw,
  X,
} from "lucide-react";
import type {
  AskAttachmentSummary,
  AskExample,
  ChatMessage,
  Citation,
  ConversationAttachment,
} from "../types/api";
import type { DatasetSchemaInfo, ResultPreview } from "../practice/types";
import type { ExtractedPdfAttachment } from "../pdfAttachment";
import { extractReadTablesForSql } from "../practice/runner";
import {
  AttachmentPreviewModal,
  type PreviewableAttachment,
} from "./AttachmentPreviewModal";
import { MarkdownWithCitations } from "./MarkdownWithCitations";
import { formatCellValue, ResultPreviewTable } from "./PracticeResultPanel";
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

export type CopyStatus = "idle" | "copied" | "error";

export async function copySqlToClipboard(
  sql: string,
  writeText?: (text: string) => Promise<void>,
): Promise<CopyStatus> {
  const writer =
    writeText ??
    (typeof navigator !== "undefined" && navigator.clipboard?.writeText
      ? (text: string) => navigator.clipboard.writeText(text)
      : null);
  if (!writer) {
    return "error";
  }
  try {
    await writer(sql);
    return "copied";
  } catch {
    return "error";
  }
}

export function AskExampleBlock({
  example,
  result,
  schema,
  defaultTablesExpanded = false,
  initialCopyStatus = "idle",
  onCopyWrite,
}: {
  example: AskExample;
  result: ResultPreview;
  schema?: DatasetSchemaInfo | null;
  defaultTablesExpanded?: boolean;
  initialCopyStatus?: CopyStatus;
  onCopyWrite?: (text: string) => Promise<void>;
}) {
  const [tablesExpanded, setTablesExpanded] = useState(defaultTablesExpanded);
  const [copyStatus, setCopyStatus] = useState<CopyStatus>(initialCopyStatus);
  const copyTimerRef = useRef<number | null>(null);
  const panelId = useId();
  const usedTables = schema ? extractReadTablesForSql(example.sql, schema) : [];

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const handleCopy = async () => {
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
    const status = await copySqlToClipboard(example.sql, onCopyWrite);
    setCopyStatus(status);
    if (status === "copied") {
      copyTimerRef.current = window.setTimeout(() => {
        setCopyStatus("idle");
        copyTimerRef.current = null;
      }, 1500);
    }
  };

  return (
    <div className="border-t border-border pt-3 flex flex-col gap-3 min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-label-md text-ink-muted">Example</span>
        <span className="font-mono text-label-sm text-ink-subtle">
          Dataset: {example.dataset_id}
        </span>
      </div>
      <div className="rounded-md border border-border bg-surface-low min-w-0">
        <div className="flex items-center justify-between gap-2 border-b border-border bg-surface px-3 py-2 rounded-t-md">
          <span className="font-mono text-label-sm uppercase text-ink-muted">
            sql
          </span>
          <button
            type="button"
            onClick={handleCopy}
            aria-label="Copy SQL query"
            className="inline-flex min-h-10 sm:min-h-0 items-center gap-1 rounded-sm px-2 py-1 font-mono text-label-sm text-ink-muted transition-colors hover:bg-surface-high hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            {copyStatus === "copied" ? (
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
        {copyStatus === "error" && (
          <div
            role="alert"
            className="border-b border-error bg-error-tint px-3 py-2 text-body-sm text-error-tint-text"
          >
            Unable to access clipboard. Select and copy the SQL manually.
          </div>
        )}
        <ScrollableRegion
          ariaLabel="SQL example query"
          fadeSurface="low"
          enableDragScroll={false}
        >
          <pre className="m-0 w-max min-w-full p-3 font-mono text-code-md text-ink whitespace-pre select-text">
            <code>{example.sql}</code>
          </pre>
        </ScrollableRegion>
      </div>
      {usedTables.length > 0 && (
        <div className="rounded-md border border-border bg-surface-low min-w-0">
          <button
            type="button"
            aria-expanded={tablesExpanded}
            aria-controls={panelId}
            onClick={() => setTablesExpanded((v) => !v)}
            className="flex min-h-10 w-full items-center justify-between gap-2 px-3 py-2 text-left text-label-md text-ink transition-colors hover:bg-surface-high rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            <span className="flex items-center gap-2 min-w-0">
              {tablesExpanded ? (
                <ChevronDown className="h-4 w-4 shrink-0 text-ink-muted" aria-hidden="true" />
              ) : (
                <ChevronRight className="h-4 w-4 shrink-0 text-ink-muted" aria-hidden="true" />
              )}
              <span>Tables used</span>
            </span>
            <span className="font-mono text-label-sm text-ink-subtle shrink-0">
              {usedTables.map((t) => t.name).join(", ")}
            </span>
          </button>
          {tablesExpanded && (
            <div id={panelId} className="border-t border-border p-3 flex flex-col gap-3 min-w-0">
              {usedTables.map((tbl) => (
                <div
                  key={tbl.name}
                  className="rounded-md border border-border bg-surface-card p-3 flex flex-col gap-2 min-w-0"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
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
                  {tbl.sampleRows.length > 0 && (
                    <ScrollableRegion
                      ariaLabel={`${tbl.name} sample rows, scrollable table`}
                      fadeSurface="card"
                      maxHeightClassName="max-h-64"
                      className="rounded-sm border border-border bg-surface-card"
                    >
                      <table className="w-max min-w-full border-collapse text-left font-mono text-label-sm">
                        <caption className="sr-only">
                          First 5 sample rows of {tbl.name}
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
                          {tbl.sampleRows.slice(0, 5).map((row, rIdx) => (
                            <tr key={rIdx} className="border-b last:border-b-0 border-border">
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
        </div>
      )}
      <ResultPreviewTable
        preview={{
          ...result,
          rows: result.rows.slice(0, 10),
        }}
        caption="Result"
      />
    </div>
  );
}

interface ChatViewProps {
  messages: ChatMessage[];
  draft: string;
  onDraftChange: (value: string) => void;
  loading: boolean;
  slowRequest?: boolean;
  onSubmit: (question: string) => void;
  onRetry: (question: string) => void;
  onOpenCitation: (citation: Citation, allCitations: Citation[], answerText: string) => void;
  activeCitation: Citation | null;
  isAuthenticated?: boolean;
  pendingAttachment?: ExtractedPdfAttachment | null;
  saveAttachment?: boolean;
  onSaveAttachmentChange?: (save: boolean) => void;
  onSelectPdfFile?: (file: File) => void;
  onClearPendingAttachment?: () => void;
  extractingPdf?: boolean;
  attachmentError?: string | null;
  onDismissAttachmentError?: () => void;
  activeAttachments?: ConversationAttachment[];
  removingAttachmentId?: string | null;
  onRemoveSavedAttachment?: (attachmentId: string) => void;
}

export function ChatView({
  messages,
  draft,
  onDraftChange,
  loading,
  slowRequest = false,
  onSubmit,
  onRetry,
  onOpenCitation,
  activeCitation,
  isAuthenticated = false,
  pendingAttachment = null,
  saveAttachment = true,
  onSaveAttachmentChange,
  onSelectPdfFile,
  onClearPendingAttachment,
  extractingPdf = false,
  attachmentError = null,
  onDismissAttachmentError,
  activeAttachments = [],
  removingAttachmentId = null,
  onRemoveSavedAttachment,
}: ChatViewProps) {
  const scrollEndRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [previewAttachment, setPreviewAttachment] = useState<PreviewableAttachment | null>(
    null,
  );

  useEffect(() => {
    scrollEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, loading]);

  const latestSavedAttachment =
    activeAttachments.length > 0
      ? activeAttachments[activeAttachments.length - 1]
      : null;

  const findPreviewForSummary = (
    summary: AskAttachmentSummary,
  ): PreviewableAttachment | null => {
    if (summary.id) {
      const match = activeAttachments.find((a) => a.id === summary.id);
      if (match) return match;
    }
    if (pendingAttachment && pendingAttachment.filename === summary.filename) {
      return pendingAttachment;
    }
    return null;
  };

  const formatPageCount = (count: number) => (count === 1 ? "1 page" : `${count} pages`);

  const composer = (
    <div className="flex flex-col gap-2">
      <input
        ref={fileInputRef}
        type="file"
        accept=".pdf,application/pdf"
        aria-label="Attach SQL PDF"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) {
            onSelectPdfFile?.(file);
          }
        }}
      />

      {attachmentError && (
        <div
          role="alert"
          className="flex items-start justify-between gap-2 rounded-md border border-error bg-error-tint px-3 py-2 text-body-sm text-error-tint-text"
        >
          <span>{attachmentError}</span>
          {onDismissAttachmentError && (
            <button
              type="button"
              onClick={onDismissAttachmentError}
              aria-label="Dismiss attachment error"
              className="shrink-0 rounded p-1 text-error-tint-text hover:bg-surface-card/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}
        </div>
      )}

      {pendingAttachment ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-surface-low px-3 py-2">
          <div className="flex min-w-0 items-center gap-2">
            <button
              type="button"
              onClick={() => setPreviewAttachment(pendingAttachment)}
              className="flex min-w-0 items-center gap-2 rounded text-left text-body-sm font-medium text-ink hover:text-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              title={`Preview ${pendingAttachment.filename}`}
            >
              <FileText className="h-4 w-4 shrink-0 text-accent" aria-hidden="true" />
              <span className="truncate">{pendingAttachment.filename}</span>
            </button>
            <span className="shrink-0 font-mono text-label-sm text-ink-subtle">
              {formatPageCount(pendingAttachment.page_count)}
            </span>
            {pendingAttachment.truncated && <Chip tone="accent">Trimmed</Chip>}
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {isAuthenticated ? (
              <label className="flex items-center gap-2 text-label-sm text-ink-muted cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={!saveAttachment}
                  onChange={(e) => onSaveAttachmentChange?.(!e.target.checked)}
                  className="h-4 w-4 rounded border-border accent-accent"
                />
                <span>This message only</span>
              </label>
            ) : (
              <span className="font-mono text-label-sm text-ink-subtle">Session only</span>
            )}
            {onClearPendingAttachment && (
              <button
                type="button"
                onClick={onClearPendingAttachment}
                aria-label="Remove attached PDF"
                title="Remove attached PDF"
                className="flex h-7 w-7 items-center justify-center rounded-md text-ink-muted transition-colors hover:bg-surface-high hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
      ) : (
        latestSavedAttachment && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-surface-low px-3 py-2">
            <div className="flex min-w-0 items-center gap-2">
              <button
                type="button"
                onClick={() => setPreviewAttachment(latestSavedAttachment)}
                className="flex min-w-0 items-center gap-2 rounded text-left text-body-sm font-medium text-ink hover:text-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                title={`Preview ${latestSavedAttachment.filename}`}
              >
                <FileText className="h-4 w-4 shrink-0 text-accent" aria-hidden="true" />
                <span className="truncate">{latestSavedAttachment.filename}</span>
              </button>
              <span className="shrink-0 font-mono text-label-sm text-ink-subtle">
                {formatPageCount(latestSavedAttachment.page_count)}
              </span>
              {latestSavedAttachment.truncated && <Chip tone="accent">Trimmed</Chip>}
              <span className="hidden sm:inline text-label-sm text-ink-subtle">
                Active for follow-ups
              </span>
            </div>

            {onRemoveSavedAttachment && (
              <button
                type="button"
                disabled={removingAttachmentId === latestSavedAttachment.id}
                onClick={() => onRemoveSavedAttachment(latestSavedAttachment.id)}
                className="rounded-md px-2 py-1 text-label-sm font-medium text-error-tint-text transition-colors hover:bg-error-tint disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                {removingAttachmentId === latestSavedAttachment.id ? "Removing..." : "Remove"}
              </button>
            )}
          </div>
        )
      )}

      <PromptBar
        inputId="tutor-prompt"
        inputAriaLabel="Ask a SQLite documentation question"
        placeholder={
          pendingAttachment || latestSavedAttachment
            ? "Ask about the attached SQL file..."
            : "Ask anything about SQLite syntax, functions, indexes, or transactions..."
        }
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
          <div className="flex flex-wrap items-center gap-3 text-ink-subtle min-w-0">
            {onSelectPdfFile && (
              <button
                type="button"
                disabled={loading || extractingPdf}
                onClick={() => fileInputRef.current?.click()}
                aria-label="Attach PDF"
                title="Attach PDF (max 5 MB, 15 pages)"
                className="inline-flex items-center gap-1 rounded-md border border-border bg-surface-low px-2 py-1 text-label-sm font-medium text-ink transition-colors hover:bg-surface-high disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                <Paperclip className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
                <span>{extractingPdf ? "Reading PDF..." : "Attach PDF"}</span>
              </button>
            )}
            <div className="flex items-center gap-2 min-w-0">
              <Database className="h-4 w-4 shrink-0 text-accent" aria-hidden="true" />
              <span className="font-mono text-label-sm truncate">
                Grounded in sqlite.org docs
              </span>
            </div>
          </div>
        }
      />
    </div>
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
        <AttachmentPreviewModal
          attachment={previewAttachment}
          onClose={() => setPreviewAttachment(null)}
        />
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
              const msgAtt = msg.attachment ?? null;
              const previewable = msgAtt ? findPreviewForSummary(msgAtt) : null;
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
                    {msgAtt && (
                      <div className="mb-2 flex flex-wrap items-center gap-2">
                        {previewable ? (
                          <button
                            type="button"
                            onClick={() => setPreviewAttachment(previewable)}
                            className="inline-flex max-w-full items-center gap-2 rounded-md border border-border bg-surface-low px-2 py-1 text-left text-label-sm font-medium text-ink transition-colors hover:border-accent hover:text-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                          >
                            <FileText className="h-3.5 w-3.5 shrink-0 text-accent" aria-hidden="true" />
                            <span className="truncate">{msgAtt.filename}</span>
                            <span className="shrink-0 font-mono text-ink-subtle">
                              {formatPageCount(msgAtt.page_count)}
                            </span>
                          </button>
                        ) : (
                          <span className="inline-flex max-w-full items-center gap-2 rounded-md border border-border bg-surface-low px-2 py-1 text-label-sm font-medium text-ink">
                            <FileText className="h-3.5 w-3.5 shrink-0 text-accent" aria-hidden="true" />
                            <span className="truncate">{msgAtt.filename}</span>
                            <span className="shrink-0 font-mono text-ink-subtle">
                              {formatPageCount(msgAtt.page_count)}
                            </span>
                          </span>
                        )}
                        {!msgAtt.saved && (
                          <span className="font-mono text-label-sm text-ink-subtle">
                            This message only
                          </span>
                        )}
                      </div>
                    )}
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
            const msgKind = msg.kind ?? "answer";

            return (
              <Card key={msg.id} className="flex flex-col gap-4 min-w-0">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <BookOpen className="h-4 w-4 text-accent" aria-hidden="true" />
                    <span className="text-headline-sm text-ink">QueryTutor</span>
                  </div>
                  {msgKind === "answer" && (
                    <Chip tone={msg.covered === false ? "neutral" : "success"}>
                      {msg.covered === false ? "Not covered" : "Cited SQLite Docs"}
                    </Chip>
                  )}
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
                    <AskExampleBlock
                      example={msg.example}
                      result={msg.exampleResult}
                      schema={msg.exampleSchema}
                    />
                  )}
              </Card>
            );
          })}

          {loading && (
            <div className="flex flex-col items-start gap-2 py-1">
              <LatticeLoader label="Thinking" showTimer={false} className="text-ink" />
              {slowRequest && (
                <p role="status" className="text-body-sm text-ink-muted">
                  Still working — the request is taking longer than usual.
                </p>
              )}
            </div>
          )}

          <div ref={scrollEndRef} />
        </div>
      </div>

      {/* Fixed bottom composer */}
      <div className="shrink-0 border-t border-border bg-bg px-4 py-4 sm:px-6">
        <div className="mx-auto w-full max-w-3xl">{composer}</div>
      </div>

      <AttachmentPreviewModal
        attachment={previewAttachment}
        onClose={() => setPreviewAttachment(null)}
      />
    </div>
  );
}
