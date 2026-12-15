import { useState, type ReactNode } from "react";
import { Check, Copy } from "lucide-react";
import type { Citation } from "../types/api";
import { CitationChip, ScrollableRegion } from "./ui";

const ORDERED_LIST_RE = /^(\d+)\.\s+(.*)$/;

export interface OrderedStepItem {
  num: number;
  text: string;
}

export function parseOrderedListParagraph(para: string): OrderedStepItem[] | null {
  const lines = para.split("\n").map((l) => l.trim()).filter(Boolean);
  if (lines.length === 0) return null;
  const items: OrderedStepItem[] = [];
  for (const line of lines) {
    const m = line.match(ORDERED_LIST_RE);
    if (!m) return null;
    items.push({ num: Number(m[1]), text: m[2] });
  }
  return items;
}

export function renderInlineWithCitations(
  text: string,
  citations: Citation[] | undefined,
  activeCitation: Citation | null,
  onOpenCitation: (citation: Citation, allCitations: Citation[], answerText: string) => void,
  answerText: string
): ReactNode[] {
  const tokens = text.split(/(`[^`\n]+`|\[\d+\][.,;:]?)/g);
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
    const citMatch = token.match(/^\[(\d+)\]([.,;:]?)$/);
    if (citMatch && citations && citations.length > 0) {
      const citNum = Number(citMatch[1]);
      const trailingPunct = citMatch[2] ?? "";
      const found = citations.find((c) => c.index === citNum);
      if (found) {
        return (
          <span key={idx} className="whitespace-nowrap">
            <CitationChip
              index={found.index}
              label={found.label}
              active={
                activeCitation?.index === found.index &&
                activeCitation?.label === found.label
              }
              onClick={() => onOpenCitation(found, citations, answerText)}
              className="ml-1 align-baseline"
            />
            {trailingPunct}
          </span>
        );
      }
    }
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
    <div className="my-3 min-w-0 max-w-full rounded-lg border border-border bg-surface-card">
      <div className="flex items-center justify-between border-b border-border bg-surface px-3 py-2 rounded-t-lg">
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
      <ScrollableRegion
        ariaLabel={`${lang || "SQL"} code block`}
        fadeSurface="card"
        maxHeightClassName=""
        scrollHint={false}
      >
        <pre className="m-0 w-max min-w-full p-4 font-mono text-code-md text-ink">
          <code>{code}</code>
        </pre>
      </ScrollableRegion>
    </div>
  );
}

interface MarkdownTableData {
  headers: string[];
  rows: string[][];
}

function parseMarkdownTable(para: string): MarkdownTableData | null {
  const lines = para.split("\n").map((l) => l.trim()).filter(Boolean);
  if (lines.length < 2) return null;
  if (!lines.every((l) => l.includes("|"))) return null;
  const splitRow = (line: string) =>
    line
      .replace(/^\|/, "")
      .replace(/\|$/, "")
      .split("|")
      .map((cell) => cell.trim());

  const headers = splitRow(lines[0]);
  const sep = splitRow(lines[1]);
  if (headers.length === 0 || sep.length !== headers.length) return null;
  if (!sep.every((cell) => /^:?-{2,}:?$/.test(cell))) return null;

  const rows = lines.slice(2).map((line) => {
    const cells = splitRow(line);
    while (cells.length < headers.length) cells.push("");
    return cells.slice(0, headers.length);
  });
  return { headers, rows };
}

export function MarkdownWithCitations({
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

        const paras = block
          .split(/\n{2,}/)
          .map((l) => l.trim())
          .filter(Boolean);

        // Coalesce consecutive ordered-list paragraphs (e.g. "1. ...\n\n2. ...") into a single <ol>.
        type BlockSegment =
          | { kind: "ordered"; items: OrderedStepItem[] }
          | { kind: "raw"; text: string };
        const segments: BlockSegment[] = [];
        for (const para of paras) {
          const orderedItems = parseOrderedListParagraph(para);
          if (orderedItems) {
            const prev = segments[segments.length - 1];
            if (prev && prev.kind === "ordered") {
              prev.items.push(...orderedItems);
            } else {
              segments.push({ kind: "ordered", items: [...orderedItems] });
            }
          } else {
            segments.push({ kind: "raw", text: para });
          }
        }

        return segments.map((seg, sIdx) => {
          if (seg.kind === "ordered") {
            const startNum = seg.items[0]?.num ?? 1;
            return (
              <ol
                key={`${bIdx}-${sIdx}`}
                start={startNum}
                className="list-decimal list-outside pl-6 flex flex-col gap-2"
              >
                {seg.items.map((item, lIdx) => (
                  <li key={lIdx} value={item.num} className="break-words">
                    {renderInlineWithCitations(
                      item.text,
                      citations,
                      activeCitation,
                      onOpenCitation,
                      content
                    )}
                  </li>
                ))}
              </ol>
            );
          }

          const para = seg.text;
          const listLines = para.split("\n").map((l) => l.trim()).filter(Boolean);
          const isUnordered =
            listLines.length > 0 &&
            listLines.every((l) => l.startsWith("- ") || l.startsWith("* "));
          if (isUnordered) {
            return (
              <ul key={`${bIdx}-${sIdx}`} className="list-disc list-outside pl-6 flex flex-col gap-1">
                {listLines.map((item, lIdx) => (
                  <li key={lIdx} className="break-words">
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
              <h4 key={`${bIdx}-${sIdx}`} className="text-headline-sm text-ink mt-1">
                {para.slice(4)}
              </h4>
            );
          }

          const mdTable = parseMarkdownTable(para);
          if (mdTable) {
            return (
              <div
                key={`${bIdx}-${sIdx}`}
                className="my-2 min-w-0 max-w-full rounded-md border border-border bg-surface-card"
              >
                <ScrollableRegion
                  ariaLabel="Documentation data table"
                  fadeSurface="card"
                  maxHeightClassName=""
                >
                  <table className="w-max min-w-full border-collapse text-left font-mono text-code-md">
                    <caption className="sr-only">Documentation table</caption>
                    <thead className="bg-surface-low border-b border-border">
                      <tr>
                        {mdTable.headers.map((h, hIdx) => (
                          <th
                            key={hIdx}
                            scope="col"
                            className="px-3 py-2 text-label-sm font-semibold text-ink whitespace-nowrap border-r last:border-r-0 border-border"
                          >
                            {h}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {mdTable.rows.map((row, rIdx) => (
                        <tr key={rIdx} className="border-b last:border-b-0 border-border">
                          {row.map((cell, cIdx) => (
                            <td
                              key={cIdx}
                              className="px-3 py-1 whitespace-nowrap border-r last:border-r-0 border-border text-ink"
                            >
                              {renderInlineWithCitations(
                                cell,
                                citations,
                                activeCitation,
                                onOpenCitation,
                                content
                              )}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </ScrollableRegion>
              </div>
            );
          }

          return (
            <p key={`${bIdx}-${sIdx}`} className="break-words">
              {renderInlineWithCitations(para, citations, activeCitation, onOpenCitation, content)}
            </p>
          );
        });
      })}
    </div>
  );
}
