import { useEffect, useRef } from "react";
import { EditorState } from "@codemirror/state";
import { EditorView, keymap, lineNumbers, placeholder } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { SQLite, sql } from "@codemirror/lang-sql";
import { HighlightStyle, bracketMatching, syntaxHighlighting } from "@codemirror/language";
import { tags } from "@lezer/highlight";

interface SqlCodeEditorProps {
  value: string;
  onChange: (nextValue: string) => void;
  onRun: () => void;
  disabled?: boolean;
}

const EDITOR_THEME = EditorView.theme({
  "&": {
    backgroundColor: "var(--color-surface-card)",
    color: "var(--color-text)",
    fontFamily: '"JetBrains Mono", ui-monospace, monospace',
    fontSize: "13px",
    lineHeight: "22px",
    minHeight: "176px",
    borderRadius: "8px",
  },
  "&.cm-focused": {
    outline: "2px solid var(--color-accent)",
    outlineOffset: "2px",
  },
  ".cm-scroller": {
    overflow: "auto",
    minHeight: "176px",
    maxHeight: "320px",
    fontFamily: '"JetBrains Mono", ui-monospace, monospace',
  },
  ".cm-content": {
    padding: "12px 0",
    caretColor: "var(--color-accent)",
  },
  ".cm-gutters": {
    backgroundColor: "var(--color-surface-low)",
    color: "var(--color-text-subtle)",
    borderRight: "1px solid var(--color-border)",
    paddingRight: "4px",
  },
  ".cm-lineNumbers .cm-gutterElement": {
    padding: "0 8px 0 12px",
    minWidth: "36px",
  },
  ".cm-activeLineGutter": {
    backgroundColor: "var(--color-surface)",
    color: "var(--color-text)",
  },
  ".cm-activeLine": {
    backgroundColor: "var(--color-surface-low)",
  },
  ".cm-selectionBackground, ::selection": {
    backgroundColor: "var(--color-accent-tint)",
  },
  ".cm-cursor": {
    borderLeftColor: "var(--color-accent)",
    borderLeftWidth: "2px",
  },
  ".cm-placeholder": {
    color: "var(--color-text-subtle)",
  },
});

const SQL_HIGHLIGHT_STYLE = HighlightStyle.define([
  { tag: [tags.keyword, tags.operatorKeyword], color: "var(--color-accent)", fontWeight: "600" },
  { tag: [tags.string, tags.special(tags.string)], color: "var(--color-success)" },
  { tag: [tags.number, tags.bool], color: "var(--color-accent-hover)" },
  { tag: [tags.comment], color: "var(--color-text-subtle)", fontStyle: "italic" },
  { tag: [tags.function(tags.variableName), tags.standard(tags.name)], color: "var(--color-text)", fontWeight: "500" },
  { tag: [tags.punctuation, tags.paren, tags.operator], color: "var(--color-text-muted)" },
]);

export function SqlCodeEditor({ value, onChange, onRun, disabled = false }: SqlCodeEditorProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const onChangeRef = useRef(onChange);
  const onRunRef = useRef(onRun);

  onChangeRef.current = onChange;
  onRunRef.current = onRun;

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    const runShortcut = keymap.of([
      {
        key: "Mod-Enter",
        run: () => {
          onRunRef.current();
          return true;
        },
      },
    ]);

    const state = EditorState.create({
      doc: value,
      extensions: [
        lineNumbers(),
        history(),
        bracketMatching(),
        sql({ dialect: SQLite }),
        syntaxHighlighting(SQL_HIGHLIGHT_STYLE),
        EDITOR_THEME,
        placeholder("-- Write your SQLite query here (Ctrl+Enter to run)"),
        runShortcut,
        keymap.of([...defaultKeymap, ...historyKeymap]),
        EditorView.editable.of(!disabled),
        EditorView.contentAttributes.of({
          "aria-label": "SQL query editor",
          role: "textbox",
          "aria-multiline": "true",
        }),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) {
            onChangeRef.current(update.state.doc.toString());
          }
        }),
      ],
    });

    const view = new EditorView({ state, parent: host });
    view.scrollDOM.setAttribute("tabindex", "0");
    view.scrollDOM.setAttribute("aria-label", "SQL editor scroll region");
    viewRef.current = view;

    return () => {
      view.destroy();
      viewRef.current = null;
    };
  }, [disabled]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const current = view.state.doc.toString();
    if (current !== value) {
      view.dispatch({
        changes: { from: 0, to: current.length, insert: value },
      });
    }
  }, [value]);

  return (
    <div
      ref={hostRef}
      className="overflow-hidden rounded-md border border-border bg-surface-card"
    />
  );
}
