import editorWorker from "monaco-editor/editor/editor.worker?worker";
import cssWorker from "monaco-editor/language/css/css.worker?worker";
import htmlWorker from "monaco-editor/language/html/html.worker?worker";
import jsonWorker from "monaco-editor/language/json/json.worker?worker";
import tsWorker from "monaco-editor/language/typescript/ts.worker?worker";

type MonacoModule = typeof import("monaco-editor");

interface MonacoGlobalScope {
  MonacoEnvironment?: {
    getWorker: (workerId: string, label: string) => Worker;
  };
}

let workersConfigured = false;
let themesConfigured = false;

export function ensureMonacoWorkers(): void {
  if (workersConfigured || typeof self === "undefined") return;
  workersConfigured = true;
  (self as unknown as MonacoGlobalScope).MonacoEnvironment = {
    getWorker(_workerId: string, label: string) {
      switch (label) {
        case "json":
          return new jsonWorker();
        case "css":
        case "scss":
        case "less":
          return new cssWorker();
        case "html":
        case "handlebars":
        case "razor":
          return new htmlWorker();
        case "typescript":
        case "javascript":
          return new tsWorker();
        default:
          return new editorWorker();
      }
    },
  };
}

const T3_MONACO_DARK_THEME = "t3-vscode-dark";
const T3_MONACO_LIGHT_THEME = "t3-vscode-light";

export function ensureMonacoThemes(monaco: MonacoModule): void {
  if (themesConfigured) return;
  themesConfigured = true;

  monaco.editor.defineTheme(T3_MONACO_DARK_THEME, {
    base: "vs-dark",
    inherit: true,
    rules: [],
    colors: {
      "editor.background": "#121316",
      "editorGutter.background": "#121316",
      "editorLineNumber.foreground": "#5c6370",
      "editorLineNumber.activeForeground": "#abb2bf",
      "editor.lineHighlightBackground": "#ffffff0a",
      "editor.selectionBackground": "#3e68ff44",
      "editor.inactiveSelectionBackground": "#3e68ff26",
      "editor.findMatchBackground": "#e5c07b55",
      "editor.findMatchHighlightBackground": "#e5c07b2a",
      "minimap.background": "#121316",
    },
  });

  monaco.editor.defineTheme(T3_MONACO_LIGHT_THEME, {
    base: "vs",
    inherit: true,
    rules: [],
    colors: {
      "editor.background": "#ffffff",
      "editorGutter.background": "#ffffff",
      "editorLineNumber.foreground": "#9ca3af",
      "editorLineNumber.activeForeground": "#374151",
      "editor.lineHighlightBackground": "#00000008",
      "editor.selectionBackground": "#3b82f633",
      "editor.inactiveSelectionBackground": "#3b82f61c",
      "editor.findMatchBackground": "#f59e0b55",
      "editor.findMatchHighlightBackground": "#f59e0b2a",
      "minimap.background": "#ffffff",
    },
  });
}

export function monacoThemeForResolvedTheme(resolvedTheme: "light" | "dark"): string {
  return resolvedTheme === "dark" ? T3_MONACO_DARK_THEME : T3_MONACO_LIGHT_THEME;
}
