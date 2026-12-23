import type {
  AskAttachmentSummary,
  AskResponse,
  ChatMessage,
  ConversationAttachment,
} from "./types/api";

export interface ConversationSummary {
  id: string;
  title: string;
  created_at: string;
  updated_at: string;
}

export type PersistedMessagePayload =
  | (AskResponse & { attachment?: AskAttachmentSummary | null })
  | { attachment?: AskAttachmentSummary | null }
  | null;

export interface PersistedConversationMessage {
  id: string;
  seq: number;
  role: "user" | "assistant";
  content: string;
  payload: PersistedMessagePayload;
  created_at: string;
}

export interface ConversationDetailResponse {
  conversation: ConversationSummary;
  messages: PersistedConversationMessage[];
  attachments?: ConversationAttachment[];
}

function normalizeBase(apiBase: string): string {
  return apiBase.replace(/\/+$/, "") || "/api";
}

function formatMessageTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

export async function listConversations(
  apiBase: string,
  limit: number = 50,
): Promise<ConversationSummary[]> {
  const resp = await fetch(
    `${normalizeBase(apiBase)}/conversations?limit=${encodeURIComponent(String(limit))}`,
    {
      method: "GET",
      credentials: "include",
    },
  );
  if (!resp.ok) {
    throw new Error(`Failed to list conversations (${resp.status})`);
  }
  const data = (await resp.json()) as { conversations?: ConversationSummary[] };
  return Array.isArray(data.conversations) ? data.conversations : [];
}

export async function getConversation(
  apiBase: string,
  conversationId: string,
  signal?: AbortSignal,
): Promise<ConversationDetailResponse> {
  const resp = await fetch(
    `${normalizeBase(apiBase)}/conversations/${encodeURIComponent(conversationId)}`,
    {
      method: "GET",
      credentials: "include",
      signal,
    },
  );
  if (!resp.ok) {
    throw new Error(`Failed to load conversation (${resp.status})`);
  }
  return (await resp.json()) as ConversationDetailResponse;
}

export async function renameConversation(
  apiBase: string,
  conversationId: string,
  title: string,
): Promise<ConversationSummary> {
  const resp = await fetch(
    `${normalizeBase(apiBase)}/conversations/${encodeURIComponent(conversationId)}`,
    {
      method: "PATCH",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title }),
    },
  );
  if (!resp.ok) {
    throw new Error(`Failed to rename conversation (${resp.status})`);
  }
  return (await resp.json()) as ConversationSummary;
}

export async function deleteConversation(
  apiBase: string,
  conversationId: string,
): Promise<{ deleted: boolean; id: string }> {
  const resp = await fetch(
    `${normalizeBase(apiBase)}/conversations/${encodeURIComponent(conversationId)}`,
    {
      method: "DELETE",
      credentials: "include",
    },
  );
  if (!resp.ok) {
    throw new Error(`Failed to delete conversation (${resp.status})`);
  }
  return (await resp.json()) as { deleted: boolean; id: string };
}

export async function deleteConversationAttachment(
  apiBase: string,
  conversationId: string,
  attachmentId: string,
): Promise<{ deleted: boolean; id: string; conversation_id: string }> {
  const resp = await fetch(
    `${normalizeBase(apiBase)}/conversations/${encodeURIComponent(conversationId)}/attachments/${encodeURIComponent(attachmentId)}`,
    {
      method: "DELETE",
      credentials: "include",
    },
  );
  if (!resp.ok) {
    throw new Error(`Failed to remove attachment (${resp.status})`);
  }
  return (await resp.json()) as {
    deleted: boolean;
    id: string;
    conversation_id: string;
  };
}

export function hydrateConversationMessages(
  messages: PersistedConversationMessage[],
): ChatMessage[] {
  const sorted = [...messages].sort((a, b) => a.seq - b.seq);
  return sorted.map((m) => {
    const ts = formatMessageTime(m.created_at);
    if (m.role === "user") {
      const att =
        m.payload && "attachment" in m.payload ? (m.payload.attachment ?? null) : null;
      return {
        id: m.id,
        role: "user",
        content: m.content,
        attachment: att,
        timestamp: ts,
      };
    }
    const payload = m.payload as AskResponse | null;
    const kind = payload?.kind ?? "answer";
    const covered = payload?.covered;
    const example = kind === "answer" && covered ? (payload?.example ?? null) : null;
    return {
      id: m.id,
      role: "assistant",
      content: payload?.answer ?? m.content,
      kind,
      covered,
      citations: Array.isArray(payload?.citations) ? payload.citations : [],
      example,
      timestamp: ts,
    };
  });
}

export function upsertConversationSummary(
  list: ConversationSummary[],
  item: ConversationSummary,
): ConversationSummary[] {
  const filtered = list.filter((c) => c.id !== item.id);
  return [item, ...filtered];
}
