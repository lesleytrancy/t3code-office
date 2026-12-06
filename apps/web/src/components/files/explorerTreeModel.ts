import type { ProjectEntry } from "@t3tools/contracts";

import { basenameOf, parentDirectoryOf } from "./explorerActions";

export interface ExplorerTreeNode {
  readonly path: string;
  readonly name: string;
  readonly kind: ProjectEntry["kind"];
  readonly ignored: boolean;
  readonly depth: number;
  readonly parentPath: string;
  readonly children: ExplorerTreeNode[];
}

export interface FlattenedTreeRow {
  readonly node: ExplorerTreeNode;
  readonly isExpanded: boolean;
}

const nameCollator = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: "base",
});

function compareTreeNodes(left: ExplorerTreeNode, right: ExplorerTreeNode): number {
  if (left.kind !== right.kind) {
    return left.kind === "directory" ? -1 : 1;
  }
  return nameCollator.compare(left.name, right.name);
}

/**
 * Builds a sorted hierarchical tree from flat workspace entries (VS Code Explorer order:
 * directories first, then files, natural case-insensitive alphabetical).
 */
export function buildExplorerTree(entries: ReadonlyArray<ProjectEntry>): ExplorerTreeNode[] {
  const byPath = new Map<string, ExplorerTreeNode>();

  const ensureDirectory = (dirPath: string): ExplorerTreeNode => {
    const existing = byPath.get(dirPath);
    if (existing) return existing;
    const parentPath = parentDirectoryOf(dirPath);
    const depth = dirPath.split("/").length - 1;
    const node: ExplorerTreeNode = {
      path: dirPath,
      name: basenameOf(dirPath),
      kind: "directory",
      ignored: false,
      depth,
      parentPath,
      children: [],
    };
    byPath.set(dirPath, node);
    if (parentPath) {
      ensureDirectory(parentPath);
    }
    return node;
  };

  for (const entry of entries) {
    const normalized = entry.path.replace(/\/+$/, "");
    if (!normalized) continue;
    const parentPath = parentDirectoryOf(normalized);
    if (parentPath) {
      ensureDirectory(parentPath);
    }
    const existing = byPath.get(normalized);
    if (existing) {
      byPath.set(normalized, {
        ...existing,
        kind: entry.kind,
        ignored: entry.ignored === true,
      });
    } else {
      byPath.set(normalized, {
        path: normalized,
        name: basenameOf(normalized),
        kind: entry.kind,
        ignored: entry.ignored === true,
        depth: normalized.split("/").length - 1,
        parentPath,
        children: [],
      });
    }
  }

  const roots: ExplorerTreeNode[] = [];
  for (const node of byPath.values()) {
    if (!node.parentPath) {
      roots.push(node);
    } else {
      const parent = byPath.get(node.parentPath);
      if (parent) {
        parent.children.push(node);
      } else {
        roots.push(node);
      }
    }
  }

  const sortRecursive = (nodes: ExplorerTreeNode[]) => {
    nodes.sort(compareTreeNodes);
    for (const node of nodes) {
      if (node.children.length > 0) {
        sortRecursive(node.children);
      }
    }
  };
  sortRecursive(roots);
  return roots;
}

/**
 * Flattens visible tree rows according to the expanded directory set.
 */
export function flattenVisibleTree(
  roots: ReadonlyArray<ExplorerTreeNode>,
  expandedDirs: ReadonlySet<string>,
): FlattenedTreeRow[] {
  const rows: FlattenedTreeRow[] = [];
  const visit = (nodes: ReadonlyArray<ExplorerTreeNode>) => {
    for (const node of nodes) {
      const isExpanded = node.kind === "directory" && expandedDirs.has(node.path);
      rows.push({ node, isExpanded });
      if (isExpanded && node.children.length > 0) {
        visit(node.children);
      }
    }
  };
  visit(roots);
  return rows;
}

/**
 * Returns true if `sourcePath` can be moved into `targetDir` (empty string means workspace root).
 * Disallows moving onto its current parent, onto itself, or into its own descendant.
 */
export function canMoveExplorerPath(sourcePath: string, targetDir: string): boolean {
  const source = sourcePath.replace(/\/+$/, "");
  const target = targetDir.replace(/\/+$/, "");
  if (!source) return false;
  if (parentDirectoryOf(source) === target) return false;
  if (source === target) return false;
  if (target.startsWith(`${source}/`)) return false;
  return true;
}

export function movedExplorerPath(sourcePath: string, targetDir: string): string {
  const name = basenameOf(sourcePath);
  const target = targetDir.replace(/\/+$/, "");
  return target ? `${target}/${name}` : name;
}

export function ancestorDirectoriesOf(relativePath: string): string[] {
  const normalized = relativePath.replace(/\/+$/, "");
  const segments = normalized.split("/");
  const ancestors: string[] = [];
  for (let index = 1; index < segments.length; index++) {
    ancestors.push(segments.slice(0, index).join("/"));
  }
  return ancestors;
}
