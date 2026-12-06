import type { EnvironmentId } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { XIcon } from "lucide-react";

import { cn } from "../../lib/utils";
import type { LayoutRect } from "../../workspacePanelLayout";
import { layoutRectToStyle, useWorkspacePanelLayoutStore } from "../../workspacePanelLayoutStore";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { WorkspacePanelDragHandle } from "../WorkspacePanelChrome";
import FileBrowserPanel from "./FileBrowserPanel";

export function WorkspaceExplorerPanel({
  environmentId,
  cwd,
  projectName,
  selectedPath,
  selectedPathRevealId,
  workspaceMutationId,
  onOpenFile,
  rect,
}: {
  readonly environmentId: EnvironmentId;
  readonly cwd: string;
  readonly projectName: string;
  readonly selectedPath: string | null;
  readonly selectedPathRevealId: number;
  readonly workspaceMutationId: string | null;
  readonly onOpenFile: (relativePath: string, line?: number) => void;
  readonly rect: LayoutRect | undefined;
}) {
  const gt = useGT();
  if (!rect) return null;

  return (
    <aside
      aria-label={gt`File explorer`}
      data-workspace-panel="explorer"
      className="absolute z-10 flex min-h-0 min-w-0 flex-col overflow-hidden bg-background"
      style={layoutRectToStyle(rect)}
    >
      <div
        className={cn(
          "flex h-[var(--workspace-topbar-height)] min-h-[var(--workspace-topbar-height)] shrink-0 items-center justify-between gap-2 border-b border-border/60 px-2",
          rect.left < 1 && rect.top < 1 && "pl-(--workspace-titlebar-content-left)",
        )}
      >
        <div className="flex min-w-0 items-center gap-1.5">
          <WorkspacePanelDragHandle panelId="explorer" label={gt`Drag Explorer panel`} />
          <span className="truncate text-xs font-medium text-foreground">
            <T>Explorer</T>
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-0.5 [-webkit-app-region:no-drag]">
          <SharedTooltipTrigger
            render={
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label={gt`Close Explorer panel`}
                onClick={() =>
                  useWorkspacePanelLayoutStore.getState().setExplorerWorkspaceOpen(false)
                }
              />
            }
            label={gt`Close Explorer panel`}
            side="bottom"
          >
            <XIcon className="size-3.5" />
          </SharedTooltipTrigger>
        </div>
      </div>
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <FileBrowserPanel
          key={`${environmentId}:${cwd}`}
          environmentId={environmentId}
          cwd={cwd}
          projectName={projectName}
          selectedPath={selectedPath}
          selectedPathRevealId={selectedPathRevealId}
          onOpenFile={onOpenFile}
          workspaceMutationId={workspaceMutationId}
        />
      </div>
    </aside>
  );
}
