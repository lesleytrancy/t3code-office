import { msg } from "gt-react";

import { m } from "~/i18n/messages";

/**
 * kapaMarkdown.ts — Priority-based & explicit-bracket task markdown parser,
 * 3-state task mutator (`[ ]`, `[/]`, `[x]`), nested collapsible section tree,
 * task-detail grouping, block reorder helper, and rich block parser (headings,
 * tables, images, code blocks, Mermaid diagrams).
 *
 * Task syntax:
 *   - Priority task: starts with 1-5 followed by a space (1 = highest/red, 5 = lowest/purple).
 *     Examples: `1 Ship release`, `1 [] Ship release`, `2 [/] Wire drag`, `5 [x] Polish`
 *     Exiting edit mode automatically inserts `[]` on bare priority tasks (`1 Foo` -> `1 [] Foo`).
 *   - Legacy explicit bracketed tasks without a priority number (`[]`, `[ ]`, `[/]`, `[x]`)
 *     continue to parse with `priority: null`.
 *   - Indented lines without a task prefix under a task render as quieter detail lines.
 *   - Plain `- ` / `* ` / `+ ` lines stay ordinary bullets; `1. ` lines stay numbered lists.
 */

export type KapaTaskStatus = "new" | "working_on" | "completed";
export type KapaTaskPriority = 1 | 2 | 3 | 4 | 5;

export type KapaTableAlign = "left" | "center" | "right" | null;

export type KapaMarkdownBlock =
  | { readonly type: "blank"; readonly line: number; readonly endLine: number }
  | {
      readonly type: "heading";
      readonly line: number;
      readonly endLine: number;
      readonly level: number;
      readonly text: string;
      readonly key: string;
    }
  | { readonly type: "hr"; readonly line: number; readonly endLine: number }
  | {
      readonly type: "code";
      readonly line: number;
      readonly endLine: number;
      readonly language: string;
      readonly code: string;
      readonly isMermaid: boolean;
    }
  | {
      readonly type: "table";
      readonly line: number;
      readonly endLine: number;
      readonly headers: readonly string[];
      readonly alignments: readonly KapaTableAlign[];
      readonly rows: readonly (readonly string[])[];
    }
  | {
      readonly type: "image";
      readonly line: number;
      readonly endLine: number;
      readonly alt: string;
      readonly src: string;
    }
  | {
      readonly type: "task";
      readonly line: number;
      readonly endLine: number;
      readonly indent: number;
      readonly priority: KapaTaskPriority | null;
      readonly hasBrackets: boolean;
      readonly status: KapaTaskStatus;
      readonly text: string;
      readonly rawLine: string;
      readonly taskKey: string;
      readonly createdAt: string | null;
      readonly completedAt: string | null;
    }
  | {
      readonly type: "bullet";
      readonly line: number;
      readonly endLine: number;
      readonly indent: number;
      readonly text: string;
    }
  | {
      readonly type: "numbered";
      readonly line: number;
      readonly endLine: number;
      readonly indent: number;
      readonly number: string;
      readonly text: string;
    }
  | {
      readonly type: "detail";
      readonly line: number;
      readonly endLine: number;
      readonly indent: number;
      readonly text: string;
    }
  | {
      readonly type: "text";
      readonly line: number;
      readonly endLine: number;
      readonly indent: number;
      readonly text: string;
    };

export interface KapaMarkdownSection {
  readonly heading: Extract<KapaMarkdownBlock, { readonly type: "heading" }> | null;
  readonly items: readonly KapaMarkdownBlock[];
  readonly children: readonly KapaMarkdownSection[];
}

export interface KapaMarkdownSectionNode {
  readonly id: string;
  readonly heading: Extract<KapaMarkdownBlock, { readonly type: "heading" }> | null;
  readonly items: readonly KapaMarkdownBlock[];
  readonly children: readonly KapaMarkdownSectionNode[];
  readonly depth: number;
}

export type KapaGroupedItem =
  | {
      readonly kind: "task-group";
      readonly task: Extract<KapaMarkdownBlock, { readonly type: "task" }>;
      readonly details: readonly Extract<KapaMarkdownBlock, { readonly type: "detail" }>[];
    }
  | {
      readonly kind: "block";
      readonly block: KapaMarkdownBlock;
    };

export type KapaInlineToken =
  | { readonly type: "text"; readonly value: string }
  | { readonly type: "bold"; readonly value: string }
  | { readonly type: "italic"; readonly value: string }
  | { readonly type: "code"; readonly value: string }
  | { readonly type: "image"; readonly alt: string; readonly src: string }
  | { readonly type: "link"; readonly label: string; readonly href: string };

const RE_HEADING = /^(#{1,6})\s+(.+)$/;
const RE_PRIORITY_BRACKETED_TASK =
  /^([ \t]*)([1-5])[ \t]+(?:([-+*])[ \t]+)?\[([xX/~ ]?)\](?:[ \t]+(.*))?$/;
const RE_PRIORITY_BARE_TASK = /^([ \t]*)([1-5])[ \t]+(\S.*)$/;
const RE_EXPLICIT_TASK = /^([ \t]*)(?:([-+*])\s+)?\[([xX/~ ]?)\](?:\s+(.*))?$/;
const RE_BULLET = /^([ \t]*)([-+*])\s+(.*)$/;
const RE_NUMBERED = /^([ \t]*)(\d+)\.\s+(.*)$/;
const RE_HR = /^[ \t]*(?:-{3,}|\*{3,}|_{3,})[ \t]*$/;
const RE_FENCE = /^([ \t]*)```(.*)$/;
const RE_STANDALONE_IMAGE = /^[ \t]*!\[([^\]]*)\]\(([^)\s]+)\)[ \t]*$/;
const RE_TABLE_SEPARATOR = /^[ \t]*\|?(?:[ \t]*:?-{3,}:?[ \t]*\|)+[ \t]*:?-{3,}:?[ \t]*\|?[ \t]*$/;
const RE_TASK_META_SUFFIX = /\s*<!--\s*([^>]*?)\s*-->\s*$/;

export interface KapaTaskDates {
  readonly createdAt: string | null;
  readonly completedAt: string | null;
}

function toIsoDateString(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  if (typeof value === "string") {
    const trimmed = value.trim();
    const ymd = trimmed.match(/^(\d{4}-\d{2}-\d{2})/);
    if (ymd?.[1]) return ymd[1];
    const parsed = new Date(trimmed);
    if (Number.isNaN(parsed.getTime())) return null;
    return formatLocalYmd(parsed);
  }
  if (Number.isNaN(value.getTime())) return null;
  return formatLocalYmd(value);
}

function formatLocalYmd(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function formatConciseTaskDate(
  value: string | null | undefined,
  referenceDate: Date = new Date(),
): string | null {
  const ymd = toIsoDateString(value);
  if (!ymd) return null;
  const parts = ymd.split("-").map(Number);
  const year = parts[0];
  const month = parts[1];
  const day = parts[2];
  if (!year || !month || !day) return null;
  const date = new Date(year, month - 1, day);
  if (Number.isNaN(date.getTime())) return null;
  const sameYear = year === referenceDate.getFullYear();
  return date.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    ...(sameYear ? {} : { year: "2-digit" }),
  });
}

function splitTaskTextAndMeta(rawText: string): {
  readonly text: string;
  readonly createdAt: string | null;
  readonly completedAt: string | null;
} {
  const match = rawText.match(RE_TASK_META_SUFFIX);
  if (!match) {
    return { text: rawText, createdAt: null, completedAt: null };
  }
  const inner = match[1] ?? "";
  const createdMatch = inner.match(/(?:@|created:|c:)(\d{4}-\d{2}-\d{2})/);
  const completedMatch = inner.match(/(?:✓|done:|completed:|d:)(\d{4}-\d{2}-\d{2})/);
  if (!createdMatch && !completedMatch) {
    return { text: rawText, createdAt: null, completedAt: null };
  }
  return {
    text: rawText.slice(0, match.index).trimEnd(),
    createdAt: createdMatch?.[1] ?? null,
    completedAt: completedMatch?.[1] ?? null,
  };
}

function formatTaskMetaSuffix(dates: KapaTaskDates): string {
  const tokens: string[] = [];
  if (dates.createdAt) tokens.push(`@${dates.createdAt}`);
  if (dates.completedAt) tokens.push(`✓${dates.completedAt}`);
  return tokens.length > 0 ? ` <!-- ${tokens.join(" ")} -->` : "";
}

function checkboxCharToStatus(ch: string): KapaTaskStatus {
  if (ch === "x" || ch === "X") return "completed";
  if (ch === "/" || ch === "~") return "working_on";
  return "new";
}

function statusToCheckboxChar(status: KapaTaskStatus): string {
  if (status === "completed") return "x";
  if (status === "working_on") return "/";
  return " ";
}

function nextTaskStatus(status: KapaTaskStatus): KapaTaskStatus {
  if (status === "new") return "working_on";
  if (status === "working_on") return "completed";
  return "new";
}

export function statusLabel(status: KapaTaskStatus): string {
  if (status === "working_on") return m(msg`Working on`);
  if (status === "completed") return m(msg`Completed`);
  return m(msg`New`);
}

function indentLevel(indent: string | undefined): number {
  let spaces = 0;
  for (const ch of indent ?? "") spaces += ch === "\t" ? 2 : 1;
  return Math.min(6, Math.floor(spaces / 2));
}

function splitTableRow(line: string): string[] {
  let trimmed = line.trim();
  if (trimmed.startsWith("|")) trimmed = trimmed.slice(1);
  if (trimmed.endsWith("|")) trimmed = trimmed.slice(0, -1);
  return trimmed.split("|").map((cell) => cell.trim());
}

function isTableRowCandidate(line: string): boolean {
  const trimmed = line.trim();
  return trimmed.includes("|") && !RE_FENCE.test(line) && !RE_HEADING.test(line);
}

function parseTableAlignments(separatorLine: string): KapaTableAlign[] {
  return splitTableRow(separatorLine).map((cell) => {
    const trimmed = cell.trim();
    const startsColon = trimmed.startsWith(":");
    const endsColon = trimmed.endsWith(":");
    if (startsColon && endsColon) return "center";
    if (endsColon) return "right";
    if (startsColon) return "left";
    return null;
  });
}

function isSafeMediaOrLinkUrl(url: string): boolean {
  const trimmed = url.trim();
  if (!trimmed) return false;
  if (/^https?:\/\//i.test(trimmed)) return true;
  if (/^data:image\/(?:png|jpeg|jpg|gif|webp|avif);base64,/i.test(trimmed)) return true;
  return false;
}

function normalizeTaskTextKey(text: string): string {
  return text.trim().replace(/\s+/g, " ").toLowerCase();
}

function parsePriorityNumber(raw: string | undefined): KapaTaskPriority | null {
  switch (raw) {
    case "1":
      return 1;
    case "2":
      return 2;
    case "3":
      return 3;
    case "4":
      return 4;
    case "5":
      return 5;
    default:
      return null;
  }
}

interface ParsedTaskLine {
  readonly indentRaw: string;
  readonly priority: KapaTaskPriority | null;
  readonly bullet: string | undefined;
  readonly hasBrackets: boolean;
  readonly checkboxChar: string;
  readonly rest: string;
}

function parseTaskLine(line: string): ParsedTaskLine | null {
  const priorityBracketed = line.match(RE_PRIORITY_BRACKETED_TASK);
  if (priorityBracketed) {
    return {
      indentRaw: priorityBracketed[1] ?? "",
      priority: parsePriorityNumber(priorityBracketed[2]),
      bullet: priorityBracketed[3],
      hasBrackets: true,
      checkboxChar: priorityBracketed[4] ?? "",
      rest: priorityBracketed[5] ?? "",
    };
  }

  const priorityBare = line.match(RE_PRIORITY_BARE_TASK);
  if (priorityBare) {
    return {
      indentRaw: priorityBare[1] ?? "",
      priority: parsePriorityNumber(priorityBare[2]),
      bullet: undefined,
      hasBrackets: false,
      checkboxChar: "",
      rest: priorityBare[3] ?? "",
    };
  }

  const explicit = line.match(RE_EXPLICIT_TASK);
  if (explicit) {
    return {
      indentRaw: explicit[1] ?? "",
      priority: null,
      bullet: explicit[2],
      hasBrackets: true,
      checkboxChar: explicit[3] ?? "",
      rest: explicit[4] ?? "",
    };
  }

  return null;
}

function formatTaskLine(input: {
  readonly indentRaw: string;
  readonly priority: KapaTaskPriority | null;
  readonly bullet: string | undefined;
  readonly checkboxChar: string;
  readonly rest: string;
}): string {
  const parts: string[] = [];
  if (input.priority !== null) parts.push(String(input.priority));
  if (input.bullet) parts.push(input.bullet);
  parts.push(`[${input.checkboxChar}]`);
  if (input.rest) parts.push(input.rest);
  return `${input.indentRaw}${parts.join(" ")}`;
}

export function setLineTaskStatus(
  markdown: string,
  lineIndex: number,
  targetStatus: KapaTaskStatus | null = null,
  options?: {
    readonly now?: Date | string;
    readonly fallbackCreatedAt?: string | null;
  },
): string {
  const lines = String(markdown ?? "").split("\n");
  if (lineIndex < 0 || lineIndex >= lines.length) return markdown;
  const line = lines[lineIndex] ?? "";
  const today = options?.now !== undefined ? toIsoDateString(options.now) : null;
  const fallbackCreated = toIsoDateString(options?.fallbackCreatedAt) ?? today;

  const formatRestWithDates = (rawRest: string, nextStatus: KapaTaskStatus): string => {
    const parsed = splitTaskTextAndMeta(rawRest);
    if (!today) return rawRest;
    const createdAt = parsed.createdAt ?? fallbackCreated;
    const completedAt = nextStatus === "completed" ? (parsed.completedAt ?? today) : null;
    return `${parsed.text}${formatTaskMetaSuffix({ createdAt, completedAt })}`;
  };

  const parsedTask = parseTaskLine(line);
  if (parsedTask) {
    const currentStatus = checkboxCharToStatus(parsedTask.checkboxChar);
    const nextStatus = targetStatus ?? nextTaskStatus(currentStatus);
    const nextRest = formatRestWithDates(parsedTask.rest, nextStatus);
    lines[lineIndex] = formatTaskLine({
      indentRaw: parsedTask.indentRaw,
      priority: parsedTask.priority,
      bullet: parsedTask.bullet,
      checkboxChar: statusToCheckboxChar(nextStatus),
      rest: nextRest,
    });
    return lines.join("\n");
  }

  return markdown;
}

export function normalizeTaskBrackets(markdown: string): string {
  const lines = String(markdown ?? "").split("\n");
  let changed = false;

  for (const block of parseProjectMarkdown(markdown)) {
    if (block.type !== "task" || block.hasBrackets) continue;
    const line = lines[block.line] ?? "";
    const parsedTask = parseTaskLine(line);
    if (!parsedTask || parsedTask.hasBrackets) continue;
    lines[block.line] = formatTaskLine({
      indentRaw: parsedTask.indentRaw,
      priority: parsedTask.priority,
      bullet: parsedTask.bullet,
      checkboxChar: "",
      rest: parsedTask.rest,
    });
    changed = true;
  }

  return changed ? lines.join("\n") : markdown;
}

export function stampNewTaskDates(
  previousMarkdown: string,
  nextMarkdown: string,
  now: Date | string = new Date(),
): string {
  const today = toIsoDateString(now);
  if (!today) return nextMarkdown;

  const previousTasks = new Map<string, { status: KapaTaskStatus; createdAt: string | null }>();
  for (const block of parseProjectMarkdown(previousMarkdown)) {
    if (block.type === "task") {
      previousTasks.set(block.taskKey, { status: block.status, createdAt: block.createdAt });
    }
  }

  const lines = String(nextMarkdown ?? "").split("\n");
  let changed = false;

  for (const block of parseProjectMarkdown(nextMarkdown)) {
    if (block.type !== "task") continue;
    const prev = previousTasks.get(block.taskKey);
    const isNewTask = !prev;
    const newlyCompleted = block.status === "completed" && (!prev || prev.status !== "completed");

    let createdAt = block.createdAt;
    let completedAt = block.completedAt;
    if (!createdAt && isNewTask) {
      createdAt = today;
    }
    if (block.status === "completed" && !completedAt && newlyCompleted) {
      completedAt = today;
    } else if (block.status !== "completed" && completedAt) {
      completedAt = null;
    }

    if (createdAt === block.createdAt && completedAt === block.completedAt) continue;

    const line = lines[block.line] ?? "";
    const parsedTask = parseTaskLine(line);
    if (parsedTask) {
      const parsed = splitTaskTextAndMeta(parsedTask.rest);
      const nextRest = `${parsed.text}${formatTaskMetaSuffix({ createdAt, completedAt })}`;
      if (parsedTask.hasBrackets) {
        lines[block.line] = formatTaskLine({
          indentRaw: parsedTask.indentRaw,
          priority: parsedTask.priority,
          bullet: parsedTask.bullet,
          checkboxChar: parsedTask.checkboxChar,
          rest: nextRest,
        });
      } else {
        const prefix = parsedTask.priority !== null ? `${parsedTask.priority} ` : "";
        lines[block.line] = `${parsedTask.indentRaw}${prefix}${nextRest}`;
      }
      changed = true;
    } else {
      const parsed = splitTaskTextAndMeta(line);
      lines[block.line] = `${parsed.text}${formatTaskMetaSuffix({ createdAt, completedAt })}`;
      changed = true;
    }
  }

  return changed ? lines.join("\n") : nextMarkdown;
}

export function parseProjectMarkdown(markdown: string): KapaMarkdownBlock[] {
  const lines = String(markdown ?? "").split("\n");
  const blocks: KapaMarkdownBlock[] = [];
  const taskOccurrenceCounts = new Map<string, number>();
  let i = 0;
  let lastWasTask = false;
  let lastTaskIndent = 0;

  const makeTaskKey = (text: string): string => {
    const base = normalizeTaskTextKey(text);
    const count = (taskOccurrenceCounts.get(base) ?? 0) + 1;
    taskOccurrenceCounts.set(base, count);
    return `${base}#${count}`;
  };

  while (i < lines.length) {
    const line = lines[i] ?? "";

    const fenceOpen = line.match(RE_FENCE);
    if (fenceOpen) {
      const startLine = i;
      const language = (fenceOpen[2] ?? "").trim();
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !RE_FENCE.test(lines[i] ?? "")) {
        codeLines.push(lines[i] ?? "");
        i += 1;
      }
      const endLine = i < lines.length ? i : Math.max(startLine, lines.length - 1);
      if (i < lines.length) i += 1;
      blocks.push({
        type: "code",
        line: startLine,
        endLine,
        language,
        code: codeLines.join("\n"),
        isMermaid: language.toLowerCase() === "mermaid",
      });
      lastWasTask = false;
      continue;
    }

    if (!line.trim()) {
      blocks.push({ type: "blank", line: i, endLine: i });
      lastWasTask = false;
      i += 1;
      continue;
    }

    const heading = line.match(RE_HEADING);
    if (heading) {
      const level = (heading[1] ?? "#").length;
      const text = heading[2] ?? "";
      blocks.push({
        type: "heading",
        line: i,
        endLine: i,
        level,
        text,
        key: `${i}:${level}:${text.trim().toLowerCase()}`,
      });
      lastWasTask = false;
      i += 1;
      continue;
    }

    if (RE_HR.test(line)) {
      blocks.push({ type: "hr", line: i, endLine: i });
      lastWasTask = false;
      i += 1;
      continue;
    }

    // Markdown table: header row + separator row + 0..N body rows
    if (
      isTableRowCandidate(line) &&
      i + 1 < lines.length &&
      RE_TABLE_SEPARATOR.test(lines[i + 1] ?? "")
    ) {
      const startLine = i;
      const headers = splitTableRow(line);
      const alignments = parseTableAlignments(lines[i + 1] ?? "");
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length && isTableRowCandidate(lines[i] ?? "") && (lines[i] ?? "").trim()) {
        rows.push(splitTableRow(lines[i] ?? ""));
        i += 1;
      }
      blocks.push({
        type: "table",
        line: startLine,
        endLine: i - 1,
        headers,
        alignments,
        rows,
      });
      lastWasTask = false;
      continue;
    }

    const standaloneImage = line.match(RE_STANDALONE_IMAGE);
    if (standaloneImage && isSafeMediaOrLinkUrl(standaloneImage[2] ?? "")) {
      blocks.push({
        type: "image",
        line: i,
        endLine: i,
        alt: standaloneImage[1] ?? "",
        src: standaloneImage[2] ?? "",
      });
      lastWasTask = false;
      i += 1;
      continue;
    }

    const parsedTask = parseTaskLine(line);
    if (parsedTask) {
      const indent = indentLevel(parsedTask.indentRaw);
      const parsed = splitTaskTextAndMeta(parsedTask.rest);
      blocks.push({
        type: "task",
        line: i,
        endLine: i,
        indent,
        priority: parsedTask.priority,
        hasBrackets: parsedTask.hasBrackets,
        status: checkboxCharToStatus(parsedTask.checkboxChar),
        text: parsed.text,
        rawLine: line,
        taskKey: makeTaskKey(parsed.text),
        createdAt: parsed.createdAt,
        completedAt: parsed.completedAt,
      });
      lastWasTask = true;
      lastTaskIndent = indent;
      i += 1;
      continue;
    }

    const bullet = line.match(RE_BULLET);
    if (bullet) {
      blocks.push({
        type: "bullet",
        line: i,
        endLine: i,
        indent: indentLevel(bullet[1]),
        text: bullet[3] ?? "",
      });
      i += 1;
      continue;
    }

    const numbered = line.match(RE_NUMBERED);
    if (numbered) {
      blocks.push({
        type: "numbered",
        line: i,
        endLine: i,
        indent: indentLevel(numbered[1]),
        number: numbered[2] ?? "1",
        text: numbered[3] ?? "",
      });
      i += 1;
      continue;
    }

    const indentMatch = line.match(/^([ \t]+)/);
    if (indentMatch) {
      const indent = indentLevel(indentMatch[1]);
      blocks.push({
        type: lastWasTask && indent > lastTaskIndent ? "detail" : "text",
        line: i,
        endLine: i,
        indent,
        text: line.trimStart(),
      });
      i += 1;
      continue;
    }

    blocks.push({
      type: "text",
      line: i,
      endLine: i,
      indent: 0,
      text: line,
    });
    lastWasTask = false;
    i += 1;
  }

  return blocks;
}

export function buildMarkdownSections(blocks: readonly KapaMarkdownBlock[]): KapaMarkdownSection[] {
  interface MutableSection {
    heading: Extract<KapaMarkdownBlock, { readonly type: "heading" }> | null;
    items: KapaMarkdownBlock[];
    children: MutableSection[];
  }

  const roots: MutableSection[] = [];
  const stack: MutableSection[] = [];
  let intro: MutableSection | null = null;

  for (const block of blocks) {
    if (block.type === "heading") {
      while (stack.length > 0) {
        const top = stack[stack.length - 1];
        if (top?.heading && top.heading.level >= block.level) {
          stack.pop();
        } else {
          break;
        }
      }
      const nextSection: MutableSection = {
        heading: block,
        items: [],
        children: [],
      };
      const parent = stack[stack.length - 1];
      if (parent) {
        parent.children.push(nextSection);
      } else {
        roots.push(nextSection);
      }
      stack.push(nextSection);
    } else {
      const current = stack[stack.length - 1];
      if (current) {
        current.items.push(block);
      } else {
        if (!intro) {
          intro = { heading: null, items: [], children: [] };
          roots.push(intro);
        }
        intro.items.push(block);
      }
    }
  }

  return roots;
}

/**
 * Groups each task block with its immediately following description (`detail`)
 * lines so descriptions stay attached to and move along with their parent task.
 */
export function groupTaskItems(blocks: readonly KapaMarkdownBlock[]): KapaGroupedItem[] {
  const result: KapaGroupedItem[] = [];
  let i = 0;
  while (i < blocks.length) {
    const block = blocks[i];
    if (!block) break;
    if (block.type === "task") {
      const details: Extract<KapaMarkdownBlock, { readonly type: "detail" }>[] = [];
      let j = i + 1;
      while (j < blocks.length) {
        const candidate = blocks[j];
        if (candidate?.type === "detail" && candidate.indent > block.indent) {
          details.push(candidate);
          j += 1;
        } else {
          break;
        }
      }
      result.push({ kind: "task-group", task: block, details });
      i = j;
    } else {
      result.push({ kind: "block", block });
      i += 1;
    }
  }
  return result;
}

interface MutableSectionNode {
  id: string;
  heading: Extract<KapaMarkdownBlock, { readonly type: "heading" }> | null;
  items: KapaMarkdownBlock[];
  children: MutableSectionNode[];
  depth: number;
}

export function buildMarkdownSectionTree(
  blocks: readonly KapaMarkdownBlock[],
): KapaMarkdownSectionNode[] {
  const rootNodes: MutableSectionNode[] = [];
  const headingStack: MutableSectionNode[] = [];
  let introNode: MutableSectionNode | null = null;

  for (const block of blocks) {
    if (block.type === "heading") {
      while (headingStack.length > 0) {
        const top = headingStack[headingStack.length - 1];
        if (!top?.heading || top.heading.level < block.level) break;
        headingStack.pop();
      }
      const parent = headingStack[headingStack.length - 1] ?? null;
      const node: MutableSectionNode = {
        id: block.key,
        heading: block,
        items: [],
        children: [],
        depth: parent ? parent.depth + 1 : 0,
      };
      if (parent) {
        parent.children.push(node);
      } else {
        rootNodes.push(node);
      }
      headingStack.push(node);
    } else {
      const current = headingStack[headingStack.length - 1];
      if (current) {
        current.items.push(block);
      } else {
        if (!introNode) {
          introNode = {
            id: "intro",
            heading: null,
            items: [],
            children: [],
            depth: 0,
          };
          rootNodes.push(introNode);
        }
        introNode.items.push(block);
      }
    }
  }

  return rootNodes;
}

export function moveMarkdownBlock(
  markdown: string,
  sourceRange: { readonly startLine: number; readonly endLine: number },
  target: { readonly line: number; readonly position: "before" | "after" },
): string {
  const lines = String(markdown ?? "").split("\n");
  const { startLine, endLine } = sourceRange;
  if (
    startLine < 0 ||
    endLine < startLine ||
    endLine >= lines.length ||
    target.line < 0 ||
    target.line >= lines.length
  ) {
    return markdown;
  }
  if (target.line >= startLine && target.line <= endLine) {
    return markdown;
  }

  const rawInsertIndex = target.position === "before" ? target.line : target.line + 1;
  if (rawInsertIndex === startLine || rawInsertIndex === endLine + 1) {
    return markdown;
  }

  const movedLines = lines.slice(startLine, endLine + 1);
  const remaining = [...lines.slice(0, startLine), ...lines.slice(endLine + 1)];
  const adjustedInsertIndex =
    rawInsertIndex > endLine ? rawInsertIndex - movedLines.length : rawInsertIndex;
  const clampedInsertIndex = Math.max(0, Math.min(remaining.length, adjustedInsertIndex));
  remaining.splice(clampedInsertIndex, 0, ...movedLines);
  return remaining.join("\n");
}

export function parseInlineMarkdown(text: string): KapaInlineToken[] {
  const tokens: KapaInlineToken[] = [];
  const input = String(text ?? "");
  const re =
    /(!\[[^\]]*\]\([^)\s]+\)|\*\*[^*]+\*\*|\*[^*\n]+\*|`[^`\n]+`|\[[^\]]+\]\(https?:\/\/[^)\s]+\)|https?:\/\/[^\s]+)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = re.exec(input)) !== null) {
    if (match.index > lastIndex) {
      tokens.push({ type: "text", value: input.slice(lastIndex, match.index) });
    }
    const raw = match[0];
    if (raw.startsWith("![")) {
      const imageMatch = raw.match(/^!\[([^\]]*)\]\(([^)\s]+)\)$/);
      if (imageMatch && isSafeMediaOrLinkUrl(imageMatch[2] ?? "")) {
        tokens.push({ type: "image", alt: imageMatch[1] ?? "", src: imageMatch[2] ?? "" });
      } else {
        tokens.push({ type: "text", value: raw });
      }
    } else if (raw.startsWith("**") && raw.endsWith("**")) {
      tokens.push({ type: "bold", value: raw.slice(2, -2) });
    } else if (raw.startsWith("*") && raw.endsWith("*")) {
      tokens.push({ type: "italic", value: raw.slice(1, -1) });
    } else if (raw.startsWith("`") && raw.endsWith("`")) {
      tokens.push({ type: "code", value: raw.slice(1, -1) });
    } else if (raw.startsWith("[")) {
      const linkMatch = raw.match(/^\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)$/);
      if (linkMatch) {
        tokens.push({ type: "link", label: linkMatch[1] ?? "", href: linkMatch[2] ?? "" });
      } else {
        tokens.push({ type: "text", value: raw });
      }
    } else {
      tokens.push({ type: "link", label: raw, href: raw });
    }
    lastIndex = re.lastIndex;
  }

  if (lastIndex < input.length) {
    tokens.push({ type: "text", value: input.slice(lastIndex) });
  }
  return tokens;
}

export interface KapaTaskFingerprint {
  readonly taskKey: string;
  readonly rawLine: string;
  readonly status: KapaTaskStatus;
  readonly text: string;
}

export function extractTaskFingerprints(markdown: string): Map<string, KapaTaskFingerprint> {
  const result = new Map<string, KapaTaskFingerprint>();
  for (const block of parseProjectMarkdown(markdown)) {
    if (block.type === "task") {
      result.set(block.taskKey, {
        taskKey: block.taskKey,
        rawLine: block.rawLine,
        status: block.status,
        text: block.text,
      });
    }
  }
  return result;
}
