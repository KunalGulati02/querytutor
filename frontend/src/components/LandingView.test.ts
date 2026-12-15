/**
 * Tests for LandingView and guest-only sign-in options.
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, it, expect } from "vitest";
import { AppShell } from "./AppShell";
import { LandingView } from "./LandingView";

describe("LandingView", () => {
  it("renders headline, subtitle, disabled Google/email controls, and usable Continue as guest", () => {
    const html = renderToStaticMarkup(
      createElement(LandingView, {
        theme: "light",
        onToggleTheme: () => {},
        onContinueAsGuest: () => {},
      })
    );

    expect(html).toContain("Master SQL with clarity");
    expect(html).toContain("Your documentation-grounded AI tutor for relational thinking");
    expect(html).toContain("Continue with Google");
    expect(html).toContain("Enter your email");
    expect(html).toContain("Continue with email");
    expect(html).toContain("Continue as guest");

    // Verify Google, email input, and Continue with email are disabled while Continue as guest is enabled.
    const googleBtn = html.match(/<button[^>]*>[\s\S]*?Continue with Google[\s\S]*?<\/button>/)?.[0] ?? "";
    const emailInput = html.match(/<input[^>]*id="landing-email-input"[^>]*>/)?.[0] ?? "";
    const emailBtn = html.match(/<button[^>]*>Continue with email<\/button>/)?.[0] ?? "";
    const guestBtn = html.match(/<button[^>]*>Continue as guest<\/button>/)?.[0] ?? "";

    expect(googleBtn).toContain("disabled");
    expect(emailInput).toContain("disabled");
    expect(emailBtn).toContain("disabled");
    expect(guestBtn).not.toContain("disabled");
    expect(html).not.toContain("Google and email sign-in are coming soon");
    expect(html).toContain('role="switch"');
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

  it("renders sidebar footer with QueryTutor, Guest, Sign out, SquishSwitch, and logo while keeping header centered", () => {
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
        onOpenLanding: () => {},
        children: createElement("div", null, "Body"),
      })
    );
    expect(html).toContain('src="/logo.jpg"');
    expect(html).toContain("QueryTutor");
    expect(html).toContain("Guest");
    expect(html).toContain('aria-label="Sign out"');
    expect(html).toContain('role="switch"');
    expect(html).not.toContain("SQLite Active");
    expect(html).not.toContain(">SQLite<");
    expect(html).not.toContain("Ask SQLite Docs");
    expect(html).not.toContain("doc pages");
  });
});
