import {
  ArrowLeft,
  Database,
  HardDrive,
  Moon,
  ShieldCheck,
  SlidersHorizontal,
  Sun,
} from "lucide-react";
import SquishSwitch from "./SquishSwitch";
import { Button, Card, Chip } from "./ui";

interface PrivacyViewProps {
  theme: "light" | "dark";
  onToggleTheme: () => void;
  onBack: () => void;
}

export function PrivacyView({ theme, onToggleTheme, onBack }: PrivacyViewProps) {
  return (
    <div className="flex min-h-screen flex-col bg-bg text-ink">
      <header className="w-full border-b border-border bg-bg">
        <nav
          aria-label="Privacy navigation"
          className="mx-auto flex w-full max-w-4xl items-center justify-between gap-2 px-4 py-4"
        >
          <a
            href="/"
            onClick={(e) => {
              e.preventDefault();
              onBack();
            }}
            className="flex items-center gap-3 min-w-0 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            <div className="h-8 w-8 shrink-0 overflow-hidden rounded-md border border-border">
              <img src="/logo.jpg" alt="" className="h-full w-full object-cover" />
            </div>
            <span className="text-headline-md text-ink tracking-tight truncate">
              QueryTutor
            </span>
          </a>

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

      <main className="mx-auto flex w-full max-w-4xl flex-1 flex-col gap-6 px-4 py-8">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Button variant="ghost" size="sm" onClick={onBack}>
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            <span>Back to QueryTutor</span>
          </Button>
          <Chip>Last updated: December 2026</Chip>
        </div>

        <div className="flex flex-col gap-2">
          <h1 className="text-headline-lg sm:text-headline-xl text-ink">Privacy Notice</h1>
          <p className="text-body-md text-ink-muted max-w-2xl">
            A clear summary of what QueryTutor stores when you sign in or learn as a guest, and
            how you stay in control of your data.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <Card className="flex flex-col gap-3 p-6">
            <div className="flex items-center gap-2">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-accent-soft text-accent">
                <Database className="h-4 w-4" aria-hidden="true" />
              </span>
              <h2 className="text-headline-md text-ink">Signed-in Mode (Google)</h2>
            </div>
            <p className="text-body-md text-ink-muted">
              Stores your Google account ID, email address, display name, avatar URL, and your
              SQLite lesson and practice progress in Postgres so your work syncs across devices.
            </p>
            <p className="text-body-sm text-ink-subtle">
              Authentication uses an HttpOnly session cookie in your browser, with only a SHA-256
              hash stored server-side.
            </p>
          </Card>

          <Card className="flex flex-col gap-3 p-6">
            <div className="flex items-center gap-2">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-surface-high text-ink-muted">
                <HardDrive className="h-4 w-4" aria-hidden="true" />
              </span>
              <h2 className="text-headline-md text-ink">Guest Mode</h2>
            </div>
            <p className="text-body-md text-ink-muted">
              Stores your lesson completion, exercise attempts, and saved SQL strictly in your
              browser&apos;s localStorage.
            </p>
            <p className="text-body-sm text-ink-subtle">
              Nothing is saved to a user account on the server while you stay in guest mode.
            </p>
          </Card>
        </div>

        <Card className="flex flex-col gap-3 p-6">
          <div className="flex items-center gap-2">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-accent-soft text-accent">
              <ShieldCheck className="h-4 w-4" aria-hidden="true" />
            </span>
            <h2 className="text-headline-md text-ink">What We Never Collect &amp; Data Sharing</h2>
          </div>
          <ul className="flex flex-col gap-2 text-body-md text-ink-muted list-disc pl-5">
            <li>We never sell your personal data or share it with third-party ad trackers.</li>
            <li>
              Google sign-in requests only basic openid, email, and profile scopes — never Gmail,
              Drive, or other Google services.
            </li>
          </ul>
        </Card>

        <Card className="flex flex-col gap-3 p-6">
          <div className="flex items-center gap-2">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-surface-high text-ink-muted">
              <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
            </span>
            <h2 className="text-headline-md text-ink">Your Controls</h2>
          </div>
          <ul className="flex flex-col gap-2 text-body-md text-ink-muted list-disc pl-5">
            <li>
              <span className="font-medium text-ink">Reset progress:</span> clear your attempt
              history or reset all progress anytime from the Progress screen.
            </li>
            <li>
              <span className="font-medium text-ink">Sign out:</span> ends your session cookie and
              clears local progress from shared devices.
            </li>
            <li>
              <span className="font-medium text-ink">Revoke access:</span> remove QueryTutor
              anytime from your Google Account third-party app permissions.
            </li>
          </ul>
        </Card>
      </main>
    </div>
  );
}
