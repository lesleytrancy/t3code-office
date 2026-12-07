import { T, useGT } from "gt-react";
import {
  closestCenter,
  defaultDropAnimationSideEffects,
  DndContext,
  DragOverlay,
  MeasuringStrategy,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
  type DropAnimation,
} from "@dnd-kit/core";
import { restrictToVerticalAxis } from "@dnd-kit/modifiers";
import { SortableContext, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  AlertTriangleIcon,
  ArchiveIcon,
  ArchiveRestoreIcon,
  CheckCircle2Icon,
  CheckIcon,
  ChevronDownIcon,
  CircleDotIcon,
  CircleIcon,
  CopyIcon,
  GripVerticalIcon,
  PencilIcon,
  PlusIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import {
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";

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
  buildMarkdownSectionTree,
  formatConciseTaskDate,
  groupTaskItems,
  moveMarkdownBlock,
  normalizeTaskBrackets,
  parseInlineMarkdown,
  parseProjectMarkdown,
  statusLabel,
  type KapaGroupedItem,
  type KapaMarkdownBlock,
  type KapaMarkdownSectionNode,
  type KapaTaskPriority,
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
const INDENT_STEP_PX = 20;

const SORTABLE_TRANSITION = {
  duration: 220,
  easing: "cubic-bezier(0.22, 1, 0.36, 1)",
};

const DROP_ANIMATION: DropAnimation = {
  duration: 200,
  easing: "cubic-bezier(0.22, 1, 0.36, 1)",
  sideEffects: defaultDropAnimationSideEffects({
    styles: {
      active: {
        opacity: "0.3",
      },
    },
  }),
};

const DND_MEASURING_CONFIG = {
  droppable: {
    strategy: MeasuringStrategy.Always,
  },
};

const DND_MODIFIERS = [restrictToVerticalAxis];

type SortableEntry =
  | { readonly kind: "heading"; readonly line: number; readonly sectionId: string }
  | {
      readonly kind: "task-group";
      readonly task: Extract<KapaMarkdownBlock, { readonly type: "task" }>;
      readonly details: readonly Extract<KapaMarkdownBlock, { readonly type: "detail" }>[];
      readonly startLine: number;
      readonly endLine: number;
    }
  | { readonly kind: "block"; readonly block: KapaMarkdownBlock };

function headingSortableId(line: number): string {
  return `heading:${line}`;
}

function blockSortableId(line: number): string {
  return `block:${line}`;
}

function isDraggableBlock(block: KapaMarkdownBlock): boolean {
  return block.type !== "heading" && block.type !== "blank";
}

function collectVisibleSortables(
  nodes: readonly KapaMarkdownSectionNode[],
  collapsedSections: Readonly<Record<string, boolean>>,
): {
  readonly ids: string[];
  readonly entries: Map<string, SortableEntry>;
} {
  const ids: string[] = [];
  const entries = new Map<string, SortableEntry>();

  const visit = (node: KapaMarkdownSectionNode) => {
    if (node.heading) {
      const id = headingSortableId(node.heading.line);
      ids.push(id);
      entries.set(id, { kind: "heading", line: node.heading.line, sectionId: node.id });
    }
    const isCollapsed = node.heading ? Boolean(collapsedSections[node.id]) : false;
    if (isCollapsed) return;

    for (const entry of groupTaskItems(node.items)) {
      if (entry.kind === "task-group") {
        const id = blockSortableId(entry.task.line);
        const lastDetail = entry.details[entry.details.length - 1];
        ids.push(id);
        entries.set(id, {
          kind: "task-group",
          task: entry.task,
          details: entry.details,
          startLine: entry.task.line,
          endLine: lastDetail ? lastDetail.endLine : entry.task.endLine,
        });
      } else if (isDraggableBlock(entry.block)) {
        const id = blockSortableId(entry.block.line);
        ids.push(id);
        entries.set(id, { kind: "block", block: entry.block });
      }
    }
    for (const child of node.children) {
      visit(child);
    }
  };

  for (const root of nodes) {
    visit(root);
  }
  return { ids, entries };
}

function priorityDotClass(priority: KapaTaskPriority): string {
  switch (priority) {
    case 1:
      return "bg-red-500 ring-red-500/25";
    case 2:
      return "bg-orange-500 ring-orange-500/25";
    case 3:
      return "bg-amber-400 ring-amber-400/25";
    case 4:
      return "bg-sky-500 ring-sky-500/25";
    case 5:
      return "bg-purple-500 ring-purple-500/25";
  }
}

function priorityLabel(priority: KapaTaskPriority): string {
  switch (priority) {
    case 1:
      return "Priority 1 (Highest)";
    case 2:
      return "Priority 2 (High)";
    case 3:
      return "Priority 3 (Medium)";
    case 4:
      return "Priority 4 (Low)";
    case 5:
      return "Priority 5 (Lowest)";
  }
}

function IndentGuides({ indent }: { readonly indent: number }) {
  if (indent <= 0) return null;
  const levels: number[] = [];
  for (let i = 0; i < indent; i += 1) {
    levels.push(i);
  }
  return (
    <>
      {levels.map((level) => (
        <span
          key={level}
          aria-hidden="true"
          style={{ left: `${level * INDENT_STEP_PX + 9}px` }}
          className="pointer-events-none absolute inset-y-0 w-px bg-border/60"
        />
      ))}
    </>
  );
}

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
            className="rounded bg-muted px-1 py-0.5 font-mono text-2xs text-foreground"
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
            onPointerDown={(event) => event.stopPropagation()}
            onClick={(event) => event.stopPropagation()}
            className="text-info underline decoration-info/40 underline-offset-2 transition-colors hover:text-info/80"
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
  const gt = useGT();
  const label = gt`Status: ${{ status: statusLabel(status) }} (click to cycle)`;
  return (
    <button
      type="button"
      aria-label={label}
      data-kapa-task-status={status}
      onPointerDown={(event) => {
        event.stopPropagation();
      }}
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
        status === "new" && "text-info hover:bg-info/12",
        status === "working_on" && "text-warning hover:bg-warning/12",
        status === "completed" && "text-success hover:bg-success/12",
      )}
    >
      {status === "new" ? (
        <CircleIcon className="size-3.5" strokeWidth={2.25} />
      ) : status === "working_on" ? (
        <CircleDotIcon className="size-3.5" strokeWidth={2.25} />
      ) : (
        <CheckCircle2Icon className="size-3.5" strokeWidth={2.25} />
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
  const gt = useGT();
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
      <div className="flex items-center justify-between border-b border-border/50 bg-muted/50 px-2.5 py-1 text-3xs text-muted-foreground">
        <span className="font-mono uppercase tracking-wider">{language || "code"}</span>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label={gt`Copy code`}
          onPointerDown={(event) => event.stopPropagation()}
          onClick={handleCopy}
          onDoubleClick={(event) => event.stopPropagation()}
        >
          {copied ? <CheckIcon className="size-3 text-success" /> : <CopyIcon className="size-3" />}
        </Button>
      </div>
      <pre className="overflow-x-auto p-2.5 font-mono text-2xs leading-relaxed text-foreground">
        <code>{code}</code>
      </pre>
    </div>
  );
}

function headingClassForLevel(level: number): string {
  switch (level) {
    case 1:
      return "text-[17px] leading-snug font-bold tracking-[-0.02em] text-foreground";
    case 2:
      return "text-[14.5px] leading-snug font-semibold tracking-[-0.015em] text-foreground/95";
    case 3:
      return "text-[13px] leading-snug font-semibold tracking-[-0.01em] text-foreground/90";
    case 4:
      return "text-xs leading-snug font-semibold text-foreground/85";
    default:
      return "text-[11px] leading-snug font-semibold uppercase tracking-[0.04em] text-muted-foreground";
  }
}

function headingSpacingForLevel(level: number): string {
  switch (level) {
    case 1:
      return "mt-3 mb-0.5 first:mt-0";
    case 2:
      return "mt-2.5 mb-0.5 first:mt-0.5";
    case 3:
      return "mt-2 mb-0.5 first:mt-0.5";
    default:
      return "mt-1.5 mb-0.5 first:mt-0.5";
  }
}

function headingChevronClassForLevel(level: number): string {
  switch (level) {
    case 1:
      return "size-3.5 text-foreground/75";
    case 2:
      return "size-3.5 text-muted-foreground";
    case 3:
      return "size-3 text-muted-foreground";
    default:
      return "size-2.5 text-muted-foreground/85";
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
  const gt = useGT();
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
            <figcaption className="mt-1 text-center text-2xs text-muted-foreground">
              {block.alt}
            </figcaption>
          ) : null}
        </figure>
      );
    case "table": {
      const headerColumns = block.headers.map((header, idx) => ({
        id: `${block.line}-h-${idx}-${header}`,
        header,
        align: block.alignments[idx] ?? null,
        colIdx: idx,
      }));
      const bodyRows = block.rows.map((row, idx) => ({
        id: `${block.line}-r-${idx}-${row.join("|")}`,
        cells: headerColumns.map((col) => ({
          id: `${block.line}-r-${idx}-c-${col.id}`,
          align: col.align,
          value: row[col.colIdx] ?? "",
        })),
      }));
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
                {headerColumns.map((col) => (
                  <th
                    key={col.id}
                    className={cn(
                      "px-2.5 py-1.5 font-medium text-foreground",
                      col.align === "center"
                        ? "text-center"
                        : col.align === "right"
                          ? "text-right"
                          : "text-left",
                    )}
                  >
                    {renderInlineTokens(col.header)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {bodyRows.map((row) => (
                <tr
                  key={row.id}
                  className="border-b border-border/40 last:border-b-0 odd:bg-background/60 even:bg-muted/15"
                >
                  {row.cells.map((cell) => (
                    <td
                      key={cell.id}
                      className={cn(
                        "px-2.5 py-1.5 text-foreground/90",
                        cell.align === "center"
                          ? "text-center"
                          : cell.align === "right"
                            ? "text-right"
                            : "text-left",
                      )}
                    >
                      {renderInlineTokens(cell.value)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    }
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

      return (
        <div
          data-kapa-task-line={block.line}
          data-kapa-task-priority={block.priority ?? undefined}
          onDoubleClick={(event) => {
            event.stopPropagation();
            onDoubleClickLine(lineNumber);
          }}
          onMouseEnter={() => {
            if (isUnseen) {
              onHoverTask(projectId, block.taskKey);
            }
          }}
          style={
            block.indent > 0 ? { paddingLeft: `${block.indent * INDENT_STEP_PX + 6}px` } : undefined
          }
          className={cn(
            "group/task relative flex items-start gap-2 rounded-lg px-1.5 py-1 transition-colors hover:bg-accent/45",
            isUnseen && "bg-info/6",
          )}
        >
          <IndentGuides indent={block.indent} />
          {block.priority !== null ? (
            <span
              data-kapa-priority-dot={block.priority}
              title={priorityLabel(block.priority)}
              aria-label={priorityLabel(block.priority)}
              className={cn(
                "mt-[5.5px] size-2 shrink-0 rounded-full ring-2 transition-opacity",
                priorityDotClass(block.priority),
                block.status === "completed" && "opacity-45",
              )}
            />
          ) : null}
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
              className="mt-0.5 shrink-0 text-3xs text-muted-foreground/75 tabular-nums opacity-0 transition-opacity duration-150 group-hover/task:opacity-100"
            >
              {hoverDateText}
            </span>
          ) : null}
          {isUnseen ? (
            <KapaUnseenDot
              size="xs"
              className="mt-1.5"
              title={gt`New or modified task: hover to mark seen`}
            />
          ) : null}
        </div>
      );
    }
    case "detail": {
      const detailIndent = Math.max(1, block.indent);
      return (
        <div
          onDoubleClick={(event) => {
            event.stopPropagation();
            onDoubleClickLine(lineNumber);
          }}
          style={{ paddingLeft: `${detailIndent * INDENT_STEP_PX + 14}px` }}
          className="relative px-1.5 py-0.5 text-2xs leading-relaxed text-muted-foreground break-words"
        >
          <IndentGuides indent={detailIndent} />
          {renderInlineTokens(block.text)}
        </div>
      );
    }
    case "bullet":
      return (
        <div
          onDoubleClick={(event) => {
            event.stopPropagation();
            onDoubleClickLine(lineNumber);
          }}
          style={
            block.indent > 0 ? { paddingLeft: `${block.indent * INDENT_STEP_PX + 6}px` } : undefined
          }
          className="relative flex items-start gap-2 px-1.5 py-0.5 text-xs leading-relaxed text-foreground/90"
        >
          <IndentGuides indent={block.indent} />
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
          style={
            block.indent > 0 ? { paddingLeft: `${block.indent * INDENT_STEP_PX + 6}px` } : undefined
          }
          className="relative flex items-start gap-2 px-1.5 py-0.5 text-xs leading-relaxed text-foreground/90"
        >
          <IndentGuides indent={block.indent} />
          <span className="shrink-0 font-mono text-2xs text-muted-foreground tabular-nums">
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
          style={
            block.indent > 0 ? { paddingLeft: `${block.indent * INDENT_STEP_PX + 6}px` } : undefined
          }
          className="relative px-1.5 py-0.5 text-xs leading-relaxed text-foreground/90 break-words"
        >
          <IndentGuides indent={block.indent} />
          {renderInlineTokens(block.text)}
        </div>
      );
    case "heading":
      return null;
  }
}

interface KapaViewerHandlers {
  readonly projectId: string;
  readonly projectCreatedAt: string;
  readonly projectUpdatedAt: string;
  readonly unseenTaskKeys: ReadonlySet<string>;
  readonly onToggleTask: (lineIndex: number) => void;
  readonly onHoverTask: (projectId: string, taskKey: string) => void;
  readonly onDoubleClickLine: (lineNumber: number) => void;
}

function KapaTaskGroupContent({
  task,
  details,
  handlers,
}: {
  readonly task: Extract<KapaMarkdownBlock, { readonly type: "task" }>;
  readonly details: readonly Extract<KapaMarkdownBlock, { readonly type: "detail" }>[];
  readonly handlers: KapaViewerHandlers;
}) {
  return (
    <div data-kapa-task-group={task.line} className="flex flex-col">
      <KapaBlockRenderer
        block={task}
        projectId={handlers.projectId}
        projectCreatedAt={handlers.projectCreatedAt}
        projectUpdatedAt={handlers.projectUpdatedAt}
        unseenTaskKeys={handlers.unseenTaskKeys}
        onToggleTask={handlers.onToggleTask}
        onHoverTask={handlers.onHoverTask}
        onDoubleClickLine={handlers.onDoubleClickLine}
      />
      {details.map((detail) => {
        const detailIndent = Math.max(1, detail.indent);
        const extraIndent = Math.max(0, detail.indent - task.indent - 1);
        return (
          <div
            key={`detail-${detail.line}`}
            data-kapa-task-description={detail.line}
            onDoubleClick={(event) => {
              event.stopPropagation();
              handlers.onDoubleClickLine(detail.line + 1);
            }}
            style={{
              paddingLeft: `${task.indent * INDENT_STEP_PX + 30 + extraIndent * INDENT_STEP_PX}px`,
            }}
            className="relative pr-1.5 py-0.5 text-2xs leading-relaxed text-muted-foreground break-words"
          >
            <IndentGuides indent={detailIndent} />
            {renderInlineTokens(detail.text)}
          </div>
        );
      })}
    </div>
  );
}

function SortableBlockItem({
  block,
  disabled,
  handlers,
}: {
  readonly block: KapaMarkdownBlock;
  readonly disabled: boolean;
  readonly handlers: KapaViewerHandlers;
}) {
  const id = blockSortableId(block.line);
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id,
    disabled,
    transition: SORTABLE_TRANSITION,
  });

  const style = {
    transform: CSS.Translate.toString(transform),
    transition,
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      data-kapa-draggable-line={block.line}
      className={cn(
        "group/drag relative rounded-lg transition-colors",
        isDragging
          ? "z-10 bg-primary/8 opacity-30 ring-1 ring-inset ring-primary/30"
          : "cursor-grab active:cursor-grabbing",
      )}
      {...attributes}
      {...listeners}
    >
      <span
        aria-hidden="true"
        className="pointer-events-none absolute top-1/2 -left-2.5 flex -translate-y-1/2 items-center text-muted-foreground/65 opacity-0 transition-opacity duration-150 group-hover/drag:opacity-100"
      >
        <GripVerticalIcon className="size-3" />
      </span>
      <KapaBlockRenderer
        block={block}
        projectId={handlers.projectId}
        projectCreatedAt={handlers.projectCreatedAt}
        projectUpdatedAt={handlers.projectUpdatedAt}
        unseenTaskKeys={handlers.unseenTaskKeys}
        onToggleTask={handlers.onToggleTask}
        onHoverTask={handlers.onHoverTask}
        onDoubleClickLine={handlers.onDoubleClickLine}
      />
    </div>
  );
}

function SortableTaskGroupItem({
  task,
  details,
  disabled,
  handlers,
}: {
  readonly task: Extract<KapaMarkdownBlock, { readonly type: "task" }>;
  readonly details: readonly Extract<KapaMarkdownBlock, { readonly type: "detail" }>[];
  readonly disabled: boolean;
  readonly handlers: KapaViewerHandlers;
}) {
  const id = blockSortableId(task.line);
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id,
    disabled,
    transition: SORTABLE_TRANSITION,
  });

  const style = {
    transform: CSS.Translate.toString(transform),
    transition,
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      data-kapa-draggable-line={task.line}
      className={cn(
        "group/drag relative rounded-lg transition-colors",
        isDragging
          ? "z-10 bg-primary/8 opacity-30 ring-1 ring-inset ring-primary/30"
          : "cursor-grab active:cursor-grabbing",
      )}
      {...attributes}
      {...listeners}
    >
      <span
        aria-hidden="true"
        className="pointer-events-none absolute top-2.5 -left-2.5 flex items-center text-muted-foreground/65 opacity-0 transition-opacity duration-150 group-hover/drag:opacity-100"
      >
        <GripVerticalIcon className="size-3" />
      </span>
      <KapaTaskGroupContent task={task} details={details} handlers={handlers} />
    </div>
  );
}

function DroppableHeadingRow({
  heading,
  collapsed,
  parentCollapsed,
  isAnyDragging,
  isOverDropTarget,
  onToggle,
}: {
  readonly heading: Extract<KapaMarkdownBlock, { readonly type: "heading" }>;
  readonly collapsed: boolean;
  readonly parentCollapsed: boolean;
  readonly isAnyDragging: boolean;
  readonly isOverDropTarget: boolean;
  readonly onToggle: () => void;
}) {
  const id = headingSortableId(heading.line);
  const { setNodeRef, transform, transition } = useSortable({
    id,
    disabled: parentCollapsed ? true : { draggable: true, droppable: false },
    transition: SORTABLE_TRANSITION,
  });

  const style = {
    transform: CSS.Translate.toString(transform),
    transition,
  };

  return (
    <div ref={setNodeRef} style={style} className="relative">
      <button
        type="button"
        data-kapa-section-heading={heading.level}
        aria-expanded={!collapsed}
        onClick={onToggle}
        onDoubleClick={(event) => {
          // Never enter edit mode when double-clicking a collapsible heading.
          event.stopPropagation();
        }}
        className={cn(
          "group/heading flex w-full cursor-pointer items-center gap-1.5 rounded-md px-1 py-0.5 text-left transition-colors select-none hover:bg-accent/50",
          headingSpacingForLevel(heading.level),
          isAnyDragging && isOverDropTarget && "bg-primary/10 ring-1 ring-primary/35",
        )}
      >
        <ChevronDownIcon
          className={cn(
            "shrink-0 transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]",
            headingChevronClassForLevel(heading.level),
            collapsed && "-rotate-90",
          )}
        />
        <span className={cn("min-w-0 flex-1 truncate", headingClassForLevel(heading.level))}>
          {renderInlineTokens(heading.text)}
        </span>
      </button>
      {isAnyDragging && isOverDropTarget ? (
        <div aria-hidden="true" className="pointer-events-none mx-2 mt-0.5 flex items-center gap-1">
          <span className="size-1.5 rounded-full bg-primary" />
          <span className="h-0.5 flex-1 rounded-full bg-primary/80" />
        </div>
      ) : null}
    </div>
  );
}

function KapaSectionTreeNode({
  node,
  collapsedSections,
  parentCollapsed,
  isAnyDragging,
  overDragId,
  onToggleSection,
  handlers,
}: {
  readonly node: KapaMarkdownSectionNode;
  readonly collapsedSections: Readonly<Record<string, boolean>>;
  readonly parentCollapsed: boolean;
  readonly isAnyDragging: boolean;
  readonly overDragId: string | null;
  readonly onToggleSection: (sectionId: string) => void;
  readonly handlers: KapaViewerHandlers;
}) {
  const heading = node.heading;
  const collapsed = heading ? Boolean(collapsedSections[node.id]) : false;
  const childrenHidden = parentCollapsed || collapsed;
  const headingId = heading ? headingSortableId(heading.line) : null;
  const isOverHeading = !parentCollapsed && headingId !== null && overDragId === headingId;
  const groupedItems = groupTaskItems(node.items);

  const renderGroupedItem = (entry: KapaGroupedItem) => {
    if (entry.kind === "task-group") {
      return (
        <SortableTaskGroupItem
          key={`task-group-${entry.task.line}`}
          task={entry.task}
          details={entry.details}
          disabled={childrenHidden}
          handlers={handlers}
        />
      );
    }
    const block = entry.block;
    if (isDraggableBlock(block)) {
      return (
        <SortableBlockItem
          key={`${block.type}-${block.line}`}
          block={block}
          disabled={childrenHidden}
          handlers={handlers}
        />
      );
    }
    return (
      <KapaBlockRenderer
        key={`${block.type}-${block.line}`}
        block={block}
        projectId={handlers.projectId}
        projectCreatedAt={handlers.projectCreatedAt}
        projectUpdatedAt={handlers.projectUpdatedAt}
        unseenTaskKeys={handlers.unseenTaskKeys}
        onToggleTask={handlers.onToggleTask}
        onHoverTask={handlers.onHoverTask}
        onDoubleClickLine={handlers.onDoubleClickLine}
      />
    );
  };

  if (!heading) {
    return <div className="flex flex-col">{groupedItems.map(renderGroupedItem)}</div>;
  }

  return (
    <div
      data-kapa-section-node={node.id}
      data-kapa-section-depth={node.depth}
      className="group/section flex flex-col"
    >
      <DroppableHeadingRow
        heading={heading}
        collapsed={collapsed}
        parentCollapsed={parentCollapsed}
        isAnyDragging={isAnyDragging}
        isOverDropTarget={isOverHeading}
        onToggle={() => onToggleSection(node.id)}
      />

      <div
        aria-hidden={collapsed}
        className={cn(
          "grid transition-[grid-template-rows,opacity] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]",
          collapsed ? "grid-rows-[0fr] opacity-0" : "grid-rows-[1fr] opacity-100",
        )}
      >
        <div className="min-h-0 overflow-hidden">
          <div
            data-kapa-section-children={heading.level}
            className="ml-[9px] flex flex-col border-l border-border/60 pl-3 transition-colors group-hover/section:border-border/90"
          >
            {groupedItems.map(renderGroupedItem)}
            {node.children.map((child) => (
              <KapaSectionTreeNode
                key={child.id}
                node={child}
                collapsedSections={collapsedSections}
                parentCollapsed={childrenHidden}
                isAnyDragging={isAnyDragging}
                overDragId={overDragId}
                onToggleSection={onToggleSection}
                handlers={handlers}
              />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

export function KapaProjectViewer() {
  const gt = useGT();
  const projects = useKapaStore((state) => state.projects);
  const archivedProjects = useKapaStore((state) => state.archivedProjects);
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
  const renameProject = useKapaStore((state) => state.renameProject);
  const archiveProject = useKapaStore((state) => state.archiveProject);
  const unarchiveProject = useKapaStore((state) => state.unarchiveProject);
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
  const [renamingProjectId, setRenamingProjectId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [renaming, setRenaming] = useState(false);
  const [archivedExpanded, setArchivedExpanded] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<KapaProjectRow | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [liveDragHeight, setLiveDragHeight] = useState<number | null>(null);
  const [activeDragId, setActiveDragId] = useState<string | null>(null);
  const [overDragId, setOverDragId] = useState<string | null>(null);
  const overlayRef = useRef<HTMLElement | null>(null);
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const resizeCleanupRef = useRef<(() => void) | null>(null);

  const dndSensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: { distance: 6 },
    }),
  );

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
    const rawContent = nextContent ?? draft;
    if (!activeProject) {
      setEditing(false);
      return;
    }
    setEditing(false);
    const contentToSave = normalizeTaskBrackets(rawContent);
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

  const handleToggleOverlayOneClick = () => {
    if (editing && tasksOverlayOpen) {
      commitEditStable();
    }
    toggleTasksOverlayOpen();
  };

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

    const finish = (allowToggleClick: boolean) => {
      if (resizeCleanupRef.current === cleanupCancel) {
        resizeCleanupRef.current = null;
      }
      ownerWindow.removeEventListener("pointermove", onPointerMove, true);
      ownerWindow.removeEventListener("pointerup", onPointerUp, true);
      ownerWindow.removeEventListener("pointercancel", cleanupCancel, true);
      ownerWindow.removeEventListener("blur", cleanupCancel);
      handle.removeEventListener("lostpointercapture", cleanupCancel);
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
      } else if (allowToggleClick) {
        handleToggleOverlayOneClick();
      }
      setLiveDragHeight(null);
    };

    const onPointerUp = () => finish(true);
    const cleanupCancel = () => finish(false);

    resizeCleanupRef.current = cleanupCancel;
    ownerWindow.addEventListener("pointermove", onPointerMove, true);
    ownerWindow.addEventListener("pointerup", onPointerUp, true);
    ownerWindow.addEventListener("pointercancel", cleanupCancel, true);
    ownerWindow.addEventListener("blur", cleanupCancel);
    handle.addEventListener("lostpointercapture", cleanupCancel);
  };

  const handleStartRename = (project: KapaProjectRow) => {
    setRenamingProjectId(project.id);
    setRenameDraft(project.name);
  };

  const handleCommitRename = async () => {
    if (!renamingProjectId || renaming) return;
    const trimmed = renameDraft.trim();
    if (!trimmed) {
      setRenamingProjectId(null);
      return;
    }
    setRenaming(true);
    await renameProject(renamingProjectId, trimmed);
    setRenaming(false);
    setRenamingProjectId(null);
  };

  const handleArchiveProject = async (project: KapaProjectRow) => {
    const ok = await archiveProject(project.id);
    if (ok && project.id === activeProject?.id) {
      setEditing(false);
    }
  };

  const handleUnarchiveProject = async (project: KapaProjectRow) => {
    const ok = await unarchiveProject(project.id);
    if (ok) {
      setEditing(false);
      setSwitcherOpen(false);
    }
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
  const sectionTree = buildMarkdownSectionTree(blocks);
  const sortables = collectVisibleSortables(sectionTree, collapsedSections);
  const taskBlocks = blocks.filter((block) => block.type === "task");
  const completedCount = taskBlocks.filter((block) => block.status === "completed").length;

  const activeDragEntry = activeDragId ? sortables.entries.get(activeDragId) : undefined;

  const handleDragStart = (event: DragStartEvent) => {
    setActiveDragId(String(event.active.id));
    setOverDragId(null);
  };

  const handleDragOver = (event: DragOverEvent) => {
    setOverDragId(event.over ? String(event.over.id) : null);
  };

  const handleDragCancel = () => {
    setActiveDragId(null);
    setOverDragId(null);
  };

  const handleDragEnd = (event: DragEndEvent) => {
    const activeId = String(event.active.id);
    const overId = event.over ? String(event.over.id) : null;
    setActiveDragId(null);
    setOverDragId(null);

    if (!activeProject || !overId || activeId === overId) return;
    const activeItem = sortables.entries.get(activeId);
    const overItem = sortables.entries.get(overId);
    if (!activeItem || activeItem.kind === "heading" || !overItem) return;

    const sourceRange =
      activeItem.kind === "task-group"
        ? { startLine: activeItem.startLine, endLine: activeItem.endLine }
        : { startLine: activeItem.block.line, endLine: activeItem.block.endLine };

    let target: { readonly line: number; readonly position: "before" | "after" };
    if (overItem.kind === "heading") {
      target = { line: overItem.line, position: "after" };
      if (collapsedSections[overItem.sectionId]) {
        setCollapsedSections((current) => ({
          ...current,
          [overItem.sectionId]: false,
        }));
      }
    } else {
      const activeIndex = sortables.ids.indexOf(activeId);
      const overIndex = sortables.ids.indexOf(overId);
      if (activeIndex < 0 || overIndex < 0) return;
      const overStartLine =
        overItem.kind === "task-group" ? overItem.startLine : overItem.block.line;
      const overEndLine =
        overItem.kind === "task-group" ? overItem.endLine : overItem.block.endLine;
      target =
        activeIndex < overIndex
          ? { line: overEndLine, position: "after" }
          : { line: overStartLine, position: "before" };
    }

    const nextContent = moveMarkdownBlock(activeProject.content, sourceRange, target);
    if (nextContent !== activeProject.content) {
      void saveProjectContent(activeProject.id, nextContent);
    }
  };

  const viewerHandlers: KapaViewerHandlers = {
    projectId: activeProject?.id ?? "",
    projectCreatedAt: activeProject?.created_at ?? "",
    projectUpdatedAt: activeProject?.updated_at ?? "",
    unseenTaskKeys,
    onToggleTask: (lineIndex) => {
      if (!activeProject) return;
      void toggleTaskStatus(activeProject.id, lineIndex);
    },
    onHoverTask: markTaskSeen,
    onDoubleClickLine: (lineNum) => enterEditMode(lineNum),
  };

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
        aria-label={gt`Project tasks`}
        data-kapa-tasks-overlay="true"
        className="pointer-events-auto flex flex-col overflow-hidden rounded-2xl border border-border/70 bg-card/92 shadow-lg backdrop-blur-md"
      >
        {/* Floating pill bar — 1-click expand/collapse + project switcher with rename/archive */}
        <div
          className="flex h-8 shrink-0 cursor-pointer items-center justify-between gap-2 px-3 select-none"
          onClick={handleToggleOverlayOneClick}
        >
          <Popover
            open={switcherOpen}
            onOpenChange={(nextOpen) => {
              setSwitcherOpen(nextOpen);
              if (!nextOpen) setRenamingProjectId(null);
            }}
          >
            <PopoverTrigger
              render={
                <button
                  type="button"
                  data-kapa-project-switcher="true"
                  onClick={(event) => event.stopPropagation()}
                  className="flex min-w-0 cursor-pointer items-center gap-1.5 rounded-md py-0.5 text-left text-xs font-medium text-foreground transition-colors hover:text-foreground/80"
                />
              }
            >
              <span className="truncate">{activeProject?.name ?? gt`No projects`}</span>
              {currentProjectUnseen || anyOtherProjectUnseen ? (
                <KapaUnseenDot
                  size="xs"
                  title={
                    anyOtherProjectUnseen
                      ? gt`Another project has unseen updates`
                      : gt`Unseen task updates`
                  }
                />
              ) : null}
            </PopoverTrigger>
            <PopoverPopup
              align="start"
              side="bottom"
              sideOffset={8}
              padding="compact"
              className="w-68"
              onClick={(event) => event.stopPropagation()}
            >
              <div className="flex max-h-52 flex-col gap-0.5 overflow-y-auto">
                {projects.map((project) => {
                  const selected = project.id === activeProject?.id;
                  const unseen = selectHasProjectUnseenUpdates(project, seenSnapshots);
                  const isRenaming = renamingProjectId === project.id;
                  return (
                    <div
                      key={project.id}
                      className={cn(
                        "group/proj flex min-h-7 w-full items-center gap-1 rounded-md px-2 text-xs transition-colors",
                        selected
                          ? "bg-accent font-medium text-foreground"
                          : "text-foreground/85 hover:bg-accent/60",
                      )}
                    >
                      {isRenaming ? (
                        <div className="flex min-w-0 flex-1 items-center gap-1 py-0.5">
                          <Input
                            size="sm"
                            autoFocus
                            value={renameDraft}
                            aria-label={gt`Rename ${{ name: project.name }}`}
                            data-kapa-rename-input={project.id}
                            onChange={(event) => setRenameDraft(event.target.value)}
                            onKeyDown={(event) => {
                              if (event.key === "Enter") {
                                event.preventDefault();
                                void handleCommitRename();
                              } else if (event.key === "Escape") {
                                event.preventDefault();
                                setRenamingProjectId(null);
                              }
                            }}
                          />
                          <button
                            type="button"
                            aria-label={gt`Save project name`}
                            disabled={!renameDraft.trim() || renaming}
                            onClick={() => void handleCommitRename()}
                            className="flex size-5 shrink-0 cursor-pointer items-center justify-center rounded text-primary hover:bg-primary/15"
                          >
                            <CheckIcon className="size-3" />
                          </button>
                          <button
                            type="button"
                            aria-label={gt`Cancel rename`}
                            onClick={() => setRenamingProjectId(null)}
                            className="flex size-5 shrink-0 cursor-pointer items-center justify-center rounded text-muted-foreground hover:text-foreground"
                          >
                            <XIcon className="size-3" />
                          </button>
                        </div>
                      ) : (
                        <>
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
                              {unseen ? (
                                <KapaUnseenDot size="xs" title={gt`Unseen task updates`} />
                              ) : null}
                              {selected ? <CheckIcon className="size-3 text-primary" /> : null}
                            </span>
                          </button>
                          <button
                            type="button"
                            aria-label={gt`Rename ${{ name: project.name }}`}
                            data-kapa-rename-project={project.id}
                            onClick={(event) => {
                              event.stopPropagation();
                              handleStartRename(project);
                            }}
                            className="flex size-5 shrink-0 cursor-pointer items-center justify-center rounded text-muted-foreground opacity-0 transition-opacity group-hover/proj:opacity-100 hover:text-foreground"
                          >
                            <PencilIcon className="size-3" />
                          </button>
                          <button
                            type="button"
                            aria-label={gt`Archive ${{ name: project.name }}`}
                            data-kapa-archive-project={project.id}
                            onClick={(event) => {
                              event.stopPropagation();
                              void handleArchiveProject(project);
                            }}
                            className="flex size-5 shrink-0 cursor-pointer items-center justify-center rounded text-muted-foreground opacity-0 transition-opacity group-hover/proj:opacity-100 hover:text-foreground"
                          >
                            <ArchiveIcon className="size-3" />
                          </button>
                          {canDelete ? (
                            <button
                              type="button"
                              aria-label={gt`Delete ${{ name: project.name }}`}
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
                        </>
                      )}
                    </div>
                  );
                })}
              </div>

              {archivedProjects.length > 0 ? (
                <div className="mt-1.5 border-t border-border/60 pt-1.5">
                  <button
                    type="button"
                    data-kapa-archived-toggle="true"
                    onClick={() => setArchivedExpanded((value) => !value)}
                    className="flex h-6 w-full cursor-pointer items-center gap-1.5 rounded-md px-2 text-left text-2xs text-muted-foreground transition-colors hover:bg-accent/50 hover:text-foreground"
                  >
                    <ChevronDownIcon
                      className={cn(
                        "size-3 shrink-0 transition-transform duration-150",
                        !archivedExpanded && "-rotate-90",
                      )}
                    />
                    <span>{gt`Archived (${{ count: archivedProjects.length }})`}</span>
                  </button>
                  {archivedExpanded ? (
                    <div className="mt-0.5 flex max-h-32 flex-col gap-0.5 overflow-y-auto">
                      {archivedProjects.map((project) => (
                        <div
                          key={project.id}
                          className="group/archived flex h-7 w-full items-center gap-1 rounded-md px-2 text-xs text-muted-foreground hover:bg-accent/50"
                        >
                          <span className="min-w-0 flex-1 truncate">{project.name}</span>
                          <button
                            type="button"
                            aria-label={gt`Restore ${{ name: project.name }}`}
                            data-kapa-unarchive-project={project.id}
                            onClick={(event) => {
                              event.stopPropagation();
                              void handleUnarchiveProject(project);
                            }}
                            className="flex size-5 shrink-0 cursor-pointer items-center justify-center rounded text-muted-foreground hover:text-foreground"
                          >
                            <ArchiveRestoreIcon className="size-3" />
                          </button>
                          <button
                            type="button"
                            aria-label={gt`Delete ${{ name: project.name }}`}
                            onClick={(event) => {
                              event.stopPropagation();
                              setSwitcherOpen(false);
                              setDeleteTarget(project);
                            }}
                            className="flex size-5 shrink-0 cursor-pointer items-center justify-center rounded text-muted-foreground hover:text-destructive"
                          >
                            <Trash2Icon className="size-3" />
                          </button>
                        </div>
                      ))}
                    </div>
                  ) : null}
                </div>
              ) : null}

              <div className="mt-1.5 flex items-center gap-1 border-t border-border/60 pt-1.5">
                <Input
                  size="sm"
                  placeholder={gt`New project…`}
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
                  aria-label={gt`Create project`}
                  disabled={!newProjectName.trim() || creating}
                  onClick={() => void handleCreateProject()}
                >
                  <PlusIcon className="size-3.5" />
                </Button>
              </div>
            </PopoverPopup>
          </Popover>

          <div className="flex shrink-0 items-center gap-1.5">
            {taskBlocks.length > 0 ? (
              <span className="shrink-0 text-2xs text-muted-foreground tabular-nums select-none">
                {completedCount}/{taskBlocks.length}
              </span>
            ) : null}
            <button
              type="button"
              aria-label={bodyVisible ? gt`Collapse project tasks` : gt`Expand project tasks`}
              aria-expanded={bodyVisible}
              data-kapa-toggle-overlay="true"
              onClick={(event) => {
                event.stopPropagation();
                handleToggleOverlayOneClick();
              }}
              className="flex size-5 shrink-0 cursor-pointer items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent/60 hover:text-foreground"
            >
              <ChevronDownIcon
                className={cn(
                  "size-3.5 transition-transform duration-150",
                  !bodyVisible && "-rotate-90",
                )}
              />
            </button>
          </div>
        </div>

        {/* Presence banner */}
        {bodyVisible && editingPeers.length > 0 ? (
          <div className="flex shrink-0 items-center gap-1.5 border-t border-border/40 bg-info/8 px-3 py-1 text-2xs text-info">
            <span className="size-1.5 rounded-full bg-info" aria-hidden="true" />
            <span>{gt`${{ peers: editingPeers.join(", ") }} is editing…`}</span>
          </div>
        ) : null}

        {/* Conflict banner */}
        {bodyVisible && conflict && conflict.projectId === activeProject?.id ? (
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-warning/30 bg-warning/10 px-3 py-1.5 text-2xs text-warning">
            <span className="flex items-center gap-1.5">
              <AlertTriangleIcon className="size-3.5 shrink-0" />
              <span>
                <T>Updated remotely while editing.</T>
              </span>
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
                <T>Use latest</T>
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
                <T>Overwrite</T>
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
                <div className="text-xs text-muted-foreground">
                  <T>No shared projects yet.</T>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  onClick={() => setSwitcherOpen(true)}
                >
                  <PlusIcon className="size-3.5" />
                  <T>Create project</T>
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
                  className={cn(
                    "flex min-h-full flex-col gap-0.5 py-2 pr-2.5 pl-4",
                    activeDragId ? "select-none" : "select-text",
                  )}
                >
                  {sectionTree.length === 0 ? (
                    <div className="py-6 text-center text-xs text-muted-foreground">
                      <T>Double-click to write markdown…</T>
                    </div>
                  ) : (
                    <DndContext
                      sensors={dndSensors}
                      collisionDetection={closestCenter}
                      modifiers={DND_MODIFIERS}
                      measuring={DND_MEASURING_CONFIG}
                      onDragStart={handleDragStart}
                      onDragOver={handleDragOver}
                      onDragEnd={handleDragEnd}
                      onDragCancel={handleDragCancel}
                    >
                      <SortableContext items={sortables.ids} strategy={verticalListSortingStrategy}>
                        {sectionTree.map((node) => (
                          <KapaSectionTreeNode
                            key={node.id}
                            node={node}
                            collapsedSections={collapsedSections}
                            parentCollapsed={false}
                            isAnyDragging={activeDragId !== null}
                            overDragId={overDragId}
                            onToggleSection={toggleSection}
                            handlers={viewerHandlers}
                          />
                        ))}
                      </SortableContext>
                      {typeof document !== "undefined"
                        ? createPortal(
                            <DragOverlay dropAnimation={DROP_ANIMATION} zIndex={60}>
                              {activeDragEntry && activeDragEntry.kind !== "heading" ? (
                                <div className="scale-[1.015] cursor-grabbing rounded-lg border border-primary/35 bg-card/95 px-1.5 py-0.5 shadow-[0_12px_28px_-6px_rgba(0,0,0,0.3)] backdrop-blur-md">
                                  {activeDragEntry.kind === "task-group" ? (
                                    <KapaTaskGroupContent
                                      task={activeDragEntry.task}
                                      details={activeDragEntry.details}
                                      handlers={{
                                        ...viewerHandlers,
                                        onToggleTask: () => {},
                                        onHoverTask: () => {},
                                        onDoubleClickLine: () => {},
                                      }}
                                    />
                                  ) : (
                                    <KapaBlockRenderer
                                      block={activeDragEntry.block}
                                      projectId={viewerHandlers.projectId}
                                      projectCreatedAt={viewerHandlers.projectCreatedAt}
                                      projectUpdatedAt={viewerHandlers.projectUpdatedAt}
                                      unseenTaskKeys={viewerHandlers.unseenTaskKeys}
                                      onToggleTask={() => {}}
                                      onHoverTask={() => {}}
                                      onDoubleClickLine={() => {}}
                                    />
                                  )}
                                </div>
                              ) : null}
                            </DragOverlay>,
                            document.body,
                          )
                        : null}
                    </DndContext>
                  )}
                </div>
              </ScrollArea>
            )}
          </div>
        ) : null}

        {/* Click to expand/collapse or drag to resize */}
        <div
          role="separator"
          aria-orientation="horizontal"
          aria-label={gt`Resize or collapse project overlay`}
          data-kapa-overlay-resize-handle="true"
          onPointerDown={handleResizePointerDown}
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
            <AlertDialogTitle>
              <T>Delete project</T>
            </AlertDialogTitle>
            <AlertDialogDescription>
              {gt`Delete "${{ name: deleteTarget?.name ?? "" }}" for everyone? This cannot be undone.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button type="button" variant="outline" size="sm" />}>
              <T>Cancel</T>
            </AlertDialogClose>
            <Button
              type="button"
              variant="destructive"
              size="sm"
              disabled={deleting}
              onClick={() => void handleDeleteProject()}
            >
              {deleting ? gt`Deleting…` : gt`Delete`}
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </div>
  );
}
