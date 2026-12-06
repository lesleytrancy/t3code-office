import type { ProjectEntry } from "@t3tools/contracts";

export type ExplorerInlineAction =
  | { readonly kind: "create-file"; readonly parentDir: string }
  | { readonly kind: "create-folder"; readonly parentDir: string }
  | {
      readonly kind: "rename";
      readonly targetPath: string;
      readonly targetKind: ProjectEntry["kind"];
      readonly parentDir: string;
    };

export function parentDirectoryOf(relativePath: string): string {
  const normalized = relativePath.replace(/\/+$/, "");
  const slashIndex = normalized.lastIndexOf("/");
  return slashIndex === -1 ? "" : normalized.slice(0, slashIndex);
}

export function basenameOf(relativePath: string): string {
  const normalized = relativePath.replace(/\/+$/, "");
  const slashIndex = normalized.lastIndexOf("/");
  return slashIndex === -1 ? normalized : normalized.slice(slashIndex + 1);
}

export function filenameStemEndIndex(name: string, kind: ProjectEntry["kind"]): number {
  if (kind === "directory") return name.length;
  const dotIndex = name.lastIndexOf(".");
  // Keep dotfiles like `.env` selected in full.
  return dotIndex > 0 ? dotIndex : name.length;
}

export function resolveTargetParentDirectory(
  selectedPath: string | null | undefined,
  entryKinds: ReadonlyMap<string, ProjectEntry["kind"]>,
): string {
  if (!selectedPath) return "";
  const normalized = selectedPath.replace(/\/+$/, "");
  if (!normalized) return "";
  if (entryKinds.get(normalized) === "directory") return normalized;
  return parentDirectoryOf(normalized);
}

export function joinExplorerRelativePath(parentDir: string, rawInput: string): string | null {
  const trimmed = rawInput
    .trim()
    .replaceAll("\\", "/")
    .replace(/^\/+|\/+$/g, "");
  if (!trimmed) return null;
  const combined = parentDir ? `${parentDir}/${trimmed}` : trimmed;
  const segments = combined.split("/");
  if (segments.some((segment) => segment === "" || segment === "." || segment === "..")) {
    return null;
  }
  return segments.join("/");
}
