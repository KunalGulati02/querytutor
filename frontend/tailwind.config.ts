import type { Config } from "tailwindcss";

const STRICT_SCALE = {
  "0": "0px",
  px: "1px",
  "1": "4px",
  "2": "8px",
  "3": "12px",
  "4": "16px",
  "6": "24px",
  "8": "32px",
  "12": "48px",
  "16": "64px",
};

const config: Config = {
  darkMode: "class",
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    padding: STRICT_SCALE,
    margin: { ...STRICT_SCALE, auto: "auto" },
    gap: STRICT_SCALE,
    fontFamily: {
      sans: ['"Plus Jakarta Sans"', "system-ui", "sans-serif"],
      mono: ['"JetBrains Mono"', "ui-monospace", "monospace"],
    },
    fontSize: {
      "headline-xl": ["2.25rem", { lineHeight: "2.75rem", letterSpacing: "-0.02em", fontWeight: "600" }],
      "headline-lg": ["1.5rem", { lineHeight: "2rem", letterSpacing: "-0.015em", fontWeight: "600" }],
      "headline-md": ["1.25rem", { lineHeight: "1.75rem", letterSpacing: "-0.005em", fontWeight: "600" }],
      "headline-sm": ["1rem", { lineHeight: "1.5rem", letterSpacing: "-0.005em", fontWeight: "600" }],
      "body-lg": ["1.125rem", { lineHeight: "1.75rem", letterSpacing: "0em", fontWeight: "400" }],
      "body-md": ["0.9375rem", { lineHeight: "1.5rem", letterSpacing: "0em", fontWeight: "400" }],
      "body-sm": ["0.875rem", { lineHeight: "1.25rem", letterSpacing: "0.005em", fontWeight: "400" }],
      "label-md": ["0.875rem", { lineHeight: "1.25rem", letterSpacing: "0.01em", fontWeight: "500" }],
      "label-sm": ["0.75rem", { lineHeight: "1rem", letterSpacing: "0.03em", fontWeight: "500" }],
      "code-md": ["0.8125rem", { lineHeight: "1.375rem", letterSpacing: "0em", fontWeight: "400" }],
    },
    borderRadius: {
      none: "0px",
      sm: "4px",
      DEFAULT: "8px",
      md: "8px",
      lg: "12px",
      full: "9999px",
    },
    extend: {
      colors: {
        bg: "var(--color-bg)",
        "surface-low": "var(--color-surface-low)",
        surface: "var(--color-surface)",
        "surface-high": "var(--color-surface-high)",
        "surface-highest": "var(--color-surface-highest)",
        "surface-card": "var(--color-surface-card)",
        ink: "var(--color-text)",
        "ink-muted": "var(--color-text-muted)",
        "ink-subtle": "var(--color-text-subtle)",
        border: "var(--color-border)",
        accent: "var(--color-accent)",
        "accent-hover": "var(--color-accent-hover)",
        "accent-text": "var(--color-accent-text)",
        "accent-tint": "var(--color-accent-tint)",
        "accent-tint-text": "var(--color-accent-tint-text)",
        success: "var(--color-success)",
        "success-tint": "var(--color-success-tint)",
        "success-tint-text": "var(--color-success-tint-text)",
        error: "var(--color-error)",
        "error-tint": "var(--color-error-tint)",
        "error-tint-text": "var(--color-error-tint-text)",
      },
      boxShadow: {
        sm: "var(--shadow-sm)",
        md: "var(--shadow-md)",
      },
    },
  },
  plugins: [],
};

export default config;
