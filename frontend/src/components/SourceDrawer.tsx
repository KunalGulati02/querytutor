import { BookOpen, ExternalLink, X } from "lucide-react";
import type { Citation } from "../types/api";
import { Chip } from "./ui";

interface SourceDrawerProps {
  citation: Citation | null;
  allCitations: Citation[];
  /** The answer text the LLM produced, used to find relevant sentences. */
  answerText: string;
  onSelectCitation: (citation: Citation) => void;
  onClose: () => void;
}

export function safeExternalUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Split text into an array of sentence-like spans.
 * Splits on ". ", "? ", "! " and newlines while preserving the delimiter.
 */
function splitSentences(text: string): string[] {
  // Split on sentence-ending punctuation followed by whitespace, or on newlines.
  const parts: string[] = [];
  let remaining = text;
  while (remaining.length > 0) {
    // Match end of sentence (. ? !) followed by space/newline, or a bare newline
    const idx = remaining.search(/(?<=[.?!])\s+|\n/);
    if (idx === -1) {
      parts.push(remaining);
      break;
    }
    // Find the end of the delimiter run
    const afterDelim = remaining.slice(idx).search(/\S/);
    const splitAt = afterDelim === -1 ? remaining.length : idx + afterDelim;
    parts.push(remaining.slice(0, splitAt));
    remaining = remaining.slice(splitAt);
  }
  return parts.filter((s) => s.trim().length > 0);
}

/**
 * Extract 3-6 word n-grams from a string for fuzzy matching.
 * Returns a Set of lowercase n-grams.
 */
function extractNgrams(text: string, n: number): Set<string> {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  const ngrams = new Set<string>();
  for (let i = 0; i <= words.length - n; i++) {
    ngrams.add(words.slice(i, i + n).join(" "));
  }
  return ngrams;
}

/**
 * Decide which sentences in the chunk are "highlighted" — i.e. likely support
 * the answer. Strategy: build n-grams from the answer, then score each
 * sentence by how many of its n-grams appear in the answer. Highlight
 * sentences that score above a threshold relative to the best sentence.
 *
 * This is entirely statistical; nothing is hardcoded.
 */
function findHighlightedSentences(
  sentences: string[],
  answerText: string
): boolean[] {
  if (!answerText.trim()) return sentences.map(() => false);

  // Build n-gram sets from the answer at multiple lengths for coverage
  const answerNgrams3 = extractNgrams(answerText, 3);
  const answerNgrams4 = extractNgrams(answerText, 4);

  const scores = sentences.map((sent) => {
    const sent3 = extractNgrams(sent, 3);
    const sent4 = extractNgrams(sent, 4);
    let hits = 0;
    for (const ng of sent3) if (answerNgrams3.has(ng)) hits += 1;
    for (const ng of sent4) if (answerNgrams4.has(ng)) hits += 2;
    // Normalise by sentence length to avoid unfairly rewarding long sentences
    const wordCount = sent.split(/\s+/).filter(Boolean).length;
    return wordCount > 0 ? hits / Math.sqrt(wordCount) : 0;
  });

  const maxScore = Math.max(...scores, 0);
  if (maxScore === 0) return sentences.map(() => false);

  // Highlight sentences that reach at least 40% of the top sentence's score,
  // but only if their absolute score is non-trivial (>= 0.3).
  return scores.map((s) => s >= 0.3 && s >= maxScore * 0.4);
}

export function SourceDrawer({
  citation,
  allCitations,
  answerText,
  onSelectCitation,
  onClose,
}: SourceDrawerProps) {
  if (!citation) return null;

  const sentences = splitSentences(citation.excerpt);
  const highlighted = findHighlightedSentences(sentences, answerText);
  const anyHighlighted = highlighted.some(Boolean);

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-ink/30"
      role="dialog"
      aria-modal="true"
      aria-labelledby="source-drawer-title"
      onClick={onClose}
    >
      <aside
        className="flex h-full w-full max-w-md flex-col border-l border-border bg-surface-card shadow-md"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-border px-6 py-4">
          <div className="flex items-center gap-2">
            <BookOpen className="h-4 w-4 text-accent" aria-hidden="true" />
            <h2
              id="source-drawer-title"
              className="text-headline-sm text-ink"
            >
              Documentation Source
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close source drawer"
            className="flex h-10 w-10 items-center justify-center rounded-md text-ink-muted hover:bg-surface-high hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6 flex flex-col gap-6">
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <Chip tone="accent">Citation [{citation.index}]</Chip>
              <Chip tone="neutral">SQLite Docs</Chip>
            </div>
            <h3 className="text-headline-md text-ink">{citation.page_title}</h3>
            <p className="font-mono text-label-sm text-ink-muted">
              {citation.heading_path}
            </p>
          </div>

          <div className="rounded-lg border border-border bg-surface-low p-4">
            <div className="mb-3 flex items-center justify-between">
              <div className="font-mono text-label-sm uppercase text-ink-subtle">
                Full excerpt
              </div>
              {anyHighlighted && (
                <div className="font-mono text-label-sm text-ink-subtle">
                  Highlighted: supporting sentences
                </div>
              )}
            </div>
            {/* Render sentence-by-sentence so we can highlight selectively */}
            <p className="text-body-sm text-ink leading-relaxed">
              {sentences.map((sentence, i) =>
                highlighted[i] ? (
                  <mark
                    key={i}
                    className="bg-accent-tint text-accent-tint-text rounded-sm px-0.5"
                  >
                    {sentence}
                  </mark>
                ) : (
                  <span key={i}>{sentence}</span>
                )
              )}
            </p>
          </div>

          {(() => {
            const safeUrl = safeExternalUrl(citation.source_url);
            if (!safeUrl) return null;
            return (
              <a
                href={safeUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-10 items-center justify-center gap-2 rounded-md border border-border bg-surface px-4 py-2 text-label-md text-accent hover:bg-surface-high focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                <span>Open official sqlite.org section</span>
                <ExternalLink className="h-4 w-4" aria-hidden="true" />
              </a>
            );
          })()}

          {allCitations.length > 1 && (
            <div className="border-t border-border pt-4">
              <div className="mb-3 font-mono text-label-sm uppercase text-ink-subtle">
                All sources in this answer
              </div>
              <div className="flex flex-col gap-2">
                {allCitations.map((item) => {
                  const isActive = item.index === citation.index;
                  return (
                    <button
                      key={item.index}
                      type="button"
                      onClick={() => onSelectCitation(item)}
                      className={`flex w-full items-start gap-3 rounded-md border p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${isActive
                        ? "border-accent bg-accent-tint/40"
                        : "border-border bg-surface-low hover:bg-surface-high"
                        }`}
                    >
                      <span className="mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-accent text-accent-text font-mono text-label-sm">
                        {item.index}
                      </span>
                      <span className="min-w-0 flex-1 text-left text-body-sm text-ink break-words">
                        {item.label}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </aside>
    </div>
  );
}
