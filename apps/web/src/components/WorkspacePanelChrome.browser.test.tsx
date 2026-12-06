import "../index.css";

import { describe, expect, it } from "vite-plus/test";

import { render } from "../../test/render";

import {
  ResetPanelLayoutButton,
  WorkspacePanelDragHandle,
  WorkspacePanelDragOverlay,
  WorkspaceSplitDividers,
} from "./WorkspacePanelChrome";
import { SharedTooltipProvider } from "./ui/shared-tooltip";
import { SidebarProvider } from "./ui/sidebar";
import {
  layoutRectToStyle,
  useComputedWorkspaceLayout,
  useWorkspacePanelLayoutStore,
} from "../workspacePanelLayoutStore";

function TestWorkspaceHarness() {
  const layout = useComputedWorkspaceLayout(true, false);
  const explorerDock = useWorkspacePanelLayoutStore((state) => state.explorerDock);
  const explorerWorkspaceOpen = useWorkspacePanelLayoutStore(
    (state) => state.explorerWorkspaceOpen,
  );

  return (
    <SharedTooltipProvider>
      <SidebarProvider className="h-[600px]! w-[1000px]! min-h-0!">
        <div
          data-workspace-panel="sidebar"
          className={layout.active ? "absolute bg-sidebar" : "h-full w-[200px] shrink-0 bg-sidebar"}
          style={layout.active ? layoutRectToStyle(layout.panels.sidebar) : undefined}
        >
          <WorkspacePanelDragHandle panelId="sidebar" label="Drag Threads panel" />
          <span>Threads</span>
        </div>
        <div
          data-workspace-panel="chat"
          className={layout.active ? "absolute bg-background" : "h-full flex-1 bg-background"}
          style={layout.active ? layoutRectToStyle(layout.panels.chat) : undefined}
        >
          <WorkspacePanelDragHandle panelId="chat" label="Drag Chat panel" />
          <ResetPanelLayoutButton />
          <span>Chat</span>
        </div>
        <div
          data-workspace-panel="right-panel"
          className={
            layout.active ? "absolute flex bg-background" : "flex h-full w-[400px] bg-background"
          }
          style={layout.active ? layoutRectToStyle(layout.panels["right-panel"]) : undefined}
        >
          <WorkspacePanelDragHandle panelId="right-panel" label="Drag Right panel" />
          <div data-workspace-panel="file-preview" className="flex-1">
            Preview
          </div>
          {explorerDock !== "workspace" ? (
            <div data-workspace-panel="explorer" className="w-[150px]">
              <WorkspacePanelDragHandle panelId="explorer" label="Drag Explorer panel" />
              <span>Explorer</span>
            </div>
          ) : null}
        </div>
        {layout.active && explorerDock === "workspace" && explorerWorkspaceOpen ? (
          <div
            data-workspace-panel="explorer"
            className="absolute bg-background"
            style={layoutRectToStyle(layout.panels.explorer)}
          >
            <WorkspacePanelDragHandle panelId="explorer" label="Drag Explorer panel" />
            <span>Detached Explorer</span>
          </div>
        ) : null}
        <WorkspaceSplitDividers />
        <WorkspacePanelDragOverlay />
      </SidebarProvider>
    </SharedTooltipProvider>
  );
}

function acquireWorkspaceLayoutState(): Disposable {
  useWorkspacePanelLayoutStore.getState().resetLayout();
  useWorkspacePanelLayoutStore.getState().setAvailability({
    isChatRoute: true,
    rightPanelVisible: true,
    rightPanelMaximized: false,
    explorerAvailable: true,
    terminalOpen: true,
  });
  return {
    [Symbol.dispose]() {
      useWorkspacePanelLayoutStore.getState().resetLayout();
      useWorkspacePanelLayoutStore.getState().setAvailability({
        isChatRoute: false,
        rightPanelVisible: false,
        rightPanelMaximized: false,
        explorerAvailable: false,
        terminalOpen: false,
      });
    },
  };
}

describe("WorkspacePanelChrome", () => {
  it("hides drag handles until layout editing starts, then locks dragging after confirm while keeping split dividers", async () => {
    using _layoutState = acquireWorkspaceLayoutState();

    await using screen = await render(<TestWorkspaceHarness />);
    expect(document.querySelector('[data-panel-drag-handle="right-panel"]')).toBeNull();

    useWorkspacePanelLayoutStore.getState().setLayoutEditing(true);
    await expect
      .poll(() => document.querySelector('[data-panel-drag-handle="right-panel"]'))
      .not.toBeNull();

    const rightHandle = document.querySelector<HTMLElement>(
      '[data-panel-drag-handle="right-panel"]',
    )!;
    const chatPanel = document.querySelector<HTMLElement>('[data-workspace-panel="chat"]')!;
    const handleRect = rightHandle.getBoundingClientRect();
    const chatRect = chatPanel.getBoundingClientRect();

    rightHandle.dispatchEvent(
      new PointerEvent("pointerdown", {
        bubbles: true,
        button: 0,
        clientX: handleRect.left + 4,
        clientY: handleRect.top + 4,
      }),
    );
    window.dispatchEvent(
      new PointerEvent("pointermove", {
        bubbles: true,
        clientX: chatRect.left + chatRect.width / 2,
        clientY: chatRect.bottom - 20,
      }),
    );

    await expect
      .poll(() => document.querySelector('[data-workspace-drop-preview="bottom"]'))
      .not.toBeNull();

    window.dispatchEvent(
      new PointerEvent("pointerup", {
        bubbles: true,
        clientX: chatRect.left + chatRect.width / 2,
        clientY: chatRect.bottom - 20,
      }),
    );

    await expect.poll(() => useWorkspacePanelLayoutStore.getState().isCustomLayout).toBe(true);
    await expect
      .poll(() => document.querySelectorAll("[data-workspace-split-divider]").length)
      .toBe(2);

    useWorkspacePanelLayoutStore.getState().confirmLayoutEditing();
    await expect.poll(() => document.querySelectorAll("[data-panel-drag-handle]").length).toBe(0);
    expect(document.querySelectorAll("[data-workspace-split-divider]").length).toBe(2);

    const resetButton = screen.getByRole("button", { name: "Reset panel layout" });
    await resetButton.click();
    await expect.poll(() => useWorkspacePanelLayoutStore.getState().isCustomLayout).toBe(false);
  });

  it("detaches the explorer separately into the workspace while editing", async () => {
    using _layoutState = acquireWorkspaceLayoutState();
    useWorkspacePanelLayoutStore.getState().setLayoutEditing(true);

    await using screen = await render(<TestWorkspaceHarness />);
    const explorerHandle = document.querySelector<HTMLElement>(
      '[data-panel-drag-handle="explorer"]',
    )!;
    const sidebarPanel = document.querySelector<HTMLElement>('[data-workspace-panel="sidebar"]')!;
    const handleRect = explorerHandle.getBoundingClientRect();
    const sidebarRect = sidebarPanel.getBoundingClientRect();

    explorerHandle.dispatchEvent(
      new PointerEvent("pointerdown", {
        bubbles: true,
        button: 0,
        clientX: handleRect.left + 4,
        clientY: handleRect.top + 4,
      }),
    );
    window.dispatchEvent(
      new PointerEvent("pointermove", {
        bubbles: true,
        clientX: sidebarRect.left + sidebarRect.width / 2,
        clientY: sidebarRect.bottom - 20,
      }),
    );
    window.dispatchEvent(
      new PointerEvent("pointerup", {
        bubbles: true,
        clientX: sidebarRect.left + sidebarRect.width / 2,
        clientY: sidebarRect.bottom - 20,
      }),
    );

    await expect.element(screen.getByText("Detached Explorer")).toBeVisible();
    expect(useWorkspacePanelLayoutStore.getState().explorerDock).toBe("workspace");
  });

  it("clears resize cursor and pointer-drag iframe guard on blur or pointerup", async () => {
    using _layoutState = acquireWorkspaceLayoutState();
    useWorkspacePanelLayoutStore.getState().movePanel("right-panel", "chat", "bottom");

    await using _screen = await render(<TestWorkspaceHarness />);
    const divider = document.querySelector<HTMLElement>("[data-workspace-split-divider]")!;
    const rect = divider.getBoundingClientRect();

    divider.dispatchEvent(
      new PointerEvent("pointerdown", {
        bubbles: true,
        button: 0,
        clientX: rect.left + rect.width / 2,
        clientY: rect.top + rect.height / 2,
      }),
    );

    expect(document.documentElement.dataset.workspacePointerDrag).toBe("true");
    expect(document.body.style.cursor).toMatch(/resize/);

    // Window blur (e.g. pointer released outside or over a guest frame) must clear the cursor.
    window.dispatchEvent(new Event("blur"));
    expect(document.documentElement.dataset.workspacePointerDrag).toBeUndefined();
    expect(document.body.style.cursor).toBe("");
  });
});
