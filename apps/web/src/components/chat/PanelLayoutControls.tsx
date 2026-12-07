import {
  BookmarkIcon,
  CheckIcon,
  Columns2Icon,
  FolderTreeIcon,
  GripVerticalIcon,
  LayoutPanelLeftIcon,
  ListIcon,
  Maximize2Icon,
  MessageSquareIcon,
  MessagesSquareIcon,
  Minimize2Icon,
  MoveIcon,
  RotateCcwIcon,
  SaveIcon,
  SquareMenuIcon,
  TerminalSquareIcon,
  Trash2Icon,
} from "lucide-react";
import { T, useGT } from "gt-react";
import { memo, type ReactNode, useRef, useState } from "react";

import { cn } from "~/lib/utils";
import { selectHasAnyUnseenUpdates, useKapaStore } from "~/kapa/kapaStore";
import type { WorkspacePanelId } from "~/workspacePanelLayout";
import {
  type SavedWorkspaceLayout,
  useWorkspacePanelLayoutStore,
} from "~/workspacePanelLayoutStore";
import { KapaUnseenDot } from "../kapa/KapaUnseenDot";

import type { ThreadPanelPresentation } from "../../rightPanelLayout";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Popover, PopoverCreateHandle, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { useMobileSidebarSheetMounted, useOptionalSidebarState } from "../ui/sidebar";
import { Toggle } from "../ui/toggle";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { startWorkspacePanelPointerDrag } from "../WorkspacePanelChrome";

export interface PanelLayoutControlsProps {
  showThreadPanelControl?: boolean;
  showTerminalControl?: boolean;
  showRightPanelControl?: boolean;
  terminalAvailable: boolean;
  terminalOpen: boolean;
  terminalShortcutLabel: string | null;
  threadPanelOpen: boolean;
  threadPanelPresentation: ThreadPanelPresentation;
  threadPanelPopoverHandle?: ReturnType<typeof PopoverCreateHandle>;
  threadPanelShortcutLabel: string | null;
  rightPanelAvailable: boolean;
  rightPanelOpen: boolean;
  rightPanelShortcutLabel: string | null;
  rightPanelUnavailableLabel?: string;
  onToggleTerminal: () => void;
  onToggleThreadPanel: () => void;
  onToggleRightPanel: () => void;
}

interface PanelMenuItemConfig {
  readonly id: string;
  readonly panelId?: WorkspacePanelId;
  readonly label: string;
  readonly icon: ReactNode;
  readonly active: boolean;
  readonly available: boolean;
  readonly unseen?: boolean;
  readonly onClick?: () => void;
  readonly onDropEnsureOpen?: () => void;
}

export const PanelLayoutControls = memo(function PanelLayoutControls({
  showThreadPanelControl = true,
  showTerminalControl = true,
  showRightPanelControl = true,
  terminalAvailable,
  terminalOpen,
  threadPanelOpen,
  threadPanelPresentation,
  threadPanelPopoverHandle,
  threadPanelShortcutLabel,
  rightPanelAvailable,
  rightPanelOpen,
  onToggleTerminal,
  onToggleThreadPanel,
  onToggleRightPanel,
}: PanelLayoutControlsProps) {
  const gt = useGT();
  const [menuOpen, setMenuOpen] = useState(false);
  const [layoutNameDraft, setLayoutNameDraft] = useState("");
  const suppressNextClickRef = useRef(false);
  const sidebar = useOptionalSidebarState();
  const isLayoutEditing = useWorkspacePanelLayoutStore((state) => state.isLayoutEditing);
  const isCustomLayout = useWorkspacePanelLayoutStore((state) => state.isCustomLayout);
  const chatOpen = useWorkspacePanelLayoutStore((state) => state.chatOpen);
  const explorerDock = useWorkspacePanelLayoutStore((state) => state.explorerDock);
  const explorerWorkspaceOpen = useWorkspacePanelLayoutStore(
    (state) => state.explorerWorkspaceOpen,
  );
  const kapaOpen = useWorkspacePanelLayoutStore((state) => state.kapaOpen);
  const savedLayouts = useWorkspacePanelLayoutStore((state) => state.savedLayouts);
  const activeSavedLayoutId = useWorkspacePanelLayoutStore((state) => state.activeSavedLayoutId);
  const hasKapaUnseen = useKapaStore(selectHasAnyUnseenUpdates);
  const availability = useWorkspacePanelLayoutStore((state) => state.availability);

  const explorerActive = explorerDock === "workspace" && explorerWorkspaceOpen;
  const showClosedKapaDot = !kapaOpen && hasKapaUnseen;
  const activeSavedLayout = savedLayouts.find((item) => item.id === activeSavedLayoutId) ?? null;

  const syncVisibilityFromSavedLayout = (saved: SavedWorkspaceLayout) => {
    if (sidebar.available && sidebar.open !== saved.sidebarOpen) {
      sidebar.setOpen(saved.sidebarOpen);
    }
    if (showRightPanelControl && rightPanelAvailable && rightPanelOpen !== saved.rightPanelOpen) {
      onToggleRightPanel();
    }
    if (showTerminalControl && terminalAvailable && terminalOpen !== saved.terminalOpen) {
      onToggleTerminal();
    }
  };

  const handleSaveCurrentLayout = () => {
    const trimmed = layoutNameDraft.trim();
    if (!trimmed) return;
    const saved = useWorkspacePanelLayoutStore.getState().saveCurrentLayout(trimmed, {
      sidebarOpen: sidebar.available ? sidebar.open : true,
      rightPanelOpen,
      terminalOpen,
    });
    if (saved) {
      setLayoutNameDraft("");
    }
  };

  const handleApplySavedLayout = (id: string) => {
    const applied = useWorkspacePanelLayoutStore.getState().applySavedLayout(id);
    if (!applied) return;
    syncVisibilityFromSavedLayout(applied);
    setMenuOpen(false);
  };

  const threadPanelToggle = (
    <Toggle
      className="relative shrink-0 [-webkit-app-region:no-drag]"
      pressed={threadPanelOpen}
      onPressedChange={threadPanelPresentation === "popover" ? undefined : onToggleThreadPanel}
      aria-label={gt`Toggle thread details panel`}
      variant="ghost"
      size="sm"
    >
      <SquareMenuIcon className="size-4" />
    </Toggle>
  );
  const threadPanelControl = (
    <SharedTooltipTrigger
      render={<span className="flex shrink-0" data-thread-panel-toggle />}
      label={
        threadPanelShortcutLabel
          ? gt`Toggle thread details (${{ shortcut: threadPanelShortcutLabel }})`
          : gt`Toggle thread details`
      }
      side="bottom"
    >
      {threadPanelPresentation === "popover" ? (
        <PopoverTrigger handle={threadPanelPopoverHandle} render={threadPanelToggle} />
      ) : (
        threadPanelToggle
      )}
    </SharedTooltipTrigger>
  );

  const panelItems: readonly PanelMenuItemConfig[] = [
    ...(sidebar.available
      ? [
          {
            id: "sidebar",
            panelId: "sidebar" as const,
            label: gt`Threads`,
            icon: <ListIcon className="size-3.5 shrink-0" />,
            active: sidebar.open,
            available: true,
            onClick: () => sidebar.toggleSidebar(),
            onDropEnsureOpen: () => {
              if (!sidebar.open) sidebar.setOpen(true);
            },
          },
        ]
      : []),
    ...(availability.isChatRoute
      ? [
          {
            id: "chat",
            panelId: "chat" as const,
            label: gt`Chat to AI`,
            icon: <MessageSquareIcon className="size-3.5 shrink-0" />,
            active: chatOpen,
            available: true,
            onClick: () => useWorkspacePanelLayoutStore.getState().toggleChatOpen(),
            onDropEnsureOpen: () => {
              if (!useWorkspacePanelLayoutStore.getState().chatOpen) {
                useWorkspacePanelLayoutStore.getState().setChatOpen(true);
              }
            },
          },
        ]
      : []),
    {
      id: "kapa",
      panelId: "kapa" as const,
      label: gt`Messages`,
      icon: <MessagesSquareIcon className="size-3.5 shrink-0" />,
      active: kapaOpen,
      available: true,
      unseen: showClosedKapaDot,
      onClick: () => useWorkspacePanelLayoutStore.getState().toggleKapaOpen(),
      onDropEnsureOpen: () => {
        if (!useWorkspacePanelLayoutStore.getState().kapaOpen) {
          useWorkspacePanelLayoutStore.getState().setKapaOpen(true);
        }
      },
    },
    ...(showRightPanelControl
      ? [
          {
            id: "right-panel",
            panelId: "right-panel" as const,
            label: gt`Editor`,
            icon: <Columns2Icon className="size-3.5 shrink-0" />,
            active: rightPanelOpen,
            available: rightPanelAvailable,
            onClick: onToggleRightPanel,
            onDropEnsureOpen: () => {
              if (!rightPanelOpen) onToggleRightPanel();
            },
          },
        ]
      : []),
    ...(availability.isChatRoute && availability.explorerAvailable
      ? [
          {
            id: "explorer",
            panelId: "explorer" as const,
            label: gt`Explorer`,
            icon: <FolderTreeIcon className="size-3.5 shrink-0" />,
            active: explorerActive,
            available: true,
            onClick: () => {
              const store = useWorkspacePanelLayoutStore.getState();
              if (explorerActive) {
                store.setExplorerWorkspaceOpen(false);
              } else {
                store.setExplorerDock("workspace");
              }
            },
          },
        ]
      : []),
    ...(showTerminalControl
      ? [
          {
            id: "terminal",
            panelId: "terminal" as const,
            label: gt`Terminal`,
            icon: <TerminalSquareIcon className="size-3.5 shrink-0" />,
            active: terminalOpen,
            available: terminalAvailable,
            onClick: onToggleTerminal,
            onDropEnsureOpen: () => {
              if (!terminalOpen) onToggleTerminal();
            },
          },
        ]
      : []),
  ];

  const canResetLayout = isCustomLayout || explorerDock !== "right" || !chatOpen;

  return (
    <div
      className="flex h-full shrink-0 items-center gap-1 [-webkit-app-region:no-drag]"
      data-panel-layout-controls
    >
      {isLayoutEditing ? (
        <Button
          type="button"
          size="xs"
          variant="default"
          data-confirm-panel-layout
          className="[-webkit-app-region:no-drag]"
          onPointerDown={(event) => event.stopPropagation()}
          onClick={() => useWorkspacePanelLayoutStore.getState().confirmLayoutEditing()}
        >
          <CheckIcon className="size-3.5" />
          <T>Confirm</T>
        </Button>
      ) : null}
      {showThreadPanelControl ? threadPanelControl : null}
      <Popover open={menuOpen} onOpenChange={setMenuOpen}>
        <SharedTooltipTrigger
          render={
            <PopoverTrigger
              render={
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={gt`Panels`}
                  data-panel-add-trigger
                  className="relative shrink-0 [-webkit-app-region:no-drag]"
                />
              }
            >
              <LayoutPanelLeftIcon className="size-4" />
              {showClosedKapaDot ? (
                <KapaUnseenDot
                  size="xs"
                  className="pointer-events-none absolute top-1 right-1"
                  title={gt`Unseen updates`}
                />
              ) : null}
            </PopoverTrigger>
          }
          label={showClosedKapaDot ? gt`Panels (unseen updates)` : gt`Panels`}
          side="bottom"
        />
        <PopoverPopup
          align="end"
          side="bottom"
          sideOffset={6}
          padding="compact"
          className="w-64"
          data-panel-add-popover
        >
          <div className="px-2 pb-1.5">
            <div className="text-xs font-medium text-foreground">
              <T>Panels</T>
            </div>
            <div className="text-2xs text-muted-foreground">
              <T>Click to toggle or drag onto workspace</T>
            </div>
          </div>
          <div className="flex flex-col gap-0.5">
            {panelItems.map((item) => {
              const draggable = Boolean(item.panelId && item.available && !sidebar.isMobile);
              return (
                <button
                  key={item.id}
                  type="button"
                  disabled={!item.available}
                  data-panel-list-item={item.id}
                  onPointerDown={
                    draggable && item.panelId
                      ? (event) => {
                          suppressNextClickRef.current = false;
                          startWorkspacePanelPointerDrag({
                            event,
                            panelId: item.panelId!,
                            capturePointer: false,
                            onDragActivated: () => {
                              setMenuOpen(false);
                            },
                            ...(item.onDropEnsureOpen
                              ? { onDropCommitted: item.onDropEnsureOpen }
                              : {}),
                            onDragFinished: (didDrag) => {
                              if (didDrag) {
                                suppressNextClickRef.current = true;
                              }
                            },
                          });
                        }
                      : undefined
                  }
                  onClick={() => {
                    if (suppressNextClickRef.current) {
                      suppressNextClickRef.current = false;
                      return;
                    }
                    if (!item.available) return;
                    item.onClick?.();
                  }}
                  className={cn(
                    "flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-xs transition-colors",
                    item.available
                      ? draggable
                        ? "cursor-grab text-foreground hover:bg-accent active:cursor-grabbing"
                        : "cursor-pointer text-foreground hover:bg-accent"
                      : "cursor-not-allowed text-muted-foreground/50",
                  )}
                >
                  {draggable ? (
                    <GripVerticalIcon className="size-3.5 shrink-0 text-muted-foreground/60" />
                  ) : (
                    <span className="size-3.5 shrink-0" aria-hidden />
                  )}
                  <span className="text-muted-foreground">{item.icon}</span>
                  <span className="min-w-0 flex-1 truncate">{item.label}</span>
                  {item.unseen ? <KapaUnseenDot size="xs" title={gt`Unseen updates`} /> : null}
                  {item.active ? (
                    <CheckIcon className="size-3.5 shrink-0 text-primary" aria-hidden />
                  ) : null}
                </button>
              );
            })}
          </div>
          <div className="mt-1.5 flex flex-col gap-0.5 border-t border-border/60 pt-1.5">
            {!isLayoutEditing ? (
              <button
                type="button"
                data-enter-layout-edit
                onClick={() => {
                  setMenuOpen(false);
                  useWorkspacePanelLayoutStore.getState().setLayoutEditing(true);
                }}
                className="flex h-7 w-full cursor-pointer items-center gap-2 rounded-md px-2 text-left text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              >
                <MoveIcon className="size-3.5 shrink-0" />
                <span>
                  <T>Arrange panels</T>
                </span>
              </button>
            ) : null}
            <div className="mt-1 flex items-center gap-1 px-1" data-save-layout-row>
              <Input
                size="sm"
                placeholder={gt`Save layout as…`}
                aria-label={gt`Layout name`}
                value={layoutNameDraft}
                onChange={(event) => setLayoutNameDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    handleSaveCurrentLayout();
                  }
                }}
              />
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label={gt`Save layout`}
                data-save-panel-layout
                disabled={!layoutNameDraft.trim()}
                onClick={handleSaveCurrentLayout}
              >
                <SaveIcon className="size-3.5" />
              </Button>
            </div>
            {savedLayouts.length > 0 ? (
              <div
                className="mt-1 flex max-h-36 flex-col gap-0.5 overflow-y-auto"
                data-saved-layouts-list
              >
                {savedLayouts.map((saved) => {
                  const isActive = saved.id === activeSavedLayoutId;
                  return (
                    <div
                      key={saved.id}
                      className={cn(
                        "group/layout flex h-7 w-full items-center gap-1 rounded-md px-2 text-xs transition-colors",
                        isActive
                          ? "bg-accent/70 font-medium text-foreground"
                          : "text-muted-foreground hover:bg-accent hover:text-foreground",
                      )}
                    >
                      <button
                        type="button"
                        data-saved-layout-item={saved.id}
                        onClick={() => handleApplySavedLayout(saved.id)}
                        className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-left"
                      >
                        <BookmarkIcon className="size-3 shrink-0" />
                        <span className="min-w-0 flex-1 truncate">{saved.name}</span>
                        {isActive ? (
                          <CheckIcon className="size-3 shrink-0 text-primary" aria-hidden />
                        ) : null}
                      </button>
                      <button
                        type="button"
                        aria-label={gt`Delete layout ${{ name: saved.name }}`}
                        data-delete-saved-layout={saved.id}
                        onClick={(event) => {
                          event.stopPropagation();
                          useWorkspacePanelLayoutStore.getState().deleteSavedLayout(saved.id);
                        }}
                        className="flex size-5 shrink-0 cursor-pointer items-center justify-center rounded text-muted-foreground opacity-0 transition-opacity group-hover/layout:opacity-100 hover:text-destructive"
                      >
                        <Trash2Icon className="size-3" />
                      </button>
                    </div>
                  );
                })}
              </div>
            ) : null}
            {activeSavedLayout ? (
              <button
                type="button"
                data-reset-to-saved-layout
                onClick={() => handleApplySavedLayout(activeSavedLayout.id)}
                className="flex h-7 w-full cursor-pointer items-center gap-2 rounded-md px-2 text-left text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              >
                <RotateCcwIcon className="size-3.5 shrink-0" />
                <span className="min-w-0 truncate">
                  {gt`Reset to ${{ name: activeSavedLayout.name }}`}
                </span>
              </button>
            ) : null}
            {canResetLayout ? (
              <button
                type="button"
                data-reset-panel-layout
                onClick={() => {
                  setMenuOpen(false);
                  useWorkspacePanelLayoutStore.getState().resetLayout();
                }}
                className="flex h-7 w-full cursor-pointer items-center gap-2 rounded-md px-2 text-left text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              >
                <RotateCcwIcon className="size-3.5 shrink-0" />
                <span>
                  <T>Reset layout</T>
                </span>
              </button>
            ) : null}
          </div>
        </PopoverPopup>
      </Popover>
    </div>
  );
});

export const RightPanelMaximizeControl = memo(function RightPanelMaximizeControl({
  maximized,
  onToggle,
  shortcutLabel,
}: {
  maximized: boolean;
  onToggle: () => void;
  shortcutLabel: string | null;
}) {
  const gt = useGT();
  const label = maximized ? gt`Restore panel size` : gt`Maximize panel`;
  const tooltipLabel = shortcutLabel
    ? maximized
      ? gt`Restore panel size (${{ shortcut: shortcutLabel }})`
      : gt`Maximize panel (${{ shortcut: shortcutLabel }})`
    : label;
  return (
    <SharedTooltipTrigger
      render={
        <Toggle
          className="shrink-0 [-webkit-app-region:no-drag]"
          pressed={maximized}
          onPressedChange={onToggle}
          aria-label={label}
          variant="ghost"
          size="sm"
        >
          {maximized ? <Minimize2Icon className="size-4" /> : <Maximize2Icon className="size-4" />}
        </Toggle>
      }
      label={tooltipLabel}
      side="bottom"
    />
  );
});

/** Retained as a no-op export so callers do not render a second panel button in the chat header. */
export function ThreadPanelHeaderControl(_props: PanelLayoutControlsProps) {
  return null;
}

/** The window's top-right panel control. */
export function WorkspaceTitlebarControls(props: {
  readonly showMaximizeControl: boolean;
  readonly rightPanelOpen: boolean;
  readonly animationsActive: boolean;
  readonly maximized: boolean;
  readonly onToggleMaximized: () => void;
  readonly maximizeShortcutLabel: string | null;
  readonly children: ReactNode;
}) {
  const mobileSidebarSheetMounted = useMobileSidebarSheetMounted();
  return (
    <div
      className={cn(
        "pointer-events-none fixed top-[var(--workspace-controls-top)] right-[var(--workspace-controls-right)] z-50 mr-px flex h-[var(--workspace-topbar-height)] items-center gap-1 [-webkit-app-region:no-drag]",
        mobileSidebarSheetMounted && "hidden",
      )}
      data-workspace-titlebar-controls
    >
      <div className="pointer-events-auto flex h-full items-center">{props.children}</div>
    </div>
  );
}
