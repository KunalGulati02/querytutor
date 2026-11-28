import type { ReactNode } from "react";

interface CardProps {
  children: ReactNode;
  className?: string;
  elevated?: boolean;
}

export function Card({ children, className = "", elevated = false }: CardProps) {
  return (
    <div
      className={`rounded-lg border border-border p-6 ${
        elevated ? "bg-surface-card shadow-md" : "bg-surface-low shadow-sm"
      } ${className}`}
    >
      {children}
    </div>
  );
}
