import type { ButtonHTMLAttributes, ReactNode } from "react";

export type ChipTone = "neutral" | "accent" | "success" | "error";

interface ChipProps {
  tone?: ChipTone;
  children: ReactNode;
  className?: string;
}

const TONE_CLASSES: Record<ChipTone, string> = {
  neutral: "bg-surface text-ink-muted border-border",
  accent: "bg-accent-tint text-accent-tint-text border-border",
  success: "bg-success-tint text-success-tint-text border-border",
  error: "bg-error-tint text-error-tint-text border-border",
};

export function Chip({ tone = "neutral", children, className = "" }: ChipProps) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-1 font-mono text-label-sm ${TONE_CLASSES[tone]} ${className}`}
    >
      {children}
    </span>
  );
}

interface CitationChipProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  index: number;
  label?: string;
  active?: boolean;
}

export function CitationChip({
  index,
  label,
  active = false,
  className = "",
  ...props
}: CitationChipProps) {
  return (
    <button
      type="button"
      title={label ? `Open source: ${label}` : `Open source [${index}]`}
      className={`inline-flex items-center justify-center rounded-full border px-2 py-0.5 font-mono text-label-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-1 ${
        active
          ? "bg-accent text-accent-text border-accent"
          : "bg-accent-tint text-accent-tint-text border-border hover:bg-accent hover:text-accent-text"
      } ${className}`}
      {...props}
    >
      [{index}]
    </button>
  );
}
