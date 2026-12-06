import type * as Monaco from "monaco-editor";
import { useEffect, useRef, useState } from "react";

import {
  ensureMonacoThemes,
  ensureMonacoWorkers,
  monacoThemeForResolvedTheme,
} from "~/components/files/monacoWorkers";
import { Spinner } from "~/components/ui/spinner";
import { useStableCallback } from "~/hooks/useStableCallback";
import { useRenderedAppearance } from "~/hooks/useTheme";

export interface KapaMarkdownEditorProps {
  readonly documentId: string;
  readonly value: string;
  readonly initialLine?: number | null;
  readonly onChange: (value: string) => void;
  readonly onCommit: (value: string) => void;
}

let monacoPromise: Promise<typeof Monaco> | null = null;

function loadMonaco(): Promise<typeof Monaco> {
  if (!monacoPromise) {
    ensureMonacoWorkers();
    monacoPromise = import("monaco-editor").then((mod) => {
      ensureMonacoThemes(mod);
      return mod;
    });
  }
  return monacoPromise;
}

function applyExternalMonacoValue(
  editor: Monaco.editor.IStandaloneCodeEditor,
  model: Monaco.editor.ITextModel,
  value: string,
  isApplyingExternalRef: { current: boolean },
  lastEmittedRef: { current: string },
): void {
  const selection = editor.getSelection();
  const scrollTop = editor.getScrollTop();
  isApplyingExternalRef.current = true;
  try {
    model.setValue(value);
    lastEmittedRef.current = value;
    if (selection) {
      editor.setSelection(selection);
    }
    editor.setScrollTop(scrollTop);
  } finally {
    isApplyingExternalRef.current = false;
  }
}

export function KapaMarkdownEditor({
  documentId,
  value,
  initialLine = null,
  onChange,
  onCommit,
}: KapaMarkdownEditorProps) {
  const resolvedTheme = useRenderedAppearance();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const editorRef = useRef<Monaco.editor.IStandaloneCodeEditor | null>(null);
  const monacoRef = useRef<typeof Monaco | null>(null);
  const isApplyingExternalRef = useRef(false);
  const lastEmittedRef = useRef(value);
  const committedRef = useRef(false);
  const [loading, setLoading] = useState(true);

  const handleChangeStable = useStableCallback((nextValue: string) => {
    lastEmittedRef.current = nextValue;
    onChange(nextValue);
  });

  const handleCommitStable = useStableCallback(() => {
    if (committedRef.current) return;
    committedRef.current = true;
    const current = editorRef.current?.getValue() ?? lastEmittedRef.current;
    onCommit(current);
  });

  const readInitialConfig = useStableCallback(() => ({
    value,
    resolvedTheme,
    initialLine,
  }));

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- mounts and disposes the imperative Monaco editor instance
  useEffect(() => {
    let disposed = false;
    let rafId: number | null = null;
    let contentListener: Monaco.IDisposable | null = null;
    let editorInstance: Monaco.editor.IStandaloneCodeEditor | null = null;
    let modelInstance: Monaco.editor.ITextModel | null = null;
    committedRef.current = false;

    void loadMonaco().then((monaco) => {
      if (disposed) return;
      const host = containerRef.current;
      if (!host) return;
      monacoRef.current = monaco;

      const initial = readInitialConfig();
      const uri = monaco.Uri.from({
        scheme: "t3-notes",
        authority: "project",
        path: `/${encodeURIComponent(documentId)}.md`,
      });
      const existingModel = monaco.editor.getModel(uri);
      if (existingModel) {
        existingModel.dispose();
      }
      modelInstance = monaco.editor.createModel(initial.value, "markdown", uri);
      lastEmittedRef.current = initial.value;

      editorInstance = monaco.editor.create(host, {
        model: modelInstance,
        theme: monacoThemeForResolvedTheme(initial.resolvedTheme),
        automaticLayout: true,
        wordWrap: "on",
        fontSize: 12.5,
        lineHeight: 20,
        tabSize: 2,
        insertSpaces: true,
        lineNumbers: "off",
        glyphMargin: false,
        folding: true,
        lineDecorationsWidth: 8,
        lineNumbersMinChars: 0,
        minimap: { enabled: false },
        scrollBeyondLastLine: false,
        smoothScrolling: true,
        cursorBlinking: "smooth",
        cursorSmoothCaretAnimation: "on",
        overviewRulerLanes: 0,
        overviewRulerBorder: false,
        hideCursorInOverviewRuler: true,
        renderLineHighlight: "line",
        padding: { top: 10, bottom: 12 },
        scrollbar: {
          verticalScrollbarSize: 6,
          horizontalScrollbarSize: 6,
        },
      });
      editorRef.current = editorInstance;

      editorInstance.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => {
        handleCommitStable();
      });
      editorInstance.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, () => {
        handleCommitStable();
      });
      editorInstance.addCommand(monaco.KeyCode.Escape, () => {
        handleCommitStable();
      });

      contentListener = editorInstance.onDidChangeModelContent(() => {
        if (isApplyingExternalRef.current || !editorInstance) return;
        handleChangeStable(editorInstance.getValue());
      });

      setLoading(false);

      const targetLine = initial.initialLine;
      const focusAndReveal = () => {
        if (disposed || !editorInstance || !modelInstance) return;
        editorInstance.layout();
        if (targetLine !== null && targetLine >= 1) {
          const clamped = Math.max(
            1,
            Math.min(modelInstance.getLineCount(), Math.floor(targetLine)),
          );
          const column = modelInstance.getLineMaxColumn(clamped);
          editorInstance.setPosition({ lineNumber: clamped, column });
          editorInstance.revealLineInCenter(clamped, monaco.editor.ScrollType.Immediate);
        }
        editorInstance.focus();
      };

      focusAndReveal();
      rafId = window.requestAnimationFrame(focusAndReveal);
    });

    return () => {
      disposed = true;
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
      contentListener?.dispose();
      editorInstance?.dispose();
      modelInstance?.dispose();
      editorRef.current = null;
    };
  }, [documentId, handleChangeStable, handleCommitStable, readInitialConfig]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- syncs external markdown updates into the active Monaco model
  useEffect(() => {
    const editor = editorRef.current;
    if (!editor) return;
    if (value === lastEmittedRef.current) return;
    const model = editor.getModel();
    if (!model) return;
    if (model.getValue() === value) {
      lastEmittedRef.current = value;
      return;
    }
    applyExternalMonacoValue(editor, model, value, isApplyingExternalRef, lastEmittedRef);
  }, [value]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- syncs live appearance changes to Monaco
  useEffect(() => {
    const monaco = monacoRef.current;
    if (!monaco) return;
    monaco.editor.setTheme(monacoThemeForResolvedTheme(resolvedTheme));
  }, [resolvedTheme]);

  return (
    <div
      className="relative flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-background"
      data-kapa-monaco-editor={documentId}
      onKeyDown={(event) => {
        const key = event.key.toLowerCase();
        if ((event.metaKey || event.ctrlKey) && key === "s") {
          event.preventDefault();
          event.stopPropagation();
          handleCommitStable();
          return;
        }
        if (
          event.key === "Escape" ||
          ((event.metaKey || event.ctrlKey) &&
            (key === "f" || key === "h" || key === "g" || key === "d"))
        ) {
          event.stopPropagation();
        }
      }}
    >
      {loading ? (
        <div className="flex h-full min-h-0 flex-1 items-center justify-center text-muted-foreground">
          <Spinner className="size-4" />
        </div>
      ) : null}
      <div ref={containerRef} className={loading ? "hidden" : "h-full min-h-0 flex-1"} />
    </div>
  );
}
