export interface Citation {
  index: number;
  label: string;
  page_title: string;
  heading_path: string;
  source_url: string;
  excerpt: string;
}

export interface AskResponse {
  covered: boolean;
  answer: string;
  citations: Citation[];
  dialect: string;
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
  covered?: boolean;
  citations?: Citation[];
  timestamp: string;
  error?: boolean;
}
