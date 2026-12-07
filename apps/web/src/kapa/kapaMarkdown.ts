import { msg } from "gt-react";

import { m } from "~/i18n/messages";

/**
 * Markdown parser and 3-state task mutator (`[ ]`, `[/]`, `[x]`) for project tasks.
 * Indented lines under a task parse as detail lines; headings nest into a section tree.
 */

export type KapaTaskStatus = "new" | "working_on" | "completed";

export type KapaTableAlign = "left" | "center" | "right" | null;

export type KapaMarkdownBlock =
  | { readonly type: "blank"; readonly line: number }
  | {
      readonly type: "heading";
      readonly line: number;
      readonly level: number;
      readonly text: string;
      readonly key: string;
    }
  | { readonly type: "hr"; readonly line: number }
  | {
      readonly type: "code";
      readonly line: number;
      readonly language: string;
      readonly code: string;
      readonly isMermaid: boolean;
    }
  | {
      readonly type: "table";
      readonly line: number;
      readonly headers: readonly string[];
      readonly alignments: readonly KapaTableAlign[];
      readonly rows: readonly (readonly string[])[];
    }
  | {
      readonly type: "image";
      readonly line: number;
      readonly alt: string;
      readonly src: string;
    }
  | {
      readonly type: "task";
      readonly line: number;
      readonly indent: number;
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
      readonly indent: number;
      readonly text: string;
    }
  | {
      readonly type: "numbered";
      readonly line: number;
      readonly indent: number;
      readonly number: string;
      readonly text: string;
    }
  | {
      readonly type: "detail";
      readonly line: number;
      readonly indent: number;
      readonly text: string;
    }
  | {
      readonly type: "text";
      readonly line: number;
      readonly indent: number;
      readonly text: string;
    };

export interface KapaMarkdownSection {
  readonly heading: Extract<KapaMarkdownBlock, { readonly type: "heading" }> | null;
  readonly items: readonly KapaMarkdownBlock[];
  readonly children: readonly KapaMarkdownSection[];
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

  const explicit = line.match(RE_EXPLICIT_TASK);
  if (explicit) {
    const [, indent = "", bullet, currentChar = " ", rest = ""] = explicit;
    const currentStatus = checkboxCharToStatus(currentChar);
    const nextStatus = targetStatus ?? nextTaskStatus(currentStatus);
    const nextRest = formatRestWithDates(rest, nextStatus);
    const suffix = nextRest ? ` ${nextRest}` : "";
    if (bullet) {
      lines[lineIndex] = `${indent}${bullet} [${statusToCheckboxChar(nextStatus)}]${suffix}`;
    } else {
      lines[lineIndex] = `${indent}[${statusToCheckboxChar(nextStatus)}]${suffix}`;
    }
    return lines.join("\n");
  }

  return markdown;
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
    const explicit = line.match(RE_EXPLICIT_TASK);
    if (explicit) {
      const [, indent = "", bullet, currentChar = " ", rest = ""] = explicit;
      const parsed = splitTaskTextAndMeta(rest);
      const nextRest = `${parsed.text}${formatTaskMetaSuffix({ createdAt, completedAt })}`;
      lines[block.line] = bullet
        ? `${indent}${bullet} [${currentChar}]${nextRest ? ` ${nextRest}` : ""}`
        : `${indent}[${currentChar}]${nextRest ? ` ${nextRest}` : ""}`;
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
      if (i < lines.length) i += 1;
      blocks.push({
        type: "code",
        line: startLine,
        language,
        code: codeLines.join("\n"),
        isMermaid: language.toLowerCase() === "mermaid",
      });
      lastWasTask = false;
      continue;
    }

    if (!line.trim()) {
      blocks.push({ type: "blank", line: i });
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
        level,
        text,
        key: `${i}:${level}:${text.trim().toLowerCase()}`,
      });
      lastWasTask = false;
      i += 1;
      continue;
    }

    if (RE_HR.test(line)) {
      blocks.push({ type: "hr", line: i });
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
        alt: standaloneImage[1] ?? "",
        src: standaloneImage[2] ?? "",
      });
      lastWasTask = false;
      i += 1;
      continue;
    }

    const explicitTask = line.match(RE_EXPLICIT_TASK);
    if (explicitTask) {
      const indent = indentLevel(explicitTask[1]);
      const parsed = splitTaskTextAndMeta(explicitTask[4] ?? "");
      blocks.push({
        type: "task",
        line: i,
        indent,
        status: checkboxCharToStatus(explicitTask[3] ?? " "),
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
        indent,
        text: line.trimStart(),
      });
      i += 1;
      continue;
    }

    blocks.push({
      type: "text",
      line: i,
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
