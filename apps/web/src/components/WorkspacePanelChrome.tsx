import { useGT } from "gt-react";
import { GripVerticalIcon, LayoutPanelLeftIcon } from "lucide-react";
import {
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  useEffect,
  useRef,
} from "react";

import { beginPointerDragGuard } from "../lib/pointerDragGuard";
import { cn } from "../lib/utils";
import {
  computeDropPreviewRect,
  detectDropZone,
  type DropZone,
  type LayoutDivider,
  type LayoutRect,
  type WorkspaceDropTargetId,
  type WorkspacePanelId,
} from "../workspacePanelLayout";
import {
  useComputedWorkspaceLayout,
  useWorkspacePanelLayoutStore,
} from "../workspacePanelLayoutStore";
import { Button } from "./ui/button";
import { SharedTooltipTrigger } from "./ui/shared-tooltip";
import { useSidebar } from "./ui/sidebar";

const DRAG_ACTIVATION_DISTANCE_PX = 4;
const VALID_DROP_TARGET_IDS: ReadonlySet<string> = new Set<WorkspaceDropTargetId>([
  "sidebar",
  "chat",
  "right-panel",
  "explorer",
  "terminal",
  "kapa",
  "file-preview",
]);

function hitTestWorkspacePanel(
  sourcePanelId: WorkspacePanelId,
  clientX: number,
  clientY: number,
): {
  targetId: WorkspaceDropTargetId;
  targetRect: LayoutRect;
  zone: DropZone;
} | null {
  const candidates = document.querySelectorAll<HTMLElement>("[data-workspace-panel]");
  let best: {
    targetId: WorkspaceDropTargetId;
    targetRect: LayoutRect;
    zone: DropZone;
    priority: number;
    area: number;
  } | null = null;

  for (const element of candidates) {
    const rawId = element.getAttribute("data-workspace-panel");
    if (!rawId || !VALID_DROP_TARGET_IDS.has(rawId)) continue;
    const targetId = rawId as WorkspaceDropTargetId;
    if (targetId === sourcePanelId) continue;
    if (sourcePanelId !== "explorer" && targetId === "file-preview") continue;
    if (element.closest("[inert]")) continue;

    const domRect = element.getBoundingClientRect();
    if (domRect.width < 24 || domRect.height < 24) continue;
    if (
      clientX < domRect.left ||
      clientX > domRect.right ||
      clientY < domRect.top ||
      clientY > domRect.bottom
    ) {
      continue;
    }

    const rect: LayoutRect = {
      left: domRect.left,
      top: domRect.top,
      width: domRect.width,
      height: domRect.height,
    };
    const allowCenter = targetId !== "file-preview";
    const zone = detectDropZone(rect, clientX, clientY, allowCenter);
    if (zone === null) continue;

    // Prefer file-preview over its containing right-panel when dragging Explorer into it.
    const priority = targetId === "file-preview" ? 2 : 1;
    const area = rect.width * rect.height;
    if (
      best === null ||
      priority > best.priority ||
      (priority === best.priority && area < best.area)
    ) {
      best = { targetId, targetRect: rect, zone, priority, area };
    }
  }

  return best ? { targetId: best.targetId, targetRect: best.targetRect, zone: best.zone } : null;
}

export function startWorkspacePanelPointerDrag(options: {
  readonly event: ReactPointerEvent<HTMLElement>;
  readonly panelId: WorkspacePanelId;
  readonly capturePointer?: boolean;
  readonly onDragActivated?: () => void;
  readonly onDropCommitted?: () => void;
  readonly onDragFinished?: (didDrag: boolean) => void;
}): (() => void) | null {
  const {
    event,
    panelId,
    capturePointer = true,
    onDragActivated,
    onDropCommitted,
    onDragFinished,
  } = options;
  if (event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) {
    return null;
  }
  const handle = event.currentTarget;
  const pointerId = event.pointerId;
  const startX = event.clientX;
  const startY = event.clientY;
  let active = false;
  let releaseGuard: (() => void) | null = null;
  const ownerWindow = handle.ownerDocument.defaultView ?? window;
  const ownerDocument = handle.ownerDocument;
  if (capturePointer) {
    try {
      handle.setPointerCapture(pointerId);
    } catch {}
  }

  let cleanedUp = false;
  const cleanup = () => {
    if (cleanedUp) return;
    cleanedUp = true;
    ownerWindow.removeEventListener("pointermove", onPointerMove, true);
    ownerWindow.removeEventListener("pointerup", onPointerUp, true);
    ownerWindow.removeEventListener("pointercancel", onPointerCancel, true);
    ownerWindow.removeEventListener("blur", onPointerCancel);
    ownerWindow.removeEventListener("keydown", onKeyDown, true);
    if (capturePointer) {
      handle.removeEventListener("lostpointercapture", onPointerCancel);
      try {
        if (handle.hasPointerCapture(pointerId)) {
          handle.releasePointerCapture(pointerId);
        }
      } catch {}
    }
    releaseGuard?.();
    releaseGuard = null;
  };

  const onPointerMove = (moveEvent: PointerEvent) => {
    const dx = moveEvent.clientX - startX;
    const dy = moveEvent.clientY - startY;
    if (!active) {
      if (Math.hypot(dx, dy) < DRAG_ACTIVATION_DISTANCE_PX) return;
      active = true;
      releaseGuard = beginPointerDragGuard(ownerDocument, "grabbing");
      useWorkspacePanelLayoutStore
        .getState()
        .startDrag(panelId, moveEvent.clientX, moveEvent.clientY);
      onDragActivated?.();
    }
    moveEvent.preventDefault();
    const hit = hitTestWorkspacePanel(panelId, moveEvent.clientX, moveEvent.clientY);
    useWorkspacePanelLayoutStore
      .getState()
      .updateDrag(
        moveEvent.clientX,
        moveEvent.clientY,
        hit?.targetId ?? null,
        hit?.targetRect ?? null,
        hit?.zone ?? null,
      );
  };

  const onPointerUp = () => {
    const wasActive = active;
    cleanup();
    if (wasActive) {
      const dragging = useWorkspacePanelLayoutStore.getState().dragging;
      const willCommit = dragging !== null && dragging.targetId !== null && dragging.zone !== null;
      useWorkspacePanelLayoutStore.getState().commitDrag();
      if (willCommit) {
        onDropCommitted?.();
      }
    }
    onDragFinished?.(wasActive);
  };

  const onPointerCancel = () => {
    const wasActive = active;
    cleanup();
    if (wasActive) {
      useWorkspacePanelLayoutStore.getState().cancelDrag();
    }
    onDragFinished?.(wasActive);
  };

  const onKeyDown = (keyEvent: KeyboardEvent) => {
    if (keyEvent.key !== "Escape") return;
    keyEvent.preventDefault();
    keyEvent.stopPropagation();
    const wasActive = active;
    cleanup();
    useWorkspacePanelLayoutStore.getState().cancelDrag();
    onDragFinished?.(wasActive);
  };

  ownerWindow.addEventListener("pointermove", onPointerMove, true);
  ownerWindow.addEventListener("pointerup", onPointerUp, true);
  ownerWindow.addEventListener("pointercancel", onPointerCancel, true);
  ownerWindow.addEventListener("blur", onPointerCancel);
  ownerWindow.addEventListener("keydown", onKeyDown, true);
  if (capturePointer) {
    handle.addEventListener("lostpointercapture", onPointerCancel);
  }
  return cleanup;
}

export function useWorkspaceTopbarRightInsetClass(isTopRight: boolean): string {
  const isLayoutEditing = useWorkspacePanelLayoutStore((state) => state.isLayoutEditing);
  if (!isTopRight) return "";
  return isLayoutEditing ? "pr-44" : "pr-24";
}

/** Electron drag-region hit-testing ignores z-index, so headers overlapping the fixed titlebar controls need a no-drag descendant. */
export function WorkspaceTitlebarControlsDragCutout({ active }: { readonly active: boolean }) {
  const isLayoutEditing = useWorkspacePanelLayoutStore((state) => state.isLayoutEditing);
  if (!active) return null;
  return (
    <span
      aria-hidden
      data-workspace-titlebar-no-drag-cutout
      className={cn(
        "pointer-events-none fixed top-[var(--workspace-controls-top)] right-[var(--workspace-controls-right)] h-[var(--workspace-topbar-height)] [-webkit-app-region:no-drag]",
        isLayoutEditing ? "w-48" : "w-28",
      )}
    />
  );
}

export function WorkspacePanelDragHandle({
  panelId,
  label,
  className,
}: {
  readonly panelId: WorkspacePanelId;
  readonly label?: string;
  readonly className?: string;
}) {
  const gt = useGT();
  const isLayoutEditing = useWorkspacePanelLayoutStore((state) => state.isLayoutEditing);
  const resolvedLabel = label ?? gt`Drag to move or split panel`;
  const activeCleanupRef = useRef<(() => void) | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- releases window listeners and pointer guard if the drag handle unmounts mid-drag
  useEffect(() => {
    return () => {
      activeCleanupRef.current?.();
      activeCleanupRef.current = null;
    };
  }, []);

  if (!isLayoutEditing) return null;

  const onPointerDown = (event: ReactPointerEvent<HTMLButtonElement>) => {
    activeCleanupRef.current?.();
    activeCleanupRef.current = startWorkspacePanelPointerDrag({
      event,
      panelId,
      capturePointer: true,
      onDragFinished: () => {
        activeCleanupRef.current = null;
      },
    });
  };

  return (
    <SharedTooltipTrigger
      render={
        <button
          type="button"
          aria-label={resolvedLabel}
          data-panel-drag-handle={panelId}
          onPointerDown={onPointerDown}
          className={cn(
            "flex size-6 shrink-0 cursor-grab items-center justify-center rounded-sm bg-primary/10 text-primary transition-colors hover:bg-primary/20 active:cursor-grabbing [-webkit-app-region:no-drag]",
            className,
          )}
        />
      }
      label={resolvedLabel}
      side="bottom"
    >
      <GripVerticalIcon className="size-3.5" />
    </SharedTooltipTrigger>
  );
}

export function WorkspacePanelDragOverlay() {
  const gt = useGT();
  const dragging = useWorkspacePanelLayoutStore((state) => state.dragging);
  if (!dragging) return null;

  const panelName = (panelId: WorkspacePanelId): string => {
    switch (panelId) {
      case "sidebar":
        return gt`Threads`;
      case "chat":
        return gt`Chat to AI`;
      case "right-panel":
        return gt`Editor`;
      case "explorer":
        return gt`Explorer`;
      case "terminal":
        return gt`Terminal`;
      case "kapa":
        return gt`Messages`;
    }
  };

  const zoneLabel = (targetId: WorkspaceDropTargetId, zone: DropZone): string => {
    if (dragging.panelId === "explorer" && targetId === "file-preview") {
      switch (zone) {
        case "left":
          return gt`Dock Explorer left`;
        case "right":
          return gt`Dock Explorer right`;
        case "top":
          return gt`Dock Explorer top`;
        case "bottom":
          return gt`Dock Explorer bottom`;
        case "center":
          return gt`Dock Explorer`;
      }
    }
    switch (zone) {
      case "left":
        return gt`Split left`;
      case "right":
        return gt`Split right`;
      case "top":
        return gt`Split top`;
      case "bottom":
        return gt`Split bottom`;
      case "center":
        return gt`Swap panels`;
    }
  };

  const previewRect =
    dragging.targetRect && dragging.zone
      ? computeDropPreviewRect(dragging.targetRect, dragging.zone)
      : null;

  return (
    <div
      className="pointer-events-auto fixed inset-0 z-50 cursor-grabbing"
      data-workspace-drag-overlay="true"
      aria-hidden="true"
    >
      {previewRect && dragging.targetId && dragging.zone ? (
        <div
          data-workspace-drop-preview={dragging.zone}
          data-workspace-drop-target={dragging.targetId}
          className="pointer-events-none fixed flex items-center justify-center rounded-md border-2 border-primary/70 bg-primary/12 backdrop-blur-xs transition-[left,top,width,height] duration-75"
          style={{
            left: `${previewRect.left + 4}px`,
            top: `${previewRect.top + 4}px`,
            width: `${Math.max(0, previewRect.width - 8)}px`,
            height: `${Math.max(0, previewRect.height - 8)}px`,
          }}
        >
          <span className="rounded-md bg-popover/95 px-2.5 py-1 text-xs font-medium text-popover-foreground shadow-sm ring-1 ring-border">
            {zoneLabel(dragging.targetId, dragging.zone)}
          </span>
        </div>
      ) : null}
      <div
        className="fixed flex items-center gap-1.5 rounded-md border border-border bg-popover/95 px-2.5 py-1 text-xs font-medium text-popover-foreground shadow-md"
        style={{
          left: `${dragging.pointerX + 12}px`,
          top: `${dragging.pointerY + 12}px`,
        }}
      >
        <GripVerticalIcon className="size-3.5 text-muted-foreground" />
        <span>{panelName(dragging.panelId)}</span>
      </div>
    </div>
  );
}

function WorkspaceSplitDivider({ divider }: { readonly divider: LayoutDivider }) {
  const gt = useGT();
  const isHorizontal = divider.direction === "horizontal";
  const activeCleanupRef = useRef<(() => void) | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- releases window listeners and pointer guard if the divider unmounts mid-resize
  useEffect(() => {
    return () => {
      activeCleanupRef.current?.();
      activeCleanupRef.current = null;
    };
  }, []);

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();

    activeCleanupRef.current?.();
    const handle = event.currentTarget;
    const pointerId = event.pointerId;
    const container = handle.parentElement;
    if (!container) return;
    const containerRect = container.getBoundingClientRect();
    if (containerRect.width <= 0 || containerRect.height <= 0) return;

    const ownerWindow = handle.ownerDocument.defaultView ?? window;
    const ownerDocument = handle.ownerDocument;
    try {
      handle.setPointerCapture(pointerId);
    } catch {}
    const releaseGuard = beginPointerDragGuard(
      ownerDocument,
      isHorizontal ? "col-resize" : "row-resize",
    );

    const splitLeftPx =
      containerRect.left + (divider.containerBounds.left / 100) * containerRect.width;
    const splitWidthPx = (divider.containerBounds.width / 100) * containerRect.width;
    const splitTopPx =
      containerRect.top + (divider.containerBounds.top / 100) * containerRect.height;
    const splitHeightPx = (divider.containerBounds.height / 100) * containerRect.height;

    const onPointerMove = (moveEvent: PointerEvent) => {
      moveEvent.preventDefault();
      const nextRatio = isHorizontal
        ? (moveEvent.clientX - splitLeftPx) / splitWidthPx
        : (moveEvent.clientY - splitTopPx) / splitHeightPx;
      useWorkspacePanelLayoutStore.getState().setSplitRatio(divider.id, nextRatio);
    };

    const cleanup = () => {
      if (activeCleanupRef.current === cleanup) {
        activeCleanupRef.current = null;
      }
      ownerWindow.removeEventListener("pointermove", onPointerMove, true);
      ownerWindow.removeEventListener("pointerup", cleanup, true);
      ownerWindow.removeEventListener("pointercancel", cleanup, true);
      ownerWindow.removeEventListener("blur", cleanup);
      handle.removeEventListener("lostpointercapture", cleanup);
      try {
        if (handle.hasPointerCapture(pointerId)) {
          handle.releasePointerCapture(pointerId);
        }
      } catch {}
      releaseGuard();
    };
    activeCleanupRef.current = cleanup;

    ownerWindow.addEventListener("pointermove", onPointerMove, true);
    ownerWindow.addEventListener("pointerup", cleanup, true);
    ownerWindow.addEventListener("pointercancel", cleanup, true);
    ownerWindow.addEventListener("blur", cleanup);
    handle.addEventListener("lostpointercapture", cleanup);
  };

  const style: CSSProperties = isHorizontal
    ? {
        left: `calc(${divider.left}% - 4px)`,
        top: `${divider.top}%`,
        width: "8px",
        height: `${divider.height}%`,
      }
    : {
        left: `${divider.left}%`,
        top: `calc(${divider.top}% - 4px)`,
        width: `${divider.width}%`,
        height: "8px",
      };

  return (
    <div
      role="separator"
      tabIndex={0}
      aria-label={isHorizontal ? gt`Resize horizontal split` : gt`Resize vertical split`}
      aria-orientation={isHorizontal ? "vertical" : "horizontal"}
      aria-valuenow={Math.round(divider.ratio * 100)}
      aria-valuemin={12}
      aria-valuemax={88}
      data-workspace-split-divider={divider.id}
      data-split-direction={divider.direction}
      onPointerDown={onPointerDown}
      onDoubleClick={() => useWorkspacePanelLayoutStore.getState().resetSplitRatio(divider.id)}
      onKeyDown={(event) => {
        if (event.altKey || event.ctrlKey || event.metaKey) return;
        const step = 0.03;
        let nextRatio: number | null = null;
        if (isHorizontal) {
          if (event.key === "ArrowLeft") nextRatio = divider.ratio - step;
          else if (event.key === "ArrowRight") nextRatio = divider.ratio + step;
        } else {
          if (event.key === "ArrowUp") nextRatio = divider.ratio - step;
          else if (event.key === "ArrowDown") nextRatio = divider.ratio + step;
        }
        if (nextRatio === null) return;
        event.preventDefault();
        event.stopPropagation();
        useWorkspacePanelLayoutStore.getState().setSplitRatio(divider.id, nextRatio);
      }}
      style={style}
      className={cn(
        "group/divider absolute z-30 flex items-center justify-center [-webkit-app-region:no-drag]",
        isHorizontal ? "cursor-col-resize" : "cursor-row-resize",
      )}
    >
      <div
        className={cn(
          "bg-border transition-colors group-hover/divider:bg-primary/60 group-focus-visible/divider:bg-primary/80",
          isHorizontal
            ? "h-full w-px group-hover/divider:w-0.5"
            : "h-px w-full group-hover/divider:h-0.5",
        )}
      />
    </div>
  );
}

export function WorkspaceSplitDividers() {
  const { open, isMobile } = useSidebar();
  const layout = useComputedWorkspaceLayout(open, isMobile);
  if (!layout.active || layout.dividers.length === 0) return null;

  return (
    <>
      {layout.dividers.map((divider) => (
        <WorkspaceSplitDivider key={divider.id} divider={divider} />
      ))}
    </>
  );
}

export function ResetPanelLayoutButton({ className }: { readonly className?: string }) {
  const gt = useGT();
  const isCustomLayout = useWorkspacePanelLayoutStore((state) => state.isCustomLayout);
  const explorerDock = useWorkspacePanelLayoutStore((state) => state.explorerDock);
  if (!isCustomLayout && explorerDock === "right") return null;

  return (
    <SharedTooltipTrigger
      render={
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={gt`Reset panel layout`}
          data-reset-panel-layout
          className={cn("shrink-0 [-webkit-app-region:no-drag]", className)}
          onClick={() => useWorkspacePanelLayoutStore.getState().resetLayout()}
        />
      }
      label={gt`Reset panel layout`}
      side="bottom"
    >
      <LayoutPanelLeftIcon className="size-4" />
    </SharedTooltipTrigger>
  );
}
