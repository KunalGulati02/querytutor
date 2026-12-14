import { useCallback, useEffect, useState } from "react";
import { AppShell, type AppMode } from "./components/AppShell";
import { ChatView } from "./components/ChatView";
import { LearnView, toggleTopicCompleted } from "./components/LearnView";
import { SourceDrawer } from "./components/SourceDrawer";
import { Toast, type ToastItem } from "./components/ui";
import type {
  AskResponse,
  ChatMessage,
  Citation,
  CurriculumTopic,
  IngestedPage,
  LessonResponse,
  LessonVariant,
} from "./types/api";

const API_BASE = import.meta.env.VITE_API_BASE_URL ?? "/api";
const COMPLETED_STORAGE_KEY = "qt-completed-topics";

function formatNow(): string {
  return new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function loadCompletedTopics(): string[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(COMPLETED_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((x): x is string => typeof x === "string")
      : [];
  } catch {
    return [];
  }
}

export default function App() {
  const [theme, setTheme] = useState<"light" | "dark">(() => {
    if (typeof window === "undefined") return "light";
    const paramTheme = new URLSearchParams(window.location.search).get("theme");
    if (paramTheme === "dark" || paramTheme === "light") return paramTheme;
    const saved = window.localStorage.getItem("qt-theme");
    return saved === "dark" ? "dark" : "light";
  });

  const [activeMode, setActiveMode] = useState<AppMode>(() => {
    if (typeof window === "undefined") return "ask";
    const params = new URLSearchParams(window.location.search);
    if (params.get("view") === "learn" || params.get("topic")) return "learn";
    return "ask";
  });

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [loading, setLoading] = useState(false);
  const [ingestedPageCount, setIngestedPageCount] = useState<number | null>(null);

  const [topics, setTopics] = useState<CurriculumTopic[]>([]);
  const [curriculumLoading, setCurriculumLoading] = useState(true);
  const [curriculumError, setCurriculumError] = useState<string | null>(null);
  const [selectedTopicId, setSelectedTopicId] = useState<string | null>(() => {
    if (typeof window === "undefined") return null;
    return new URLSearchParams(window.location.search).get("topic");
  });
  const [completedTopicIds, setCompletedTopicIds] = useState<string[]>(loadCompletedTopics);

  const [lessonVariant, setLessonVariant] = useState<LessonVariant>("standard");
  const [lessonCache, setLessonCache] = useState<Record<string, LessonResponse>>({});
  const [lessonLoading, setLessonLoading] = useState(false);
  const [lessonError, setLessonError] = useState<string | null>(null);
  const [lessonRequestTick, setLessonRequestTick] = useState(0);

  const [drawerState, setDrawerState] = useState<{
    citation: Citation | null;
    allCitations: Citation[];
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
    if (typeof window === "undefined") return;
    window.localStorage.setItem(
      COMPLETED_STORAGE_KEY,
      JSON.stringify(completedTopicIds)
    );
  }, [completedTopicIds]);

  const fetchCurriculum = useCallback(async () => {
    setCurriculumLoading(true);
    setCurriculumError(null);
    try {
      const res = await fetch(`${API_BASE}/curriculum`);
      if (!res.ok) {
        throw new Error(`Failed to load curriculum (${res.status})`);
      }
      const data = (await res.json()) as CurriculumTopic[];
      setTopics(data);
    } catch (err) {
      setCurriculumError(
        err instanceof Error ? err.message : "Unable to load SQLite curriculum."
      );
    } finally {
      setCurriculumLoading(false);
    }
  }, []);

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
    fetchCurriculum();
    return () => {
      cancelled = true;
    };
  }, [fetchCurriculum]);

  const activeLessonKey = selectedTopicId
    ? `${selectedTopicId}:${lessonVariant}`
    : null;
  const activeLesson = activeLessonKey ? lessonCache[activeLessonKey] ?? null : null;

  useEffect(() => {
    if (activeMode !== "learn" || !selectedTopicId) return;
    const key = `${selectedTopicId}:${lessonVariant}`;
    if (lessonCache[key]) {
      setLessonError(null);
      setLessonLoading(false);
      return;
    }

    let cancelled = false;
    setLessonLoading(true);
    setLessonError(null);

    fetch(`${API_BASE}/lessons/${encodeURIComponent(selectedTopicId)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ variant: lessonVariant, dialect: "sqlite" }),
    })
      .then(async (resp) => {
        if (!resp.ok) {
          const errBody = await resp.json().catch(() => ({}));
          const detail =
            typeof errBody.detail === "string"
              ? errBody.detail
              : `Lesson request failed (${resp.status})`;
          throw new Error(detail);
        }
        return (await resp.json()) as LessonResponse;
      })
      .then((data) => {
        if (cancelled) return;
        setLessonCache((prev) => ({ ...prev, [key]: data }));
      })
      .catch((err) => {
        if (cancelled) return;
        const msg =
          err instanceof Error ? err.message : "Unable to generate lesson.";
        setLessonError(msg);
        setToast({ id: String(Date.now()), tone: "error", message: msg });
      })
      .finally(() => {
        if (!cancelled) setLessonLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [activeMode, selectedTopicId, lessonVariant, lessonRequestTick, lessonCache]);

  const submitQuestion = async (question: string) => {
    if (!question.trim() || loading) return;
    const cleanQ = question.trim();

    const userMsg: ChatMessage = {
      id: `user-${Date.now()}`,
      role: "user",
      content: cleanQ,
      timestamp: formatNow(),
    };

    setActiveMode("ask");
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
    setActiveMode("ask");
    setMessages([]);
    setDraft("");
    setDrawerState({ citation: null, allCitations: [], answerText: "" });
  };

  const handleSelectTopic = (topicId: string | null) => {
    setSelectedTopicId(topicId);
    setLessonVariant("standard");
    setLessonError(null);
    setDrawerState({ citation: null, allCitations: [], answerText: "" });
  };

  const handleSelectSidebarTopic = (topicId: string, fallbackPrompt: string) => {
    if (activeMode === "learn") {
      handleSelectTopic(topicId);
    } else {
      submitQuestion(fallbackPrompt);
    }
  };

  return (
    <AppShell
      theme={theme}
      onToggleTheme={() => setTheme((t) => (t === "dark" ? "light" : "dark"))}
      activeMode={activeMode}
      onChangeMode={(mode) => {
        setActiveMode(mode);
        setDrawerState({ citation: null, allCitations: [], answerText: "" });
      }}
      onNewSession={handleNewSession}
      topics={topics}
      selectedTopicId={selectedTopicId}
      completedTopicIds={completedTopicIds}
      onSelectSidebarTopic={handleSelectSidebarTopic}
      ingestedPageCount={ingestedPageCount}
    >
      {activeMode === "learn" ? (
        <LearnView
          topics={topics}
          curriculumLoading={curriculumLoading}
          curriculumError={curriculumError}
          onRetryCurriculum={fetchCurriculum}
          selectedTopicId={selectedTopicId}
          onSelectTopic={handleSelectTopic}
          completedTopicIds={completedTopicIds}
          onCompleteTopic={(tid) =>
            setCompletedTopicIds((prev) => toggleTopicCompleted(prev, tid))
          }
          lessonVariant={lessonVariant}
          lessonData={activeLesson}
          lessonLoading={lessonLoading}
          lessonError={lessonError}
          onRetryLesson={() => setLessonRequestTick((t) => t + 1)}
          onToggleVariant={() =>
            setLessonVariant((v) =>
              v === "standard" ? "alternative" : "standard"
            )
          }
          onOpenCitation={(citation, allCitations, answerText) =>
            setDrawerState({ citation, allCitations, answerText })
          }
          activeCitation={drawerState.citation}
        />
      ) : (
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
      )}

      <SourceDrawer
        citation={drawerState.citation}
        allCitations={drawerState.allCitations}
        answerText={drawerState.answerText}
        onSelectCitation={(c) =>
          setDrawerState((prev) => ({ ...prev, citation: c }))
        }
        onClose={() =>
          setDrawerState({ citation: null, allCitations: [], answerText: "" })
        }
      />

      <Toast toast={toast} onDismiss={() => setToast(null)} />
    </AppShell>
  );
}
