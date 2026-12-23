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
          <Chip>Updated December 2026</Chip>
        </div>

        <div className="flex flex-col gap-2">
          <h1 className="text-headline-lg sm:text-headline-xl text-ink">Privacy Policy</h1>
          <p className="text-body-md text-ink-muted max-w-2xl">
            A straightforward overview of what QueryTutor stores and how you can control it.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <Card className="flex flex-col gap-3 p-6">
            <div className="flex items-center gap-2">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-accent-soft text-accent">
                <Database className="h-4 w-4" aria-hidden="true" />
              </span>
              <h2 className="text-headline-md text-ink">Signed-in accounts</h2>
            </div>
            <p className="text-body-md text-ink-muted">
              When you sign in with Google, we store your name, email address, profile picture,
              and Google account ID to identify your account. We also save your completed lessons,
              exercise progress, and Ask Docs conversations so you can pick up where you left off
              on any device.
            </p>
            <p className="text-body-sm text-ink-subtle">
              When you attach a PDF in Ask Docs, its text is read directly in your browser and raw
              PDF files are never stored. Extracted text from attached SQL PDFs is saved with
              signed-in chats and can be removed anytime or deleted with the chat.
            </p>
            <p className="text-body-sm text-ink-subtle">
              We use a single browser cookie to keep you signed in.
            </p>
          </Card>

          <Card className="flex flex-col gap-3 p-6">
            <div className="flex items-center gap-2">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-surface-high text-ink-muted">
                <HardDrive className="h-4 w-4" aria-hidden="true" />
              </span>
              <h2 className="text-headline-md text-ink">Guest mode</h2>
            </div>
            <p className="text-body-md text-ink-muted">
              You can use QueryTutor without creating an account. In guest mode, your lesson and
              exercise progress stays saved in your browser on your current device and is never
              linked to an account.
            </p>
            <p className="text-body-sm text-ink-subtle">
              If you choose to sign in later, your browser progress is merged into your account.
            </p>
          </Card>
        </div>

        <Card className="flex flex-col gap-3 p-6">
          <div className="flex items-center gap-2">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-accent-soft text-accent">
              <ShieldCheck className="h-4 w-4" aria-hidden="true" />
            </span>
            <h2 className="text-headline-md text-ink">How we use your data</h2>
          </div>
          <div className="flex flex-col gap-2 text-body-md text-ink-muted">
            <p>Your data is used only to run QueryTutor and keep your progress synced.</p>
            <p>We do not sell your personal information, show ads, or use third-party tracking.</p>
            <p>
              Google sign-in only shares your basic profile and email. QueryTutor cannot access
              your Gmail, Drive, or other Google services.
            </p>
          </div>
        </Card>

        <Card className="flex flex-col gap-3 p-6">
          <div className="flex items-center gap-2">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-surface-high text-ink-muted">
              <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
            </span>
            <h2 className="text-headline-md text-ink">Managing your data</h2>
          </div>
          <div className="flex flex-col gap-3 text-body-md text-ink-muted">
            <p>
              <span className="font-medium text-ink">Reset progress:</span> Clear your attempt
              history or reset all progress anytime from the Progress tab.
            </p>
            <p className="border-t border-border pt-3">
              <span className="font-medium text-ink">Delete chats:</span> Delete any saved
              conversation anytime from the sidebar, or remove an attached file anytime without
              deleting the chat.
            </p>
            <p className="border-t border-border pt-3">
              <span className="font-medium text-ink">Sign out:</span> End your session and clear
              saved progress from the current browser.
            </p>
            <p className="border-t border-border pt-3">
              <span className="font-medium text-ink">Disconnect Google:</span> Remove QueryTutor
              anytime from your Google Account permissions.
            </p>
          </div>
        </Card>
      </main>
    </div>
  );
}
