import { useGT } from "gt-react";
import {
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  useState,
} from "react";

import { RightPanelResizeHandle } from "~/components/preview/RightPanelResizeHandle";
import { RESIZABLE_WIDTH_PROPERTY, useResizableWidth } from "~/hooks/useResizableWidth";
import { observeResize } from "~/lib/observeResize";
import { beginPointerDragGuard } from "~/lib/pointerDragGuard";
import { cn } from "~/lib/utils";

const MIN_WIDTH = 160;
const MAX_WIDTH = 560;
const FILE_CONTENT_MIN_WIDTH = 256;
const MIN_HEIGHT = 120;
const MAX_HEIGHT = 480;
const DEFAULT_HEIGHT = 220;
const FILE_CONTENT_MIN_HEIGHT = 160;

export type FileExplorerSide = "right" | "left" | "top" | "bottom";

/** A persisted, resizable file-tree column or row; fills the container when resizing is disabled.
 * Callers can retain a responsive initial width via defaultWidthFraction (a fraction of the row),
 * and use a separate saved width, minimum and resize label. A chosen width overrides the default.
 */
export function FileExplorerPane({
  resizable,
  children,
  side = "right",
  workspacePanelId,
  storageKey = "t3code.fileExplorerWidth",
  defaultWidth = 256,
  defaultWidthFraction,
  minWidth = MIN_WIDTH,
  resizeLabel,
}: {
  resizable: boolean;
  children: ReactNode;
  side?: FileExplorerSide;
  workspacePanelId?: "explorer";
  storageKey?: string;
  defaultWidth?: number;
  defaultWidthFraction?: number;
  minWidth?: number;
  resizeLabel?: string;
}) {
  const gt = useGT();
  const isVertical = side === "top" || side === "bottom";
  const [maxWidth, setMaxWidth] = useState(MAX_WIDTH);
  const [responsiveDefaultWidth, setResponsiveDefaultWidth] = useState(defaultWidth);
  const [height, setHeight] = useState(DEFAULT_HEIGHT);
  const [maxHeight, setMaxHeight] = useState(MAX_HEIGHT);
  const { width, setWidth, handlers } = useResizableWidth({
    storageKey,
    defaultWidth: responsiveDefaultWidth,
    minWidth,
    maxWidth,
    edge: side === "left" ? "right" : "left",
  });

  const onVerticalResizePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const handle = event.currentTarget;
    const pointerId = event.pointerId;
    const startY = event.clientY;
    const startHeight = height;
    const direction = side === "top" ? 1 : -1;
    const ownerWindow = handle.ownerDocument.defaultView ?? window;
    const ownerDocument = handle.ownerDocument;
    try {
      handle.setPointerCapture(pointerId);
    } catch {}
    const releaseGuard = beginPointerDragGuard(ownerDocument, "row-resize");

    const onPointerMove = (moveEvent: PointerEvent) => {
      moveEvent.preventDefault();
      const delta = (moveEvent.clientY - startY) * direction;
      setHeight(Math.max(MIN_HEIGHT, Math.min(maxHeight, Math.round(startHeight + delta))));
    };
    const cleanup = () => {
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
    ownerWindow.addEventListener("pointermove", onPointerMove, true);
    ownerWindow.addEventListener("pointerup", cleanup, true);
    ownerWindow.addEventListener("pointercancel", cleanup, true);
    ownerWindow.addEventListener("blur", cleanup);
    handle.addEventListener("lostpointercapture", cleanup);
  };

  const borderClass =
    side === "right"
      ? "border-l border-border/60"
      : side === "left"
        ? "border-r border-border/60"
        : side === "bottom"
          ? "border-t border-border/60"
          : "border-b border-border/60";

  return (
    <aside
      ref={(host) => {
        const container = host?.parentElement;
        if (!container || !resizable) return;
        const measure = () => {
          if (isVertical) {
            const availableHeight = Math.max(
              MIN_HEIGHT,
              container.clientHeight - FILE_CONTENT_MIN_HEIGHT,
            );
            const nextMaxHeight = Math.max(MIN_HEIGHT, Math.min(MAX_HEIGHT, availableHeight));
            setMaxHeight(nextMaxHeight);
            setHeight((current) => Math.max(MIN_HEIGHT, Math.min(nextMaxHeight, current)));
            return;
          }
          const initialWidth = Math.max(
            minWidth,
            Math.min(defaultWidth, container.clientWidth * (defaultWidthFraction ?? 1)),
          );
          // A responsive default must not shrink to make room for the content reserve.
          const availableWidth = Math.max(
            container.clientWidth - FILE_CONTENT_MIN_WIDTH,
            defaultWidthFraction === undefined ? minWidth : initialWidth,
          );
          setMaxWidth(Math.max(minWidth, Math.min(MAX_WIDTH, availableWidth)));
          setResponsiveDefaultWidth(initialWidth);
        };
        measure();
        return observeResize(container, measure);
      }}
      aria-label={gt`File explorer`}
      data-workspace-panel={workspacePanelId}
      className={cn(
        "relative flex min-h-0 min-w-0 shrink-0 bg-background",
        resizable ? borderClass : "flex-1",
      )}
      style={
        resizable
          ? isVertical
            ? ({ height: `${height}px` } as CSSProperties)
            : ({
                [RESIZABLE_WIDTH_PROPERTY]: `${width}px`,
                width: `var(${RESIZABLE_WIDTH_PROPERTY})`,
              } as CSSProperties)
          : undefined
      }
    >
      {resizable && !isVertical ? (
        <RightPanelResizeHandle
          handlers={handlers}
          {...(side === "left" ? { className: "left-auto right-0" } : {})}
          label={resizeLabel ?? gt`Resize file explorer`}
          tabIndex={0}
          aria-valuenow={width}
          aria-valuemin={minWidth}
          aria-valuemax={maxWidth}
          onKeyDown={(event) => {
            if (event.altKey || event.ctrlKey || event.metaKey) return;
            const sign = side === "left" ? -1 : 1;
            let nextWidth: number;
            switch (event.key) {
              case "ArrowLeft":
                nextWidth = width + 16 * sign;
                break;
              case "ArrowRight":
                nextWidth = width - 16 * sign;
                break;
              case "Home":
                nextWidth = minWidth;
                break;
              case "End":
                nextWidth = maxWidth;
                break;
              default:
                return;
            }
            event.preventDefault();
            event.stopPropagation();
            setWidth(nextWidth);
          }}
        />
      ) : null}
      {resizable && isVertical ? (
        <div
          role="separator"
          tabIndex={0}
          aria-label={resizeLabel ?? gt`Resize file explorer`}
          aria-orientation="horizontal"
          aria-valuenow={height}
          aria-valuemin={MIN_HEIGHT}
          aria-valuemax={maxHeight}
          onPointerDown={onVerticalResizePointerDown}
          onKeyDown={(event) => {
            if (event.altKey || event.ctrlKey || event.metaKey) return;
            const sign = side === "top" ? 1 : -1;
            let nextHeight: number;
            switch (event.key) {
              case "ArrowDown":
                nextHeight = height + 16 * sign;
                break;
              case "ArrowUp":
                nextHeight = height - 16 * sign;
                break;
              default:
                return;
            }
            event.preventDefault();
            event.stopPropagation();
            setHeight(Math.max(MIN_HEIGHT, Math.min(maxHeight, nextHeight)));
          }}
          className={cn(
            "group absolute inset-x-0 z-40 h-1.5 cursor-row-resize touch-none select-none",
            side === "top" ? "bottom-0" : "top-0",
          )}
        >
          <span
            aria-hidden
            className={cn(
              "pointer-events-none absolute inset-x-0 h-px bg-transparent transition-colors duration-150 group-hover:bg-border group-focus-visible:bg-primary/60 group-active:bg-primary/60",
              side === "top" ? "bottom-0" : "top-0",
            )}
          />
        </div>
      ) : null}
      {children}
    </aside>
  );
}
