import type { DatasetId, DatasetSchemaInfo, ResultPreview } from "../practice/types";

export interface Citation {
  index: number;
  label: string;
  page_title: string;
  heading_path: string;
  source_url: string;
  excerpt: string;
}

export type AskResponseKind = "answer" | "small_talk" | "unclear";

export interface ConversationTurn {
  role: "user" | "assistant";
  content: string;
}

export interface AskExample {
  dataset_id: DatasetId;
  sql: string;
}

export interface AskAttachmentPage {
  page: number;
  text: string;
}

export interface AskAttachment {
  filename: string;
  page_count: number;
  pages: AskAttachmentPage[];
  truncated: boolean;
}

export interface AskAttachmentSummary {
  id?: string | null;
  filename: string;
  page_count: number;
  char_count: number;
  truncated: boolean;
  saved: boolean;
}

export interface ConversationAttachment {
  id: string;
  filename: string;
  page_count: number;
  char_count: number;
  truncated: boolean;
  pages: AskAttachmentPage[];
  created_at: string;
}

export interface AskResponse {
  kind?: AskResponseKind;
  covered: boolean;
  answer: string;
  citations: Citation[];
  dialect: string;
  example?: AskExample | null;
  conversation_id?: string | null;
  conversation_title?: string | null;
  active_attachment?: AskAttachmentSummary | null;
}

export interface IngestedPage {
  page_slug: string;
  page_title: string;
  topic_tag: string;
  dialect: string;
  chunk_count: number;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  kind?: AskResponseKind;
  covered?: boolean;
  citations?: Citation[];
  example?: AskExample | null;
  exampleResult?: ResultPreview | null;
  exampleSchema?: DatasetSchemaInfo | null;
  attachment?: AskAttachmentSummary | null;
  timestamp: string;
  error?: boolean;
}

export interface CurriculumSection {
  page_slug: string;
  page_title: string;
  heading_path: string;
}

export interface CurriculumTopic {
  id: string;
  order: number;
  title: string;
  summary: string;
  prerequisites: string[];
  sections: CurriculumSection[];
}

export type LessonVariant = "standard" | "alternative";

export interface LessonResponse {
  topic_id: string;
  title: string;
  variant: LessonVariant;
  content: string;
  citations: Citation[];
  cached: boolean;
  model: string;
}
