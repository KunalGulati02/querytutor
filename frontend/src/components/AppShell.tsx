import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import {
  BookOpen,
  Check,
  ChevronDown,
  ChevronRight,
  Code2,
  Compass,
  History,
  Library,
  LogIn,
  LogOut,
  Menu,
  MessageSquare,
  Moon,
  MoreHorizontal,
  PanelLeftClose,
  PanelLeftOpen,
  Pencil,
  Plus,
  RefreshCw,
  Shield,
  Sun,
  Trash2,
  X,
} from "lucide-react";
import type { AuthStatus, AuthUser } from "../auth";
import type { ConversationSummary } from "../conversations";
import type { CurriculumTopic } from "../types/api";
import PillNav, { type PillNavItem } from "./PillNav";
import SquishSwitch from "./SquishSwitch";
import { Button, Chip } from "./ui";

export type AppMode = "ask" | "learn" | "practice" | "progress";

export interface CurriculumTopicItem {
  id: string;
  label: string;
  starterPrompt: string;
}

export const DEFAULT_TOPICS: CurriculumTopicItem[] = [
  { id: "select", label: "1. SELECT", starterPrompt: "How does SELECT work in SQLite?" },
  { id: "where", label: "2. WHERE", starterPrompt: "How does the WHERE clause filter rows in SELECT?" },
  { id: "order-limit", label: "3. ORDER BY & LIMIT", starterPrompt: "How do ORDER BY and LIMIT work in SQLite?" },
  { id: "aggregates", label: "4. Aggregates", starterPrompt: "What built-in aggregate functions does SQLite provide?" },
  { id: "group-by-having", label: "5. GROUP BY & HAVING", starterPrompt: "How do GROUP BY and HAVING differ in SELECT?" },
  { id: "joins", label: "6. JOINs", starterPrompt: "How do INNER JOIN and LEFT JOIN work in SQLite?" },
  { id: "subqueries", label: "7. Subqueries and CTEs", starterPrompt: "What is a CTE and how does WITH work?" },
  { id: "dml", label: "8. INSERT UPDATE DELETE", starterPrompt: "How does INSERT, UPDATE, and DELETE work in SQLite?" },
  { id: "indexes", label: "9. Indexes", starterPrompt: "What are indexes and how does CREATE INDEX work?" },
  { id: "transactions", label: "10. Transactions", starterPrompt: "How do I roll back a transaction in SQLite?" },
];

interface AppShellProps {
  theme: "light" | "dark";
  onToggleTheme: () => void;
  activeMode: AppMode;
  onChangeMode: (mode: AppMode) => void;
  onNewSession: () => void;
  topics: CurriculumTopic[];
  selectedTopicId: string | null;
  completedTopicIds: string[];
  solvedPracticeCount?: number;
  totalPracticeCount?: number;
  onSelectSidebarTopic: (topicId: string, fallbackPrompt: string) => void;
  ingestedPageCount?: number | null;
  onOpenLanding?: () => void;
  authEnabled?: boolean;
  authUser?: AuthUser | null;
  authStatus?: AuthStatus;
  onRetryAuth?: () => void;
  onSignInWithGoogle?: () => void;
  onSignOut?: () => void;
  onOpenPrivacy?: () => void;
  defaultProfileMenuOpen?: boolean;
  defaultSidebarOpen?: boolean;
  conversations?: ConversationSummary[];
  activeConversationId?: string | null;
  conversationsLoading?: boolean;
  onSelectConversation?: (conversationId: string) => void;
  onRenameConversation?: (conversationId: string, title: string) => Promise<void> | void;
  onDeleteConversation?: (conversationId: string) => Promise<void> | void;
  defaultRecentChatsOpen?: boolean;
  defaultTopicsOpen?: boolean;
  children: ReactNode;
}

export function getDefaultTopicsOpenForMode(mode: AppMode): boolean {
  return mode !== "ask";
}

export function resolveRailShortcutState(section: "recent" | "topics"): {
  sidebarOpen: boolean;
  recentChatsOpen?: boolean;
  topicsOpen?: boolean;
} {
  if (section === "recent") {
    return { sidebarOpen: true, recentChatsOpen: true };
  }
  return { sidebarOpen: true, topicsOpen: true };
}

export function shouldDismissProfileMenuOnPointerDown(
  target: Node | null,
  containers: Array<{ contains: (node: Node) => boolean } | null>,
): boolean {
  if (!target) return false;
  return !containers.some((c) => Boolean(c && c.contains(target)));
}

export function shouldDismissProfileMenuOnKeyDown(key: string): boolean {
  return key === "Escape";
}

function getInitials(user: AuthUser): string {
  const source = (user.name || user.email || "U").trim();
  const parts = source.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

export function AppShell({
  theme,
  onToggleTheme,
  activeMode,
  onChangeMode,
  onNewSession,
  topics,
  selectedTopicId,
  completedTopicIds,
  solvedPracticeCount = 0,
  totalPracticeCount = 25,
  onSelectSidebarTopic,
  onOpenLanding,
  authEnabled = false,
  authUser = null,
  authStatus = "ready",
  onRetryAuth,
  onSignInWithGoogle,
  onSignOut,
  onOpenPrivacy,
  defaultProfileMenuOpen = false,
  defaultSidebarOpen = true,
  conversations = [],
  activeConversationId = null,
  conversationsLoading = false,
  onSelectConversation,
  onRenameConversation,
  onDeleteConversation,
  defaultRecentChatsOpen = true,
  defaultTopicsOpen,
  children,
}: AppShellProps) {
  const [sidebarOpen, setSidebarOpen] = useState(defaultSidebarOpen);
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [avatarFailed, setAvatarFailed] = useState(false);
  const [profileMenuOpen, setProfileMenuOpen] = useState(defaultProfileMenuOpen);
  const [recentChatsOpen, setRecentChatsOpen] = useState(defaultRecentChatsOpen);
  const [topicsOpen, setTopicsOpen] = useState(
    defaultTopicsOpen ?? getDefaultTopicsOpenForMode(activeMode),
  );
  const [openChatMenuId, setOpenChatMenuId] = useState<string | null>(null);
  const [renamingChatId, setRenamingChatId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const firstModeRenderRef = useRef(true);
  const desktopProfileRef = useRef<HTMLDivElement | null>(null);
  const mobileProfileRef = useRef<HTMLDivElement | null>(null);
  const menuButtonRef = useRef<HTMLButtonElement | null>(null);
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);
  const wasMobileDrawerOpenRef = useRef(false);
  const restoreFocusOnCloseRef = useRef(false);

  useEffect(() => {
    if (firstModeRenderRef.current) {
      firstModeRenderRef.current = false;
      return;
    }
    if (activeMode === "ask") {
      setTopicsOpen(false);
    } else if (activeMode === "learn") {
      setTopicsOpen(true);
    }
  }, [activeMode]);

  useEffect(() => {
    if (!openChatMenuId) return;
    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && target.closest(`[data-chat-menu-root="${openChatMenuId}"]`)) {
        return;
      }
      setOpenChatMenuId(null);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setOpenChatMenuId(null);
      }
    };
    document.addEventListener("mousedown", handlePointerDown);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [openChatMenuId]);

  const commitRename = (conversationId: string, originalTitle: string) => {
    const trimmed = renameDraft.trim();
    setRenamingChatId(null);
    if (!trimmed || trimmed === originalTitle) {
      return;
    }
    void onRenameConversation?.(conversationId, trimmed);
  };

  const dismissMobileDrawer = useCallback(() => {
    restoreFocusOnCloseRef.current = true;
    setMobileDrawerOpen(false);
    setProfileMenuOpen(false);
  }, []);

  const toggleDesktopSidebar = useCallback(() => {
    setProfileMenuOpen(false);
    setSidebarOpen((v) => !v);
  }, []);

  const openRailSection = useCallback((section: "recent" | "topics") => {
    const next = resolveRailShortcutState(section);
    setProfileMenuOpen(false);
    setSidebarOpen(next.sidebarOpen);
    if (next.recentChatsOpen !== undefined) setRecentChatsOpen(next.recentChatsOpen);
    if (next.topicsOpen !== undefined) setTopicsOpen(next.topicsOpen);
  }, []);

  useEffect(() => {
    if (!profileMenuOpen) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (
        shouldDismissProfileMenuOnPointerDown(event.target as Node | null, [
          desktopProfileRef.current,
          mobileProfileRef.current,
        ])
      ) {
        setProfileMenuOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (shouldDismissProfileMenuOnKeyDown(event.key)) {
        event.preventDefault();
        setProfileMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", handlePointerDown);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [profileMenuOpen]);

  useEffect(() => {
    if (mobileDrawerOpen) {
      wasMobileDrawerOpenRef.current = true;
      closeButtonRef.current?.focus();
      const handleKeyDown = (event: KeyboardEvent) => {
        if (event.key === "Escape" && !profileMenuOpen) {
          event.preventDefault();
          dismissMobileDrawer();
        }
      };
      window.addEventListener("keydown", handleKeyDown);
      return () => window.removeEventListener("keydown", handleKeyDown);
    }

    if (wasMobileDrawerOpenRef.current) {
      wasMobileDrawerOpenRef.current = false;
      if (restoreFocusOnCloseRef.current) {
        restoreFocusOnCloseRef.current = false;
        menuButtonRef.current?.focus();
      }
    }
  }, [mobileDrawerOpen, profileMenuOpen, dismissMobileDrawer]);

  const completedSet = new Set(completedTopicIds);
  const sidebarTopics: CurriculumTopicItem[] =
    topics.length > 0
      ? topics.map((t) => {
        const match = DEFAULT_TOPICS.find((p) => p.id === t.id);
        return {
          id: t.id,
          label: `${t.order}. ${t.title}`,
          starterPrompt: match?.starterPrompt ?? `How does ${t.title} work in SQLite?`,
        };
      })
      : DEFAULT_TOPICS;

  const renderProfilePopover = (positionClass: string) => {
    if (!authUser || !profileMenuOpen) return null;
    return (
      <div
        role="menu"
        aria-label="Account menu"
        className={`absolute z-50 overflow-hidden rounded-lg border border-border bg-surface-card dark:bg-surface-high shadow-md ${positionClass}`}
      >
        <div className="flex items-center gap-3 p-3">
          {authUser.avatar_url && !avatarFailed ? (
            <img
              src={authUser.avatar_url}
              alt={authUser.name || authUser.email}
              referrerPolicy="no-referrer"
              onError={() => setAvatarFailed(true)}
              className="h-9 w-9 shrink-0 rounded-full border border-border object-cover"
            />
          ) : (
            <span
              aria-hidden="true"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-border bg-accent-tint text-label-sm font-medium text-accent-tint-text"
            >
              {getInitials(authUser)}
            </span>
          )}
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <p
              className="text-body-sm font-medium text-ink truncate"
              title={authUser.name || authUser.email}
            >
              {authUser.name || authUser.email}
            </p>
            <p
              className="text-label-sm text-ink-subtle truncate"
              title={authUser.email}
            >
              {authUser.email}
            </p>
          </div>
        </div>

        <div className="border-t border-border p-2 flex flex-col gap-1">
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setProfileMenuOpen(false);
              setMobileDrawerOpen(false);
              onOpenPrivacy?.();
            }}
            className="flex w-full items-center gap-3 rounded-md px-3 py-2 text-left text-body-sm font-medium text-ink transition-colors hover:bg-surface-high dark:hover:bg-surface-highest focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            <Shield className="h-4 w-4 shrink-0 text-ink-muted" aria-hidden="true" />
            <span>Privacy policy</span>
          </button>

          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setProfileMenuOpen(false);
              setMobileDrawerOpen(false);
              if (onSignOut) {
                onSignOut();
              } else {
                onOpenLanding?.();
              }
            }}
            aria-label="Sign out"
            className="flex w-full items-center gap-3 rounded-md px-3 py-2 text-left text-body-sm font-medium text-error-tint-text transition-colors hover:bg-error-tint focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            <LogOut className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>Sign out</span>
          </button>
        </div>
      </div>
    );
  };

  const renderSidebarContent = (isMobileDrawer: boolean) => (
    <div className="flex h-full flex-col justify-between bg-surface-low border-r border-border">
      <div className="flex flex-col gap-3 p-4 border-b border-border">
        <div className="flex items-center justify-between gap-2 min-w-0">
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <div className="h-8 w-8 shrink-0 overflow-hidden rounded-md border border-border">
              <img
                src="/logo.jpg"
                alt=""
                className="h-full w-full object-cover"
              />
            </div>
            <span className="text-headline-md text-ink min-w-0 truncate">QueryTutor</span>
          </div>
          {isMobileDrawer ? (
            <button
              ref={closeButtonRef}
              type="button"
              onClick={dismissMobileDrawer}
              aria-label="Close menu"
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-surface-card border border-border text-ink hover:bg-surface-high focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          ) : (
            <button
              type="button"
              onClick={toggleDesktopSidebar}
              aria-label="Collapse sidebar"
              title="Collapse sidebar"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-ink-muted hover:bg-surface-high hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              <PanelLeftClose className="h-4 w-4" aria-hidden="true" />
            </button>
          )}
        </div>

        <Button
          variant="primary"
          size="md"
          onClick={() => {
            onNewSession();
            setMobileDrawerOpen(false);
          }}
          className="w-full"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          <span>New Session</span>
        </Button>
      </div>

      <div className="flex-1 overflow-y-auto px-3 py-4 flex flex-col gap-6">
        <div className="flex flex-col gap-1">
          <div className="px-2 pb-1 font-mono text-label-sm uppercase text-ink-subtle">
            Workspace
          </div>
          <div className="flex flex-col gap-1">
            <button
              type="button"
              onClick={() => {
                onChangeMode("ask");
                setMobileDrawerOpen(false);
              }}
              className={`flex min-h-10 w-full items-center justify-between rounded-md px-3 py-2 text-left text-body-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${activeMode === "ask"
                ? "bg-surface font-medium text-accent"
                : "text-ink-muted hover:bg-surface-high hover:text-ink"
                }`}
            >
              <span className="flex items-center gap-2">
                <MessageSquare className="h-4 w-4" aria-hidden="true" />
                <span>Ask Docs</span>
              </span>
              {activeMode === "ask" && <Chip tone="accent">Active</Chip>}
            </button>

            <button
              type="button"
              onClick={() => {
                onChangeMode("learn");
                setMobileDrawerOpen(false);
              }}
              className={`flex min-h-10 w-full items-center justify-between rounded-md px-3 py-2 text-left text-body-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${activeMode === "learn"
                ? "bg-surface font-medium text-accent"
                : "text-ink-muted hover:bg-surface-high hover:text-ink"
                }`}
            >
              <span className="flex items-center gap-2">
                <BookOpen className="h-4 w-4" aria-hidden="true" />
                <span>Learn</span>
              </span>
              <Chip tone={activeMode === "learn" ? "accent" : "neutral"}>
                {completedTopicIds.length}/{sidebarTopics.length}
              </Chip>
            </button>

            <button
              type="button"
              onClick={() => {
                onChangeMode("practice");
                setMobileDrawerOpen(false);
              }}
              className={`flex min-h-10 w-full items-center justify-between rounded-md px-3 py-2 text-left text-body-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${activeMode === "practice"
                ? "bg-surface font-medium text-accent"
                : "text-ink-muted hover:bg-surface-high hover:text-ink"
                }`}
            >
              <span className="flex items-center gap-2">
                <Code2 className="h-4 w-4" aria-hidden="true" />
                <span>Practice Arena</span>
              </span>
              <Chip tone={activeMode === "practice" ? "accent" : "neutral"}>
                {solvedPracticeCount}/{totalPracticeCount}
              </Chip>
            </button>
            <button
              type="button"
              onClick={() => {
                onChangeMode("progress");
                setMobileDrawerOpen(false);
              }}
              className={`flex min-h-10 w-full items-center justify-between rounded-md px-3 py-2 text-left text-body-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${activeMode === "progress"
                ? "bg-surface font-medium text-accent"
                : "text-ink-muted hover:bg-surface-high hover:text-ink"
                }`}
            >
              <span className="flex items-center gap-2">
                <Compass className="h-4 w-4" aria-hidden="true" />
                <span>Progress</span>
              </span>
              <Chip tone={activeMode === "progress" ? "accent" : "neutral"}>
                {completedTopicIds.length}/{sidebarTopics.length}
              </Chip>
            </button>
          </div>
        </div>

        <div className="flex flex-col gap-1">
          <button
            type="button"
            aria-expanded={recentChatsOpen}
            onClick={() => setRecentChatsOpen((v) => !v)}
            className="flex w-full items-center justify-between rounded-md px-2 py-1 text-left font-mono text-label-sm uppercase text-ink-subtle transition-colors hover:bg-surface-high hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            <span>Recent Chats</span>
            {recentChatsOpen ? (
              <ChevronDown className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            )}
          </button>

          {recentChatsOpen && (
            <div className="flex flex-col gap-1">
              {!authUser ? (
                <p className="px-2 py-1.5 text-body-sm text-ink-subtle">
                  Sign in to save chat history
                </p>
              ) : conversationsLoading && conversations.length === 0 ? (
                <p className="px-2 py-1.5 text-body-sm text-ink-subtle">
                  Loading chats...
                </p>
              ) : conversations.length === 0 ? (
                <p className="px-2 py-1.5 text-body-sm text-ink-subtle">
                  No saved chats yet
                </p>
              ) : (
                <nav aria-label="Recent chats" className="flex flex-col gap-1">
                  {conversations.map((conv) => {
                    const isSelected = activeMode === "ask" && activeConversationId === conv.id;
                    const isMenuOpen = openChatMenuId === conv.id;
                    const isRenaming = renamingChatId === conv.id;

                    if (isRenaming) {
                      return (
                        <div key={conv.id} className="px-1 py-0.5">
                          <input
                            type="text"
                            autoFocus
                            value={renameDraft}
                            maxLength={120}
                            aria-label={`Rename ${conv.title}`}
                            onChange={(e) => setRenameDraft(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") {
                                e.preventDefault();
                                commitRename(conv.id, conv.title);
                              } else if (e.key === "Escape") {
                                e.preventDefault();
                                setRenamingChatId(null);
                              }
                            }}
                            onBlur={() => commitRename(conv.id, conv.title)}
                            className="w-full rounded-md border border-accent bg-surface-card px-2 py-1.5 text-body-sm text-ink focus:outline-none focus:ring-2 focus:ring-accent"
                          />
                        </div>
                      );
                    }

                    return (
                      <div
                        key={conv.id}
                        data-chat-menu-root={conv.id}
                        className={`group relative flex items-center rounded-md transition-colors ${
                          isSelected
                            ? "bg-surface text-accent"
                            : "text-ink-muted hover:bg-surface-high hover:text-ink"
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            setOpenChatMenuId(null);
                            onSelectConversation?.(conv.id);
                            setMobileDrawerOpen(false);
                          }}
                          title={conv.title}
                          className={`flex min-h-9 lg:min-h-8 min-w-0 flex-1 items-center gap-2 rounded-md px-3 py-1.5 text-left text-body-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                            isSelected ? "font-medium text-accent" : ""
                          }`}
                        >
                          <MessageSquare className="h-3.5 w-3.5 shrink-0 opacity-70" aria-hidden="true" />
                          <span className="truncate">{conv.title}</span>
                        </button>

                        <button
                          type="button"
                          aria-haspopup="menu"
                          aria-expanded={isMenuOpen}
                          aria-label={`Chat options for ${conv.title}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            setOpenChatMenuId((cur) => (cur === conv.id ? null : conv.id));
                          }}
                          className={`mr-1 flex h-7 w-7 shrink-0 items-center justify-center rounded text-ink-subtle transition-opacity hover:bg-surface hover:text-ink focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                            isMenuOpen ? "opacity-100 text-ink" : "opacity-0 group-hover:opacity-100"
                          }`}
                        >
                          <MoreHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>

                        {isMenuOpen && (
                          <div
                            role="menu"
                            aria-label={`Actions for ${conv.title}`}
                            className="absolute right-1 top-full z-40 mt-1 w-36 overflow-hidden rounded-md border border-border bg-surface-card dark:bg-surface-high p-1 shadow-lg"
                          >
                            <button
                              type="button"
                              role="menuitem"
                              onClick={() => {
                                setOpenChatMenuId(null);
                                setRenamingChatId(conv.id);
                                setRenameDraft(conv.title);
                              }}
                              className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-body-sm text-ink hover:bg-surface-high dark:hover:bg-surface-highest focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                            >
                              <Pencil className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                              <span>Rename</span>
                            </button>
                            <button
                              type="button"
                              role="menuitem"
                              onClick={() => {
                                setOpenChatMenuId(null);
                                void onDeleteConversation?.(conv.id);
                              }}
                              className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-body-sm text-danger hover:bg-danger/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                            >
                              <Trash2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                              <span>Delete</span>
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </nav>
              )}
            </div>
          )}
        </div>

        <div className="flex flex-col gap-1">
          <button
            type="button"
            aria-expanded={topicsOpen}
            onClick={() => setTopicsOpen((v) => !v)}
            className="flex w-full items-center justify-between rounded-md px-2 py-1 text-left font-mono text-label-sm uppercase text-ink-subtle transition-colors hover:bg-surface-high hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            <span className="flex items-center gap-2">
              <span>SQLite Topics</span>
              <Chip tone="neutral">
                {completedTopicIds.length}/{sidebarTopics.length}
              </Chip>
            </span>
            {topicsOpen ? (
              <ChevronDown className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            )}
          </button>

          {topicsOpen && (
            <nav aria-label="SQLite curriculum topics" className="flex flex-col gap-1">
              {sidebarTopics.map((topic) => {
                const isSelected = activeMode === "learn" && selectedTopicId === topic.id;
                const isDone = completedSet.has(topic.id);
                return (
                  <button
                    key={topic.id}
                    type="button"
                    onClick={() => {
                      onSelectSidebarTopic(topic.id, topic.starterPrompt);
                      setMobileDrawerOpen(false);
                    }}
                    className={`flex min-h-10 lg:min-h-8 w-full items-center justify-between rounded-md px-3 py-2 lg:py-1.5 text-left text-body-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${isSelected
                      ? "bg-surface-high font-medium text-ink"
                      : "text-ink-muted hover:bg-surface-high hover:text-ink"
                      }`}
                  >
                    <span className="truncate">{topic.label}</span>
                    {isDone ? (
                      <Check className="h-4 w-4 shrink-0 text-success" aria-label="Completed" />
                    ) : (
                      <BookOpen className="h-4 w-4 shrink-0 text-ink-subtle" aria-hidden="true" />
                    )}
                  </button>
                );
              })}
            </nav>
          )}
        </div>
      </div>

      <div
        ref={isMobileDrawer ? mobileProfileRef : desktopProfileRef}
        className="relative flex flex-col gap-2 border-t border-border bg-surface p-4"
      >
        {renderProfilePopover("bottom-full left-3 right-3 mb-2")}

        <div className="flex items-center justify-between gap-2">
          {authUser ? (
            <button
              type="button"
              aria-haspopup="menu"
              aria-expanded={profileMenuOpen}
              onClick={() => setProfileMenuOpen((v) => !v)}
              className="flex flex-1 min-w-0 items-center gap-2.5 rounded-md px-1.5 py-1 text-left transition-colors hover:bg-surface-high focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              {authUser.avatar_url && !avatarFailed ? (
                <img
                  src={authUser.avatar_url}
                  alt={authUser.name || authUser.email}
                  referrerPolicy="no-referrer"
                  onError={() => setAvatarFailed(true)}
                  className="h-8 w-8 shrink-0 rounded-full border border-border object-cover"
                />
              ) : (
                <span
                  aria-label={authUser.name || authUser.email}
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-border bg-accent-soft text-label-sm font-medium text-accent"
                >
                  {getInitials(authUser)}
                </span>
              )}
              <span className="text-body-sm font-medium text-ink truncate">
                {authUser.name || authUser.email}
              </span>
            </button>
          ) : authStatus === "loading" ? (
            <div className="flex flex-col min-w-0 flex-1">
              <span className="text-body-sm font-medium text-ink truncate">QueryTutor</span>
              <span className="font-mono text-label-sm text-ink-subtle truncate">
                Checking session...
              </span>
            </div>
          ) : authStatus === "error" ? (
            <div className="flex flex-col min-w-0 flex-1">
              <span className="text-body-sm font-medium text-ink truncate">QueryTutor</span>
              <span className="text-label-sm text-error-tint-text truncate">
                Session unavailable
              </span>
            </div>
          ) : (
            <div className="flex flex-col min-w-0 flex-1">
              <span className="text-body-sm font-medium text-ink truncate">QueryTutor</span>
              <span className="font-mono text-label-sm text-ink-subtle truncate">Guest</span>
            </div>
          )}

          <div className="flex items-center gap-2 shrink-0">
            <Sun
              className={`h-3.5 w-3.5 ${theme === "light" ? "text-accent" : "text-ink-subtle"}`}
              aria-hidden="true"
            />
            <SquishSwitch
              checked={theme === "dark"}
              onChange={() => onToggleTheme()}
              width={44}
              height={24}
              radius={12}
              ariaLabel={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
            />
            <Moon
              className={`h-3.5 w-3.5 ${theme === "dark" ? "text-accent" : "text-ink-subtle"}`}
              aria-hidden="true"
            />
          </div>
        </div>
        {!authUser && authStatus === "error" && onRetryAuth && (
          <Button
            variant="secondary"
            size="sm"
            onClick={() => onRetryAuth()}
            className="w-full justify-center"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Retry</span>
          </Button>
        )}
        {!authUser && authStatus === "ready" && authEnabled && onSignInWithGoogle && (
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              onSignInWithGoogle();
              setMobileDrawerOpen(false);
            }}
            className="w-full justify-center"
          >
            <span>Sign in with Google</span>
          </Button>
        )}
      </div>
    </div>
  );

  const renderCollapsedRail = () => (
    <div className="flex h-full w-16 flex-col items-center border-r border-border bg-surface-low px-2 py-3">
      <div className="flex w-full flex-col items-center gap-2">
        <button
          type="button"
          onClick={toggleDesktopSidebar}
          aria-label="Expand sidebar"
          title="Expand sidebar"
          className="flex h-10 w-10 items-center justify-center rounded-md text-ink-muted transition-colors hover:bg-surface-high hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          <PanelLeftOpen className="h-4 w-4" aria-hidden="true" />
        </button>

        <button
          type="button"
          onClick={onNewSession}
          aria-label="New Session"
          title="New Session"
          className="flex h-10 w-10 items-center justify-center rounded-md bg-accent text-accent-text transition-colors hover:bg-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-bg"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
        </button>

        <div className="my-1 w-8 border-t border-border" />

        <button
          type="button"
          onClick={() => onChangeMode("ask")}
          aria-label="Ask Docs"
          title="Ask Docs"
          className={`flex h-10 w-10 items-center justify-center rounded-md transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
            activeMode === "ask"
              ? "bg-surface text-accent"
              : "text-ink-muted hover:bg-surface-high hover:text-ink"
          }`}
        >
          <MessageSquare className="h-4 w-4" aria-hidden="true" />
        </button>

        <button
          type="button"
          onClick={() => onChangeMode("learn")}
          aria-label="Learn"
          title="Learn"
          className={`flex h-10 w-10 items-center justify-center rounded-md transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
            activeMode === "learn"
              ? "bg-surface text-accent"
              : "text-ink-muted hover:bg-surface-high hover:text-ink"
          }`}
        >
          <BookOpen className="h-4 w-4" aria-hidden="true" />
        </button>

        <button
          type="button"
          onClick={() => onChangeMode("practice")}
          aria-label="Practice Arena"
          title="Practice Arena"
          className={`flex h-10 w-10 items-center justify-center rounded-md transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
            activeMode === "practice"
              ? "bg-surface text-accent"
              : "text-ink-muted hover:bg-surface-high hover:text-ink"
          }`}
        >
          <Code2 className="h-4 w-4" aria-hidden="true" />
        </button>

        <button
          type="button"
          onClick={() => onChangeMode("progress")}
          aria-label="Progress"
          title="Progress"
          className={`flex h-10 w-10 items-center justify-center rounded-md transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
            activeMode === "progress"
              ? "bg-surface text-accent"
              : "text-ink-muted hover:bg-surface-high hover:text-ink"
          }`}
        >
          <Compass className="h-4 w-4" aria-hidden="true" />
        </button>

        <div className="my-1 w-8 border-t border-border" />

        <button
          type="button"
          onClick={() => openRailSection("recent")}
          aria-label="Recent chats"
          title="Recent chats"
          className="flex h-10 w-10 items-center justify-center rounded-md text-ink-muted transition-colors hover:bg-surface-high hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          <History className="h-4 w-4" aria-hidden="true" />
        </button>

        <button
          type="button"
          onClick={() => openRailSection("topics")}
          aria-label="SQLite topics"
          title="SQLite topics"
          className="flex h-10 w-10 items-center justify-center rounded-md text-ink-muted transition-colors hover:bg-surface-high hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          <Library className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      <div className="mt-auto flex w-full flex-col items-center gap-2 pt-3 border-t border-border">
        <button
          type="button"
          onClick={() => onToggleTheme()}
          aria-label={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
          title={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
          className="flex h-10 w-10 items-center justify-center rounded-md text-ink-muted transition-colors hover:bg-surface-high hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          {theme === "dark" ? (
            <Sun className="h-4 w-4 text-accent" aria-hidden="true" />
          ) : (
            <Moon className="h-4 w-4 text-ink-muted" aria-hidden="true" />
          )}
        </button>

        {authUser ? (
          <div ref={desktopProfileRef} className="relative flex w-full justify-center">
            {renderProfilePopover("bottom-2 left-full ml-4 w-60")}

            <button
              type="button"
              aria-haspopup="menu"
              aria-expanded={profileMenuOpen}
              aria-label={authUser.name || authUser.email}
              title={authUser.name || authUser.email}
              onClick={() => setProfileMenuOpen((v) => !v)}
              className="flex h-10 w-10 items-center justify-center rounded-md transition-colors hover:bg-surface-high focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              {authUser.avatar_url && !avatarFailed ? (
                <img
                  src={authUser.avatar_url}
                  alt={authUser.name || authUser.email}
                  referrerPolicy="no-referrer"
                  onError={() => setAvatarFailed(true)}
                  className="h-8 w-8 rounded-full border border-border object-cover"
                />
              ) : (
                <span className="flex h-8 w-8 items-center justify-center rounded-full border border-border bg-accent-soft text-label-sm font-medium text-accent">
                  {getInitials(authUser)}
                </span>
              )}
            </button>
          </div>
        ) : authStatus === "loading" ? (
          <span
            role="status"
            aria-label="Checking session"
            title="Checking session"
            className="flex h-10 w-10 items-center justify-center rounded-md text-ink-subtle"
          >
            <RefreshCw className="h-4 w-4 animate-spin" aria-hidden="true" />
          </span>
        ) : authStatus === "error" ? (
          <button
            type="button"
            onClick={() => onRetryAuth?.()}
            aria-label="Retry session check"
            title="Session unavailable"
            className="flex h-10 w-10 items-center justify-center rounded-md border border-border bg-error-tint text-error-tint-text transition-colors hover:bg-surface-high focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
          </button>
        ) : authEnabled && onSignInWithGoogle ? (
          <button
            type="button"
            onClick={onSignInWithGoogle}
            aria-label="Sign in with Google"
            title="Sign in with Google"
            className="flex h-10 w-10 items-center justify-center rounded-md border border-border bg-surface-card text-ink transition-colors hover:bg-surface-high focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            <LogIn className="h-4 w-4" aria-hidden="true" />
          </button>
        ) : null}
      </div>
    </div>
  );

  return (
    <div className="flex h-screen w-full overflow-hidden bg-bg text-ink">
      <aside
        className={`hidden lg:block shrink-0 h-full transition-[width] duration-200 ${
          sidebarOpen ? "w-72" : "w-16"
        }`}
      >
        {sidebarOpen ? renderSidebarContent(false) : renderCollapsedRail()}
      </aside>

      {mobileDrawerOpen && (
        <div
          className="fixed inset-0 z-50 flex lg:hidden bg-ink/40"
          role="dialog"
          aria-modal="true"
          aria-label="Navigation menu"
          onClick={dismissMobileDrawer}
        >
          <aside
            className="h-full w-72 sm:w-80 max-w-full"
            onClick={(e) => e.stopPropagation()}
          >
            {renderSidebarContent(true)}
          </aside>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col h-full">
        <header className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-border bg-bg px-2 sm:px-6">
          <div className="flex items-center shrink-0 lg:hidden">
            <button
              ref={menuButtonRef}
              type="button"
              onClick={() => setMobileDrawerOpen(true)}
              aria-label="Open navigation menu"
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md text-ink-muted hover:bg-surface-high hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              <Menu className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          <div className="flex flex-1 items-center justify-center min-w-0">
            <PillNav
              ariaLabel="Workspace mode navigation"
              theme={theme}
              layout="joined"
              size="sm"
              surface="solid"
              itemStyle="plain"
              hoverEffect="glide"
              indicator="pill"
              collapse="never"
              highlightColor="var(--color-accent)"
              highlightTextColor="var(--color-accent-text)"
              barColor="var(--color-surface-low)"
              textColor="var(--color-text)"
              activeHref={`#${activeMode}`}
              className="qt-pill-nav"
              items={
                [
                  {
                    label: "Ask",
                    href: "#ask",
                    icon: <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />,
                  },
                  {
                    label: "Learn",
                    href: "#learn",
                    icon: <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />,
                  },
                  {
                    label: "Practice",
                    href: "#practice",
                    icon: <Code2 className="h-3.5 w-3.5" aria-hidden="true" />,
                  },
                  {
                    label: "Progress",
                    href: "#progress",
                    icon: <Compass className="h-3.5 w-3.5" aria-hidden="true" />,
                  },
                ] satisfies PillNavItem[]
              }
              onItemClick={(item, _idx, event) => {
                event.preventDefault();
                const next = item.href?.replace("#", "") as AppMode;
                if (next === "ask" || next === "learn" || next === "practice" || next === "progress") {
                  onChangeMode(next);
                }
              }}
            />
          </div>

          <div className="hidden sm:block lg:hidden w-10 shrink-0" aria-hidden="true" />
        </header>

        <main className="flex min-h-0 flex-1 flex-col overflow-hidden">
          {children}
        </main>
      </div>
    </div>
  );
}
