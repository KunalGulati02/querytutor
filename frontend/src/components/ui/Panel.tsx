import type { ReactNode } from "react";

interface PanelProps {
  children: ReactNode;
  className?: string;
}

export function Panel({ children, className = "" }: PanelProps) {
  return (
    <section
      className={`rounded-lg border border-border bg-surface-card p-4 shadow-sm ${className}`}
    >
      {children}
    </section>
  );
}
