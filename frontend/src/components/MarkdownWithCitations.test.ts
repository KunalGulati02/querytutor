/**
 * Tests for MarkdownWithCitations inline and multi-line list rendering.
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, it, expect } from "vitest";
import {
  MarkdownWithCitations,
  normalizeCitationRuns,
  splitInlineUnorderedList,
} from "./MarkdownWithCitations";
import type { Citation } from "../types/api";

const SAMPLE_CITATIONS: Citation[] = [
  {
    index: 1,
    label: "Query Planning — Overview",
    page_title: "Query Planning",
    heading_path: "Overview",
    source_url: "https://www.sqlite.org/queryplanner.html#overview",
    excerpt: "SQL is a declarative language.",
  },
  {
    index: 2,
    label: "SELECT — 1. Overview",
    page_title: "SELECT",
    heading_path: "1. Overview",
    source_url: "https://www.sqlite.org/lang_select.html#overview",
    excerpt: "The SELECT statement queries the database.",
  },
  {
    index: 3,
    label: "SQL Language Expressions — 14. Boolean Expressions",
    page_title: "SQL Language Expressions",
    heading_path: "14. Boolean Expressions",
    source_url: "https://www.sqlite.org/lang_expr.html#boolean_expressions",
    excerpt: "Expressions are evaluated as boolean values in WHERE and HAVING.",
  },
];

describe("MarkdownWithCitations bullet list parsing", () => {
  it("renders 'text [1]. - item one [2]. - item two [3].' as a paragraph and a two-item list", () => {
    const input = "text [1]. - item one [2]. - item two [3].";
    const segments = splitInlineUnorderedList(input);
    expect(segments).toEqual([
      { kind: "paragraph", text: "text [1]." },
      { kind: "unordered", items: ["item one [2].", "item two [3]."] },
    ]);

    const html = renderToStaticMarkup(
      createElement(MarkdownWithCitations, {
        content: input,
        citations: SAMPLE_CITATIONS,
        activeCitation: null,
        onOpenCitation: () => {},
      })
    );

    const pMatches = html.match(/<p\b[^>]*>[\s\S]*?<\/p>/g) ?? [];
    const ulMatches = html.match(/<ul\b[^>]*>[\s\S]*?<\/ul>/g) ?? [];
    const liMatches = html.match(/<li\b[^>]*>[\s\S]*?<\/li>/g) ?? [];

    expect(pMatches).toHaveLength(1);
    expect(pMatches[0]).toContain("text");
    expect(pMatches[0]).toContain("[1]");
    expect(ulMatches).toHaveLength(1);
    expect(liMatches).toHaveLength(2);
    expect(liMatches[0]).toContain("item one");
    expect(liMatches[0]).toContain("[2]");
    expect(liMatches[1]).toContain("item two");
    expect(liMatches[1]).toContain("[3]");
  });

  it("renders inline asterisk bullets following a citation marker without breaking SQL *", () => {
    const input = "Overview [1]. * first point [2]. * second point [3].";
    const segments = splitInlineUnorderedList(input);
    expect(segments).toEqual([
      { kind: "paragraph", text: "Overview [1]." },
      { kind: "unordered", items: ["first point [2].", "second point [3]."] },
    ]);

    const sqlOnly = "Use `SELECT * FROM students` to list rows [1].";
    expect(splitInlineUnorderedList(sqlOnly)).toEqual([
      { kind: "paragraph", text: sqlOnly },
    ]);
  });

  it("normalizes adjacent citation runs to sorted ascending unique order", () => {
    expect(normalizeCitationRuns("Joins combine rows [2] [1].")).toBe(
      "Joins combine rows [1] [2]."
    );
    expect(normalizeCitationRuns("Repeated refs [1] [2] [1] and `arr[2] [1]` stay safe.")).toBe(
      "Repeated refs [1] [2] and `arr[2] [1]` stay safe."
    );

    const html = renderToStaticMarkup(
      createElement(MarkdownWithCitations, {
        content: "Joins combine rows [2] [1] [2].",
        citations: SAMPLE_CITATIONS,
        activeCitation: null,
        onOpenCitation: () => {},
      })
    );
    const matches = Array.from(html.matchAll(/>\[(\d+)\]<\/button>/g)).map((m) => m[1]);
    expect(matches).toEqual(["1", "2"]);
  });

  it("renders raw HTML, markdown images, and javascript URLs as inert plain text", () => {
    const xssContent =
      'Hello <script>alert(1)</script> ![img](https://evil.test/x.png) [click](javascript:alert(1)) [1].';
    const html = renderToStaticMarkup(
      createElement(MarkdownWithCitations, {
        content: xssContent,
        citations: SAMPLE_CITATIONS,
        activeCitation: null,
        onOpenCitation: () => {},
      })
    );
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<img");
    expect(html).not.toContain("<a ");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
  });
});
