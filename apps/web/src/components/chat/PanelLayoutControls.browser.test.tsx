import { useState } from "react";
import { describe, expect, it } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { useWorkspacePanelLayoutStore } from "../../workspacePanelLayoutStore";
import { WorkspacePanelDragHandle, WorkspacePanelDragOverlay } from "../WorkspacePanelChrome";
import { SharedTooltipProvider } from "../ui/shared-tooltip";
import { PanelLayoutControls } from "./PanelLayoutControls";

function Workspace({ showThreadPanelControl = false }: { showThreadPanelControl?: boolean }) {
  const [rightOpen, setRightOpen] = useState(true);
  const [terminalOpen, setTerminalOpen] = useState(false);
  const [threadPanelOpen, setThreadPanelOpen] = useState(false);
  return (
    <SharedTooltipProvider>
      <div className="flex h-[500px] w-[900px]">
        <div data-workspace-panel="chat" className="flex-1">
          <WorkspacePanelDragHandle panelId="chat" label="Drag Chat panel" />
          <PanelLayoutControls
            showThreadPanelControl={showThreadPanelControl}
            showTerminalControl
            terminalAvailable
            terminalOpen={terminalOpen}
            terminalShortcutLabel={null}
            threadPanelOpen={threadPanelOpen}
            threadPanelPresentation="inline"
            threadPanelShortcutLabel={null}
            rightPanelAvailable
            rightPanelOpen={rightOpen}
            rightPanelShortcutLabel={null}
            onToggleTerminal={() => setTerminalOpen((value) => !value)}
            onToggleThreadPanel={() => setThreadPanelOpen((value) => !value)}
            onToggleRightPanel={() => setRightOpen((value) => !value)}
          />
          <span>Chat</span>
          {threadPanelOpen ? <span>Thread Details Open</span> : null}
        </div>
        {rightOpen ? (
          <div data-workspace-panel="right-panel" className="w-[300px]">
            <WorkspacePanelDragHandle panelId="right-panel" label="Drag Right panel" />
            <span>Right Panel Content</span>
          </div>
        ) : null}
        <WorkspacePanelDragOverlay />
      </div>
    </SharedTooltipProvider>
  );
}

describe("PanelLayoutControls", () => {
  it("renders a single Panels button when thread details control is hidden", async () => {
    useWorkspacePanelLayoutStore.getState().resetLayout();
    useWorkspacePanelLayoutStore.getState().setAvailability({
      isChatRoute: true,
      rightPanelVisible: true,
      rightPanelMaximized: false,
      explorerAvailable: true,
      terminalOpen: false,
    });
    await using screen = await render(<Workspace />);

    const controls = document.querySelector("[data-panel-layout-controls]")!;
    expect(controls.querySelectorAll("button").length).toBe(1);
    expect(document.querySelector("[data-kapa-panel-toggle]")).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: "Panels" }));
    await expect.element(screen.getByRole("button", { name: "Chat to AI" })).toBeVisible();
    await expect.element(screen.getByRole("button", { name: "Messages" })).toBeVisible();
    await expect.element(screen.getByRole("button", { name: "Editor" })).toBeVisible();

    await userEvent.click(screen.getByRole("button", { name: "Chat to AI" }));
    await expect.poll(() => useWorkspacePanelLayoutStore.getState().chatOpen).toBe(false);

    await userEvent.click(screen.getByRole("button", { name: "Editor" }));
    await expect.element(screen.getByText("Right Panel Content")).not.toBeInTheDocument();
  });

  it("renders thread details as a separate button next to the Panels button", async () => {
    useWorkspacePanelLayoutStore.getState().resetLayout();
    useWorkspacePanelLayoutStore.getState().setAvailability({
      isChatRoute: true,
      rightPanelVisible: true,
      rightPanelMaximized: false,
      explorerAvailable: true,
      terminalOpen: false,
    });
    await using screen = await render(<Workspace showThreadPanelControl />);

    const controls = document.querySelector("[data-panel-layout-controls]")!;
    expect(controls.querySelectorAll("button").length).toBe(2);

    await userEvent.click(screen.getByRole("button", { name: "Toggle thread details panel" }));
    await expect.element(screen.getByText("Thread Details Open")).toBeVisible();

    await userEvent.click(screen.getByRole("button", { name: "Panels" }));
    expect(document.querySelector('[data-panel-list-item="thread-details"]')).toBeNull();
  });

  it("drags a panel from the list into edit mode and locks dragging after confirm", async () => {
    useWorkspacePanelLayoutStore.getState().resetLayout();
    useWorkspacePanelLayoutStore.getState().setAvailability({
      isChatRoute: true,
      rightPanelVisible: true,
      rightPanelMaximized: false,
      explorerAvailable: true,
      terminalOpen: false,
    });
    await using screen = await render(<Workspace />);

    expect(document.querySelectorAll("[data-panel-drag-handle]").length).toBe(0);

    await userEvent.click(screen.getByRole("button", { name: "Panels" }));
    const terminalItem = document.querySelector<HTMLElement>('[data-panel-list-item="terminal"]')!;
    const chatPanel = document.querySelector<HTMLElement>('[data-workspace-panel="chat"]')!;
    const itemRect = terminalItem.getBoundingClientRect();
    const chatRect = chatPanel.getBoundingClientRect();

    terminalItem.dispatchEvent(
      new PointerEvent("pointerdown", {
        bubbles: true,
        button: 0,
        clientX: itemRect.left + 8,
        clientY: itemRect.top + 8,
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

    await expect.poll(() => useWorkspacePanelLayoutStore.getState().isLayoutEditing).toBe(true);
    await expect.poll(() => document.querySelectorAll("[data-panel-drag-handle]").length).toBe(2);

    await userEvent.click(screen.getByRole("button", { name: "Confirm" }));
    await expect.poll(() => useWorkspacePanelLayoutStore.getState().isLayoutEditing).toBe(false);
    await expect.poll(() => document.querySelectorAll("[data-panel-drag-handle]").length).toBe(0);
  });
});
