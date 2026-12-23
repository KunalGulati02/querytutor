import { afterEach, describe, expect, it, vi } from "vitest";
import { buildAskHistory } from "./askConversation";
import {
  deleteConversation,
  deleteConversationAttachment,
  getConversation,
  hydrateConversationMessages,
  listConversations,
  renameConversation,
  upsertConversationSummary,
  type ConversationSummary,
  type PersistedConversationMessage,
} from "./conversations";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("conversations API client", () => {
  it("lists, gets, renames, and deletes conversations with credentials: 'include'", async () => {
    const sampleConv: ConversationSummary = {
      id: "conv-1",
      title: "What are indexes?",
      created_at: "2026-12-23T10:00:00Z",
      updated_at: "2026-12-23T10:05:00Z",
    };

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ conversations: [sampleConv] }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ conversation: sampleConv, messages: [] }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ ...sampleConv, title: "Indexes" }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ deleted: true, id: "conv-1" }),
      });

    vi.stubGlobal("fetch", fetchMock);

    const list = await listConversations("/api");
    expect(list).toEqual([sampleConv]);
    expect(fetchMock).toHaveBeenNthCalledWith(1, "/api/conversations?limit=50", {
      method: "GET",
      credentials: "include",
    });

    const detail = await getConversation("/api", "conv-1");
    expect(detail.conversation.id).toBe("conv-1");
    expect(fetchMock).toHaveBeenNthCalledWith(2, "/api/conversations/conv-1", {
      method: "GET",
      credentials: "include",
      signal: undefined,
    });

    const renamed = await renameConversation("/api", "conv-1", "Indexes");
    expect(renamed.title).toBe("Indexes");
    expect(fetchMock).toHaveBeenNthCalledWith(3, "/api/conversations/conv-1", {
      method: "PATCH",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: "Indexes" }),
    });

    const deleted = await deleteConversation("/api", "conv-1");
    expect(deleted).toEqual({ deleted: true, id: "conv-1" });
    expect(fetchMock).toHaveBeenNthCalledWith(4, "/api/conversations/conv-1", {
      method: "DELETE",
      credentials: "include",
    });

    const fetchAttDel = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ deleted: true, id: "att-1", conversation_id: "conv-1" }),
      })
      .mockResolvedValueOnce({ ok: false, status: 404 });
    vi.stubGlobal("fetch", fetchAttDel);

    const attDel = await deleteConversationAttachment("/api", "conv-1", "att-1");
    expect(attDel).toEqual({ deleted: true, id: "att-1", conversation_id: "conv-1" });
    expect(fetchAttDel).toHaveBeenCalledWith(
      "/api/conversations/conv-1/attachments/att-1",
      {
        method: "DELETE",
        credentials: "include",
      },
    );
    await expect(
      deleteConversationAttachment("/api", "conv-1", "missing"),
    ).rejects.toThrow("Failed to remove attachment (404)");
  });
});

describe("conversation hydration and state helpers", () => {
  it("hydrates citations, source metadata, and follow-up history from persisted messages", () => {
    const persisted: PersistedConversationMessage[] = [
      {
        id: "m2",
        seq: 2,
        role: "assistant",
        content: "An index speeds up lookups [1].",
        payload: {
          kind: "answer",
          covered: true,
          answer: "An index speeds up lookups [1].",
          citations: [
            {
              index: 1,
              label: "CREATE INDEX — 1. Overview",
              page_title: "CREATE INDEX",
              heading_path: "1. Overview",
              source_url: "https://sqlite.org/lang_createindex.html",
              excerpt: "CREATE INDEX creates an index.",
            },
          ],
          dialect: "sqlite",
          example: { dataset_id: "school", sql: "SELECT * FROM students;" },
        },
        created_at: "2026-12-23T10:00:01Z",
      },
      {
        id: "m1",
        seq: 1,
        role: "user",
        content: "What are indexes?",
        payload: {
          attachment: {
            id: "att-1",
            filename: "lab3.pdf",
            page_count: 2,
            char_count: 140,
            truncated: false,
            saved: true,
          },
        },
        created_at: "2026-12-23T10:00:00Z",
      },
    ];

    const hydrated = hydrateConversationMessages(persisted);
    expect(hydrated.map((m) => m.role)).toEqual(["user", "assistant"]);
    expect(hydrated[0].attachment?.filename).toBe("lab3.pdf");
    expect(hydrated[0].attachment?.saved).toBe(true);
    expect(hydrated[1].citations).toHaveLength(1);
    expect(hydrated[1].citations?.[0].page_title).toBe("CREATE INDEX");
    expect(hydrated[1].example?.sql).toBe("SELECT * FROM students;");
    expect(hydrated[1].covered).toBe(true);

    const history = buildAskHistory(hydrated, 4);
    expect(history).toEqual([
      { role: "user", content: "What are indexes?" },
      { role: "assistant", content: "An index speeds up lookups [1]." },
    ]);
  });

  it("upserts conversation summaries to the top without duplicates", () => {
    const c1: ConversationSummary = {
      id: "1",
      title: "First",
      created_at: "t1",
      updated_at: "t1",
    };
    const c2: ConversationSummary = {
      id: "2",
      title: "Second",
      created_at: "t2",
      updated_at: "t2",
    };
    const updated1: ConversationSummary = {
      ...c1,
      updated_at: "t3",
    };
    const result = upsertConversationSummary([c2, c1], updated1);
    expect(result.map((c) => c.id)).toEqual(["1", "2"]);
  });
});
