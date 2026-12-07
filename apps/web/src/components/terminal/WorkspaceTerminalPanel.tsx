import { T, useGT } from "gt-react";
import { XIcon } from "lucide-react";
import type { ReactNode } from "react";

import { cn } from "../../lib/utils";
import {
  isTopLeftPanelRect,
  isTopRightPanelRect,
  type LayoutRect,
} from "../../workspacePanelLayout";
import { layoutRectToStyle } from "../../workspacePanelLayoutStore";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import {
  useWorkspaceTopbarRightInsetClass,
  WorkspacePanelDragHandle,
} from "../WorkspacePanelChrome";

export function WorkspaceTerminalPanel({
  rect,
  onClose,
  children,
}: {
  readonly rect: LayoutRect | undefined;
  readonly onClose: () => void;
  readonly children: ReactNode;
}) {
  const gt = useGT();
  const topRightInsetClass = useWorkspaceTopbarRightInsetClass(isTopRightPanelRect(rect));
  if (!rect) return null;

  return (
    <aside
      aria-label={gt`Terminal`}
      data-workspace-panel="terminal"
      className="absolute z-10 flex min-h-0 min-w-0 flex-col overflow-hidden bg-background"
      style={layoutRectToStyle(rect)}
    >
      <div
        className={cn(
          "flex h-[var(--workspace-topbar-height)] min-h-[var(--workspace-topbar-height)] shrink-0 items-center justify-between gap-2 border-b border-border/60 px-2",
          isTopLeftPanelRect(rect) && "pl-(--workspace-titlebar-content-left)",
          topRightInsetClass,
        )}
      >
        <div className="flex min-w-0 items-center gap-1.5">
          <WorkspacePanelDragHandle panelId="terminal" label={gt`Drag Terminal panel`} />
          <span className="truncate text-xs font-medium text-foreground">
            <T>Terminal</T>
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-0.5 [-webkit-app-region:no-drag]">
          <SharedTooltipTrigger
            render={
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label={gt`Close Terminal panel`}
                onClick={onClose}
              />
            }
            label={gt`Close Terminal panel`}
            side="bottom"
          >
            <XIcon className="size-3.5" />
          </SharedTooltipTrigger>
        </div>
      </div>
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">{children}</div>
    </aside>
  );
}
