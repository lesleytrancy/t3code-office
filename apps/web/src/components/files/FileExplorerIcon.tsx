import {
  FileCode2Icon,
  FileIcon,
  FileImageIcon,
  FileJsonIcon,
  FileSpreadsheetIcon,
  FileTextIcon,
  FolderIcon,
  FolderOpenIcon,
  SettingsIcon,
  TerminalSquareIcon,
} from "lucide-react";

import { cn } from "~/lib/utils";

const CODE_EXTENSIONS = new Set([
  "ts",
  "tsx",
  "mts",
  "cts",
  "js",
  "jsx",
  "mjs",
  "cjs",
  "py",
  "rs",
  "go",
  "java",
  "kt",
  "swift",
  "c",
  "cpp",
  "h",
  "hpp",
  "cs",
  "rb",
  "php",
  "html",
  "htm",
  "css",
  "scss",
  "less",
  "vue",
  "svelte",
  "astro",
  "sql",
  "graphql",
  "gql",
  "lua",
  "dart",
]);

const JSON_EXTENSIONS = new Set(["json", "jsonc", "json5"]);
const CONFIG_EXTENSIONS = new Set(["yaml", "yml", "toml", "ini", "env", "conf", "cfg"]);
const SHELL_EXTENSIONS = new Set(["sh", "bash", "zsh", "fish", "ps1", "bat", "cmd"]);
const IMAGE_EXTENSIONS = new Set([
  "png",
  "jpg",
  "jpeg",
  "gif",
  "webp",
  "svg",
  "ico",
  "avif",
  "bmp",
]);
const DOC_EXTENSIONS = new Set(["md", "mdx", "txt", "rst", "rtf"]);
const TABLE_EXTENSIONS = new Set(["csv", "tsv", "xlsx", "xls"]);

export function FileExplorerIcon({
  name,
  kind,
  expanded = false,
  className,
}: {
  readonly name: string;
  readonly kind: "file" | "directory";
  readonly expanded?: boolean;
  readonly className?: string;
}) {
  if (kind === "directory") {
    const Icon = expanded ? FolderOpenIcon : FolderIcon;
    return <Icon className={cn("size-3.5 shrink-0 text-warning/85", className)} />;
  }

  const lower = name.toLowerCase();
  const dotIndex = lower.lastIndexOf(".");
  const ext = dotIndex > 0 ? lower.slice(dotIndex + 1) : "";

  if (JSON_EXTENSIONS.has(ext)) {
    return <FileJsonIcon className={cn("size-3.5 shrink-0 text-warning", className)} />;
  }
  if (ext === "ts" || ext === "tsx" || ext === "mts" || ext === "cts") {
    return <FileCode2Icon className={cn("size-3.5 shrink-0 text-info", className)} />;
  }
  if (ext === "js" || ext === "jsx" || ext === "mjs" || ext === "cjs") {
    return <FileCode2Icon className={cn("size-3.5 shrink-0 text-warning", className)} />;
  }
  if (CODE_EXTENSIONS.has(ext)) {
    return <FileCode2Icon className={cn("size-3.5 shrink-0 text-info/90", className)} />;
  }
  if (SHELL_EXTENSIONS.has(ext) || lower === "dockerfile" || lower === "makefile") {
    return <TerminalSquareIcon className={cn("size-3.5 shrink-0 text-success", className)} />;
  }
  if (CONFIG_EXTENSIONS.has(ext) || lower.startsWith(".")) {
    return <SettingsIcon className={cn("size-3.5 shrink-0 text-muted-foreground", className)} />;
  }
  if (IMAGE_EXTENSIONS.has(ext)) {
    return <FileImageIcon className={cn("size-3.5 shrink-0 text-guest", className)} />;
  }
  if (TABLE_EXTENSIONS.has(ext)) {
    return <FileSpreadsheetIcon className={cn("size-3.5 shrink-0 text-success", className)} />;
  }
  if (DOC_EXTENSIONS.has(ext)) {
    return <FileTextIcon className={cn("size-3.5 shrink-0 text-muted-foreground", className)} />;
  }
  return <FileIcon className={cn("size-3.5 shrink-0 text-muted-foreground", className)} />;
}
