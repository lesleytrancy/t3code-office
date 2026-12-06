import { RefreshCwIcon, XIcon } from "lucide-react";
import { useEffect } from "react";

import { Button } from "~/components/ui/button";
import { useSidebar } from "~/components/ui/sidebar";
import { WorkspacePanelDragHandle } from "~/components/WorkspacePanelChrome";
import { useKapaStore } from "~/kapa/kapaStore";
import { cn } from "~/lib/utils";
import {
  layoutRectToStyle,
  useComputedWorkspaceLayout,
  useWorkspacePanelLayoutStore,
} from "~/workspacePanelLayoutStore";
import { KapaGlobalChat } from "./KapaGlobalChat";
import { KapaProjectViewer } from "./KapaProjectViewer";

/**
 * Keeps Supabase Realtime connected in the background while the app is open
 * so unseen-update dots update live even when the messages pane is closed.
 */
export function KapaBackgroundSync() {
  const ensureConnected = useKapaStore((state) => state.ensureConnected);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes the shared Supabase live-sync client once for the app shell lifetime
  useEffect(() => {
    ensureConnected();
  }, [ensureConnected]);

  return null;
}

export function WorkspaceKapaPanel() {
  const { open: sidebarOpen, isMobile } = useSidebar();
  const layout = useComputedWorkspaceLayout(sidebarOpen, isMobile);
  const kapaOpen = useWorkspacePanelLayoutStore((state) => state.kapaOpen);
  const setKapaOpen = useWorkspacePanelLayoutStore((state) => state.setKapaOpen);
  const isLayoutEditing = useWorkspacePanelLayoutStore((state) => state.isLayoutEditing);

  const status = useKapaStore((state) => state.status);
  const error = useKapaStore((state) => state.error);
  const config = useKapaStore((state) => state.config);
  const reconnect = useKapaStore((state) => state.reconnect);
  const setPaneVisible = useKapaStore((state) => state.setPaneVisible);

  const rect = layout.panels.kapa;
  const visible = isMobile ? kapaOpen : Boolean(kapaOpen && layout.active && rect);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- mirrors pane visibility to the store so incoming messages auto-clear unseen state while visible
  useEffect(() => {
    setPaneVisible(visible);
    return () => {
      setPaneVisible(false);
    };
  }, [setPaneVisible, visible]);

  if (!visible) return null;

  return (
    <aside
      aria-label="Messages"
      data-workspace-panel="kapa"
      style={isMobile ? undefined : layoutRectToStyle(rect)}
      className={cn(
        "relative flex min-h-0 min-w-0 flex-col overflow-hidden bg-background",
        isMobile
          ? "fixed inset-y-0 right-0 z-40 w-[min(92vw,24rem)] border-l border-border/60 shadow-lg"
          : "absolute z-10",
      )}
    >
      {/* Floating drag handle only while arranging workspace panels */}
      {!isMobile && isLayoutEditing ? (
        <div className="absolute top-2.5 left-2.5 z-30">
          <WorkspacePanelDragHandle panelId="kapa" label="Drag messages panel" />
        </div>
      ) : null}

      {/* Mobile drawer close button */}
      {isMobile ? (
        <div className="absolute top-2.5 right-2.5 z-30">
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label="Close messages panel"
            onClick={() => setKapaOpen(false)}
          >
            <XIcon className="size-3.5" />
          </Button>
        </div>
      ) : null}

      {/* Inline error banner only on error */}
      {error && status !== "unconfigured" ? (
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-destructive/30 bg-destructive/8 px-3 py-1.5 text-[11px] text-destructive">
          <span className="min-w-0 truncate">{error}</span>
          <Button type="button" variant="ghost" size="xs" onClick={reconnect}>
            <RefreshCwIcon className="size-3" />
            Retry
          </Button>
        </div>
      ) : null}

      {/* Main body: full-pane Messages with rounded floating Project Tasks overlay at the top */}
      {status === "unconfigured" ? (
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
          <div className="text-xs font-medium text-foreground">Supabase sync not configured</div>
          <p className="max-w-xs text-[11px] leading-relaxed text-muted-foreground">
            Add the following keys to your <code className="rounded bg-muted px-1">.env</code> file
            and restart dev or rebuild:
          </p>
          <div className="flex flex-wrap justify-center gap-1">
            {config.missing.map((key) => (
              <code
                key={key}
                className="rounded border border-border/60 bg-muted/50 px-1.5 py-0.5 font-mono text-[10px] text-foreground"
              >
                {key}
              </code>
            ))}
          </div>
        </div>
      ) : status === "connecting" || status === "idle" ? (
        <div className="flex min-h-0 flex-1 items-center justify-center p-6 text-xs text-muted-foreground">
          Connecting…
        </div>
      ) : (
        <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
          <KapaGlobalChat />
          <KapaProjectViewer />
        </div>
      )}
    </aside>
  );
}
