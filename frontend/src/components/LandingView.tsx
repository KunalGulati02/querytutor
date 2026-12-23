import { Moon, Sun, X } from "lucide-react";
import FluxLines from "./FluxLines";
import Shuffle from "./Shuffle";
import SquishSwitch from "./SquishSwitch";

interface LandingViewProps {
  theme: "light" | "dark";
  onToggleTheme: () => void;
  onContinueAsGuest: () => void;
  authEnabled?: boolean;
  onSignInWithGoogle?: () => void;
  authError?: string | null;
  onDismissAuthError?: () => void;
  onOpenPrivacy?: () => void;
}

export function LandingView({
  theme,
  onToggleTheme,
  onContinueAsGuest,
  authEnabled = false,
  onSignInWithGoogle,
  authError = null,
  onDismissAuthError,
  onOpenPrivacy,
}: LandingViewProps) {
  return (
    <div className="relative flex min-h-screen flex-col overflow-hidden bg-bg text-ink">
      <div className="pointer-events-none fixed inset-0 z-0" aria-hidden="true">
        <FluxLines
          key={theme}
          colors={["var(--color-flux-1)", "var(--color-flux-2)", "var(--color-flux-3)"]}
          backgroundColor="var(--color-bg)"
          lightMode={theme === "light"}
          transparent={false}
          opacity={theme === "dark" ? 0.52 : 0.32}
          speed={0.35}
          glow={1.35}
          lineWidth={1.1}
          flowDirection="down"
          className="h-full w-full"
        />
      </div>

      <header className="relative z-10 w-full bg-transparent">
        <nav
          aria-label="QueryTutor welcome navigation"
          className="flex w-full items-center justify-between gap-2 px-4 py-6"
        >
          <div className="flex items-center gap-3 min-w-0">
            <div className="h-8 w-8 shrink-0 overflow-hidden rounded-md border border-border">
              <img
                src="/logo.jpg"
                alt=""
                className="h-full w-full object-cover"
              />
            </div>
            <span className="text-headline-md text-ink tracking-tight truncate">
              QueryTutor
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <Sun
              className={`h-4 w-4 ${theme === "light" ? "text-accent" : "text-ink-subtle"}`}
              aria-hidden="true"
            />
            <SquishSwitch
              checked={theme === "dark"}
              onChange={() => onToggleTheme()}
              width={48}
              height={26}
              radius={13}
              ariaLabel={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
            />
            <Moon
              className={`h-4 w-4 ${theme === "dark" ? "text-accent" : "text-ink-subtle"}`}
              aria-hidden="true"
            />
          </div>
        </nav>
      </header>

      <main className="relative z-10 flex flex-1 flex-col items-center justify-center px-4 pb-16 pt-4">
        <div className="flex w-full max-w-[440px] flex-col items-center text-center">
          <Shuffle
            tag="h1"
            text="Master SQL with clarity"
            threshold={0}
            rootMargin="0px"
            duration={0.4}
            shuffleTimes={2}
            stagger={0.025}
            colorFrom="var(--color-accent)"
            colorTo="var(--color-text)"
            accentColor="var(--color-accent)"
            triggerOnce
            className="font-sans normal-case text-headline-lg sm:text-headline-xl text-ink mb-3"
          />

          <p className="text-body-md sm:text-body-lg text-ink-muted mb-8 max-w-md">
            Your AI tutor for relational thinking
          </p>

          <section
            aria-label="Sign in options"
            className="w-full rounded-lg border border-border bg-surface-card/95 dark:bg-surface-low/95 backdrop-blur-sm p-6 sm:p-8 shadow-sm text-left"
          >
            {authError && (
              <div
                role="alert"
                className="mb-4 flex items-start justify-between gap-2 rounded-md border border-danger/40 bg-danger/10 px-3 py-2 text-body-sm text-ink"
              >
                <span>{authError}</span>
                {onDismissAuthError && (
                  <button
                    type="button"
                    onClick={onDismissAuthError}
                    aria-label="Dismiss sign-in error"
                    className="shrink-0 rounded p-1 text-ink-muted hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>
            )}

            <div className="flex flex-col gap-2">
              <button
                type="button"
                disabled={!authEnabled}
                aria-disabled={!authEnabled}
                onClick={() => {
                  if (authEnabled) onSignInWithGoogle?.();
                }}
                title={authEnabled ? "Sign in with Google" : "Google sign-in is not available"}
                className={
                  authEnabled
                    ? "flex min-h-10 w-full items-center justify-center gap-3 rounded-md border border-border bg-surface-card dark:bg-surface-high px-4 py-3 text-label-md font-medium text-ink transition-colors hover:bg-surface-high dark:hover:bg-surface-highest active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-bg"
                    : "flex min-h-10 w-full items-center justify-center gap-3 rounded-md border border-border bg-surface-card dark:bg-surface-high px-4 py-3 text-label-md font-medium text-ink opacity-50 cursor-not-allowed"
                }
              >
                <svg aria-hidden="true" className="h-4 w-4 shrink-0" viewBox="0 0 24 24">
                  <path
                    d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17z"
                    fill="var(--color-google-blue)"
                  />
                  <path
                    d="M12 24c3.3 0 6.08-1.09 8.1-2.96l-3.88-3.05c-1.1.74-2.51 1.18-4.22 1.18-3.25 0-6-2.19-6.98-5.14H1.01v3.14C3.05 21.22 7.24 24 12 24z"
                    fill="var(--color-google-green)"
                  />
                  <path
                    d="M5.02 14.03c-.25-.74-.39-1.54-.39-2.36 0-.82.14-1.62.39-2.36V6.17H1.01C.37 7.45 0 8.88 0 10.37c0 1.49.37 2.92 1.01 4.2l4.01-3.14z"
                    fill="var(--color-google-yellow)"
                    transform="translate(0 1.3)"
                  />
                  <path
                    d="M12 4.75c1.79 0 3.4.62 4.67 1.83l3.5-3.5C18.07 1.19 15.3 0 12 0 7.24 0 3.05 2.78 1.01 6.83l4.01 3.14C6 6.94 8.75 4.75 12 4.75z"
                    fill="var(--color-google-red)"
                  />
                </svg>
                <span>Continue with Google</span>
              </button>
              {!authEnabled && (
                <p className="text-center text-body-sm text-ink-subtle">
                  Google sign-in is unavailable right now. Continue as guest to save progress locally.
                </p>
              )}
            </div>

            <div className="my-6 flex items-center gap-3">
              <div className="flex-1 border-t border-border" />
              <span className="font-mono text-label-sm text-ink-subtle">OR</span>
              <div className="flex-1 border-t border-border" />
            </div>

            <div className="flex flex-col gap-3">
              <div>
                <label className="sr-only" htmlFor="landing-email-input">
                  Email address
                </label>
                <input
                  id="landing-email-input"
                  type="email"
                  disabled
                  aria-disabled="true"
                  placeholder="Enter your email"
                  title="Email sign-in is not available yet"
                  className="min-h-10 w-full rounded-md border border-border bg-surface-low dark:bg-surface-card px-4 py-3 text-body-md text-ink placeholder:text-ink-subtle opacity-60 cursor-not-allowed"
                />
              </div>
              <button
                type="button"
                disabled
                aria-disabled="true"
                title="Email sign-in is not available yet"
                className="min-h-10 w-full rounded-md bg-accent text-accent-text dark:bg-ink dark:text-bg px-4 py-3 text-label-md font-medium opacity-50 cursor-not-allowed"
              >
                Continue with email
              </button>
            </div>

            <button
              type="button"
              onClick={onContinueAsGuest}
              className="mt-3 min-h-10 w-full rounded-md bg-accent text-accent-text hover:bg-accent-hover dark:bg-ink dark:text-bg dark:hover:bg-surface-highest dark:hover:text-ink px-4 py-3 text-label-md font-medium shadow-sm transition-colors active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-bg"
            >
              Continue as guest
            </button>
          </section>

          <footer className="mt-6 flex items-center justify-center">
            <a
              href="/privacy"
              onClick={(e) => {
                if (onOpenPrivacy) {
                  e.preventDefault();
                  onOpenPrivacy();
                }
              }}
              className="text-body-sm text-ink-subtle hover:text-ink transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded px-2 py-1"
            >
              Privacy
            </a>
          </footer>
        </div>
      </main>
    </div>
  );
}
