import type { EnvironmentId, ScopedThreadRef } from "@t3tools/contracts";
import { useGT } from "gt-react";
import type * as Monaco from "monaco-editor";
import { useEffect, useRef, useState } from "react";

import { Spinner } from "~/components/ui/spinner";
import { type DraftId, useComposerDraftStore } from "~/composerDraftStore";
import { useStableCallback } from "~/hooks/useStableCallback";
import { buildFileReviewComment } from "~/reviewCommentContext";
import { nextFileCommentId } from "./fileCommentAnnotations";
import { changeFileSaveSession, useFileSaveSession } from "./fileSaveSessions";
import { monacoLanguageForPath } from "./monacoLanguage";
import {
  ensureMonacoThemes,
  ensureMonacoWorkers,
  monacoThemeForResolvedTheme,
} from "./monacoWorkers";
import { getProjectFileContents, setProjectFileQueryData } from "./projectFilesQueryState";

export interface MonacoCodeEditorProps {
  readonly environmentId: EnvironmentId;
  readonly cwd: string;
  readonly relativePath: string;
  readonly contents: string;
  readonly resolvedTheme: "light" | "dark";
  readonly wordWrap: boolean;
  readonly readOnly: boolean;
  readonly revealLine: number | null;
  readonly revealRequestId: number;
  readonly composerDraftTarget?: ScopedThreadRef | DraftId;
  readonly onPendingChange?: (relativePath: string, pending: boolean) => void;
  readonly onReady?: (focus: () => void) => void;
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

const REVEAL_LINE_DECORATION_MS = 1800;

export function MonacoCodeEditor({
  environmentId,
  cwd,
  relativePath,
  contents,
  resolvedTheme,
  wordWrap,
  readOnly,
  revealLine,
  revealRequestId,
  composerDraftTarget,
  onPendingChange,
  onReady,
}: MonacoCodeEditorProps) {
  const gt = useGT();
  const addSelectionToChatLabel = gt`Add selection to chat`;
  const containerRef = useRef<HTMLDivElement | null>(null);
  const editorRef = useRef<Monaco.editor.IStandaloneCodeEditor | null>(null);
  const monacoRef = useRef<typeof Monaco | null>(null);
  const isApplyingExternalRef = useRef(false);
  const lastEmittedContentsRef = useRef<string>(contents);
  const revealDecorationRef = useRef<Monaco.editor.IEditorDecorationsCollection | null>(null);
  const revealTimerRef = useRef<number | null>(null);
  const handledRevealRef = useRef<{ line: number; requestId: number } | null>(null);
  const [loading, setLoading] = useState(true);

  const saveTarget = { environmentId, cwd, relativePath };
  const handlePendingChangeStable = useStableCallback((path: string, pending: boolean) =>
    onPendingChange?.(path, pending),
  );
  useFileSaveSession(saveTarget, handlePendingChangeStable);

  const addReviewComment = useComposerDraftStore((store) => store.addReviewComment);

  const handleContentChange = useStableCallback((nextValue: string) => {
    if (readOnly) return;
    lastEmittedContentsRef.current = nextValue;
    if (nextValue === getProjectFileContents(environmentId, cwd, relativePath)) return;
    setProjectFileQueryData(environmentId, cwd, relativePath, nextValue);
    changeFileSaveSession(saveTarget, nextValue);
  });

  const handleExplicitSave = useStableCallback(() => {
    const editor = editorRef.current;
    if (!editor || readOnly) return;
    const currentValue = editor.getValue();
    lastEmittedContentsRef.current = currentValue;
    setProjectFileQueryData(environmentId, cwd, relativePath, currentValue);
    changeFileSaveSession(saveTarget, currentValue);
  });

  const handleAddSelectionComment = useStableCallback(() => {
    const editor = editorRef.current;
    if (!editor || !composerDraftTarget) return;
    const selection = editor.getSelection();
    if (!selection) return;
    const startLine = Math.min(selection.startLineNumber, selection.endLineNumber);
    const endLine = Math.max(selection.startLineNumber, selection.endLineNumber);
    addReviewComment(
      composerDraftTarget,
      buildFileReviewComment({
        id: nextFileCommentId(),
        filePath: relativePath,
        startLine,
        endLine,
        text: "",
        contents: editor.getValue(),
      }),
    );
  });

  const notifyReady = useStableCallback((focus: () => void) => {
    onReady?.(focus);
  });

  const applyRevealLine = useStableCallback(
    (
      editor: Monaco.editor.IStandaloneCodeEditor,
      monaco: typeof Monaco,
      line: number,
      requestId: number,
    ) => {
      if (
        handledRevealRef.current?.line === line &&
        handledRevealRef.current.requestId === requestId
      ) {
        return;
      }
      handledRevealRef.current = { line, requestId };
      const model = editor.getModel();
      if (!model) return;
      const clampedLine = Math.max(1, Math.min(model.getLineCount(), Math.floor(line)));
      editor.revealLineInCenter(clampedLine, monaco.editor.ScrollType.Smooth);
      editor.setPosition({ lineNumber: clampedLine, column: 1 });

      revealDecorationRef.current?.clear();
      revealDecorationRef.current = editor.createDecorationsCollection([
        {
          range: new monaco.Range(clampedLine, 1, clampedLine, 1),
          options: {
            isWholeLine: true,
            className: "t3-monaco-reveal-line",
          },
        },
      ]);
      if (revealTimerRef.current !== null) {
        window.clearTimeout(revealTimerRef.current);
      }
      revealTimerRef.current = window.setTimeout(() => {
        revealTimerRef.current = null;
        revealDecorationRef.current?.clear();
      }, REVEAL_LINE_DECORATION_MS);
    },
  );

  const readInitialEditorConfig = useStableCallback(() => ({
    contents,
    resolvedTheme,
    readOnly,
    wordWrap,
    hasComposerDraftTarget: Boolean(composerDraftTarget),
    addSelectionToChatLabel,
    revealLine,
    revealRequestId,
  }));

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- mounts and disposes the imperative Monaco editor instance
  useEffect(() => {
    let disposed = false;
    let contentListener: Monaco.IDisposable | null = null;
    let editorInstance: Monaco.editor.IStandaloneCodeEditor | null = null;
    let modelInstance: Monaco.editor.ITextModel | null = null;

    void loadMonaco().then((monaco) => {
      if (disposed) return;
      const host = containerRef.current;
      if (!host) return;
      monacoRef.current = monaco;

      const initial = readInitialEditorConfig();
      const language = monacoLanguageForPath(relativePath);
      const uri = monaco.Uri.from({
        scheme: "t3-file",
        authority: encodeURIComponent(`${environmentId}:${cwd}`),
        path: `/${relativePath.replace(/^\/+/, "")}`,
      });
      const existingModel = monaco.editor.getModel(uri);
      if (existingModel) {
        existingModel.dispose();
      }
      modelInstance = monaco.editor.createModel(initial.contents, language, uri);
      lastEmittedContentsRef.current = initial.contents;

      editorInstance = monaco.editor.create(host, {
        model: modelInstance,
        theme: monacoThemeForResolvedTheme(initial.resolvedTheme),
        readOnly: initial.readOnly,
        automaticLayout: true,
        wordWrap: initial.wordWrap ? "on" : "off",
        fontSize: 13,
        lineHeight: 20,
        tabSize: 2,
        insertSpaces: true,
        scrollBeyondLastLine: false,
        smoothScrolling: true,
        cursorBlinking: "smooth",
        cursorSmoothCaretAnimation: "on",
        bracketPairColorization: { enabled: true },
        guides: {
          indentation: true,
          bracketPairs: true,
        },
        minimap: {
          enabled: true,
          maxColumn: 80,
          renderCharacters: false,
        },
        stickyScroll: {
          enabled: true,
          maxLineCount: 4,
        },
        find: {
          addExtraSpaceOnTop: false,
          autoFindInSelection: "multiline",
          seedSearchStringFromSelection: "selection",
        },
        folding: true,
        foldingHighlight: true,
        renderWhitespace: "selection",
        padding: { top: 8, bottom: 16 },
        overviewRulerBorder: false,
      });
      editorRef.current = editorInstance;

      editorInstance.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => {
        handleExplicitSave();
      });

      if (initial.hasComposerDraftTarget) {
        editorInstance.addAction({
          id: "t3code.addReviewComment",
          label: initial.addSelectionToChatLabel,
          contextMenuGroupId: "9_cutcopypaste",
          contextMenuOrder: 99,
          run: () => {
            handleAddSelectionComment();
          },
        });
      }

      contentListener = editorInstance.onDidChangeModelContent(() => {
        if (isApplyingExternalRef.current || !editorInstance) return;
        handleContentChange(editorInstance.getValue());
      });

      setLoading(false);
      notifyReady(() => {
        editorInstance?.focus();
      });

      if (initial.revealLine !== null) {
        applyRevealLine(editorInstance, monaco, initial.revealLine, initial.revealRequestId);
      }
    });

    return () => {
      disposed = true;
      if (revealTimerRef.current !== null) {
        window.clearTimeout(revealTimerRef.current);
        revealTimerRef.current = null;
      }
      revealDecorationRef.current?.clear();
      revealDecorationRef.current = null;
      contentListener?.dispose();
      editorInstance?.dispose();
      modelInstance?.dispose();
      editorRef.current = null;
    };
  }, [
    applyRevealLine,
    cwd,
    environmentId,
    handleAddSelectionComment,
    handleContentChange,
    handleExplicitSave,
    notifyReady,
    readInitialEditorConfig,
    relativePath,
  ]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- syncs external disk reloads into the active Monaco model
  useEffect(() => {
    const editor = editorRef.current;
    if (!editor) return;
    if (contents === lastEmittedContentsRef.current) return;
    const model = editor.getModel();
    if (!model) return;
    if (model.getValue() === contents) {
      lastEmittedContentsRef.current = contents;
      return;
    }
    const selection = editor.getSelection();
    const scrollTop = editor.getScrollTop();
    isApplyingExternalRef.current = true;
    try {
      model.setValue(contents);
      lastEmittedContentsRef.current = contents;
      if (selection) {
        editor.setSelection(selection);
      }
      editor.setScrollTop(scrollTop);
    } finally {
      isApplyingExternalRef.current = false;
    }
  }, [contents]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- syncs live theme changes to Monaco
  useEffect(() => {
    const monaco = monacoRef.current;
    if (!monaco) return;
    monaco.editor.setTheme(monacoThemeForResolvedTheme(resolvedTheme));
  }, [resolvedTheme]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- syncs live word wrap and readOnly options to Monaco
  useEffect(() => {
    editorRef.current?.updateOptions({
      wordWrap: wordWrap ? "on" : "off",
      readOnly,
    });
  }, [wordWrap, readOnly]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reveals requested line numbers in Monaco
  useEffect(() => {
    const editor = editorRef.current;
    const monaco = monacoRef.current;
    if (!editor || !monaco || revealLine === null) return;
    applyRevealLine(editor, monaco, revealLine, revealRequestId);
  }, [revealLine, revealRequestId, applyRevealLine]);

  return (
    <div
      className="relative flex min-h-0 flex-1 flex-col overflow-hidden bg-background"
      data-monaco-code-editor={relativePath}
      // Prevent parent T3 Code shortcuts (like global Cmd+F or Escape) from hijacking Monaco's editor keys.
      onKeyDown={(event) => {
        const key = event.key.toLowerCase();
        if (
          (event.metaKey || event.ctrlKey) &&
          (key === "f" || key === "h" || key === "s" || key === "g" || key === "d")
        ) {
          event.stopPropagation();
        }
      }}
    >
      {loading ? (
        <div className="flex min-h-0 flex-1 items-center justify-center text-muted-foreground">
          <Spinner className="size-4" />
        </div>
      ) : null}
      <div ref={containerRef} className={loading ? "hidden" : "min-h-0 flex-1"} />
    </div>
  );
}
