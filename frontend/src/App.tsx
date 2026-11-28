import { useEffect, useState } from "react";
import { AppShell } from "./components/AppShell";
import { ChatView } from "./components/ChatView";
import { SourceDrawer } from "./components/SourceDrawer";
import { Toast, type ToastItem } from "./components/ui";
import type { AskResponse, ChatMessage, Citation, IngestedPage } from "./types/api";

const API_BASE = import.meta.env.VITE_API_BASE_URL ?? "/api";

function formatNow(): string {
  return new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

export default function App() {
  const [theme, setTheme] = useState<"light" | "dark">(() => {
    if (typeof window === "undefined") return "light";
    const paramTheme = new URLSearchParams(window.location.search).get("theme");
    if (paramTheme === "dark" || paramTheme === "light") return paramTheme;
    const saved = window.localStorage.getItem("qt-theme");
    return saved === "dark" ? "dark" : "light";
  });

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [loading, setLoading] = useState(false);
  const [ingestedPageCount, setIngestedPageCount] = useState<number | null>(null);
  const [drawerState, setDrawerState] = useState<{
    citation: Citation | null;
    allCitations: Citation[];
    /** The answer text that the citations belong to, used for sentence highlighting. */
    answerText: string;
  }>({ citation: null, allCitations: [], answerText: "" });
  const [toast, setToast] = useState<ToastItem | null>(null);

  useEffect(() => {
    const root = document.documentElement;
    if (theme === "dark") {
      root.classList.add("dark");
    } else {
      root.classList.remove("dark");
    }
    window.localStorage.setItem("qt-theme", theme);
  }, [theme]);

  useEffect(() => {
    let cancelled = false;
    fetch(`${API_BASE}/sources`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data: IngestedPage[] | null) => {
        if (!cancelled && Array.isArray(data)) {
          setIngestedPageCount(data.length);
        }
      })
      .catch(() => {
        // Backend may not be running during static preview.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const submitQuestion = async (question: string) => {
    if (!question.trim() || loading) return;
    const cleanQ = question.trim();

    const userMsg: ChatMessage = {
      id: `user-${Date.now()}`,
      role: "user",
      content: cleanQ,
      timestamp: formatNow(),
    };

    setMessages((prev) => [...prev, userMsg]);
    setDraft("");
    setLoading(true);

    try {
      const resp = await fetch(`${API_BASE}/ask`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question: cleanQ, dialect: "sqlite" }),
      });

      if (!resp.ok) {
        const errBody = await resp.json().catch(() => ({}));
        const detail =
          typeof errBody.detail === "string"
            ? errBody.detail
            : `Request failed (${resp.status})`;
        throw new Error(detail);
      }

      const data = (await resp.json()) as AskResponse;
      const assistantMsg: ChatMessage = {
        id: `assistant-${Date.now()}`,
        role: "assistant",
        content: data.answer,
        covered: data.covered,
        citations: data.citations,
        timestamp: formatNow(),
      };
      setMessages((prev) => [...prev, assistantMsg]);
    } catch (err) {
      const errMsg =
        err instanceof Error
          ? err.message
          : "Unable to reach the QueryTutor backend.";
      setMessages((prev) => [
        ...prev,
        {
          id: `err-${Date.now()}`,
          role: "assistant",
          content: errMsg,
          timestamp: formatNow(),
          error: true,
        },
      ]);
      setToast({ id: String(Date.now()), tone: "error", message: errMsg });
    } finally {
      setLoading(false);
    }
  };

  const handleNewSession = () => {
    setMessages([]);
    setDraft("");
    setDrawerState({ citation: null, allCitations: [], answerText: "" });
  };

  return (
    <AppShell
      theme={theme}
      onToggleTheme={() => setTheme((t) => (t === "dark" ? "light" : "dark"))}
      onNewSession={handleNewSession}
      onSelectTopicPrompt={(prompt) => submitQuestion(prompt)}
      ingestedPageCount={ingestedPageCount}
    >
      <ChatView
        messages={messages}
        draft={draft}
        onDraftChange={setDraft}
        loading={loading}
        onSubmit={submitQuestion}
        onRetry={submitQuestion}
        onOpenCitation={(citation, allCitations, answerText) =>
          setDrawerState({ citation, allCitations, answerText })
        }
        activeCitation={drawerState.citation}
      />

      <SourceDrawer
        citation={drawerState.citation}
        allCitations={drawerState.allCitations}
        answerText={drawerState.answerText}
        onSelectCitation={(c) =>
          setDrawerState((prev) => ({ ...prev, citation: c }))
        }
        onClose={() => setDrawerState({ citation: null, allCitations: [], answerText: "" })}
      />

      <Toast toast={toast} onDismiss={() => setToast(null)} />
    </AppShell>
  );
}
