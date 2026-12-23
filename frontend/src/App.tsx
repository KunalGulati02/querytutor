import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { AppShell, type AppMode } from "./components/AppShell";
import { ChatView } from "./components/ChatView";
import LatticeLoader from "./components/LatticeLoader";
import { SourceDrawer } from "./components/SourceDrawer";
import { Toast, type ToastItem } from "./components/ui";
import { extractApiErrorMessage, formatRequestError } from "./apiErrors";
import { AskRequestCoordinator, buildAskHistory } from "./askConversation";
import {
  createCloudSyncCoordinator,
  fetchAuthMe,
  formatAuthError,
  getGoogleLoginUrl,
  logoutUser,
  readHadSessionHint,
  shouldLoadExercises,
  shouldShowSessionCheckScreen,
  writeHadSessionHint,
  type AuthStatus,
  type AuthUser,
  type CloudSyncCoordinator,
} from "./auth";
import {
  deleteConversation,
  deleteConversationAttachment,
  getConversation,
  hydrateConversationMessages,
  listConversations,
  renameConversation,
  upsertConversationSummary,
  type ConversationSummary,
} from "./conversations";
import {
  extractPdfAttachment,
  type ExtractedPdfAttachment,
} from "./pdfAttachment";
import {
  appendAttemptLog,
  clearAttemptHistory,
  getFirstUnsolvedForTopic,
  LEARNER_STATE_STORAGE_KEY,
  loadLearnerState,
  resetAllProgressState,
  saveLearnerState,
  toggleTopicCompleted,
  type AttemptLogEntry,
  type PracticeProgressMap,
  type StoredLearnerState,
} from "./practice/progress";
import type { Exercise } from "./practice/types";
import type {
  AskAttachment,
  AskResponse,
  ChatMessage,
  Citation,
  ConversationAttachment,
  CurriculumTopic,
  IngestedPage,
  LessonResponse,
  LessonVariant,
} from "./types/api";

const LandingView = lazy(() =>
  import("./components/LandingView").then((m) => ({ default: m.LandingView })),
);
const LearnView = lazy(() =>
  import("./components/LearnView").then((m) => ({ default: m.LearnView })),
);
const PracticeView = lazy(() =>
  import("./components/PracticeView").then((m) => ({ default: m.PracticeView })),
);
const ProgressView = lazy(() =>
  import("./components/ProgressView").then((m) => ({ default: m.ProgressView })),
);
const PrivacyView = lazy(() =>
  import("./components/PrivacyView").then((m) => ({ default: m.PrivacyView })),
);

const rawApiBase =
  import.meta.env.VITE_API_BASE ||
  import.meta.env.VITE_API_BASE_URL ||
  "/api";
const API_BASE = rawApiBase.replace(/\/+$/, "") || "/api";
const DEFAULT_EXERCISE_COUNT = 25;

function formatNow(): string {
  return new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

export default function App() {
  const [theme, setTheme] = useState<"light" | "dark">(() => {
    if (typeof window === "undefined") return "dark";
    const paramTheme = new URLSearchParams(window.location.search).get("theme");
    if (paramTheme === "dark" || paramTheme === "light") return paramTheme;
    try {
      const saved = window.localStorage.getItem("qt-theme");
      return saved === "light" ? "light" : "dark";
    } catch {
      return "dark";
    }
  });

  const [sessionMode, setSessionMode] = useState<"landing" | "guest" | "authenticated">(() => {
    if (typeof window === "undefined") return "landing";
    const params = new URLSearchParams(window.location.search);
    const viewParam = params.get("view");
    if (viewParam === "landing") return "landing";
    if (
      viewParam === "ask" ||
      viewParam === "learn" ||
      viewParam === "practice" ||
      viewParam === "progress" ||
      params.get("topic") ||
      params.get("exercise")
    ) {
      return "guest";
    }
    try {
      return window.localStorage.getItem("qt-session-mode") === "guest"
        ? "guest"
        : "landing";
    } catch {
      return "landing";
    }
  });

  const [showPrivacy, setShowPrivacy] = useState<boolean>(() => {
    if (typeof window === "undefined") return false;
    return window.location.pathname === "/privacy";
  });
  const [authEnabled, setAuthEnabled] = useState(false);
  const [authUser, setAuthUser] = useState<AuthUser | null>(null);
  const [authStatus, setAuthStatus] = useState<AuthStatus>("loading");
  const [hadSessionHint, setHadSessionHint] = useState<boolean>(() => readHadSessionHint());
  const authCheckSeqRef = useRef(0);
  const [authError, setAuthError] = useState<string | null>(() => {
    if (typeof window === "undefined") return null;
    const params = new URLSearchParams(window.location.search);
    const code = params.get("auth_error");
    return code ? formatAuthError(code) : null;
  });

  const [activeMode, setActiveMode] = useState<AppMode>(() => {
    if (typeof window === "undefined") return "ask";
    const params = new URLSearchParams(window.location.search);
    if (params.get("view") === "progress") return "progress";
    if (params.get("view") === "practice" || params.get("exercise")) return "practice";
    if (params.get("view") === "learn" || params.get("topic")) return "learn";
    return "ask";
  });

  const [initialLoadMeta] = useState(() => loadLearnerState());
  const [learnerState, setLearnerState] = useState<StoredLearnerState>(
    () => initialLoadMeta.state,
  );
  const [storageAvailable, setStorageAvailable] = useState<boolean>(
    () => initialLoadMeta.storageAvailable,
  );
  const [storageCorrupted, setStorageCorrupted] = useState<boolean>(
    () => initialLoadMeta.corrupted,
  );
  const [resetNonce, setResetNonce] = useState(0);
  const learnerStateRef = useRef<StoredLearnerState>(learnerState);
  learnerStateRef.current = learnerState;
  const cloudSyncRef = useRef<CloudSyncCoordinator | null>(null);
  if (!cloudSyncRef.current) {
    cloudSyncRef.current = createCloudSyncCoordinator(API_BASE);
  }
  const skipNextRemoteSaveRef = useRef(false);
  const skipNextLocalSaveRef = useRef(false);

  const completedTopicIds = learnerState.completedTopicIds;
  const practiceProgress = learnerState.practiceProgress;
  const attemptLog = learnerState.attemptLog;

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [conversationsLoading, setConversationsLoading] = useState(false);
  const [conversationDetailLoading, setConversationDetailLoading] = useState(false);
  const convLoadSeqRef = useRef(0);
  const convAbortRef = useRef<AbortController | null>(null);
  const [draft, setDraft] = useState("");
  const [pendingAttachment, setPendingAttachment] =
    useState<ExtractedPdfAttachment | null>(null);
  const [extractingPdf, setExtractingPdf] = useState<boolean>(false);
  const [attachmentError, setAttachmentError] = useState<string | null>(null);
  const [activeAttachments, setActiveAttachments] = useState<ConversationAttachment[]>(
    [],
  );
  const [removingAttachmentId, setRemovingAttachmentId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [slowRequest, setSlowRequest] = useState(false);
  const slowTimerRef = useRef<number | null>(null);
  const askCoordinatorRef = useRef<AskRequestCoordinator | null>(null);
  if (!askCoordinatorRef.current) {
    askCoordinatorRef.current = new AskRequestCoordinator();
  }
  const [ingestedPageCount, setIngestedPageCount] = useState<number | null>(null);

  const [practiceExercises, setPracticeExercises] = useState<Exercise[] | null>(null);
  const [topics, setTopics] = useState<CurriculumTopic[]>([]);
  const [curriculumLoading, setCurriculumLoading] = useState(true);
  const [curriculumError, setCurriculumError] = useState<string | null>(null);
  const [selectedTopicId, setSelectedTopicId] = useState<string | null>(() => {
    if (typeof window === "undefined") return null;
    return new URLSearchParams(window.location.search).get("topic");
  });
  const [selectedExerciseId, setSelectedExerciseId] = useState<string>(() => {
    if (typeof window === "undefined") return "ex-01";
    const paramEx = new URLSearchParams(window.location.search).get("exercise");
    return paramEx && /^ex-\d+$/.test(paramEx) ? paramEx : "ex-01";
  });
  const [practiceSourceLoading, setPracticeSourceLoading] = useState(false);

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
    try {
      window.localStorage.setItem("qt-theme", theme);
    } catch {
      // Ignore storage failures cleanly.
    }
  }, [theme]);

  useEffect(() => {
    if (skipNextLocalSaveRef.current) {
      skipNextLocalSaveRef.current = false;
      return;
    }
    const res = saveLearnerState(learnerState);
    if (!res.storageAvailable) {
      setStorageAvailable(false);
    }
    if (skipNextRemoteSaveRef.current) {
      skipNextRemoteSaveRef.current = false;
      return;
    }
    if (authUser && cloudSyncRef.current?.isSynced()) {
      cloudSyncRef.current.scheduleSave(learnerState, 500);
    }
  }, [learnerState, authUser]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    if (params.has("auth_error")) {
      params.delete("auth_error");
      const nextQuery = params.toString();
      const nextUrl = `${window.location.pathname}${nextQuery ? `?${nextQuery}` : ""}${window.location.hash}`;
      window.history.replaceState(null, "", nextUrl);
    }
    const handlePopState = () => {
      setShowPrivacy(window.location.pathname === "/privacy");
    };
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, []);

  const runAuthCheck = useCallback(async () => {
    const seq = ++authCheckSeqRef.current;
    setAuthStatus("loading");
    const res = await fetchAuthMe(API_BASE);
    if (seq !== authCheckSeqRef.current) return;

    if (res.authenticated && res.user) {
      setAuthEnabled(res.auth_enabled);
      setAuthUser(res.user);
      setAuthStatus("ready");
      setSessionMode("authenticated");
      writeHadSessionHint(true);
      setHadSessionHint(true);
      try {
        window.localStorage.removeItem("qt-session-mode");
      } catch {
        // Ignore storage errors cleanly.
      }
      setConversationsLoading(true);
      void listConversations(API_BASE)
        .then((items) => {
          if (seq !== authCheckSeqRef.current) return;
          setConversations(items);
        })
        .catch(() => {
          // Non-blocking: sidebar stays usable if history fails to load.
        })
        .finally(() => {
          if (seq === authCheckSeqRef.current) {
            setConversationsLoading(false);
          }
        });
      void cloudSyncRef.current?.startInitialMerge(
        learnerStateRef.current,
        (merged) => {
          if (seq !== authCheckSeqRef.current) return;
          skipNextRemoteSaveRef.current = true;
          setLearnerState(merged);
        },
      );
      return;
    }

    if (res.transient_error) {
      setAuthStatus("error");
      return;
    }

    setAuthEnabled(res.auth_enabled);
    setAuthUser(null);
    setAuthStatus("ready");
    writeHadSessionHint(false);
    setHadSessionHint(false);
    setConversations([]);
    setActiveConversationId(null);
    cloudSyncRef.current?.reset();
  }, []);

  useEffect(() => {
    void runAuthCheck();
    return () => {
      authCheckSeqRef.current += 1;
    };
  }, [runAuthCheck]);

  const handleRetryAuth = useCallback(() => {
    void runAuthCheck();
  }, [runAuthCheck]);

  const fetchCurriculum = useCallback(async () => {
    setCurriculumLoading(true);
    setCurriculumError(null);
    try {
      const res = await fetch(`${API_BASE}/curriculum`);
      if (!res.ok) {
        const errBody = await res.json().catch(() => null);
        throw new Error(extractApiErrorMessage(res.status, errBody, "Failed to load curriculum"));
      }
      const data = (await res.json()) as CurriculumTopic[];
      setTopics(data);
    } catch (err) {
      setCurriculumError(formatRequestError(err, "Unable to load SQLite curriculum."));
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

  const ensureExercisesLoaded = useCallback(async (): Promise<Exercise[]> => {
    if (practiceExercises !== null) return practiceExercises;
    const mod = await import("./practice/exercises.json");
    const loaded = (mod.default ?? mod) as Exercise[];
    setPracticeExercises(loaded);
    return loaded;
  }, [practiceExercises]);

  useEffect(() => {
    if (shouldLoadExercises(sessionMode, activeMode, practiceExercises !== null)) {
      void ensureExercisesLoaded();
    }
  }, [sessionMode, activeMode, practiceExercises, ensureExercisesLoaded]);

  useEffect(() => {
    return () => {
      if (slowTimerRef.current !== null) {
        window.clearTimeout(slowTimerRef.current);
      }
    };
  }, []);

  const clearSlowTimer = () => {
    if (slowTimerRef.current !== null) {
      window.clearTimeout(slowTimerRef.current);
      slowTimerRef.current = null;
    }
    setSlowRequest(false);
  };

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
          const errBody = await resp.json().catch(() => null);
          throw new Error(extractApiErrorMessage(resp.status, errBody, "Lesson request failed"));
        }
        return (await resp.json()) as LessonResponse;
      })
      .then((data) => {
        if (cancelled) return;
        setLessonCache((prev) => ({ ...prev, [key]: data }));
      })
      .catch((err) => {
        if (cancelled) return;
        setLessonError(formatRequestError(err, "Unable to generate lesson."));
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
    const coordinator = askCoordinatorRef.current!;
    const history = buildAskHistory(messages, 4);
    const targetConversationId = authUser ? activeConversationId : null;
    const attachedForTurn = pendingAttachment;
    const saveForTurn = Boolean(authUser);
    const reqToken = coordinator.beginRequest();

    const userMsgId = `user-${Date.now()}`;
    const userMsg: ChatMessage = {
      id: userMsgId,
      role: "user",
      content: cleanQ,
      attachment: attachedForTurn
        ? {
          id: null,
          filename: attachedForTurn.filename,
          page_count: attachedForTurn.page_count,
          char_count: attachedForTurn.char_count,
          truncated: attachedForTurn.truncated,
          saved: saveForTurn,
        }
        : null,
      timestamp: formatNow(),
    };

    setActiveMode("ask");
    setMessages((prev) => [...prev, userMsg]);
    setDraft("");
    setLoading(true);
    clearSlowTimer();
    slowTimerRef.current = window.setTimeout(() => {
      if (coordinator.isCurrent(reqToken)) {
        setSlowRequest(true);
      }
    }, 5000);

    try {
      const askBody: {
        question: string;
        dialect: "sqlite";
        history: ReturnType<typeof buildAskHistory>;
        conversation_id?: string;
        attachment?: AskAttachment;
        save_attachment?: boolean;
      } = { question: cleanQ, dialect: "sqlite", history };
      if (targetConversationId) {
        askBody.conversation_id = targetConversationId;
      }
      if (attachedForTurn) {
        askBody.attachment = {
          filename: attachedForTurn.filename,
          page_count: attachedForTurn.page_count,
          pages: attachedForTurn.pages,
          truncated: attachedForTurn.truncated,
        };
        askBody.save_attachment = saveForTurn;
      }
      const resp = await fetch(`${API_BASE}/ask`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(askBody),
        signal: reqToken.signal,
      });

      if (!coordinator.isCurrent(reqToken)) {
        return;
      }

      if (!resp.ok) {
        const errBody = await resp.json().catch(() => null);
        throw new Error(extractApiErrorMessage(resp.status, errBody, "Request failed"));
      }

      const data = (await resp.json()) as AskResponse;
      if (!coordinator.isCurrent(reqToken)) {
        return;
      }

      if (authUser && data.conversation_id) {
        const convId = data.conversation_id;
        setActiveConversationId(convId);
        const nowIso = new Date().toISOString();
        setConversations((prev) => {
          const existing = prev.find((c) => c.id === convId);
          return upsertConversationSummary(prev, {
            id: convId,
            title: data.conversation_title || existing?.title || "New conversation",
            created_at: existing?.created_at ?? nowIso,
            updated_at: nowIso,
          });
        });
      }

      if (attachedForTurn && authUser) {
        setPendingAttachment(null);
        const returnedAtt = data.active_attachment;
        if (saveForTurn && returnedAtt && returnedAtt.id) {
          const savedItem: ConversationAttachment = {
            id: returnedAtt.id,
            filename: returnedAtt.filename,
            page_count: returnedAtt.page_count,
            char_count: returnedAtt.char_count,
            truncated: returnedAtt.truncated,
            pages: attachedForTurn.pages,
            created_at: new Date().toISOString(),
          };
          setActiveAttachments((prev) => {
            const filtered = prev.filter((a) => a.id !== savedItem.id);
            return [...filtered, savedItem];
          });
          setMessages((prev) =>
            prev.map((m) =>
              m.id === userMsgId ? { ...m, attachment: returnedAtt } : m,
            ),
          );
        }
      }

      const msgId = `assistant-${Date.now()}`;
      const msgKind = data.kind ?? "answer";
      const example = msgKind === "answer" && data.covered ? (data.example ?? null) : null;
      const assistantMsg: ChatMessage = {
        id: msgId,
        role: "assistant",
        content: data.answer,
        kind: msgKind,
        covered: data.covered,
        citations: data.citations,
        example,
        timestamp: formatNow(),
      };
      setMessages((prev) => [...prev, assistantMsg]);

      if (example) {
        void import("./practice/runner")
          .then(({ runDatasetExample, getDatasetSchema }) =>
            Promise.all([
              runDatasetExample(example.dataset_id, example.sql),
              getDatasetSchema(example.dataset_id).catch(() => null),
            ]),
          )
          .then(([runRes, schemaInfo]) => {
            if (!coordinator.isSessionCurrent(reqToken)) {
              return;
            }
            const validResult =
              runRes.status === "ok" &&
                runRes.result &&
                runRes.result.rows.length > 0
                ? runRes.result
                : null;
            setMessages((prev) =>
              prev.map((m) =>
                m.id === msgId
                  ? {
                    ...m,
                    exampleResult: validResult,
                    exampleSchema: validResult ? schemaInfo : null,
                  }
                  : m,
              ),
            );
          });
      }
    } catch (err) {
      if (
        !coordinator.isCurrent(reqToken) ||
        (err instanceof DOMException && err.name === "AbortError")
      ) {
        return;
      }
      const errMsg = formatRequestError(err, "Unable to reach the QueryTutor backend.");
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
    } finally {
      if (coordinator.isCurrent(reqToken)) {
        clearSlowTimer();
        setLoading(false);
        coordinator.finishRequest(reqToken);
      }
    }
  };

  const handleSelectPdfFile = async (file: File) => {
    setAttachmentError(null);
    setExtractingPdf(true);
    try {
      const extracted = await extractPdfAttachment(file);
      setPendingAttachment(extracted);
    } catch (err) {
      setAttachmentError(
        err instanceof Error ? err.message : "Unable to read this PDF file.",
      );
    } finally {
      setExtractingPdf(false);
    }
  };

  const handleRemoveSavedAttachment = async (attachmentId: string) => {
    if (!authUser || !activeConversationId) return;
    setRemovingAttachmentId(attachmentId);
    try {
      await deleteConversationAttachment(API_BASE, activeConversationId, attachmentId);
      setActiveAttachments((prev) => prev.filter((a) => a.id !== attachmentId));
    } catch (err) {
      setToast({
        id: String(Date.now()),
        tone: "error",
        message: formatRequestError(err, "Unable to remove attached PDF."),
      });
    } finally {
      setRemovingAttachmentId(null);
    }
  };

  const handleNewSession = () => {
    convAbortRef.current?.abort();
    convLoadSeqRef.current += 1;
    setConversationDetailLoading(false);
    askCoordinatorRef.current?.resetSession();
    clearSlowTimer();
    setLoading(false);
    setActiveMode("ask");
    setActiveConversationId(null);
    setMessages([]);
    setDraft("");
    setPendingAttachment(null);
    setAttachmentError(null);
    setActiveAttachments([]);
    setDrawerState({ citation: null, allCitations: [], answerText: "" });
  };

  const handleSelectConversation = (conversationId: string) => {
    if (!authUser) return;
    convAbortRef.current?.abort();
    const controller = new AbortController();
    convAbortRef.current = controller;
    const seq = ++convLoadSeqRef.current;

    askCoordinatorRef.current?.resetSession();
    clearSlowTimer();
    setLoading(false);
    setActiveMode("ask");
    setActiveConversationId(conversationId);
    setMessages([]);
    setPendingAttachment(null);
    setAttachmentError(null);
    setActiveAttachments([]);
    setDrawerState({ citation: null, allCitations: [], answerText: "" });
    setConversationDetailLoading(true);

    void getConversation(API_BASE, conversationId, controller.signal)
      .then((detail) => {
        if (seq !== convLoadSeqRef.current || controller.signal.aborted) return;
        const hydrated = hydrateConversationMessages(detail.messages);
        setMessages(hydrated);
        setActiveAttachments(detail.attachments ?? []);
      })
      .catch((err) => {
        if (seq !== convLoadSeqRef.current || controller.signal.aborted) return;
        if (err instanceof DOMException && err.name === "AbortError") return;
        setToast({
          id: String(Date.now()),
          tone: "error",
          message: formatRequestError(err, "Unable to load saved conversation."),
        });
      })
      .finally(() => {
        if (seq === convLoadSeqRef.current) {
          setConversationDetailLoading(false);
        }
      });
  };

  const handleRenameConversation = async (conversationId: string, title: string) => {
    const clean = title.trim();
    if (!clean) return;
    try {
      const updated = await renameConversation(API_BASE, conversationId, clean);
      setConversations((prev) =>
        prev.map((c) => (c.id === conversationId ? { ...c, title: updated.title } : c)),
      );
    } catch (err) {
      setToast({
        id: String(Date.now()),
        tone: "error",
        message: formatRequestError(err, "Unable to rename conversation."),
      });
    }
  };

  const handleDeleteConversation = async (conversationId: string) => {
    try {
      await deleteConversation(API_BASE, conversationId);
      setConversations((prev) => prev.filter((c) => c.id !== conversationId));
      if (activeConversationId === conversationId) {
        handleNewSession();
      }
    } catch (err) {
      setToast({
        id: String(Date.now()),
        tone: "error",
        message: formatRequestError(err, "Unable to delete conversation."),
      });
    }
  };

  const handleSelectTopic = (topicId: string | null) => {
    setSelectedTopicId(topicId);
    setLessonVariant("standard");
    setLessonError(null);
    setDrawerState({ citation: null, allCitations: [], answerText: "" });
  };

  const handleSelectSidebarTopic = (topicId: string, _fallbackPrompt: string) => {
    if (activeMode === "practice") {
      void ensureExercisesLoaded().then((loaded) => {
        const targetEx = getFirstUnsolvedForTopic(loaded, topicId, practiceProgress);
        if (targetEx) {
          setSelectedExerciseId(targetEx.id);
        }
      });
      return;
    }
    handleSelectTopic(topicId);
    setActiveMode("learn");
  };

  const handleOpenExercise = (exerciseId: string) => {
    void ensureExercisesLoaded().then((loaded) => {
      if (loaded.some((e) => e.id === exerciseId)) {
        setSelectedExerciseId(exerciseId);
      }
    });
    setActiveMode("practice");
    setDrawerState({ citation: null, allCitations: [], answerText: "" });
  };

  const handlePracticeProgressChange = (nextProgress: PracticeProgressMap) => {
    setLearnerState((prev) => ({
      ...prev,
      practiceProgress: nextProgress,
    }));
  };

  const handleSubmissionGraded = (entry: AttemptLogEntry) => {
    setLearnerState((prev) => ({
      ...prev,
      attemptLog: appendAttemptLog(prev.attemptLog, entry),
    }));
  };

  const handleClearHistory = () => {
    const nextState = clearAttemptHistory(learnerState);
    skipNextRemoteSaveRef.current = true;
    setLearnerState(nextState);
    setStorageCorrupted(false);
    if (authUser && cloudSyncRef.current?.isSynced()) {
      void cloudSyncRef.current.flushSaveNow(nextState);
    }
  };

  const handleResetAllProgress = () => {
    const empty = resetAllProgressState();
    skipNextRemoteSaveRef.current = true;
    setLearnerState(empty);
    setStorageCorrupted(false);
    setResetNonce((n) => n + 1);
    if (authUser && cloudSyncRef.current?.isSynced()) {
      void cloudSyncRef.current.flushSaveNow(empty);
    }
  };

  const handlePracticeTopic = (topicId: string) => {
    void ensureExercisesLoaded().then((loaded) => {
      const targetEx = getFirstUnsolvedForTopic(loaded, topicId, practiceProgress);
      if (targetEx) {
        setSelectedExerciseId(targetEx.id);
      }
    });
    setActiveMode("practice");
    setDrawerState({ citation: null, allCitations: [], answerText: "" });
  };

  const handleBackToLesson = (topicId: string) => {
    handleSelectTopic(topicId);
    setActiveMode("learn");
  };

  const handleOpenExerciseSource = async (exercise: Exercise) => {
    setPracticeSourceLoading(true);
    try {
      const params = new URLSearchParams({
        page_slug: exercise.source.page_slug,
        heading_path: exercise.source.heading_path,
      });
      const resp = await fetch(`${API_BASE}/sources/chunk?${params.toString()}`);
      if (!resp.ok) {
        const errBody = await resp.json().catch(() => null);
        throw new Error(
          extractApiErrorMessage(resp.status, errBody, "Could not load documentation source"),
        );
      }
      const citation = (await resp.json()) as Citation;
      setDrawerState({
        citation,
        allCitations: [citation],
        answerText: exercise.explanation,
      });
    } catch (err) {
      setToast({
        id: String(Date.now()),
        tone: "error",
        message: formatRequestError(err, "Unable to load documentation source."),
      });
    } finally {
      setPracticeSourceLoading(false);
    }
  };

  const solvedPracticeCount = Object.values(practiceProgress).filter(
    (rec) => rec.status !== "unsolved",
  ).length;
  const totalPracticeCount = practiceExercises?.length ?? DEFAULT_EXERCISE_COUNT;

  const handleContinueAsGuest = () => {
    try {
      window.localStorage.setItem("qt-session-mode", "guest");
    } catch {
      // Ignore storage errors cleanly.
    }
    writeHadSessionHint(false);
    setHadSessionHint(false);
    setSessionMode("guest");
    setActiveMode("ask");
  };

  const handleOpenLanding = () => {
    try {
      window.localStorage.removeItem("qt-session-mode");
    } catch {
      // Ignore storage errors cleanly.
    }
    setDrawerState({ citation: null, allCitations: [], answerText: "" });
    setSessionMode("landing");
  };

  const handleSignInWithGoogle = () => {
    if (!authEnabled) return;
    window.location.assign(getGoogleLoginUrl(API_BASE));
  };

  const handleSignOut = () => {
    convAbortRef.current?.abort();
    convLoadSeqRef.current += 1;
    setConversationDetailLoading(false);
    cloudSyncRef.current?.reset();
    void logoutUser(API_BASE);
    setAuthUser(null);
    setAuthStatus("ready");
    setConversations([]);
    setActiveConversationId(null);
    setMessages([]);
    setPendingAttachment(null);
    setAttachmentError(null);
    setActiveAttachments([]);
    skipNextLocalSaveRef.current = true;
    skipNextRemoteSaveRef.current = true;
    const empty = resetAllProgressState();
    setLearnerState(empty);
    setResetNonce((n) => n + 1);
    try {
      window.localStorage.removeItem(LEARNER_STATE_STORAGE_KEY);
      window.localStorage.removeItem("qt-session-mode");
    } catch {
      // Ignore storage errors cleanly.
    }
    writeHadSessionHint(false);
    setHadSessionHint(false);
    setDrawerState({ citation: null, allCitations: [], answerText: "" });
    setSessionMode("landing");
  };

  const handleOpenPrivacy = () => {
    if (typeof window !== "undefined") {
      window.history.pushState(null, "", "/privacy");
    }
    setShowPrivacy(true);
  };

  const handleClosePrivacy = () => {
    if (typeof window !== "undefined") {
      window.history.pushState(null, "", "/");
    }
    setShowPrivacy(false);
  };

  if (showPrivacy) {
    return (
      <>
        <Suspense
          fallback={
            <div className="flex min-h-screen items-center justify-center bg-bg p-8">
              <LatticeLoader label="Loading" showTimer={false} className="text-ink" />
            </div>
          }
        >
          <PrivacyView
            theme={theme}
            onToggleTheme={() => setTheme((t) => (t === "dark" ? "light" : "dark"))}
            onBack={handleClosePrivacy}
          />
        </Suspense>
        <Toast toast={toast} onDismiss={() => setToast(null)} />
      </>
    );
  }

  if (shouldShowSessionCheckScreen(sessionMode, authStatus, hadSessionHint)) {
    return (
      <>
        <div
          role="status"
          aria-live="polite"
          className="flex min-h-screen flex-col items-center justify-center gap-3 bg-bg p-8 text-ink"
        >
          <Loader2 className="h-6 w-6 animate-spin text-accent" aria-hidden="true" />
          <span className="text-body-sm text-ink-muted">Checking session...</span>
        </div>
        <Toast toast={toast} onDismiss={() => setToast(null)} />
      </>
    );
  }

  if (sessionMode === "landing") {
    return (
      <>
        <Suspense
          fallback={
            <div className="flex min-h-screen items-center justify-center bg-bg p-8">
              <LatticeLoader label="Loading" showTimer={false} className="text-ink" />
            </div>
          }
        >
          <LandingView
            theme={theme}
            onToggleTheme={() => setTheme((t) => (t === "dark" ? "light" : "dark"))}
            onContinueAsGuest={handleContinueAsGuest}
            authEnabled={authEnabled}
            authChecking={authStatus === "loading"}
            onSignInWithGoogle={handleSignInWithGoogle}
            authError={authError}
            onDismissAuthError={() => setAuthError(null)}
            onOpenPrivacy={handleOpenPrivacy}
          />
        </Suspense>
        <Toast toast={toast} onDismiss={() => setToast(null)} />
      </>
    );
  }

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
      solvedPracticeCount={solvedPracticeCount}
      totalPracticeCount={totalPracticeCount}
      onSelectSidebarTopic={handleSelectSidebarTopic}
      ingestedPageCount={ingestedPageCount}
      onOpenLanding={handleOpenLanding}
      authEnabled={authEnabled}
      authUser={authUser}
      authStatus={authStatus}
      onRetryAuth={handleRetryAuth}
      onSignInWithGoogle={handleSignInWithGoogle}
      onSignOut={handleSignOut}
      onOpenPrivacy={handleOpenPrivacy}
      conversations={conversations}
      activeConversationId={activeConversationId}
      conversationsLoading={conversationsLoading}
      onSelectConversation={handleSelectConversation}
      onRenameConversation={handleRenameConversation}
      onDeleteConversation={handleDeleteConversation}
    >
      <Suspense
        fallback={
          <div className="flex flex-1 items-center justify-center p-8">
            <LatticeLoader label="Loading view" showTimer={false} className="text-ink" />
          </div>
        }
      >
        {activeMode === "progress" ? (
          practiceExercises === null ? (
            <div className="flex flex-1 items-center justify-center p-8">
              <LatticeLoader label="Loading progress" showTimer={false} className="text-ink" />
            </div>
          ) : (
            <ProgressView
              topics={topics}
              exercises={practiceExercises}
              completedTopicIds={completedTopicIds}
              practiceProgress={practiceProgress}
              attemptLog={attemptLog}
              storageAvailable={storageAvailable}
              storageCorrupted={storageCorrupted}
              onOpenLesson={handleBackToLesson}
              onPracticeTopic={handlePracticeTopic}
              onOpenExercise={handleOpenExercise}
              onClearHistory={handleClearHistory}
              onResetAllProgress={handleResetAllProgress}
            />
          )
        ) : activeMode === "practice" ? (
          practiceExercises === null ? (
            <div className="flex flex-1 items-center justify-center p-8">
              <LatticeLoader label="Loading practice" showTimer={false} className="text-ink" />
            </div>
          ) : (
            <PracticeView
              key={resetNonce}
              exercises={practiceExercises}
              topics={topics}
              selectedExerciseId={selectedExerciseId}
              onSelectExercise={setSelectedExerciseId}
              progress={practiceProgress}
              onProgressChange={handlePracticeProgressChange}
              onSubmissionGraded={handleSubmissionGraded}
              onBackToLesson={handleBackToLesson}
              onOpenSource={handleOpenExerciseSource}
              sourceLoading={practiceSourceLoading}
            />
          )
        ) : activeMode === "learn" ? (
          <LearnView
            topics={topics}
            curriculumLoading={curriculumLoading}
            curriculumError={curriculumError}
            onRetryCurriculum={fetchCurriculum}
            selectedTopicId={selectedTopicId}
            onSelectTopic={handleSelectTopic}
            completedTopicIds={completedTopicIds}
            onCompleteTopic={(tid) =>
              setLearnerState((prev) => ({
                ...prev,
                completedTopicIds: toggleTopicCompleted(prev.completedTopicIds, tid),
              }))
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
            onPracticeTopic={handlePracticeTopic}
            onOpenCitation={(citation, allCitations, answerText) =>
              setDrawerState({ citation, allCitations, answerText })
            }
            activeCitation={drawerState.citation}
          />
        ) : conversationDetailLoading ? (
          <div className="flex flex-1 items-center justify-center p-8">
            <LatticeLoader label="Loading conversation" showTimer={false} className="text-ink" />
          </div>
        ) : (
          <ChatView
            messages={messages}
            draft={draft}
            onDraftChange={setDraft}
            loading={loading}
            slowRequest={slowRequest}
            onSubmit={submitQuestion}
            onRetry={submitQuestion}
            onOpenCitation={(citation, allCitations, answerText) =>
              setDrawerState({ citation, allCitations, answerText })
            }
            activeCitation={drawerState.citation}
            isAuthenticated={Boolean(authUser)}
            pendingAttachment={pendingAttachment}
            onSelectPdfFile={(file) => {
              void handleSelectPdfFile(file);
            }}
            onClearPendingAttachment={() => {
              setPendingAttachment(null);
            }}
            extractingPdf={extractingPdf}
            attachmentError={attachmentError}
            onDismissAttachmentError={() => setAttachmentError(null)}
            activeAttachments={activeAttachments}
            removingAttachmentId={removingAttachmentId}
            onRemoveSavedAttachment={(attId) => {
              void handleRemoveSavedAttachment(attId);
            }}
          />
        )}
      </Suspense>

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
