import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import { resolveStorage } from "./lib/storage";
import {
  computeLayoutRects,
  createDefaultLayoutTree,
  decodeWorkspaceLayoutNode,
  hasPanelInTree,
  movePanelInTree,
  pruneLayoutTree,
  removePanelFromTree,
  updateSplitRatio,
  type ComputedWorkspaceLayout,
  type DropZone,
  type ExplorerDock,
  type LayoutRect,
  type TerminalDock,
  type WorkspaceDropTargetId,
  type WorkspaceLayoutNode,
  type WorkspacePanelId,
} from "./workspacePanelLayout";

const WORKSPACE_PANEL_LAYOUT_STORAGE_KEY = "t3code:workspace-panel-layout:v1";
const WORKSPACE_PANEL_LAYOUT_STORAGE_VERSION = 1;

export interface WorkspacePanelDragState {
  readonly panelId: WorkspacePanelId;
  readonly pointerX: number;
  readonly pointerY: number;
  readonly targetId: WorkspaceDropTargetId | null;
  readonly targetRect: LayoutRect | null;
  readonly zone: DropZone | null;
}

export interface WorkspacePanelAvailability {
  readonly isChatRoute: boolean;
  readonly rightPanelVisible: boolean;
  readonly rightPanelMaximized: boolean;
  readonly explorerAvailable: boolean;
  readonly terminalOpen: boolean;
}

const DEFAULT_AVAILABILITY: WorkspacePanelAvailability = {
  isChatRoute: false,
  rightPanelVisible: false,
  rightPanelMaximized: false,
  explorerAvailable: false,
  terminalOpen: false,
};

const VALID_EXPLORER_DOCKS: ReadonlySet<string> = new Set<ExplorerDock>([
  "right",
  "left",
  "top",
  "bottom",
  "workspace",
]);

const VALID_TERMINAL_DOCKS: ReadonlySet<string> = new Set<TerminalDock>(["drawer", "workspace"]);

export interface SavedWorkspaceLayout {
  readonly id: string;
  readonly name: string;
  readonly tree: WorkspaceLayoutNode;
  readonly chatOpen: boolean;
  readonly sidebarOpen: boolean;
  readonly rightPanelOpen: boolean;
  readonly explorerDock: ExplorerDock;
  readonly explorerWorkspaceOpen: boolean;
  readonly terminalDock: TerminalDock;
  readonly terminalOpen: boolean;
  readonly kapaOpen: boolean;
  readonly updatedAt: number;
}

export interface SaveLayoutVisibilitySnapshot {
  readonly sidebarOpen?: boolean;
  readonly rightPanelOpen?: boolean;
  readonly terminalOpen?: boolean;
}

interface WorkspacePanelLayoutState {
  tree: WorkspaceLayoutNode;
  isCustomLayout: boolean;
  isLayoutEditing: boolean;
  chatOpen: boolean;
  explorerDock: ExplorerDock;
  explorerWorkspaceOpen: boolean;
  terminalDock: TerminalDock;
  kapaOpen: boolean;
  savedLayouts: readonly SavedWorkspaceLayout[];
  activeSavedLayoutId: string | null;
  dragging: WorkspacePanelDragState | null;
  availability: WorkspacePanelAvailability;
  setLayoutEditing: (editing: boolean) => void;
  confirmLayoutEditing: () => void;
  startDrag: (panelId: WorkspacePanelId, pointerX: number, pointerY: number) => void;
  updateDrag: (
    pointerX: number,
    pointerY: number,
    targetId: WorkspaceDropTargetId | null,
    targetRect: LayoutRect | null,
    zone: DropZone | null,
  ) => void;
  commitDrag: () => void;
  cancelDrag: () => void;
  movePanel: (
    sourcePanelId: WorkspacePanelId,
    targetId: WorkspaceDropTargetId,
    zone: DropZone,
  ) => void;
  setSplitRatio: (splitId: string, ratio: number) => void;
  resetSplitRatio: (splitId: string) => void;
  setChatOpen: (open: boolean) => void;
  toggleChatOpen: () => void;
  setExplorerDock: (dock: ExplorerDock) => void;
  setExplorerWorkspaceOpen: (open: boolean) => void;
  toggleExplorerWorkspaceOpen: () => void;
  setTerminalDock: (dock: TerminalDock) => void;
  setKapaOpen: (open: boolean) => void;
  toggleKapaOpen: () => void;
  saveCurrentLayout: (
    name: string,
    snapshot?: SaveLayoutVisibilitySnapshot,
  ) => SavedWorkspaceLayout | null;
  applySavedLayout: (id: string) => SavedWorkspaceLayout | null;
  resetToSavedLayout: (id?: string) => SavedWorkspaceLayout | null;
  deleteSavedLayout: (id: string) => void;
  setAvailability: (patch: Partial<WorkspacePanelAvailability>) => void;
  resetLayout: () => void;
}

function decodeSavedWorkspaceLayout(raw: unknown): SavedWorkspaceLayout | null {
  if (!raw || typeof raw !== "object") return null;
  const record = raw as Record<string, unknown>;
  if (typeof record.id !== "string" || record.id.trim().length === 0) return null;
  if (typeof record.name !== "string" || record.name.trim().length === 0) return null;
  const decodedTree = decodeWorkspaceLayoutNode(record.tree);
  if (
    !decodedTree ||
    !hasPanelInTree(decodedTree, "sidebar") ||
    !hasPanelInTree(decodedTree, "chat") ||
    !hasPanelInTree(decodedTree, "right-panel")
  ) {
    return null;
  }
  const explorerDock =
    typeof record.explorerDock === "string" && VALID_EXPLORER_DOCKS.has(record.explorerDock)
      ? (record.explorerDock as ExplorerDock)
      : "right";
  const terminalDock =
    typeof record.terminalDock === "string" && VALID_TERMINAL_DOCKS.has(record.terminalDock)
      ? (record.terminalDock as TerminalDock)
      : hasPanelInTree(decodedTree, "terminal")
        ? "workspace"
        : "drawer";
  return {
    id: record.id,
    name: record.name.trim(),
    tree: decodedTree,
    chatOpen: record.chatOpen !== false,
    sidebarOpen: record.sidebarOpen !== false,
    rightPanelOpen: record.rightPanelOpen === true,
    explorerDock,
    explorerWorkspaceOpen: explorerDock === "workspace" && record.explorerWorkspaceOpen === true,
    terminalDock,
    terminalOpen: record.terminalOpen === true,
    kapaOpen: record.kapaOpen === true,
    updatedAt:
      typeof record.updatedAt === "number" && Number.isFinite(record.updatedAt)
        ? record.updatedAt
        : 0,
  };
}

function decodePersistedState(persisted: unknown): {
  tree: WorkspaceLayoutNode;
  isCustomLayout: boolean;
  chatOpen: boolean;
  explorerDock: ExplorerDock;
  explorerWorkspaceOpen: boolean;
  terminalDock: TerminalDock;
  kapaOpen: boolean;
  savedLayouts: readonly SavedWorkspaceLayout[];
  activeSavedLayoutId: string | null;
} {
  const fallback = {
    tree: createDefaultLayoutTree(),
    isCustomLayout: false,
    chatOpen: true,
    explorerDock: "right" as ExplorerDock,
    explorerWorkspaceOpen: false,
    terminalDock: "drawer" as TerminalDock,
    kapaOpen: false,
    savedLayouts: [] as readonly SavedWorkspaceLayout[],
    activeSavedLayoutId: null as string | null,
  };
  if (!persisted || typeof persisted !== "object") return fallback;
  const record = persisted as Record<string, unknown>;
  const decodedTree = decodeWorkspaceLayoutNode(record.tree);
  const tree =
    decodedTree &&
    hasPanelInTree(decodedTree, "sidebar") &&
    hasPanelInTree(decodedTree, "chat") &&
    hasPanelInTree(decodedTree, "right-panel")
      ? decodedTree
      : createDefaultLayoutTree();
  const chatOpen = record.chatOpen !== false;
  const explorerDock =
    typeof record.explorerDock === "string" && VALID_EXPLORER_DOCKS.has(record.explorerDock)
      ? (record.explorerDock as ExplorerDock)
      : "right";
  const explorerWorkspaceOpen =
    explorerDock === "workspace" && record.explorerWorkspaceOpen === true;
  const terminalDock =
    typeof record.terminalDock === "string" && VALID_TERMINAL_DOCKS.has(record.terminalDock)
      ? (record.terminalDock as TerminalDock)
      : hasPanelInTree(tree, "terminal")
        ? "workspace"
        : "drawer";
  const kapaOpen = record.kapaOpen === true;
  const savedLayouts = Array.isArray(record.savedLayouts)
    ? record.savedLayouts
        .map(decodeSavedWorkspaceLayout)
        .filter((item): item is SavedWorkspaceLayout => item !== null)
    : [];
  const activeSavedLayoutId =
    typeof record.activeSavedLayoutId === "string" &&
    savedLayouts.some((item) => item.id === record.activeSavedLayoutId)
      ? record.activeSavedLayoutId
      : null;
  const isCustomLayout =
    record.isCustomLayout === true ||
    !chatOpen ||
    explorerDock === "workspace" ||
    terminalDock === "workspace" ||
    kapaOpen ||
    hasPanelInTree(tree, "explorer") ||
    hasPanelInTree(tree, "terminal") ||
    hasPanelInTree(tree, "kapa");
  return {
    tree,
    isCustomLayout,
    chatOpen,
    explorerDock,
    explorerWorkspaceOpen,
    terminalDock,
    kapaOpen,
    savedLayouts,
    activeSavedLayoutId,
  };
}

export const useWorkspacePanelLayoutStore = create<WorkspacePanelLayoutState>()(
  persist(
    (set, get) => ({
      tree: createDefaultLayoutTree(),
      isCustomLayout: false,
      isLayoutEditing: false,
      chatOpen: true,
      explorerDock: "right",
      explorerWorkspaceOpen: false,
      terminalDock: "drawer",
      kapaOpen: false,
      savedLayouts: [],
      activeSavedLayoutId: null,
      dragging: null,
      availability: DEFAULT_AVAILABILITY,

      setLayoutEditing: (editing) =>
        set((state) => ({
          isLayoutEditing: editing,
          ...(editing ? {} : { dragging: null }),
          ...(state.isLayoutEditing === editing ? {} : {}),
        })),

      confirmLayoutEditing: () =>
        set({
          isLayoutEditing: false,
          dragging: null,
        }),

      startDrag: (panelId, pointerX, pointerY) =>
        set({
          isLayoutEditing: true,
          dragging: {
            panelId,
            pointerX,
            pointerY,
            targetId: null,
            targetRect: null,
            zone: null,
          },
        }),

      updateDrag: (pointerX, pointerY, targetId, targetRect, zone) =>
        set((state) => {
          if (!state.dragging) return state;
          return {
            dragging: {
              ...state.dragging,
              pointerX,
              pointerY,
              targetId,
              targetRect,
              zone,
            },
          };
        }),

      commitDrag: () => {
        const { dragging, movePanel } = get();
        if (!dragging) return;
        set({ dragging: null });
        if (dragging.targetId === null || dragging.zone === null) return;
        movePanel(dragging.panelId, dragging.targetId, dragging.zone);
      },

      cancelDrag: () => set({ dragging: null }),

      movePanel: (sourcePanelId, targetId, zone) =>
        set((state) => {
          if (sourcePanelId === targetId) return state;

          // Dropping Explorer onto the file preview docks it inside FilePreviewPanel on that edge.
          if (sourcePanelId === "explorer" && targetId === "file-preview") {
            const dock: Exclude<ExplorerDock, "workspace"> = zone === "center" ? "right" : zone;
            const nextTree = removePanelFromTree(state.tree, "explorer") ?? state.tree;
            return {
              tree: nextTree,
              explorerDock: dock,
              explorerWorkspaceOpen: false,
            };
          }

          if (targetId === "file-preview") {
            // Non-explorer panels dropped on file-preview target the containing right-panel.
            const nextTree = movePanelInTree(state.tree, sourcePanelId, "right-panel", zone);
            return {
              tree: nextTree,
              isCustomLayout: true,
              ...(sourcePanelId === "terminal" ? { terminalDock: "workspace" as const } : {}),
            };
          }

          const baseTree =
            targetId === "terminal" && !hasPanelInTree(state.tree, "terminal")
              ? movePanelInTree(state.tree, "terminal", "chat", "bottom")
              : state.tree;
          const nextTree = movePanelInTree(baseTree, sourcePanelId, targetId, zone);
          return {
            tree: nextTree,
            isCustomLayout: true,
            ...(sourcePanelId === "chat" ? { chatOpen: true } : {}),
            ...(sourcePanelId === "explorer"
              ? { explorerDock: "workspace" as const, explorerWorkspaceOpen: true }
              : {}),
            ...(sourcePanelId === "terminal" || targetId === "terminal"
              ? { terminalDock: "workspace" as const }
              : {}),
            ...(sourcePanelId === "kapa" ? { kapaOpen: true } : {}),
          };
        }),

      setSplitRatio: (splitId, ratio) =>
        set((state) => {
          const nextTree = updateSplitRatio(state.tree, splitId, ratio);
          return nextTree === state.tree ? state : { tree: nextTree, isCustomLayout: true };
        }),

      resetSplitRatio: (splitId) =>
        set((state) => {
          const nextTree = updateSplitRatio(state.tree, splitId, 0.5);
          return nextTree === state.tree ? state : { tree: nextTree };
        }),

      setChatOpen: (open) =>
        set((state) => ({
          chatOpen: open,
          ...(open ? {} : { isCustomLayout: true }),
          ...(state.chatOpen === open ? {} : {}),
        })),

      toggleChatOpen: () => {
        const current = get().chatOpen;
        get().setChatOpen(!current);
      },

      setExplorerDock: (dock) =>
        set((state) => {
          if (dock === "workspace") {
            const nextTree = hasPanelInTree(state.tree, "explorer")
              ? state.tree
              : movePanelInTree(state.tree, "explorer", "right-panel", "right");
            return {
              tree: nextTree,
              isCustomLayout: true,
              explorerDock: "workspace",
              explorerWorkspaceOpen: true,
            };
          }
          const nextTree = removePanelFromTree(state.tree, "explorer") ?? state.tree;
          return {
            tree: nextTree,
            explorerDock: dock,
            explorerWorkspaceOpen: false,
          };
        }),

      setExplorerWorkspaceOpen: (open) =>
        set((state) => {
          if (open && state.explorerDock !== "workspace") {
            return state;
          }
          return { explorerWorkspaceOpen: open };
        }),

      toggleExplorerWorkspaceOpen: () =>
        set((state) => ({
          explorerWorkspaceOpen: !state.explorerWorkspaceOpen,
        })),

      setTerminalDock: (dock) =>
        set((state) => {
          if (dock === "workspace") {
            const nextTree = hasPanelInTree(state.tree, "terminal")
              ? state.tree
              : movePanelInTree(state.tree, "terminal", "chat", "bottom");
            return {
              tree: nextTree,
              isCustomLayout: true,
              terminalDock: "workspace",
            };
          }
          const nextTree = removePanelFromTree(state.tree, "terminal") ?? state.tree;
          return {
            tree: nextTree,
            terminalDock: "drawer",
          };
        }),

      setKapaOpen: (open) =>
        set((state) => {
          if (open) {
            const targetId = hasPanelInTree(state.tree, "right-panel") ? "right-panel" : "chat";
            const nextTree = hasPanelInTree(state.tree, "kapa")
              ? state.tree
              : movePanelInTree(state.tree, "kapa", targetId, "right");
            return {
              tree: nextTree,
              isCustomLayout: true,
              kapaOpen: true,
            };
          }
          return { kapaOpen: false };
        }),

      toggleKapaOpen: () => {
        const current = get().kapaOpen;
        get().setKapaOpen(!current);
      },

      saveCurrentLayout: (name, snapshot) => {
        const trimmed = name.trim();
        if (!trimmed) return null;
        const state = get();
        const existing = state.savedLayouts.find(
          (item) => item.name.toLowerCase() === trimmed.toLowerCase(),
        );
        const saved: SavedWorkspaceLayout = {
          id:
            existing?.id ??
            `layout-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
          name: trimmed,
          tree: state.tree,
          chatOpen: state.chatOpen,
          sidebarOpen: snapshot?.sidebarOpen ?? true,
          rightPanelOpen: snapshot?.rightPanelOpen ?? state.availability.rightPanelVisible,
          explorerDock: state.explorerDock,
          explorerWorkspaceOpen: state.explorerWorkspaceOpen,
          terminalDock: state.terminalDock,
          terminalOpen: snapshot?.terminalOpen ?? state.availability.terminalOpen,
          kapaOpen: state.kapaOpen,
          updatedAt: Date.now(),
        };
        const nextSavedLayouts = existing
          ? state.savedLayouts.map((item) => (item.id === existing.id ? saved : item))
          : [...state.savedLayouts, saved];
        set({
          savedLayouts: nextSavedLayouts,
          activeSavedLayoutId: saved.id,
          isLayoutEditing: false,
          dragging: null,
        });
        return saved;
      },

      applySavedLayout: (id) => {
        const state = get();
        const saved = state.savedLayouts.find((item) => item.id === id);
        if (!saved) return null;
        set({
          tree: saved.tree,
          chatOpen: saved.chatOpen,
          explorerDock: saved.explorerDock,
          explorerWorkspaceOpen: saved.explorerWorkspaceOpen,
          terminalDock: saved.terminalDock,
          kapaOpen: saved.kapaOpen,
          isCustomLayout: true,
          isLayoutEditing: false,
          dragging: null,
          activeSavedLayoutId: saved.id,
        });
        return saved;
      },

      resetToSavedLayout: (id) => {
        const targetId = id ?? get().activeSavedLayoutId;
        if (!targetId) return null;
        return get().applySavedLayout(targetId);
      },

      deleteSavedLayout: (id) =>
        set((state) => ({
          savedLayouts: state.savedLayouts.filter((item) => item.id !== id),
          activeSavedLayoutId: state.activeSavedLayoutId === id ? null : state.activeSavedLayoutId,
        })),

      setAvailability: (patch) =>
        set((state) => {
          const next = { ...state.availability, ...patch };
          if (
            next.isChatRoute === state.availability.isChatRoute &&
            next.rightPanelVisible === state.availability.rightPanelVisible &&
            next.rightPanelMaximized === state.availability.rightPanelMaximized &&
            next.explorerAvailable === state.availability.explorerAvailable &&
            next.terminalOpen === state.availability.terminalOpen
          ) {
            return state;
          }
          return { availability: next };
        }),

      resetLayout: () =>
        set({
          tree: createDefaultLayoutTree(),
          isCustomLayout: false,
          isLayoutEditing: false,
          chatOpen: true,
          explorerDock: "right",
          explorerWorkspaceOpen: false,
          terminalDock: "drawer",
          kapaOpen: false,
          activeSavedLayoutId: null,
          dragging: null,
        }),
    }),
    {
      name: WORKSPACE_PANEL_LAYOUT_STORAGE_KEY,
      version: WORKSPACE_PANEL_LAYOUT_STORAGE_VERSION,
      storage: createJSONStorage(() =>
        resolveStorage(typeof window !== "undefined" ? window.localStorage : undefined),
      ),
      partialize: (state) => ({
        tree: state.tree,
        isCustomLayout: state.isCustomLayout,
        chatOpen: state.chatOpen,
        explorerDock: state.explorerDock,
        explorerWorkspaceOpen: state.explorerWorkspaceOpen,
        terminalDock: state.terminalDock,
        kapaOpen: state.kapaOpen,
        savedLayouts: state.savedLayouts,
        activeSavedLayoutId: state.activeSavedLayoutId,
      }),
      migrate: (persistedState) => decodePersistedState(persistedState),
    },
  ),
);

function resolveVisibleWorkspacePanels(input: {
  readonly sidebarOpen: boolean;
  readonly chatOpen: boolean;
  readonly availability: WorkspacePanelAvailability;
  readonly explorerDock: ExplorerDock;
  readonly explorerWorkspaceOpen: boolean;
  readonly terminalDock: TerminalDock;
  readonly kapaOpen: boolean;
}): Set<WorkspacePanelId> {
  const visible = new Set<WorkspacePanelId>();
  if (input.sidebarOpen) visible.add("sidebar");
  if (
    input.chatOpen &&
    (!input.availability.isChatRoute || !input.availability.rightPanelMaximized)
  ) {
    visible.add("chat");
  }
  if (input.availability.isChatRoute && input.availability.rightPanelVisible) {
    visible.add("right-panel");
  }
  if (
    input.availability.isChatRoute &&
    input.availability.explorerAvailable &&
    input.explorerDock === "workspace" &&
    input.explorerWorkspaceOpen &&
    !input.availability.rightPanelMaximized
  ) {
    visible.add("explorer");
  }
  if (
    input.availability.isChatRoute &&
    input.availability.terminalOpen &&
    input.terminalDock === "workspace" &&
    !input.availability.rightPanelMaximized
  ) {
    visible.add("terminal");
  }
  if (input.kapaOpen && !input.availability.rightPanelMaximized) {
    visible.add("kapa");
  }
  return visible;
}

export function useComputedWorkspaceLayout(
  sidebarOpen: boolean,
  isMobile: boolean,
): ComputedWorkspaceLayout & { readonly active: boolean; readonly isChatRoute: boolean } {
  const tree = useWorkspacePanelLayoutStore((state) => state.tree);
  const isCustomLayout = useWorkspacePanelLayoutStore((state) => state.isCustomLayout);
  const chatOpen = useWorkspacePanelLayoutStore((state) => state.chatOpen);
  const explorerDock = useWorkspacePanelLayoutStore((state) => state.explorerDock);
  const explorerWorkspaceOpen = useWorkspacePanelLayoutStore(
    (state) => state.explorerWorkspaceOpen,
  );
  const terminalDock = useWorkspacePanelLayoutStore((state) => state.terminalDock);
  const kapaOpen = useWorkspacePanelLayoutStore((state) => state.kapaOpen);
  const availability = useWorkspacePanelLayoutStore((state) => state.availability);

  const active = !isMobile && isCustomLayout;
  if (!active) {
    return {
      active: false,
      isChatRoute: availability.isChatRoute,
      panels: {},
      dividers: [],
    };
  }
  const visiblePanels = resolveVisibleWorkspacePanels({
    sidebarOpen,
    chatOpen,
    availability,
    explorerDock,
    explorerWorkspaceOpen,
    terminalDock,
    kapaOpen,
  });
  const pruned = pruneLayoutTree(tree, visiblePanels);
  const layout = computeLayoutRects(pruned);
  return {
    active: true,
    isChatRoute: availability.isChatRoute,
    panels: layout.panels,
    dividers: layout.dividers,
  };
}

export function layoutRectToStyle(rect: LayoutRect | undefined): React.CSSProperties | undefined {
  if (!rect) return undefined;
  return {
    left: `${rect.left}%`,
    top: `${rect.top}%`,
    width: `${rect.width}%`,
    height: `${rect.height}%`,
  };
}
