import { useEffect, useId } from "react";
import { FileText, X } from "lucide-react";
import type { AskAttachmentPage } from "../types/api";
import { Chip } from "./ui";

export interface PreviewableAttachment {
  filename: string;
  page_count: number;
  char_count?: number;
  truncated: boolean;
  pages: AskAttachmentPage[];
}

interface AttachmentPreviewModalProps {
  attachment: PreviewableAttachment | null;
  onClose: () => void;
}

export function AttachmentPreviewModal({
  attachment,
  onClose,
}: AttachmentPreviewModalProps) {
  const titleId = useId();

  useEffect(() => {
    if (!attachment) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [attachment, onClose]);

  if (!attachment) return null;

  const pageLabel = attachment.page_count === 1 ? "1 page" : `${attachment.page_count} pages`;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-full w-full max-w-2xl flex-col overflow-hidden rounded-lg border border-border bg-surface-card shadow-md"
      >
        <div className="flex items-start justify-between gap-3 border-b border-border p-4">
          <div className="flex min-w-0 flex-1 items-start gap-3">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-accent-tint text-accent-tint-text">
              <FileText className="h-4 w-4" aria-hidden="true" />
            </span>
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <h2 id={titleId} className="text-headline-sm text-ink truncate" title={attachment.filename}>
                {attachment.filename}
              </h2>
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-label-sm text-ink-subtle">
                  {pageLabel}
                </span>
                {typeof attachment.char_count === "number" && (
                  <span className="font-mono text-label-sm text-ink-subtle">
                    {attachment.char_count} chars
                  </span>
                )}
                {attachment.truncated && <Chip tone="accent">Trimmed</Chip>}
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close preview"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-ink-muted transition-colors hover:bg-surface-high hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {attachment.truncated && (
          <div className="border-b border-border bg-accent-tint px-4 py-2 text-body-sm text-accent-tint-text">
            Only the first {attachment.page_count} pages (up to 12,000 characters) were extracted from this PDF.
          </div>
        )}

        <div className="flex flex-1 flex-col gap-4 overflow-y-auto p-4">
          {attachment.pages.map((p) => (
            <div key={p.page} className="flex flex-col gap-2">
              <span className="font-mono text-label-sm uppercase text-ink-subtle">
                Page {p.page}
              </span>
              <pre className="whitespace-pre-wrap break-words rounded-md border border-border bg-surface-low p-3 font-mono text-code-md text-ink">
                {p.text}
              </pre>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
