import { describe, expect, it } from "vitest";
import { getNextTopic, toggleTopicCompleted } from "./LearnView";
import { parseOrderedListParagraph } from "./MarkdownWithCitations";
import type { CurriculumTopic } from "../types/api";

const SAMPLE_TOPICS: CurriculumTopic[] = [
  {
    id: "select",
    order: 1,
    title: "SELECT",
    summary: "Query rows",
    prerequisites: [],
    sections: [],
  },
  {
    id: "where",
    order: 2,
    title: "WHERE",
    summary: "Filter rows",
    prerequisites: ["select"],
    sections: [],
  },
];

describe("LearnView helpers", () => {
  it("marks topic completed without duplicating existing entries", () => {
    expect(toggleTopicCompleted([], "select")).toEqual(["select"]);
    expect(toggleTopicCompleted(["select"], "select")).toEqual(["select"]);
    expect(toggleTopicCompleted(["select"], "where")).toEqual(["select", "where"]);
  });

  it("returns next ordered topic or null on last topic", () => {
    expect(getNextTopic(SAMPLE_TOPICS, "select")?.id).toBe("where");
    expect(getNextTopic(SAMPLE_TOPICS, "where")).toBeNull();
    expect(getNextTopic(SAMPLE_TOPICS, "missing")).toBeNull();
  });

  it("preserves explicit numbered step values across multi-paragraph ordered lists", () => {
    expect(parseOrderedListParagraph("1. First step [1].")).toEqual([
      { num: 1, text: "First step [1]." },
    ]);
    expect(parseOrderedListParagraph("2. Second step [2].\n3. Third step [3].")).toEqual([
      { num: 2, text: "Second step [2]." },
      { num: 3, text: "Third step [3]." },
    ]);
    expect(parseOrderedListParagraph("Plain text paragraph.")).toBeNull();
  });
});
