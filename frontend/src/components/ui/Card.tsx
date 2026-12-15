import type { ReactNode } from "react";

interface CardProps {
  children: ReactNode;
  className?: string;
  elevated?: boolean;
  padded?: boolean;
}

export function Card({
  children,
  className = "",
  elevated = false,
  padded = true,
}: CardProps) {
  return (
    <div
      className={`min-w-0 rounded-lg border border-border ${padded ? "p-6" : "p-0"} ${
        elevated ? "bg-surface-card shadow-md" : "bg-surface-low shadow-sm"
      } ${className}`}
    >
      {children}
    </div>
  );
}
