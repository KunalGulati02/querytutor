/**
 * Tests for LandingView and guest-only sign-in options.
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, it, expect } from "vitest";
import {
  AppShell,
  getDefaultTopicsOpenForMode,
  resolveRailShortcutState,
  shouldDismissProfileMenuOnKeyDown,
  shouldDismissProfileMenuOnPointerDown,
} from "./AppShell";
import { LandingView } from "./LandingView";
import { PrivacyView } from "./PrivacyView";
import {
  GUEST_SESSION_STORAGE_KEY,
  HAD_SESSION_STORAGE_KEY,
  readHadSessionHint,
  resolveInitialSessionMode,
  shouldShowSessionCheckScreen,
  writeGuestSessionFlag,
  writeHadSessionHint,
} from "../auth";

describe("LandingView", () => {
  it("renders headline, subtitle, disabled Google control when authEnabled is false, and usable Continue as guest without email stub", () => {
    const html = renderToStaticMarkup(
      createElement(LandingView, {
        theme: "light",
        onToggleTheme: () => {},
        onContinueAsGuest: () => {},
      })
    );

    expect(html).toContain("Master SQL with clarity");
    expect(html).toContain("Your AI tutor for relational thinking");
    expect(html).toContain("Continue with Google");
    expect(html).toContain("Continue as guest");
    expect(html).not.toContain("Enter your email");
    expect(html).not.toContain("Continue with email");
    expect(html).not.toContain("landing-email-input");

    // Verify Google is disabled when authEnabled is false while Continue as guest is enabled.
    const googleBtn =
      html.match(/<button\b(?:(?!<\/button>)[\s\S])*?Continue with Google[\s\S]*?<\/button>/)?.[0] ?? "";
    const guestBtn =
      html.match(/<button\b(?:(?!<\/button>)[\s\S])*?Continue as guest[\s\S]*?<\/button>/)?.[0] ?? "";

    expect(googleBtn).toContain("disabled");
    expect(guestBtn).not.toContain("disabled");
    expect(html).toContain('href="/privacy"');
    expect(html).toContain('role="switch"');
  });

  it("enables Continue with Google when authEnabled is true and displays authError", () => {
    const html = renderToStaticMarkup(
      createElement(LandingView, {
        theme: "dark",
        onToggleTheme: () => {},
        onContinueAsGuest: () => {},
        authEnabled: true,
        authError: "Google sign-in was cancelled.",
      })
    );
    const googleBtn =
      html.match(/<button\b(?:(?!<\/button>)[\s\S])*?Continue with Google[\s\S]*?<\/button>/)?.[0] ?? "";
    expect(googleBtn).not.toContain('disabled=""');
    expect(googleBtn).toContain('aria-disabled="false"');
    expect(html).toContain('role="alert"');
    expect(html).toContain("Google sign-in was cancelled.");
  });

  it("renders PrivacyView cleanly with back link and storage details", () => {
    const html = renderToStaticMarkup(
      createElement(PrivacyView, {
        theme: "dark",
        onToggleTheme: () => {},
        onBack: () => {},
      })
    );
    expect(html).toContain("Privacy Policy");
    expect(html).toContain("Updated December 2026");
    expect(html).toContain("Back to QueryTutor");
    expect(html).toContain("Signed-in accounts");
    expect(html).toContain("Guest mode");
    expect(html).toContain("How we use your data");
    expect(html).toContain("Managing your data");
    expect(html).toContain("Delete chats");
    expect(html).toContain("Ask Docs conversations");
    expect(html).toContain("raw PDF files are never stored");
    expect(html).toContain("saved with signed-in chats");
    expect(html).not.toContain("This message only");
    expect(html).toContain("remove an attached file anytime without deleting the chat");
    expect(html).toContain("Disconnect Google");
  });

  it("renders cleanly in dark mode with SquishSwitch checked", () => {
    const html = renderToStaticMarkup(
      createElement(LandingView, {
        theme: "dark",
        onToggleTheme: () => {},
        onContinueAsGuest: () => {},
      })
    );
    expect(html).toContain("Switch to light mode");
    expect(html).toContain("Continue as guest");
    expect(html).toContain('aria-checked="true"');
  });

  it("renders guest sidebar footer with QueryTutor, Guest, Sign in with Google, SquishSwitch, and no Sign out", () => {
    const html = renderToStaticMarkup(
      createElement(AppShell, {
        theme: "dark",
        onToggleTheme: () => {},
        activeMode: "ask",
        onChangeMode: () => {},
        onNewSession: () => {},
        topics: [],
        selectedTopicId: null,
        completedTopicIds: [],
        onSelectSidebarTopic: () => {},
        ingestedPageCount: 25,
        authEnabled: true,
        onSignInWithGoogle: () => {},
        onOpenLanding: () => {},
        children: createElement("div", null, "Body"),
      })
    );
    expect(html).toContain('src="/logo.jpg"');
    expect(html).toContain("QueryTutor");
    expect(html).toContain("Guest");
    expect(html).toContain("Sign in with Google");
    expect(html).not.toContain("Sign out");
    expect(html).not.toContain('aria-label="Sign out"');
    expect(html).toContain('role="switch"');
    expect(html).not.toContain("SQLite Active");
    expect(html).not.toContain(">SQLite<");
    expect(html).not.toContain("Ask SQLite Docs");
    expect(html).not.toContain("doc pages");
  });

  it("renders signed-in avatar and name in sidebar footer without header pill or inline email", () => {
    const html = renderToStaticMarkup(
      createElement(AppShell, {
        theme: "dark",
        onToggleTheme: () => {},
        activeMode: "ask",
        onChangeMode: () => {},
        onNewSession: () => {},
        topics: [],
        selectedTopicId: null,
        completedTopicIds: [],
        onSelectSidebarTopic: () => {},
        authEnabled: true,
        authUser: {
          id: "u1",
          email: "ada@example.com",
          name: "Ada Lovelace",
          avatar_url: "https://lh3.googleusercontent.com/a/avatar",
        },
        onSignOut: () => {},
        children: createElement("div", null, "Body"),
      })
    );
    expect(html).toContain("Ada Lovelace");
    expect(html).toContain('referrerPolicy="no-referrer"');
    expect(html).toContain('aria-haspopup="menu"');
    expect(html).toContain('aria-expanded="false"');
    // Email and Sign out must stay hidden until the profile menu is opened.
    expect(html).not.toContain("ada@example.com");
    expect(html).not.toContain('aria-label="Sign out"');
    // Top header bar must not contain an account pill.
    const header = html.match(/<header[\s\S]*?<\/header>/)?.[0] ?? "";
    expect(header).not.toContain("Ada Lovelace");
    expect(header).not.toContain("Sign in");
  });

  it("renders upward profile popover with email and Sign out when open, and dismisses on outside click or Escape", () => {
    const html = renderToStaticMarkup(
      createElement(AppShell, {
        theme: "light",
        onToggleTheme: () => {},
        activeMode: "ask",
        onChangeMode: () => {},
        onNewSession: () => {},
        topics: [],
        selectedTopicId: null,
        completedTopicIds: [],
        onSelectSidebarTopic: () => {},
        authEnabled: true,
        authUser: {
          id: "u1",
          email: "ada@example.com",
          name: "Ada Lovelace",
          avatar_url: "https://lh3.googleusercontent.com/a/avatar",
        },
        defaultProfileMenuOpen: true,
        onOpenPrivacy: () => {},
        onSignOut: () => {},
        children: createElement("div", null, "Body"),
      })
    );
    expect(html).toContain('role="menu"');
    expect(html).toContain('aria-expanded="true"');
    expect(html).toContain("bottom-full");
    expect(html).toContain("rounded-lg");
    expect(html).toContain("ada@example.com");
    expect(html).toContain('role="menuitem"');
    expect(html).toContain("Privacy policy");
    expect(html).toContain("Sign out");
    expect(html).toContain("hover:bg-error-tint");

    const insideNode = {} as Node;
    const outsideNode = {} as Node;
    const container = { contains: (n: Node) => n === insideNode };
    expect(shouldDismissProfileMenuOnPointerDown(insideNode, [container])).toBe(false);
    expect(shouldDismissProfileMenuOnPointerDown(outsideNode, [container])).toBe(true);
    expect(shouldDismissProfileMenuOnKeyDown("Escape")).toBe(true);
    expect(shouldDismissProfileMenuOnKeyDown("Enter")).toBe(false);
  });

  it("renders collapsed desktop icon rail for guest and signed-in modes with accessible labels and popover", () => {
    const guestRailHtml = renderToStaticMarkup(
      createElement(AppShell, {
        theme: "dark",
        onToggleTheme: () => {},
        activeMode: "practice",
        onChangeMode: () => {},
        onNewSession: () => {},
        topics: [],
        selectedTopicId: null,
        completedTopicIds: [],
        onSelectSidebarTopic: () => {},
        authEnabled: true,
        onSignInWithGoogle: () => {},
        defaultSidebarOpen: false,
        children: createElement("div", null, "Body"),
      })
    );
    expect(guestRailHtml).toContain("w-16");
    expect(guestRailHtml).toContain('aria-label="Expand sidebar"');
    expect(guestRailHtml).toContain('aria-label="New Session"');
    expect(guestRailHtml).toContain('aria-label="Ask Docs"');
    expect(guestRailHtml).toContain('aria-label="Learn"');
    expect(guestRailHtml).toContain('aria-label="Practice Arena"');
    expect(guestRailHtml).toContain('aria-label="Progress"');
    expect(guestRailHtml).toContain('aria-label="Switch to light mode"');
    expect(guestRailHtml).toContain('aria-label="Sign in with Google"');
    expect(guestRailHtml).toContain('aria-label="Recent chats"');
    expect(guestRailHtml).toContain('aria-label="SQLite topics"');
    expect(guestRailHtml).not.toContain("Sign out");

    expect(resolveRailShortcutState("recent")).toEqual({
      sidebarOpen: true,
      recentChatsOpen: true,
    });
    expect(resolveRailShortcutState("topics")).toEqual({
      sidebarOpen: true,
      topicsOpen: true,
    });

    // Collapsible Recent Chats & SQLite Topics in expanded sidebar.
    expect(getDefaultTopicsOpenForMode("ask")).toBe(false);
    expect(getDefaultTopicsOpenForMode("learn")).toBe(true);

    const guestExpandedHtml = renderToStaticMarkup(
      createElement(AppShell, {
        theme: "dark",
        onToggleTheme: () => {},
        activeMode: "ask",
        onChangeMode: () => {},
        onNewSession: () => {},
        topics: [],
        selectedTopicId: null,
        completedTopicIds: [],
        onSelectSidebarTopic: () => {},
        authEnabled: true,
        children: createElement("div", null, "Body"),
      })
    );
    expect(guestExpandedHtml).toContain("Recent Chats");
    expect(guestExpandedHtml).toContain("Sign in to save chat history");
    expect(guestExpandedHtml).toContain("SQLite Topics");
    expect(guestExpandedHtml).not.toContain('aria-label="SQLite curriculum topics"');

    const signedInChatsHtml = renderToStaticMarkup(
      createElement(AppShell, {
        theme: "light",
        onToggleTheme: () => {},
        activeMode: "ask",
        onChangeMode: () => {},
        onNewSession: () => {},
        topics: [],
        selectedTopicId: null,
        completedTopicIds: [],
        onSelectSidebarTopic: () => {},
        authEnabled: true,
        authUser: {
          id: "u1",
          email: "ada@example.com",
          name: "Ada Lovelace",
          avatar_url: "",
        },
        conversations: [
          {
            id: "c-1",
            title: "What are indexes?",
            created_at: "2026-12-23T10:00:00Z",
            updated_at: "2026-12-23T10:00:00Z",
          },
        ],
        activeConversationId: "c-1",
        onSelectConversation: () => {},
        onRenameConversation: () => {},
        onDeleteConversation: () => {},
        children: createElement("div", null, "Body"),
      })
    );
    expect(signedInChatsHtml).toContain("What are indexes?");
    expect(signedInChatsHtml).toContain('aria-label="Chat options for What are indexes?"');

    const signedInEmptyHtml = renderToStaticMarkup(
      createElement(AppShell, {
        theme: "light",
        onToggleTheme: () => {},
        activeMode: "learn",
        onChangeMode: () => {},
        onNewSession: () => {},
        topics: [],
        selectedTopicId: null,
        completedTopicIds: [],
        onSelectSidebarTopic: () => {},
        authEnabled: true,
        authUser: {
          id: "u1",
          email: "ada@example.com",
          name: "Ada Lovelace",
          avatar_url: "",
        },
        conversations: [],
        children: createElement("div", null, "Body"),
      })
    );
    expect(signedInEmptyHtml).toContain("No saved chats yet");
    expect(signedInEmptyHtml).toContain('aria-label="SQLite curriculum topics"');

    const signedInRailHtml = renderToStaticMarkup(
      createElement(AppShell, {
        theme: "light",
        onToggleTheme: () => {},
        activeMode: "ask",
        onChangeMode: () => {},
        onNewSession: () => {},
        topics: [],
        selectedTopicId: null,
        completedTopicIds: [],
        onSelectSidebarTopic: () => {},
        authEnabled: true,
        authUser: {
          id: "u1",
          email: "ada@example.com",
          name: "Ada Lovelace",
          avatar_url: "https://lh3.googleusercontent.com/a/avatar",
        },
        defaultSidebarOpen: false,
        defaultProfileMenuOpen: true,
        onSignOut: () => {},
        children: createElement("div", null, "Body"),
      })
    );
    expect(signedInRailHtml).toContain('aria-label="Ada Lovelace"');
    expect(signedInRailHtml).toContain('aria-label="Switch to dark mode"');
    expect(signedInRailHtml).toContain('role="menu"');
    expect(signedInRailHtml).toContain("left-full");
    expect(signedInRailHtml).toContain("ada@example.com");
    expect(signedInRailHtml).toContain("Sign out");
  });

  it("renders honest loading and error footer states instead of Guest when authStatus is loading or error", () => {
    const loadingExpanded = renderToStaticMarkup(
      createElement(AppShell, {
        theme: "dark",
        onToggleTheme: () => {},
        activeMode: "ask",
        onChangeMode: () => {},
        onNewSession: () => {},
        topics: [],
        selectedTopicId: null,
        completedTopicIds: [],
        onSelectSidebarTopic: () => {},
        authEnabled: true,
        authStatus: "loading",
        children: createElement("div", null, "Body"),
      })
    );
    expect(loadingExpanded).toContain("Checking session...");
    expect(loadingExpanded).not.toContain("Guest");

    const loadingRail = renderToStaticMarkup(
      createElement(AppShell, {
        theme: "dark",
        onToggleTheme: () => {},
        activeMode: "ask",
        onChangeMode: () => {},
        onNewSession: () => {},
        topics: [],
        selectedTopicId: null,
        completedTopicIds: [],
        onSelectSidebarTopic: () => {},
        authEnabled: true,
        authStatus: "loading",
        defaultSidebarOpen: false,
        children: createElement("div", null, "Body"),
      })
    );
    expect(loadingRail).toContain('aria-label="Checking session"');

    const errorExpanded = renderToStaticMarkup(
      createElement(AppShell, {
        theme: "dark",
        onToggleTheme: () => {},
        activeMode: "ask",
        onChangeMode: () => {},
        onNewSession: () => {},
        topics: [],
        selectedTopicId: null,
        completedTopicIds: [],
        onSelectSidebarTopic: () => {},
        authEnabled: true,
        authStatus: "error",
        onRetryAuth: () => {},
        children: createElement("div", null, "Body"),
      })
    );
    expect(errorExpanded).toContain("Session unavailable");
    expect(errorExpanded).toContain("Retry");
    expect(errorExpanded).not.toContain("Guest");

    const errorRail = renderToStaticMarkup(
      createElement(AppShell, {
        theme: "dark",
        onToggleTheme: () => {},
        activeMode: "ask",
        onChangeMode: () => {},
        onNewSession: () => {},
        topics: [],
        selectedTopicId: null,
        completedTopicIds: [],
        onSelectSidebarTopic: () => {},
        authEnabled: true,
        authStatus: "error",
        onRetryAuth: () => {},
        defaultSidebarOpen: false,
        children: createElement("div", null, "Body"),
      })
    );
    expect(errorRail).toContain('aria-label="Retry session check"');
  });

  it("controls session-check screen via qt-had-session without flashing for fresh visitors", () => {
    const store = new Map<string, string>();
    const mockStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
      removeItem: (k: string) => {
        store.delete(k);
      },
    };

    expect(readHadSessionHint(mockStorage)).toBe(false);
    expect(shouldShowSessionCheckScreen("landing", "loading", false)).toBe(false);

    writeHadSessionHint(true, mockStorage);
    expect(store.get(HAD_SESSION_STORAGE_KEY)).toBe("1");
    expect(readHadSessionHint(mockStorage)).toBe(true);
    expect(shouldShowSessionCheckScreen("landing", "loading", true)).toBe(true);
    // Transient error or ready exits the checking screen so the user is never stuck.
    expect(shouldShowSessionCheckScreen("landing", "error", true)).toBe(false);
    expect(shouldShowSessionCheckScreen("landing", "ready", true)).toBe(false);

    writeHadSessionHint(false, mockStorage);
    expect(readHadSessionHint(mockStorage)).toBe(false);

    // Fresh visitor landing view during initial auth check stays calm without unavailable warning.
    const checkingLanding = renderToStaticMarkup(
      createElement(LandingView, {
        theme: "dark",
        onToggleTheme: () => {},
        onContinueAsGuest: () => {},
        authEnabled: false,
        authChecking: true,
      })
    );
    expect(checkingLanding).toContain("Continue with Google");
    expect(checkingLanding).not.toContain("Google sign-in is unavailable right now.");
  });

  it("persists guest mode in sessionStorage for same-tab reload while fresh sessions land on LandingView", () => {
    const makeMockStorage = () => {
      const map = new Map<string, string>();
      return {
        getItem: (k: string) => map.get(k) ?? null,
        setItem: (k: string, v: string) => {
          map.set(k, v);
        },
        removeItem: (k: string) => {
          map.delete(k);
        },
      };
    };

    const sessionStore = makeMockStorage();
    const legacyLocalStore = makeMockStorage();
    legacyLocalStore.setItem(GUEST_SESSION_STORAGE_KEY, "guest");

    // Fresh tab/session with empty sessionStorage lands on LandingView even if legacy localStorage had guest.
    expect(resolveInitialSessionMode("", sessionStore)).toBe("landing");

    // Continuing as guest stores the flag in sessionStorage (and clears any legacy localStorage flag).
    writeGuestSessionFlag(true, sessionStore, legacyLocalStore);
    expect(sessionStore.getItem(GUEST_SESSION_STORAGE_KEY)).toBe("guest");
    expect(legacyLocalStore.getItem(GUEST_SESSION_STORAGE_KEY)).toBeNull();

    // Same-tab reload preserves Guest mode.
    expect(resolveInitialSessionMode("", sessionStore)).toBe("guest");

    // Explicit exit clears sessionStorage so reload returns to LandingView.
    writeGuestSessionFlag(false, sessionStore, legacyLocalStore);
    expect(sessionStore.getItem(GUEST_SESSION_STORAGE_KEY)).toBeNull();
    expect(resolveInitialSessionMode("", sessionStore)).toBe("landing");
  });
});
