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

export interface AskResponse {
  kind?: AskResponseKind;
  covered: boolean;
  answer: string;
  citations: Citation[];
  dialect: string;
  example?: AskExample | null;
  conversation_id?: string | null;
  conversation_title?: string | null;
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
