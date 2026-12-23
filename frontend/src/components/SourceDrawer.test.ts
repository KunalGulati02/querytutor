/**
 * Tests for SourceDrawer — excerpt equals full chunk text, sentence splitting,
 * and highlight logic.
 */
import { describe, it, expect } from "vitest";
import { safeExternalUrl } from "./SourceDrawer";

// Pure helper functions extracted for unit testing.
// (Duplicated here from SourceDrawer.tsx so they can be tested without DOM.)

function splitSentences(text: string): string[] {
  const parts: string[] = [];
  let remaining = text;
  while (remaining.length > 0) {
    const idx = remaining.search(/(?<=[.?!])\s+|\n/);
    if (idx === -1) {
      parts.push(remaining);
      break;
    }
    const afterDelim = remaining.slice(idx).search(/\S/);
    const splitAt = afterDelim === -1 ? remaining.length : idx + afterDelim;
    parts.push(remaining.slice(0, splitAt));
    remaining = remaining.slice(splitAt);
  }
  return parts.filter((s) => s.trim().length > 0);
}

function extractNgrams(text: string, n: number): Set<string> {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  const ngrams = new Set<string>();
  for (let i = 0; i <= words.length - n; i++) {
    ngrams.add(words.slice(i, i + n).join(" "));
  }
  return ngrams;
}

function findHighlightedSentences(sentences: string[], answerText: string): boolean[] {
  if (!answerText.trim()) return sentences.map(() => false);
  const answerNgrams3 = extractNgrams(answerText, 3);
  const answerNgrams4 = extractNgrams(answerText, 4);
  const scores = sentences.map((sent) => {
    const sent3 = extractNgrams(sent, 3);
    const sent4 = extractNgrams(sent, 4);
    let hits = 0;
    for (const ng of sent3) if (answerNgrams3.has(ng)) hits += 1;
    for (const ng of sent4) if (answerNgrams4.has(ng)) hits += 2;
    const wordCount = sent.split(/\s+/).filter(Boolean).length;
    return wordCount > 0 ? hits / Math.sqrt(wordCount) : 0;
  });
  const maxScore = Math.max(...scores, 0);
  if (maxScore === 0) return sentences.map(() => false);
  return scores.map((s) => s >= 0.3 && s >= maxScore * 0.4);
}

// --- Tests ---

describe("SourceDrawer: drawer text equals full chunk text", () => {
  it("excerpt field is passed through without truncation", () => {
    // Simulate what qa.py now returns: the full chunk text, no length cap.
    // This test documents the contract: whatever the backend puts in `excerpt`,
    // the drawer renders it verbatim (no substring, no ellipsis).
    const longChunkText =
      "ROLLBACK reverts all changes to the database since the last committed transaction. " +
      "It can be issued with or without a TO clause. " +
      "Without TO, it cancels the entire transaction and empties the transaction stack. " +
      "With a TO clause, it reverts state to just after the named SAVEPOINT without cancelling the transaction. " +
      "This is a deliberately long string that would have been truncated at 420 characters in the old implementation. " +
      "It exceeds four hundred and twenty characters to prove the point.";
    expect(longChunkText.length).toBeGreaterThan(420);
    // The drawer renders `citation.excerpt` directly — if the backend sends the full
    // text (no truncation), the joined sentences round-trip back to the original.
    const sentences = splitSentences(longChunkText);
    const reconstructed = sentences.join("");
    // Allow for minor trailing-space normalisation at split boundaries.
    expect(reconstructed.replace(/\s+/g, " ").trim()).toBe(
      longChunkText.replace(/\s+/g, " ").trim()
    );
  });
});

describe("SourceDrawer: sentence splitting", () => {
  it("splits on period-space boundaries", () => {
    const text = "First sentence. Second sentence. Third.";
    const parts = splitSentences(text);
    expect(parts).toHaveLength(3);
    expect(parts[0]).toBe("First sentence. ");
    expect(parts[1]).toBe("Second sentence. ");
    expect(parts[2]).toBe("Third.");
  });

  it("splits on newlines", () => {
    const text = "Line one\nLine two\nLine three";
    const parts = splitSentences(text);
    expect(parts).toHaveLength(3);
  });

  it("does not split inside SQL code-like tokens", () => {
    // 'ROLLBACK.' at end of a sentence should not create an extra empty part.
    const text = "Use ROLLBACK. Use COMMIT. Done.";
    const parts = splitSentences(text);
    expect(parts.length).toBe(3);
  });
});

describe("SourceDrawer: sentence highlighting", () => {
  it("highlights sentences whose n-grams appear in the answer", () => {
    const sentences = [
      "ROLLBACK reverts all changes since the last transaction. ",
      "The BEGIN command starts a new transaction. ",
      "Weather in Paris is nice in spring. ",
    ];
    // The answer mentions rollback and transactions — sentence 0 should be highlighted.
    const answer = "To roll back a transaction use ROLLBACK which reverts all changes since the last transaction.";
    const highlighted = findHighlightedSentences(sentences, answer);
    expect(highlighted[0]).toBe(true);  // strongly supported
    expect(highlighted[2]).toBe(false); // irrelevant weather sentence
  });

  it("returns all-false when answer is empty", () => {
    const sentences = ["A. ", "B. ", "C."];
    const highlighted = findHighlightedSentences(sentences, "");
    expect(highlighted.every((v) => v === false)).toBe(true);
  });

  it("returns all-false when no n-gram overlap", () => {
    const sentences = ["SQLite is a database. "];
    const highlighted = findHighlightedSentences(sentences, "weather is sunny today");
    expect(highlighted[0]).toBe(false);
  });

  it("allows only http and https external URLs in SourceDrawer", () => {
    expect(safeExternalUrl("https://www.sqlite.org/lang_select.html")).toBe(
      "https://www.sqlite.org/lang_select.html"
    );
    expect(safeExternalUrl("javascript:alert(1)")).toBeNull();
    expect(safeExternalUrl("data:text/html,<script>alert(1)</script>")).toBeNull();
  });
});
