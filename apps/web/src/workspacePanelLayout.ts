export type WorkspacePanelId =
  | "sidebar"
  | "chat"
  | "right-panel"
  | "explorer"
  | "terminal"
  | "kapa";
export type WorkspaceDropTargetId = WorkspacePanelId | "file-preview";
export type SplitDirection = "horizontal" | "vertical";
export type DropZone = "left" | "right" | "top" | "bottom" | "center";
export type ExplorerDock = "right" | "left" | "top" | "bottom" | "workspace";
export type TerminalDock = "drawer" | "workspace";

export type WorkspaceLayoutNode =
  | { readonly kind: "leaf"; readonly panelId: WorkspacePanelId }
  | {
      readonly kind: "split";
      readonly id: string;
      readonly direction: SplitDirection;
      readonly ratio: number;
      readonly first: WorkspaceLayoutNode;
      readonly second: WorkspaceLayoutNode;
    };

export interface LayoutRect {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

export function isTopLeftPanelRect(rect: LayoutRect | undefined): boolean {
  return Boolean(rect && rect.top < 1 && rect.left < 1);
}

export function isTopRightPanelRect(rect: LayoutRect | undefined): boolean {
  return Boolean(rect && rect.top < 1 && rect.left + rect.width > 99);
}

export interface LayoutDivider {
  readonly id: string;
  readonly direction: SplitDirection;
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
  readonly containerBounds: LayoutRect;
  readonly ratio: number;
}

export interface ComputedWorkspaceLayout {
  readonly panels: Partial<Record<WorkspacePanelId, LayoutRect>>;
  readonly dividers: readonly LayoutDivider[];
}

const MIN_SPLIT_RATIO = 0.12;
const MAX_SPLIT_RATIO = 0.88;

const FULL_BOUNDS: LayoutRect = { left: 0, top: 0, width: 100, height: 100 };
const VALID_PANEL_IDS: ReadonlySet<string> = new Set<WorkspacePanelId>([
  "sidebar",
  "chat",
  "right-panel",
  "explorer",
  "terminal",
  "kapa",
]);

function clampSplitRatio(ratio: number): number {
  if (!Number.isFinite(ratio)) return 0.5;
  return Math.max(MIN_SPLIT_RATIO, Math.min(MAX_SPLIT_RATIO, ratio));
}

export function createDefaultLayoutTree(): WorkspaceLayoutNode {
  return {
    kind: "split",
    id: "root-sidebar",
    direction: "horizontal",
    ratio: 0.2,
    first: { kind: "leaf", panelId: "sidebar" },
    second: {
      kind: "split",
      id: "root-main",
      direction: "horizontal",
      ratio: 0.56,
      first: { kind: "leaf", panelId: "chat" },
      second: { kind: "leaf", panelId: "right-panel" },
    },
  };
}

export function hasPanelInTree(node: WorkspaceLayoutNode, panelId: WorkspacePanelId): boolean {
  if (node.kind === "leaf") return node.panelId === panelId;
  return hasPanelInTree(node.first, panelId) || hasPanelInTree(node.second, panelId);
}

function collectSplitIds(node: WorkspaceLayoutNode, out = new Set<string>()): Set<string> {
  if (node.kind === "leaf") return out;
  out.add(node.id);
  collectSplitIds(node.first, out);
  collectSplitIds(node.second, out);
  return out;
}

function nextUniqueSplitId(tree: WorkspaceLayoutNode, base: string): string {
  const existing = collectSplitIds(tree);
  if (!existing.has(base)) return base;
  let index = 2;
  while (existing.has(`${base}-${index}`)) index += 1;
  return `${base}-${index}`;
}

export function pruneLayoutTree(
  node: WorkspaceLayoutNode,
  visiblePanels: ReadonlySet<WorkspacePanelId>,
): WorkspaceLayoutNode | null {
  if (node.kind === "leaf") {
    return visiblePanels.has(node.panelId) ? node : null;
  }
  const first = pruneLayoutTree(node.first, visiblePanels);
  const second = pruneLayoutTree(node.second, visiblePanels);
  if (first === null) return second;
  if (second === null) return first;
  if (first === node.first && second === node.second) return node;
  return { ...node, first, second };
}

export function computeLayoutRects(
  node: WorkspaceLayoutNode | null,
  bounds: LayoutRect = FULL_BOUNDS,
): ComputedWorkspaceLayout {
  const panels: Partial<Record<WorkspacePanelId, LayoutRect>> = {};
  const dividers: LayoutDivider[] = [];
  if (node === null) return { panels, dividers };

  const visit = (current: WorkspaceLayoutNode, rect: LayoutRect) => {
    if (current.kind === "leaf") {
      panels[current.panelId] = rect;
      return;
    }
    const ratio = clampSplitRatio(current.ratio);
    if (current.direction === "horizontal") {
      const firstWidth = rect.width * ratio;
      const secondWidth = rect.width - firstWidth;
      dividers.push({
        id: current.id,
        direction: "horizontal",
        left: rect.left + firstWidth,
        top: rect.top,
        width: 0,
        height: rect.height,
        containerBounds: rect,
        ratio,
      });
      visit(current.first, {
        left: rect.left,
        top: rect.top,
        width: firstWidth,
        height: rect.height,
      });
      visit(current.second, {
        left: rect.left + firstWidth,
        top: rect.top,
        width: secondWidth,
        height: rect.height,
      });
      return;
    }

    const firstHeight = rect.height * ratio;
    const secondHeight = rect.height - firstHeight;
    dividers.push({
      id: current.id,
      direction: "vertical",
      left: rect.left,
      top: rect.top + firstHeight,
      width: rect.width,
      height: 0,
      containerBounds: rect,
      ratio,
    });
    visit(current.first, {
      left: rect.left,
      top: rect.top,
      width: rect.width,
      height: firstHeight,
    });
    visit(current.second, {
      left: rect.left,
      top: rect.top + firstHeight,
      width: rect.width,
      height: secondHeight,
    });
  };

  visit(node, bounds);
  return { panels, dividers };
}

export function removePanelFromTree(
  node: WorkspaceLayoutNode,
  panelId: WorkspacePanelId,
): WorkspaceLayoutNode | null {
  if (node.kind === "leaf") {
    return node.panelId === panelId ? null : node;
  }
  const first = removePanelFromTree(node.first, panelId);
  const second = removePanelFromTree(node.second, panelId);
  if (first === null) return second;
  if (second === null) return first;
  if (first === node.first && second === node.second) return node;
  return { ...node, first, second };
}

export function swapPanelsInTree(
  node: WorkspaceLayoutNode,
  firstPanelId: WorkspacePanelId,
  secondPanelId: WorkspacePanelId,
): WorkspaceLayoutNode {
  if (firstPanelId === secondPanelId) return node;
  if (node.kind === "leaf") {
    if (node.panelId === firstPanelId) return { kind: "leaf", panelId: secondPanelId };
    if (node.panelId === secondPanelId) return { kind: "leaf", panelId: firstPanelId };
    return node;
  }
  const first = swapPanelsInTree(node.first, firstPanelId, secondPanelId);
  const second = swapPanelsInTree(node.second, firstPanelId, secondPanelId);
  if (first === node.first && second === node.second) return node;
  return { ...node, first, second };
}

function insertPanelAtTarget(
  node: WorkspaceLayoutNode,
  sourcePanelId: WorkspacePanelId,
  targetPanelId: WorkspacePanelId,
  direction: SplitDirection,
  placeFirst: boolean,
  splitId: string,
  ratio: number,
): WorkspaceLayoutNode {
  if (node.kind === "leaf") {
    if (node.panelId !== targetPanelId) return node;
    const sourceLeaf: WorkspaceLayoutNode = { kind: "leaf", panelId: sourcePanelId };
    return {
      kind: "split",
      id: splitId,
      direction,
      ratio,
      first: placeFirst ? sourceLeaf : node,
      second: placeFirst ? node : sourceLeaf,
    };
  }
  const first = insertPanelAtTarget(
    node.first,
    sourcePanelId,
    targetPanelId,
    direction,
    placeFirst,
    splitId,
    ratio,
  );
  const second = insertPanelAtTarget(
    node.second,
    sourcePanelId,
    targetPanelId,
    direction,
    placeFirst,
    splitId,
    ratio,
  );
  if (first === node.first && second === node.second) return node;
  return { ...node, first, second };
}

function defaultInsertRatio(sourcePanelId: WorkspacePanelId, placeFirst: boolean): number {
  if (sourcePanelId === "sidebar" || sourcePanelId === "explorer") {
    return placeFirst ? 0.25 : 0.75;
  }
  if (sourcePanelId === "terminal") {
    return placeFirst ? 0.35 : 0.65;
  }
  if (sourcePanelId === "kapa") {
    return placeFirst ? 0.3 : 0.7;
  }
  return 0.5;
}

export function movePanelInTree(
  tree: WorkspaceLayoutNode,
  sourcePanelId: WorkspacePanelId,
  targetPanelId: WorkspacePanelId,
  zone: DropZone,
): WorkspaceLayoutNode {
  if (sourcePanelId === targetPanelId || !hasPanelInTree(tree, targetPanelId)) return tree;

  if (zone === "center") {
    if (hasPanelInTree(tree, sourcePanelId)) {
      return swapPanelsInTree(tree, sourcePanelId, targetPanelId);
    }
    // A newly detached panel dropped on center splits the target on the right so no panel disappears.
    const splitId = nextUniqueSplitId(tree, `split-${sourcePanelId}-${targetPanelId}`);
    return insertPanelAtTarget(
      tree,
      sourcePanelId,
      targetPanelId,
      "horizontal",
      false,
      splitId,
      defaultInsertRatio(sourcePanelId, false),
    );
  }

  const pruned = removePanelFromTree(tree, sourcePanelId) ?? tree;
  if (!hasPanelInTree(pruned, targetPanelId)) return tree;
  const direction: SplitDirection = zone === "left" || zone === "right" ? "horizontal" : "vertical";
  const placeFirst = zone === "left" || zone === "top";
  const splitId = nextUniqueSplitId(pruned, `split-${sourcePanelId}-${targetPanelId}`);
  return insertPanelAtTarget(
    pruned,
    sourcePanelId,
    targetPanelId,
    direction,
    placeFirst,
    splitId,
    defaultInsertRatio(sourcePanelId, placeFirst),
  );
}

export function updateSplitRatio(
  node: WorkspaceLayoutNode,
  splitId: string,
  ratio: number,
): WorkspaceLayoutNode {
  if (node.kind === "leaf") return node;
  if (node.id === splitId) {
    const nextRatio = clampSplitRatio(ratio);
    return nextRatio === node.ratio ? node : { ...node, ratio: nextRatio };
  }
  const first = updateSplitRatio(node.first, splitId, ratio);
  const second = updateSplitRatio(node.second, splitId, ratio);
  if (first === node.first && second === node.second) return node;
  return { ...node, first, second };
}

export function detectDropZone(
  rect: LayoutRect,
  clientX: number,
  clientY: number,
  allowCenter = true,
): DropZone | null {
  if (rect.width <= 0 || rect.height <= 0) return null;
  const rx = (clientX - rect.left) / rect.width;
  const ry = (clientY - rect.top) / rect.height;
  if (rx < 0 || rx > 1 || ry < 0 || ry > 1) return null;

  const edgeThreshold = allowCenter ? 0.3 : 0.5;
  if (
    allowCenter &&
    rx >= edgeThreshold &&
    rx <= 1 - edgeThreshold &&
    ry >= edgeThreshold &&
    ry <= 1 - edgeThreshold
  ) {
    return "center";
  }

  const distances: readonly [DropZone, number][] = [
    ["left", rx],
    ["right", 1 - rx],
    ["top", ry],
    ["bottom", 1 - ry],
  ];
  let bestZone: DropZone = "left";
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const [zone, distance] of distances) {
    if (distance < bestDistance) {
      bestDistance = distance;
      bestZone = zone;
    }
  }
  return bestZone;
}

export function computeDropPreviewRect(targetRect: LayoutRect, zone: DropZone): LayoutRect {
  switch (zone) {
    case "left":
      return {
        left: targetRect.left,
        top: targetRect.top,
        width: targetRect.width * 0.5,
        height: targetRect.height,
      };
    case "right":
      return {
        left: targetRect.left + targetRect.width * 0.5,
        top: targetRect.top,
        width: targetRect.width * 0.5,
        height: targetRect.height,
      };
    case "top":
      return {
        left: targetRect.left,
        top: targetRect.top,
        width: targetRect.width,
        height: targetRect.height * 0.5,
      };
    case "bottom":
      return {
        left: targetRect.left,
        top: targetRect.top + targetRect.height * 0.5,
        width: targetRect.width,
        height: targetRect.height * 0.5,
      };
    case "center":
      return targetRect;
  }
}

export function decodeWorkspaceLayoutNode(raw: unknown): WorkspaceLayoutNode | null {
  if (!raw || typeof raw !== "object") return null;
  const record = raw as Record<string, unknown>;
  if (record.kind === "leaf") {
    if (typeof record.panelId !== "string" || !VALID_PANEL_IDS.has(record.panelId)) return null;
    return { kind: "leaf", panelId: record.panelId as WorkspacePanelId };
  }
  if (record.kind === "split") {
    if (
      typeof record.id !== "string" ||
      record.id.length === 0 ||
      (record.direction !== "horizontal" && record.direction !== "vertical") ||
      typeof record.ratio !== "number" ||
      !Number.isFinite(record.ratio)
    ) {
      return null;
    }
    const first = decodeWorkspaceLayoutNode(record.first);
    const second = decodeWorkspaceLayoutNode(record.second);
    if (first === null || second === null) return null;
    return {
      kind: "split",
      id: record.id,
      direction: record.direction,
      ratio: clampSplitRatio(record.ratio),
      first,
      second,
    };
  }
  return null;
}
