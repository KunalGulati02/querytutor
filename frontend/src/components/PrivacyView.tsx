import { ArrowLeft, Moon, Sun } from "lucide-react";
import SquishSwitch from "./SquishSwitch";
import { Button, Card } from "./ui";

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
          className="mx-auto flex w-full max-w-3xl items-center justify-between gap-2 px-4 py-4"
        >
          <a
            href="/"
            onClick={(e) => {
              e.preventDefault();
              onBack();
            }}
            className="flex items-center gap-3 min-w-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded-md"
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

      <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-6 px-4 py-8">
        <div>
          <Button variant="ghost" size="sm" onClick={onBack}>
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            <span>Back to QueryTutor</span>
          </Button>
        </div>

        <div className="flex flex-col gap-2">
          <h1 className="text-headline-lg text-ink">Privacy Notice</h1>
          <p className="text-body-md text-ink-muted">
            How QueryTutor handles your account details and learning progress.
          </p>
        </div>

        <Card className="flex flex-col gap-4 p-6">
          <section className="flex flex-col gap-2">
            <h2 className="text-headline-md text-ink">Signed-in accounts</h2>
            <p className="text-body-md text-ink-muted">
              When you sign in with Google, QueryTutor stores your Google account ID, email
              address, display name, profile avatar URL, and your SQLite lesson and practice
              progress in a PostgreSQL database so your progress stays synced across devices.
            </p>
            <p className="text-body-md text-ink-muted">
              Authentication uses an HTTP-only session cookie stored in your browser. Only a
              cryptographic SHA-256 hash of the session token is stored on the server.
            </p>
          </section>

          <section className="flex flex-col gap-2 border-t border-border pt-4">
            <h2 className="text-headline-md text-ink">Guest mode</h2>
            <p className="text-body-md text-ink-muted">
              If you continue as a guest without signing in, your lesson completion and practice
              progress are stored only in your browser&apos;s localStorage and are not saved to a
              user account.
            </p>
          </section>

          <section className="flex flex-col gap-2 border-t border-border pt-4">
            <h2 className="text-headline-md text-ink">Data sharing</h2>
            <p className="text-body-md text-ink-muted">
              QueryTutor does not sell your personal data or share your account information with
              third parties for advertising or tracking.
            </p>
          </section>
        </Card>
      </main>
    </div>
  );
}
