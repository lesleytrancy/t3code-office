import {
  AlertTriangleIcon,
  CheckCircle2Icon,
  CheckIcon,
  ChevronDownIcon,
  CircleDotIcon,
  CircleIcon,
  CopyIcon,
  PlusIcon,
  Trash2Icon,
} from "lucide-react";
import {
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from "react";

import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "~/components/ui/alert-dialog";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Popover, PopoverPopup, PopoverTrigger } from "~/components/ui/popover";
import { ScrollArea } from "~/components/ui/scroll-area";
import { useStableCallback } from "~/hooks/useStableCallback";
import type { KapaProjectRow } from "~/kapa/kapaClient";
import {
  buildMarkdownSections,
  formatConciseTaskDate,
  parseInlineMarkdown,
  parseProjectMarkdown,
  statusLabel,
  type KapaMarkdownBlock,
  type KapaTaskStatus,
} from "~/kapa/kapaMarkdown";
import {
  MIN_TASKS_OVERLAY_HEIGHT,
  selectHasProjectUnseenUpdates,
  selectProjectUnseenTaskKeys,
  useKapaStore,
} from "~/kapa/kapaStore";
import { beginPointerDragGuard } from "~/lib/pointerDragGuard";
import { cn } from "~/lib/utils";
import { KapaMarkdownEditor } from "./KapaMarkdownEditor";
import { KapaMermaidBlock } from "./KapaMermaidBlock";
import { KapaUnseenDot } from "./KapaUnseenDot";

const COLLAPSE_DRAG_THRESHOLD_PX = 64;

function renderInlineTokens(text: string): ReactNode {
  const tokens = parseInlineMarkdown(text);
  return tokens.map((token, index) => {
    const key = `${token.type}-${index}`;
    switch (token.type) {
      case "text":
        return <span key={key}>{token.value}</span>;
      case "bold":
        return (
          <strong key={key} className="font-semibold text-foreground">
            {token.value}
          </strong>
        );
      case "italic":
        return (
          <em key={key} className="italic">
            {token.value}
          </em>
        );
      case "code":
        return (
          <code
            key={key}
            className="rounded bg-muted px-1 py-0.5 font-mono text-[11px] text-foreground"
          >
            {token.value}
          </code>
        );
      case "image":
        return (
          <img
            key={key}
            src={token.src}
            alt={token.alt}
            loading="lazy"
            className="my-1 inline-block max-h-48 max-w-full rounded-md border border-border/60 object-contain"
          />
        );
      case "link":
        return (
          <a
            key={key}
            href={token.href}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(event) => event.stopPropagation()}
            className="text-sky-600 underline decoration-sky-500/40 underline-offset-2 transition-colors hover:text-sky-500 dark:text-sky-400"
          >
            {token.label}
          </a>
        );
    }
  });
}

function TaskStatusButton({
  status,
  onClick,
}: {
  readonly status: KapaTaskStatus;
  readonly onClick: () => void;
}) {
  const label = `Status: ${statusLabel(status)} (click to cycle)`;
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      data-kapa-task-status={status}
      onMouseDown={(event) => {
        // Prevent rapid multi-clicks from starting browser text selection on the task label.
        event.preventDefault();
        event.stopPropagation();
      }}
      onClick={(event) => {
        event.stopPropagation();
        onClick();
      }}
      onDoubleClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
      }}
      className={cn(
        "mt-0.5 flex size-4 shrink-0 cursor-pointer items-center justify-center rounded-full transition-transform duration-100 select-none hover:scale-110 active:scale-95",
        status === "new" && "text-sky-500 hover:bg-sky-500/12",
        status === "working_on" && "text-amber-500 hover:bg-amber-500/12",
        status === "completed" && "text-emerald-500 hover:bg-emerald-500/12",
      )}
    >
      {status === "new" ? (
        <CircleIcon className="size-3.5 stroke-[2.25]" />
      ) : status === "working_on" ? (
        <CircleDotIcon className="size-3.5 stroke-[2.25]" />
      ) : (
        <CheckCircle2Icon className="size-3.5 stroke-[2.25]" />
      )}
    </button>
  );
}

function KapaCodeBlock({
  language,
  code,
  onDoubleClick,
}: {
  readonly language: string;
  readonly code: string;
  readonly onDoubleClick: () => void;
}) {
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    void navigator.clipboard?.writeText(code).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    });
  };

  return (
    <div
      className="my-2 overflow-hidden rounded-lg border border-border/60 bg-muted/40"
      onDoubleClick={(event) => {
        event.stopPropagation();
        onDoubleClick();
      }}
    >
      <div className="flex items-center justify-between border-b border-border/50 bg-muted/50 px-2.5 py-1 text-[10px] text-muted-foreground">
        <span className="font-mono uppercase tracking-wider">{language || "code"}</span>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label="Copy code"
          onClick={handleCopy}
          onDoubleClick={(event) => event.stopPropagation()}
        >
          {copied ? (
            <CheckIcon className="size-3 text-emerald-500" />
          ) : (
            <CopyIcon className="size-3" />
          )}
        </Button>
      </div>
      <pre className="overflow-x-auto p-2.5 font-mono text-[11px] leading-relaxed text-foreground">
        <code>{code}</code>
      </pre>
    </div>
  );
}

function headingClassForLevel(level: number): string {
  switch (level) {
    case 1:
      return "text-[13px] font-semibold text-foreground";
    case 2:
      return "text-xs font-semibold tracking-tight text-foreground";
    default:
      return "text-xs font-medium text-foreground/90";
  }
}

function KapaBlockRenderer({
  block,
  projectId,
  projectCreatedAt,
  projectUpdatedAt,
  unseenTaskKeys,
  onToggleTask,
  onHoverTask,
  onDoubleClickLine,
}: {
  readonly block: KapaMarkdownBlock;
  readonly projectId: string;
  readonly projectCreatedAt: string;
  readonly projectUpdatedAt: string;
  readonly unseenTaskKeys: ReadonlySet<string>;
  readonly onToggleTask: (lineIndex: number) => void;
  readonly onHoverTask: (projectId: string, taskKey: string) => void;
  readonly onDoubleClickLine: (lineNumber: number) => void;
}) {
  const lineNumber = block.line + 1;

  switch (block.type) {
    case "blank":
      return (
        <div
          className="h-1.5"
          aria-hidden="true"
          onDoubleClick={(event) => {
            event.stopPropagation();
            onDoubleClickLine(lineNumber);
          }}
        />
      );
    case "hr":
      return (
        <hr
          className="my-2.5 border-border/60"
          onDoubleClick={(event) => {
            event.stopPropagation();
            onDoubleClickLine(lineNumber);
          }}
        />
      );
    case "code":
      return block.isMermaid ? (
        <div
          onDoubleClick={(event) => {
            event.stopPropagation();
            onDoubleClickLine(lineNumber);
          }}
        >
          <KapaMermaidBlock code={block.code} />
        </div>
      ) : (
        <KapaCodeBlock
          language={block.language}
          code={block.code}
          onDoubleClick={() => onDoubleClickLine(lineNumber)}
        />
      );
    case "image":
      return (
        <figure
          className="my-2 overflow-hidden rounded-lg border border-border/60 bg-muted/20 p-1.5"
          onDoubleClick={(event) => {
            event.stopPropagation();
            onDoubleClickLine(lineNumber);
          }}
        >
          <img
            src={block.src}
            alt={block.alt}
            loading="lazy"
            className="mx-auto max-h-60 max-w-full rounded object-contain"
          />
          {block.alt ? (
            <figcaption className="mt-1 text-center text-[11px] text-muted-foreground">
              {block.alt}
            </figcaption>
          ) : null}
        </figure>
      );
    case "table":
      return (
        <div
          className="my-2 overflow-x-auto rounded-lg border border-border/60"
          onDoubleClick={(event) => {
            event.stopPropagation();
            onDoubleClickLine(lineNumber);
          }}
        >
          <table className="w-full border-collapse text-xs">
            <thead>
              <tr className="border-b border-border/60 bg-muted/40">
                {block.headers.map((header, colIdx) => {
                  const align = block.alignments[colIdx];
                  return (
                    <th
                      key={`${block.line}-h-${colIdx}`}
                      className={cn(
                        "px-2.5 py-1.5 font-medium text-foreground",
                        align === "center"
                          ? "text-center"
                          : align === "right"
                            ? "text-right"
                            : "text-left",
                      )}
                    >
                      {renderInlineTokens(header)}
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {block.rows.map((row, rowIdx) => (
                <tr
                  key={`${block.line}-r-${rowIdx}`}
                  className="border-b border-border/40 last:border-b-0 odd:bg-background/60 even:bg-muted/15"
                >
                  {block.headers.map((_, colIdx) => {
                    const align = block.alignments[colIdx];
                    return (
                      <td
                        key={`${block.line}-r-${rowIdx}-c-${colIdx}`}
                        className={cn(
                          "px-2.5 py-1.5 text-foreground/90",
                          align === "center"
                            ? "text-center"
                            : align === "right"
                              ? "text-right"
                              : "text-left",
                        )}
                      >
                        {renderInlineTokens(row[colIdx] ?? "")}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    case "task": {
      const isUnseen = unseenTaskKeys.has(block.taskKey);
      const createdLabel = formatConciseTaskDate(block.createdAt ?? projectCreatedAt);
      const completedLabel =
        block.status === "completed"
          ? formatConciseTaskDate(block.completedAt ?? projectUpdatedAt)
          : null;
      const hoverDateText =
        createdLabel && completedLabel
          ? `${createdLabel} · ✓ ${completedLabel}`
          : completedLabel
            ? `✓ ${completedLabel}`
            : createdLabel;
      const hoverDateTitle =
        createdLabel && completedLabel
          ? `Created ${createdLabel} · Completed ${completedLabel}`
          : createdLabel
            ? `Created ${createdLabel}`
            : undefined;

      return (
        <div
          data-kapa-task-line={block.line}
          onDoubleClick={(event) => {
            event.stopPropagation();
            onDoubleClickLine(lineNumber);
          }}
          onMouseEnter={() => {
            if (isUnseen) {
              onHoverTask(projectId, block.taskKey);
            }
          }}
          style={block.indent > 0 ? { paddingLeft: `${block.indent * 16}px` } : undefined}
          className={cn(
            "group/task flex items-start gap-2 rounded-lg px-1.5 py-1 transition-colors hover:bg-accent/45",
            isUnseen && "bg-sky-500/6",
          )}
        >
          <TaskStatusButton status={block.status} onClick={() => onToggleTask(block.line)} />
          <div
            className={cn(
              "min-w-0 flex-1 text-xs leading-relaxed break-words transition-colors duration-100",
              block.status === "completed"
                ? "text-muted-foreground line-through decoration-muted-foreground/55"
                : "text-foreground",
            )}
          >
            {renderInlineTokens(block.text)}
          </div>
          {hoverDateText ? (
            <span
              data-kapa-task-dates="true"
              title={hoverDateTitle}
              className="mt-0.5 shrink-0 text-[10px] text-muted-foreground/75 tabular-nums opacity-0 transition-opacity duration-150 group-hover/task:opacity-100"
            >
              {hoverDateText}
            </span>
          ) : null}
          {isUnseen ? (
            <KapaUnseenDot
              size="xs"
              className="mt-1.5"
              title="New or modified task — hover to mark seen"
            />
          ) : null}
        </div>
      );
    }
    case "detail":
      return (
        <div
          onDoubleClick={(event) => {
            event.stopPropagation();
            onDoubleClickLine(lineNumber);
          }}
          style={{ paddingLeft: `${Math.max(1, block.indent) * 16 + 14}px` }}
          className="px-1.5 py-0.5 text-[11px] leading-relaxed text-muted-foreground break-words"
        >
          {renderInlineTokens(block.text)}
        </div>
      );
    case "bullet":
      return (
        <div
          onDoubleClick={(event) => {
            event.stopPropagation();
            onDoubleClickLine(lineNumber);
          }}
          style={block.indent > 0 ? { paddingLeft: `${block.indent * 16}px` } : undefined}
          className="flex items-start gap-2 px-1.5 py-0.5 text-xs leading-relaxed text-foreground/90"
        >
          <span
            className="mt-2 size-1 shrink-0 rounded-full bg-muted-foreground/70"
            aria-hidden="true"
          />
          <div className="min-w-0 flex-1 break-words">{renderInlineTokens(block.text)}</div>
        </div>
      );
    case "numbered":
      return (
        <div
          onDoubleClick={(event) => {
            event.stopPropagation();
            onDoubleClickLine(lineNumber);
          }}
          style={block.indent > 0 ? { paddingLeft: `${block.indent * 16}px` } : undefined}
          className="flex items-start gap-2 px-1.5 py-0.5 text-xs leading-relaxed text-foreground/90"
        >
          <span className="shrink-0 font-mono text-[11px] text-muted-foreground tabular-nums">
            {block.number}.
          </span>
          <div className="min-w-0 flex-1 break-words">{renderInlineTokens(block.text)}</div>
        </div>
      );
    case "text":
      return (
        <div
          onDoubleClick={(event) => {
            event.stopPropagation();
            onDoubleClickLine(lineNumber);
          }}
          style={block.indent > 0 ? { paddingLeft: `${block.indent * 16}px` } : undefined}
          className="px-1.5 py-0.5 text-xs leading-relaxed text-foreground/90 break-words"
        >
          {renderInlineTokens(block.text)}
        </div>
      );
    case "heading":
      return null;
  }
}

export function KapaProjectViewer() {
  const projects = useKapaStore((state) => state.projects);
  const selectedProjectId = useKapaStore((state) => state.selectedProjectId);
  const tasksOverlayOpen = useKapaStore((state) => state.tasksOverlayOpen);
  const tasksOverlayHeight = useKapaStore((state) => state.tasksOverlayHeight);
  const seenSnapshots = useKapaStore((state) => state.seenSnapshots);
  const presence = useKapaStore((state) => state.presence);
  const conflict = useKapaStore((state) => state.conflict);

  const selectProject = useKapaStore((state) => state.selectProject);
  const setTasksOverlayOpen = useKapaStore((state) => state.setTasksOverlayOpen);
  const setTasksOverlayHeight = useKapaStore((state) => state.setTasksOverlayHeight);
  const toggleTasksOverlayOpen = useKapaStore((state) => state.toggleTasksOverlayOpen);
  const createProject = useKapaStore((state) => state.createProject);
  const deleteProject = useKapaStore((state) => state.deleteProject);
  const toggleTaskStatus = useKapaStore((state) => state.toggleTaskStatus);
  const saveProjectContent = useKapaStore((state) => state.saveProjectContent);
  const setEditingProject = useKapaStore((state) => state.setEditingProject);
  const markTaskSeen = useKapaStore((state) => state.markTaskSeen);
  const resolveConflictKeepMine = useKapaStore((state) => state.resolveConflictKeepMine);
  const resolveConflictUseLatest = useKapaStore((state) => state.resolveConflictUseLatest);

  const activeProject: KapaProjectRow | undefined =
    projects.find((item) => item.id === selectedProjectId) ?? projects[0];

  const [editing, setEditing] = useState(false);
  const [editInitialLine, setEditInitialLine] = useState<number | null>(null);
  const [draft, setDraft] = useState("");
  const [collapsedSections, setCollapsedSections] = useState<Readonly<Record<string, boolean>>>({});
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [newProjectName, setNewProjectName] = useState("");
  const [creating, setCreating] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<KapaProjectRow | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [liveDragHeight, setLiveDragHeight] = useState<number | null>(null);
  const overlayRef = useRef<HTMLElement | null>(null);
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const resizeCleanupRef = useRef<(() => void) | null>(null);

  const activeProjectId = activeProject?.id ?? null;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- broadcasts active editing presence to Supabase Realtime channel
  useEffect(() => {
    setEditingProject(editing && activeProjectId ? activeProjectId : null);
    return () => {
      setEditingProject(null);
    };
  }, [activeProjectId, editing, setEditingProject]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cleans up active window pointer listeners if unmounted mid-resize
  useEffect(() => {
    return () => {
      resizeCleanupRef.current?.();
      resizeCleanupRef.current = null;
    };
  }, []);

  const canDelete = projects.length > 1;
  const unseenTaskKeys = selectProjectUnseenTaskKeys(activeProject, seenSnapshots);
  const anyOtherProjectUnseen = projects.some(
    (item) => item.id !== activeProject?.id && selectHasProjectUnseenUpdates(item, seenSnapshots),
  );
  const currentProjectUnseen = activeProject
    ? selectHasProjectUnseenUpdates(activeProject, seenSnapshots)
    : false;

  const editingPeers = activeProject
    ? presence
        .filter((entry) => entry.editingProjectId === activeProject.id)
        .map((entry) => entry.sender || "Peer")
    : [];

  const enterEditMode = (targetLine: number | null = null) => {
    if (!activeProject) return;
    setDraft(activeProject.content);
    setEditInitialLine(targetLine);
    setEditing(true);
    if (!tasksOverlayOpen) {
      setTasksOverlayOpen(true);
    }
  };

  const commitEdit = async (nextContent?: string) => {
    const contentToSave = nextContent ?? draft;
    if (!activeProject) {
      setEditing(false);
      return;
    }
    setEditing(false);
    if (contentToSave === activeProject.content) {
      return;
    }
    await saveProjectContent(activeProject.id, contentToSave);
  };

  const commitEditStable = useStableCallback((nextContent?: string) => {
    void commitEdit(nextContent);
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- commits Monaco edit when clicking outside the floating tasks overlay
  useEffect(() => {
    if (!editing) return;
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (target && overlayRef.current?.contains(target)) return;
      commitEditStable();
    };
    window.addEventListener("pointerdown", handlePointerDown, true);
    return () => {
      window.removeEventListener("pointerdown", handlePointerDown, true);
    };
  }, [editing, commitEditStable]);

  const handleResizePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();

    resizeCleanupRef.current?.();
    const handle = event.currentTarget;
    const pointerId = event.pointerId;
    const ownerWindow = handle.ownerDocument.defaultView ?? window;
    const ownerDocument = handle.ownerDocument;
    const paneHeight = wrapperRef.current?.parentElement?.getBoundingClientRect().height ?? 600;
    const maxBodyHeight = Math.max(MIN_TASKS_OVERLAY_HEIGHT, Math.round(paneHeight * 0.72));
    const startY = event.clientY;
    const startHeight = tasksOverlayOpen ? tasksOverlayHeight : 0;

    try {
      handle.setPointerCapture(pointerId);
    } catch {}
    const releaseGuard = beginPointerDragGuard(ownerDocument, "ns-resize");

    let latestHeight = startHeight;
    let didMove = false;

    const onPointerMove = (moveEvent: PointerEvent) => {
      const dy = moveEvent.clientY - startY;
      if (!didMove && Math.abs(dy) < 3) return;
      didMove = true;
      moveEvent.preventDefault();
      const rawNext = Math.max(0, Math.min(maxBodyHeight, startHeight + dy));
      latestHeight = rawNext;
      if (rawNext < COLLAPSE_DRAG_THRESHOLD_PX) {
        setLiveDragHeight(0);
      } else {
        setLiveDragHeight(Math.max(MIN_TASKS_OVERLAY_HEIGHT, Math.round(rawNext)));
      }
    };

    const cleanup = () => {
      if (resizeCleanupRef.current === cleanup) {
        resizeCleanupRef.current = null;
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

      if (didMove) {
        if (latestHeight < COLLAPSE_DRAG_THRESHOLD_PX) {
          if (editing) {
            commitEditStable();
          }
          setTasksOverlayOpen(false);
        } else {
          setTasksOverlayOpen(true);
          setTasksOverlayHeight(Math.max(MIN_TASKS_OVERLAY_HEIGHT, Math.round(latestHeight)));
        }
      }
      setLiveDragHeight(null);
    };

    resizeCleanupRef.current = cleanup;
    ownerWindow.addEventListener("pointermove", onPointerMove, true);
    ownerWindow.addEventListener("pointerup", cleanup, true);
    ownerWindow.addEventListener("pointercancel", cleanup, true);
    ownerWindow.addEventListener("blur", cleanup);
    handle.addEventListener("lostpointercapture", cleanup);
  };

  const handleCreateProject = async () => {
    const trimmed = newProjectName.trim();
    if (!trimmed || creating) return;
    setCreating(true);
    const created = await createProject(trimmed);
    setCreating(false);
    if (created) {
      setNewProjectName("");
      setSwitcherOpen(false);
      setEditing(false);
      setTasksOverlayOpen(true);
    }
  };

  const handleDeleteProject = async () => {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    const ok = await deleteProject(deleteTarget.id);
    setDeleting(false);
    if (ok) {
      setDeleteTarget(null);
      setEditing(false);
    }
  };

  const toggleSection = (sectionKey: string) => {
    setCollapsedSections((current) => ({
      ...current,
      [sectionKey]: !current[sectionKey],
    }));
  };

  const blocks = activeProject ? parseProjectMarkdown(activeProject.content) : [];
  const sections = buildMarkdownSections(blocks);
  const taskBlocks = blocks.filter((block) => block.type === "task");
  const completedCount = taskBlocks.filter((block) => block.status === "completed").length;

  const effectiveBodyHeight =
    liveDragHeight !== null ? liveDragHeight : tasksOverlayOpen ? tasksOverlayHeight : 0;
  const bodyVisible = effectiveBodyHeight > 0;

  return (
    <div
      ref={wrapperRef}
      className="pointer-events-none absolute inset-x-2.5 top-2.5 z-20 flex flex-col"
    >
      <section
        ref={overlayRef}
        aria-label="Project tasks"
        data-kapa-tasks-overlay="true"
        className="pointer-events-auto flex flex-col overflow-hidden rounded-2xl border border-border/70 bg-card/92 shadow-lg backdrop-blur-md"
      >
        {/* Minimal floating pill bar — no bulky header, no Edit button, no collapse chevron */}
        <div className="flex h-8 shrink-0 items-center justify-between gap-2 px-3">
          <Popover open={switcherOpen} onOpenChange={setSwitcherOpen}>
            <PopoverTrigger
              render={
                <button
                  type="button"
                  data-kapa-project-switcher="true"
                  className="flex min-w-0 cursor-pointer items-center gap-1.5 rounded-md py-0.5 text-left text-xs font-medium text-foreground transition-colors hover:text-foreground/80"
                />
              }
            >
              <span className="truncate">{activeProject?.name ?? "No projects"}</span>
              {currentProjectUnseen || anyOtherProjectUnseen ? (
                <KapaUnseenDot
                  size="xs"
                  title={
                    anyOtherProjectUnseen
                      ? "Another project has unseen updates"
                      : "Unseen task updates"
                  }
                />
              ) : null}
            </PopoverTrigger>
            <PopoverPopup
              align="start"
              side="bottom"
              sideOffset={8}
              padding="compact"
              className="w-60"
            >
              <div className="flex max-h-52 flex-col gap-0.5 overflow-y-auto">
                {projects.map((project) => {
                  const selected = project.id === activeProject?.id;
                  const unseen = selectHasProjectUnseenUpdates(project, seenSnapshots);
                  return (
                    <div
                      key={project.id}
                      className={cn(
                        "group/proj flex h-7 w-full items-center gap-1 rounded-md px-2 text-xs transition-colors",
                        selected
                          ? "bg-accent font-medium text-foreground"
                          : "text-foreground/85 hover:bg-accent/60",
                      )}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setEditing(false);
                          selectProject(project.id);
                          setSwitcherOpen(false);
                        }}
                        className="flex min-w-0 flex-1 cursor-pointer items-center justify-between gap-2 text-left"
                      >
                        <span className="min-w-0 truncate">{project.name}</span>
                        <span className="flex shrink-0 items-center gap-1.5">
                          {unseen ? <KapaUnseenDot size="xs" title="Unseen task updates" /> : null}
                          {selected ? <CheckIcon className="size-3 text-primary" /> : null}
                        </span>
                      </button>
                      {canDelete ? (
                        <button
                          type="button"
                          aria-label={`Delete ${project.name}`}
                          onClick={(event) => {
                            event.stopPropagation();
                            setSwitcherOpen(false);
                            setDeleteTarget(project);
                          }}
                          className="flex size-5 shrink-0 cursor-pointer items-center justify-center rounded text-muted-foreground opacity-0 transition-opacity group-hover/proj:opacity-100 hover:text-destructive"
                        >
                          <Trash2Icon className="size-3" />
                        </button>
                      ) : null}
                    </div>
                  );
                })}
              </div>
              <div className="mt-1.5 flex items-center gap-1 border-t border-border/60 pt-1.5">
                <Input
                  size="sm"
                  placeholder="New project…"
                  value={newProjectName}
                  onChange={(event) => setNewProjectName(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      void handleCreateProject();
                    } else if (event.key === "Escape") {
                      event.preventDefault();
                      setSwitcherOpen(false);
                    }
                  }}
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  aria-label="Create project"
                  disabled={!newProjectName.trim() || creating}
                  onClick={() => void handleCreateProject()}
                >
                  <PlusIcon className="size-3.5" />
                </Button>
              </div>
            </PopoverPopup>
          </Popover>

          {taskBlocks.length > 0 ? (
            <span className="shrink-0 text-[11px] text-muted-foreground tabular-nums select-none">
              {completedCount}/{taskBlocks.length}
            </span>
          ) : null}
        </div>

        {/* Presence banner */}
        {bodyVisible && editingPeers.length > 0 ? (
          <div className="flex shrink-0 items-center gap-1.5 border-t border-border/40 bg-sky-500/8 px-3 py-1 text-[11px] text-sky-600 dark:text-sky-400">
            <span className="size-1.5 rounded-full bg-sky-500" aria-hidden="true" />
            <span>{editingPeers.join(", ")} is editing…</span>
          </div>
        ) : null}

        {/* Conflict banner */}
        {bodyVisible && conflict && conflict.projectId === activeProject?.id ? (
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-[11px] text-amber-700 dark:text-amber-300">
            <span className="flex items-center gap-1.5">
              <AlertTriangleIcon className="size-3.5 shrink-0" />
              <span>Updated remotely while editing.</span>
            </span>
            <div className="flex items-center gap-1">
              <Button
                type="button"
                variant="outline"
                size="xs"
                onClick={() => {
                  resolveConflictUseLatest();
                  setDraft(conflict.latestProject.content);
                  setEditing(false);
                }}
              >
                Use latest
              </Button>
              <Button
                type="button"
                variant="default"
                size="xs"
                onClick={() => {
                  void resolveConflictKeepMine().then((ok) => {
                    if (ok) setEditing(false);
                  });
                }}
              >
                Overwrite
              </Button>
            </div>
          </div>
        ) : null}

        {/* Fixed-height resizable body — identical height in read mode and Monaco edit mode */}
        {bodyVisible ? (
          <div
            style={{ height: `${effectiveBodyHeight}px` }}
            className="flex shrink-0 flex-col overflow-hidden border-t border-border/40"
          >
            {!activeProject ? (
              <div className="flex h-full flex-col items-center justify-center gap-2 px-4 text-center">
                <div className="text-xs text-muted-foreground">No shared projects yet.</div>
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  onClick={() => setSwitcherOpen(true)}
                >
                  <PlusIcon className="size-3.5" />
                  Create project
                </Button>
              </div>
            ) : editing ? (
              <KapaMarkdownEditor
                documentId={activeProject.id}
                value={draft}
                initialLine={editInitialLine}
                onChange={setDraft}
                onCommit={(nextValue) => {
                  void commitEdit(nextValue);
                }}
              />
            ) : (
              <ScrollArea className="h-full min-h-0 flex-1">
                <div
                  data-kapa-markdown-viewer="true"
                  onDoubleClick={() => enterEditMode(null)}
                  className="flex min-h-full flex-col gap-0.5 px-2.5 py-2 select-text"
                >
                  {sections.length === 0 ? (
                    <div className="py-6 text-center text-xs text-muted-foreground">
                      Double-click to write markdown…
                    </div>
                  ) : (
                    sections.map((section, sectionIndex) => {
                      const heading = section.heading;
                      const sectionKey = heading ? heading.key : `intro-${sectionIndex}`;
                      const collapsed = heading ? Boolean(collapsedSections[sectionKey]) : false;

                      return (
                        <div key={sectionKey} className="flex flex-col">
                          {heading ? (
                            <button
                              type="button"
                              data-kapa-section-heading={heading.level}
                              aria-expanded={!collapsed}
                              onClick={() => toggleSection(sectionKey)}
                              onDoubleClick={(event) => {
                                // Never enter edit mode when double-clicking a collapsible heading.
                                event.stopPropagation();
                              }}
                              className="group/heading mt-1.5 mb-0.5 flex w-full cursor-pointer items-center gap-1.5 rounded-md px-1 py-0.5 text-left transition-colors select-none first:mt-0 hover:bg-accent/50"
                            >
                              <ChevronDownIcon
                                className={cn(
                                  "size-3 shrink-0 text-muted-foreground transition-transform duration-150",
                                  collapsed && "-rotate-90",
                                )}
                              />
                              <span
                                className={cn(
                                  "min-w-0 flex-1 truncate",
                                  headingClassForLevel(heading.level),
                                )}
                              >
                                {renderInlineTokens(heading.text)}
                              </span>
                            </button>
                          ) : null}

                          <div
                            className={cn(
                              "grid transition-[grid-template-rows,opacity] duration-150 ease-out",
                              collapsed
                                ? "grid-rows-[0fr] opacity-0"
                                : "grid-rows-[1fr] opacity-100",
                            )}
                          >
                            <div className="min-h-0 overflow-hidden">
                              <div className="flex flex-col">
                                {section.items.map((block) => (
                                  <KapaBlockRenderer
                                    key={`${block.type}-${block.line}`}
                                    block={block}
                                    projectId={activeProject.id}
                                    projectCreatedAt={activeProject.created_at}
                                    projectUpdatedAt={activeProject.updated_at}
                                    unseenTaskKeys={unseenTaskKeys}
                                    onToggleTask={(lineIndex) => {
                                      void toggleTaskStatus(activeProject.id, lineIndex);
                                    }}
                                    onHoverTask={markTaskSeen}
                                    onDoubleClickLine={(lineNum) => enterEditMode(lineNum)}
                                  />
                                ))}
                              </div>
                            </div>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </ScrollArea>
            )}
          </div>
        ) : null}

        {/* Drag-to-resize & drag-up-to-collapse handle */}
        <div
          role="separator"
          aria-orientation="horizontal"
          aria-label="Resize or collapse project overlay"
          data-kapa-overlay-resize-handle="true"
          onPointerDown={handleResizePointerDown}
          onDoubleClick={(event) => {
            event.stopPropagation();
            if (editing && tasksOverlayOpen) {
              commitEditStable();
            }
            toggleTasksOverlayOpen();
          }}
          className="group/resize flex h-3.5 w-full shrink-0 cursor-ns-resize items-center justify-center border-t border-border/35 select-none touch-none hover:bg-accent/35"
        >
          <span className="h-1 w-9 rounded-full bg-border/80 transition-colors group-hover/resize:bg-muted-foreground/70" />
        </div>
      </section>

      {/* Safe delete confirmation dialog */}
      <AlertDialog
        open={deleteTarget !== null}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null);
        }}
      >
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete project</AlertDialogTitle>
            <AlertDialogDescription>
              Delete “{deleteTarget?.name ?? ""}” for everyone? This cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button type="button" variant="outline" size="sm" />}>
              Cancel
            </AlertDialogClose>
            <Button
              type="button"
              variant="destructive"
              size="sm"
              disabled={deleting}
              onClick={() => void handleDeleteProject()}
            >
              {deleting ? "Deleting…" : "Delete"}
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </div>
  );
}
