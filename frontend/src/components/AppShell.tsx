import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import {
  BookOpen,
  Check,
  Code2,
  Compass,
  Menu,
  MessageSquare,
  Moon,
  Plus,
  Sun,
  X,
} from "lucide-react";
import type { CurriculumTopic } from "../types/api";
import { TopoMap } from "./TopoMap";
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
  ingestedPageCount: number | null;
  children: ReactNode;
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
  ingestedPageCount,
  children,
}: AppShellProps) {
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const menuButtonRef = useRef<HTMLButtonElement | null>(null);
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);
  const wasMobileDrawerOpenRef = useRef(false);
  const restoreFocusOnCloseRef = useRef(false);

  const dismissMobileDrawer = useCallback(() => {
    restoreFocusOnCloseRef.current = true;
    setMobileDrawerOpen(false);
  }, []);

  useEffect(() => {
    if (mobileDrawerOpen) {
      wasMobileDrawerOpenRef.current = true;
      closeButtonRef.current?.focus();
      const handleKeyDown = (event: KeyboardEvent) => {
        if (event.key === "Escape") {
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
  }, [mobileDrawerOpen, dismissMobileDrawer]);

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

  const renderSidebarContent = (isMobileDrawer: boolean) => (
    <div className="flex h-full flex-col justify-between bg-surface-low border-r border-border">
      <div className="flex flex-col gap-3 p-4 border-b border-border">
        <div className="flex items-center justify-between gap-2 min-w-0">
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <div className="h-8 w-8 shrink-0 overflow-hidden rounded-md border border-border">
              <TopoMap
                seed="querytutor-mark"
                width={32}
                height={32}
                density={6}
                showMarker
                markerPosition={{ x: 0.55, y: 0.45 }}
                variant="thumbnail"
              />
            </div>
            <span className="text-headline-md text-ink min-w-0 truncate">QueryTutor</span>
          </div>
          {isMobileDrawer ? (
            <div className="flex items-center gap-2 shrink-0">
              <Chip tone="neutral" className="drawer-header-version-pill">SQLite</Chip>
              <button
                ref={closeButtonRef}
                type="button"
                onClick={dismissMobileDrawer}
                aria-label="Close menu"
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-surface-card border border-border text-ink hover:bg-surface-high focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          ) : (
            <Chip tone="neutral" className="shrink-0">SQLite</Chip>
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
          <div className="px-2 pb-1 font-mono text-label-sm uppercase text-ink-subtle">
            SQLite Topics
          </div>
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
        </div>
      </div>

      <div className="flex items-center justify-between gap-2 border-t border-border bg-surface p-4">
        <div className="flex flex-col min-w-0 flex-1">
          <div className="flex items-center gap-2 min-w-0 flex-wrap">
            <span className="text-body-sm font-medium text-ink">SQLite Dialect</span>
            {isMobileDrawer && (
              <Chip tone="neutral" className="drawer-footer-version-pill">SQLite</Chip>
            )}
          </div>
          <span className="font-mono text-label-sm text-ink-subtle">
            {ingestedPageCount !== null ? `${ingestedPageCount} doc pages` : "Docs local"}
          </span>
        </div>
        <Button
          variant="secondary"
          size="sm"
          onClick={onToggleTheme}
          aria-label={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
        >
          {theme === "dark" ? (
            <Sun className="h-4 w-4" aria-hidden="true" />
          ) : (
            <Moon className="h-4 w-4" aria-hidden="true" />
          )}
        </Button>
      </div>
    </div>
  );

  return (
    <div className="flex h-screen w-full overflow-hidden bg-bg text-ink">
      {sidebarOpen && (
        <aside className="hidden lg:block w-72 shrink-0 h-full">
          {renderSidebarContent(false)}
        </aside>
      )}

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
        <header className="flex h-14 shrink-0 items-center justify-between gap-1 sm:gap-2 border-b border-border bg-bg px-2 sm:px-6">
          <div className="flex items-center gap-1 sm:gap-3 min-w-0">
            <button
              ref={menuButtonRef}
              type="button"
              onClick={() => setMobileDrawerOpen(true)}
              aria-label="Open navigation menu"
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md text-ink-muted hover:bg-surface-high hover:text-ink lg:hidden focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              <Menu className="h-4 w-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => setSidebarOpen((v) => !v)}
              aria-label={sidebarOpen ? "Collapse sidebar" : "Expand sidebar"}
              className="hidden lg:flex h-10 w-10 shrink-0 items-center justify-center rounded-md text-ink-muted hover:bg-surface-high hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              <Menu className="h-4 w-4" aria-hidden="true" />
            </button>

            <div className="inline-flex min-w-0 items-center rounded-md border border-border bg-surface-low p-1">
              <button
                type="button"
                onClick={() => onChangeMode("ask")}
                className={`inline-flex min-h-10 sm:min-h-0 items-center gap-1 rounded-sm px-1 sm:px-3 py-1 text-label-sm sm:text-label-md transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${activeMode === "ask"
                  ? "bg-surface-card text-accent font-medium shadow-sm"
                  : "text-ink-muted hover:text-ink"
                  }`}
              >
                <MessageSquare className="header-mode-icon h-3.5 w-3.5" aria-hidden="true" />
                <span>Ask</span>
              </button>
              <button
                type="button"
                onClick={() => onChangeMode("learn")}
                className={`inline-flex min-h-10 sm:min-h-0 items-center gap-1 rounded-sm px-1 sm:px-3 py-1 text-label-sm sm:text-label-md transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${activeMode === "learn"
                  ? "bg-surface-card text-accent font-medium shadow-sm"
                  : "text-ink-muted hover:text-ink"
                  }`}
              >
                <BookOpen className="header-mode-icon h-3.5 w-3.5" aria-hidden="true" />
                <span>Learn</span>
              </button>
              <button
                type="button"
                onClick={() => onChangeMode("practice")}
                className={`inline-flex min-h-10 sm:min-h-0 items-center gap-1 rounded-sm px-1 sm:px-3 py-1 text-label-sm sm:text-label-md transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${activeMode === "practice"
                  ? "bg-surface-card text-accent font-medium shadow-sm"
                  : "text-ink-muted hover:text-ink"
                  }`}
              >
                <Code2 className="header-mode-icon h-3.5 w-3.5" aria-hidden="true" />
                <span>Practice</span>
              </button>
              <button
                type="button"
                onClick={() => onChangeMode("progress")}
                className={`inline-flex min-h-10 sm:min-h-0 items-center gap-1 rounded-sm px-1 sm:px-3 py-1 text-label-sm sm:text-label-md transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${activeMode === "progress"
                  ? "bg-surface-card text-accent font-medium shadow-sm"
                  : "text-ink-muted hover:text-ink"
                  }`}
              >
                <Compass className="header-mode-icon h-3.5 w-3.5" aria-hidden="true" />
                <span>Progress</span>
              </button>
            </div>

            <div className="hidden md:flex items-center gap-2 text-body-sm min-w-0">
              <span className="text-ink-subtle">/</span>
              <span className="font-medium text-ink truncate">
                {activeMode === "progress"
                  ? "Progress"
                  : activeMode === "practice"
                    ? "Practice Arena"
                    : activeMode === "learn"
                      ? "Curriculum & Lessons"
                      : "Ask SQLite Docs"}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <Chip tone="success" className="hidden sm:inline-flex">
              <span className="h-2 w-2 rounded-full bg-success" aria-hidden="true" />
              <span>SQLite Active</span>
            </Chip>
            <Button
              variant="ghost"
              size="sm"
              onClick={onToggleTheme}
              aria-label={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
            >
              {theme === "dark" ? (
                <Sun className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Moon className="h-4 w-4" aria-hidden="true" />
              )}
              <span className="hidden sm:inline">
                {theme === "dark" ? "Light" : "Dark"}
              </span>
            </Button>
          </div>
        </header>

        <main className="flex min-h-0 flex-1 flex-col overflow-hidden">
          {children}
        </main>
      </div>
    </div>
  );
}
