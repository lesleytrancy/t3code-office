import { describe, expect, it } from "vite-plus/test";

import {
  computeDropPreviewRect,
  computeLayoutRects,
  createDefaultLayoutTree,
  decodeWorkspaceLayoutNode,
  detectDropZone,
  hasPanelInTree,
  movePanelInTree,
  pruneLayoutTree,
  removePanelFromTree,
  swapPanelsInTree,
  updateSplitRatio,
  type WorkspacePanelId,
} from "./workspacePanelLayout";
import { useWorkspacePanelLayoutStore } from "./workspacePanelLayoutStore";

describe("workspacePanelLayout", () => {
  it("computes full-coverage rects for the default layout tree", () => {
    const tree = createDefaultLayoutTree();
    const layout = computeLayoutRects(tree);

    expect(layout.panels.sidebar).toEqual({ left: 0, top: 0, width: 20, height: 100 });
    expect(layout.panels.chat?.left).toBeCloseTo(20, 5);
    expect(layout.panels.chat?.width).toBeCloseTo(44.8, 5);
    expect(layout.panels["right-panel"]?.left).toBeCloseTo(64.8, 5);
    expect(layout.panels["right-panel"]?.width).toBeCloseTo(35.2, 5);
    expect(layout.dividers).toHaveLength(2);
  });

  it("prunes hidden panels so visible panels expand to fill 100%", () => {
    const tree = createDefaultLayoutTree();
    const pruned = pruneLayoutTree(tree, new Set<WorkspacePanelId>(["chat"]));
    const layout = computeLayoutRects(pruned);

    expect(layout.panels.chat).toEqual({ left: 0, top: 0, width: 100, height: 100 });
    expect(layout.panels.sidebar).toBeUndefined();
    expect(layout.panels["right-panel"]).toBeUndefined();
    expect(layout.dividers).toHaveLength(0);
  });

  it("splits any panel horizontally or vertically when dragged to an edge", () => {
    const tree = createDefaultLayoutTree();
    const moved = movePanelInTree(tree, "right-panel", "chat", "bottom");
    const layout = computeLayoutRects(moved);

    expect(layout.panels.sidebar).toEqual({ left: 0, top: 0, width: 20, height: 100 });
    expect(layout.panels.chat).toEqual({ left: 20, top: 0, width: 80, height: 50 });
    expect(layout.panels["right-panel"]).toEqual({ left: 20, top: 50, width: 80, height: 50 });
  });

  it("swaps two panels when dropped in the center zone", () => {
    const tree = createDefaultLayoutTree();
    const swapped = movePanelInTree(tree, "sidebar", "right-panel", "center");
    const layout = computeLayoutRects(swapped);

    expect(layout.panels["right-panel"]).toEqual({ left: 0, top: 0, width: 20, height: 100 });
    expect(layout.panels.sidebar?.left).toBeCloseTo(64.8, 5);
  });

  it("inserts a detached explorer panel into the workspace tree and removes it cleanly", () => {
    const tree = createDefaultLayoutTree();
    expect(hasPanelInTree(tree, "explorer")).toBe(false);

    const withExplorer = movePanelInTree(tree, "explorer", "sidebar", "bottom");
    expect(hasPanelInTree(withExplorer, "explorer")).toBe(true);
    const layout = computeLayoutRects(withExplorer);
    expect(layout.panels.sidebar?.top).toBe(0);
    expect(layout.panels.explorer?.top).toBe(75);
    expect(layout.panels.explorer?.height).toBe(25);

    const removed = removePanelFromTree(withExplorer, "explorer");
    expect(removed).not.toBeNull();
    expect(hasPanelInTree(removed!, "explorer")).toBe(false);
  });

  it("updates and clamps split ratios", () => {
    const tree = createDefaultLayoutTree();
    const updated = updateSplitRatio(tree, "root-sidebar", 0.99);
    const layout = computeLayoutRects(updated);
    expect(layout.panels.sidebar?.width).toBeCloseTo(88, 5);
  });

  it("detects edge and center drop zones and computes preview rects", () => {
    const target = { left: 100, top: 100, width: 400, height: 200 };
    expect(detectDropZone(target, 120, 200)).toBe("left");
    expect(detectDropZone(target, 480, 200)).toBe("right");
    expect(detectDropZone(target, 300, 110)).toBe("top");
    expect(detectDropZone(target, 300, 290)).toBe("bottom");
    expect(detectDropZone(target, 300, 200)).toBe("center");
    expect(detectDropZone(target, 300, 150, false)).toBe("top");

    expect(computeDropPreviewRect(target, "left")).toEqual({
      left: 100,
      top: 100,
      width: 200,
      height: 200,
    });
    expect(computeDropPreviewRect(target, "bottom")).toEqual({
      left: 100,
      top: 200,
      width: 400,
      height: 100,
    });
  });

  it("validates decoded layout trees safely", () => {
    const valid = createDefaultLayoutTree();
    expect(decodeWorkspaceLayoutNode(valid)).toEqual(valid);
    expect(decodeWorkspaceLayoutNode({ kind: "leaf", panelId: "unknown" })).toBeNull();
    expect(decodeWorkspaceLayoutNode(null)).toBeNull();
  });

  it("swaps panels directly via swapPanelsInTree", () => {
    const swapped = swapPanelsInTree(createDefaultLayoutTree(), "chat", "sidebar");
    const layout = computeLayoutRects(swapped);
    expect(layout.panels.chat).toEqual({ left: 0, top: 0, width: 20, height: 100 });
  });

  it("manages explorer docking, detaching, and layout reset in the store", () => {
    const store = useWorkspacePanelLayoutStore.getState();
    store.resetLayout();
    expect(useWorkspacePanelLayoutStore.getState().isCustomLayout).toBe(false);
    expect(useWorkspacePanelLayoutStore.getState().explorerDock).toBe("right");

    // Dock Explorer inside file-preview on the left edge.
    store.movePanel("explorer", "file-preview", "left");
    expect(useWorkspacePanelLayoutStore.getState().explorerDock).toBe("left");
    expect(useWorkspacePanelLayoutStore.getState().isCustomLayout).toBe(false);

    // Detach Explorer into the workspace by dropping onto chat top.
    store.movePanel("explorer", "chat", "top");
    expect(useWorkspacePanelLayoutStore.getState().explorerDock).toBe("workspace");
    expect(useWorkspacePanelLayoutStore.getState().explorerWorkspaceOpen).toBe(true);
    expect(useWorkspacePanelLayoutStore.getState().isCustomLayout).toBe(true);
    expect(hasPanelInTree(useWorkspacePanelLayoutStore.getState().tree, "explorer")).toBe(true);

    // Re-dock Explorer inside file-preview on the bottom edge.
    store.movePanel("explorer", "file-preview", "bottom");
    expect(useWorkspacePanelLayoutStore.getState().explorerDock).toBe("bottom");
    expect(useWorkspacePanelLayoutStore.getState().explorerWorkspaceOpen).toBe(false);
    expect(hasPanelInTree(useWorkspacePanelLayoutStore.getState().tree, "explorer")).toBe(false);

    // Reset layout restores defaults.
    store.resetLayout();
    expect(useWorkspacePanelLayoutStore.getState().isCustomLayout).toBe(false);
    expect(useWorkspacePanelLayoutStore.getState().explorerDock).toBe("right");
  });

  it("detaches the terminal to split other panels and docks it back into the drawer", () => {
    const store = useWorkspacePanelLayoutStore.getState();
    store.resetLayout();
    expect(useWorkspacePanelLayoutStore.getState().terminalDock).toBe("drawer");
    expect(hasPanelInTree(useWorkspacePanelLayoutStore.getState().tree, "terminal")).toBe(false);

    // Drag Terminal onto the right panel's bottom edge.
    store.movePanel("terminal", "right-panel", "bottom");
    expect(useWorkspacePanelLayoutStore.getState().terminalDock).toBe("workspace");
    expect(useWorkspacePanelLayoutStore.getState().isCustomLayout).toBe(true);
    expect(hasPanelInTree(useWorkspacePanelLayoutStore.getState().tree, "terminal")).toBe(true);

    // Dock Terminal back at bottom drawer.
    store.setTerminalDock("drawer");
    expect(useWorkspacePanelLayoutStore.getState().terminalDock).toBe("drawer");
    expect(hasPanelInTree(useWorkspacePanelLayoutStore.getState().tree, "terminal")).toBe(false);

    // Dragging another panel onto the drawer terminal promotes and splits it.
    store.movePanel("explorer", "terminal", "left");
    expect(useWorkspacePanelLayoutStore.getState().terminalDock).toBe("workspace");
    expect(useWorkspacePanelLayoutStore.getState().explorerDock).toBe("workspace");
    expect(hasPanelInTree(useWorkspacePanelLayoutStore.getState().tree, "terminal")).toBe(true);
    expect(hasPanelInTree(useWorkspacePanelLayoutStore.getState().tree, "explorer")).toBe(true);

    store.resetLayout();
    expect(useWorkspacePanelLayoutStore.getState().terminalDock).toBe("drawer");
  });

  it("opens, rearranges, and closes the kapa pane in the workspace layout", () => {
    const store = useWorkspacePanelLayoutStore.getState();
    store.resetLayout();
    expect(useWorkspacePanelLayoutStore.getState().kapaOpen).toBe(false);
    expect(hasPanelInTree(useWorkspacePanelLayoutStore.getState().tree, "kapa")).toBe(false);

    store.setKapaOpen(true);
    expect(useWorkspacePanelLayoutStore.getState().kapaOpen).toBe(true);
    expect(useWorkspacePanelLayoutStore.getState().isCustomLayout).toBe(true);
    expect(hasPanelInTree(useWorkspacePanelLayoutStore.getState().tree, "kapa")).toBe(true);

    store.movePanel("kapa", "sidebar", "bottom");
    expect(hasPanelInTree(useWorkspacePanelLayoutStore.getState().tree, "kapa")).toBe(true);

    store.setKapaOpen(false);
    expect(useWorkspacePanelLayoutStore.getState().kapaOpen).toBe(false);

    store.resetLayout();
    expect(useWorkspacePanelLayoutStore.getState().kapaOpen).toBe(false);
  });

  it("closes and reopens chat and saves, applies, resets, and deletes named layouts", () => {
    const store = useWorkspacePanelLayoutStore.getState();
    store.resetLayout();
    expect(useWorkspacePanelLayoutStore.getState().chatOpen).toBe(true);

    // Close Chat to AI panel.
    store.setChatOpen(false);
    expect(useWorkspacePanelLayoutStore.getState().chatOpen).toBe(false);
    expect(useWorkspacePanelLayoutStore.getState().isCustomLayout).toBe(true);

    // Open Messages and save layout with a name.
    store.setKapaOpen(true);
    const saved = store.saveCurrentLayout("Team Focus", {
      sidebarOpen: false,
      rightPanelOpen: true,
      terminalOpen: false,
    });
    expect(saved).not.toBeNull();
    expect(saved?.name).toBe("Team Focus");
    expect(saved?.chatOpen).toBe(false);
    expect(saved?.kapaOpen).toBe(true);
    expect(useWorkspacePanelLayoutStore.getState().activeSavedLayoutId).toBe(saved?.id);

    // Change layout, then reset back to the saved layout.
    store.setChatOpen(true);
    store.setKapaOpen(false);
    const restored = store.resetToSavedLayout();
    expect(restored?.id).toBe(saved?.id);
    expect(useWorkspacePanelLayoutStore.getState().chatOpen).toBe(false);
    expect(useWorkspacePanelLayoutStore.getState().kapaOpen).toBe(true);

    // Delete saved layout and reset to default.
    store.deleteSavedLayout(saved!.id);
    expect(useWorkspacePanelLayoutStore.getState().savedLayouts).toEqual([]);
    expect(useWorkspacePanelLayoutStore.getState().activeSavedLayoutId).toBeNull();

    store.resetLayout();
    expect(useWorkspacePanelLayoutStore.getState().chatOpen).toBe(true);
    expect(useWorkspacePanelLayoutStore.getState().isCustomLayout).toBe(false);
  });
});
