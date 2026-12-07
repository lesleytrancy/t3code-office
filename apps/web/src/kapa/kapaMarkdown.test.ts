import { describe, expect, it } from "vite-plus/test";

import {
  buildMarkdownSections,
  buildMarkdownSectionTree,
  formatConciseTaskDate,
  groupTaskItems,
  moveMarkdownBlock,
  normalizeTaskBrackets,
  parseInlineMarkdown,
  parseProjectMarkdown,
  setLineTaskStatus,
  stampNewTaskDates,
} from "./kapaMarkdown";
import {
  computeUnseenTaskKeys,
  hasUnseenMessages,
  markSingleTaskSeenInSnapshot,
} from "./kapaUnseen";

describe("kapaMarkdown", () => {
  it("only parses explicit bracketed lines ([], [ ], [/], [x]) as tasks and keeps plain lines as text", () => {
    const md = [
      "# Overview",
      "Plain paragraph line",
      "[] Ship kapa pane",
      "  Indented detail line",
      "[/] Wire realtime",
      "[x] Setup schema",
      "- Plain bullet stays bullet",
    ].join("\n");

    const blocks = parseProjectMarkdown(md);
    const types = blocks.map((block) => block.type);
    expect(types).toEqual(["heading", "text", "task", "detail", "task", "task", "bullet"]);

    const tasks = blocks.filter((block) => block.type === "task");
    expect(tasks.map((task) => task.status)).toEqual(["new", "working_on", "completed"]);
  });

  it("cycles explicit task status: [] -> [/] -> [x] -> [ ] and leaves plain lines untouched", () => {
    expect(setLineTaskStatus("Plain note", 0)).toBe("Plain note");

    const step0 = "[] Fix bug";
    const step1 = setLineTaskStatus(step0, 0);
    expect(step1).toBe("[/] Fix bug");
    const step2 = setLineTaskStatus(step1, 0);
    expect(step2).toBe("[x] Fix bug");
    const step3 = setLineTaskStatus(step2, 0);
    expect(step3).toBe("[ ] Fix bug");
  });

  it("parses markdown tables, standalone images, and mermaid code blocks without turning them into tasks", () => {
    const md = [
      "## Spec",
      "| Col A | Col B |",
      "| :--- | ---: |",
      "| 1 | 2 |",
      "",
      "![diagram](https://example.com/pic.png)",
      "",
      "```mermaid",
      "graph TD",
      "  A --> B",
      "```",
    ].join("\n");

    const blocks = parseProjectMarkdown(md);
    const nonBlank = blocks.filter((block) => block.type !== "blank");
    expect(nonBlank.map((block) => block.type)).toEqual(["heading", "table", "image", "code"]);

    const tableBlock = nonBlank[1];
    expect(tableBlock?.type).toBe("table");
    if (tableBlock?.type === "table") {
      expect(tableBlock.headers).toEqual(["Col A", "Col B"]);
      expect(tableBlock.alignments).toEqual(["left", "right"]);
      expect(tableBlock.rows).toEqual([["1", "2"]]);
    }

    const codeBlock = nonBlank[3];
    expect(codeBlock?.type).toBe("code");
    if (codeBlock?.type === "code") {
      expect(codeBlock.isMermaid).toBe(true);
    }

    const sections = buildMarkdownSections(blocks);
    expect(sections).toHaveLength(1);
    expect(sections[0]?.heading?.text).toBe("Spec");
  });

  it("parses inline images, bold, italic, code, and links", () => {
    const tokens = parseInlineMarkdown(
      "See **bold** *italic* `code` ![alt](https://example.com/a.png) and [docs](https://example.com)",
    );
    expect(tokens.map((t) => t.type)).toEqual([
      "text",
      "bold",
      "text",
      "italic",
      "text",
      "code",
      "text",
      "image",
      "text",
      "link",
    ]);
  });
  it("parses and stamps created-at and completed-at dates on tasks without polluting task text", () => {
    const step0 = "[] Ship redesign";
    const step1 = setLineTaskStatus(step0, 0, null, { now: "2026-12-06" });
    expect(step1).toBe("[/] Ship redesign <!-- @2026-12-06 -->");

    const step2 = setLineTaskStatus(step1, 0, null, { now: "2026-12-08" });
    expect(step2).toBe("[x] Ship redesign <!-- @2026-12-06 ✓2026-12-08 -->");

    const parsedCompleted = parseProjectMarkdown(step2)[0];
    expect(parsedCompleted?.type).toBe("task");
    if (parsedCompleted?.type === "task") {
      expect(parsedCompleted.text).toBe("Ship redesign");
      expect(parsedCompleted.createdAt).toBe("2026-12-06");
      expect(parsedCompleted.completedAt).toBe("2026-12-08");
    }

    const step3 = setLineTaskStatus(step2, 0, null, { now: "2026-12-09" });
    expect(step3).toBe("[ ] Ship redesign <!-- @2026-12-06 -->");

    const stamped = stampNewTaskDates(
      "[] Old task",
      "[] Old task\n[] Brand new task\n[x] Done task",
      "2026-12-06",
    );
    expect(stamped).toBe(
      "[] Old task\n[] Brand new task <!-- @2026-12-06 -->\n[x] Done task <!-- @2026-12-06 ✓2026-12-06 -->",
    );

    expect(formatConciseTaskDate("2026-12-06", new Date(2026, 11, 6))).toBe("Dec 6");
    expect(formatConciseTaskDate("2025-12-06", new Date(2026, 11, 6))).toBe("Dec 6, 25");
  });

  it("parses priority tasks (1-5 followed by space), auto-adds [] on edit exit, and preserves priority when cycling", () => {
    const md = [
      "# Roadmap",
      "1 Critical launch blocker",
      "2 [] High priority",
      "3 [/] Medium work",
      "5 [x] Low priority done",
      "6 Not a task",
      "1. Numbered list item",
      "```",
      "1 Code line stays untouched",
      "```",
    ].join("\n");

    const blocks = parseProjectMarkdown(md);
    expect(blocks.map((block) => block.type)).toEqual([
      "heading",
      "task",
      "task",
      "task",
      "task",
      "text",
      "numbered",
      "code",
    ]);

    const tasks = blocks.filter((block) => block.type === "task");
    expect(tasks.map((task) => task.priority)).toEqual([1, 2, 3, 5]);
    expect(tasks.map((task) => task.hasBrackets)).toEqual([false, true, true, true]);
    expect(tasks.map((task) => task.status)).toEqual(["new", "new", "working_on", "completed"]);

    const normalized = normalizeTaskBrackets(md);
    expect(normalized).toContain("1 [] Critical launch blocker");
    expect(normalized).toContain("2 [] High priority");
    expect(normalized).toContain("1 Code line stays untouched");

    const cycled1 = setLineTaskStatus("1 Critical launch blocker", 0);
    expect(cycled1).toBe("1 [/] Critical launch blocker");
    const cycled2 = setLineTaskStatus(cycled1, 0);
    expect(cycled2).toBe("1 [x] Critical launch blocker");
    const cycled3 = setLineTaskStatus(cycled2, 0);
    expect(cycled3).toBe("1 [ ] Critical launch blocker");
  });

  it("nests sub-headers under parent headers in buildMarkdownSectionTree", () => {
    const md = [
      "Intro note",
      "# Parent",
      "1 [] Parent task",
      "## Child A",
      "2 [] Child A task",
      "### Grandchild",
      "3 [] Grandchild task",
      "## Child B",
      "4 [] Child B task",
      "# Sibling",
      "5 [] Sibling task",
    ].join("\n");

    const tree = buildMarkdownSectionTree(parseProjectMarkdown(md));
    expect(tree).toHaveLength(3);
    expect(tree[0]?.heading).toBeNull();
    expect(tree[0]?.items).toHaveLength(1);

    const parent = tree[1];
    expect(parent?.heading?.text).toBe("Parent");
    expect(parent?.depth).toBe(0);
    expect(parent?.items).toHaveLength(1);
    expect(parent?.children).toHaveLength(2);
    expect(parent?.children[0]?.heading?.text).toBe("Child A");
    expect(parent?.children[0]?.depth).toBe(1);
    expect(parent?.children[0]?.children).toHaveLength(1);
    expect(parent?.children[0]?.children[0]?.heading?.text).toBe("Grandchild");
    expect(parent?.children[0]?.children[0]?.depth).toBe(2);
    expect(parent?.children[1]?.heading?.text).toBe("Child B");
    expect(parent?.children[1]?.depth).toBe(1);

    const sibling = tree[2];
    expect(sibling?.heading?.text).toBe("Sibling");
    expect(sibling?.depth).toBe(0);
    expect(sibling?.children).toHaveLength(0);
  });

  it("reorders single-line and multi-line markdown blocks across sections losslessly", () => {
    const md = ["# First", "1 [] Alpha", "2 [] Beta", "# Second", "Plain note", "# Empty"].join(
      "\n",
    );

    const movedDown = moveMarkdownBlock(
      md,
      { startLine: 1, endLine: 1 },
      { line: 2, position: "after" },
    );
    expect(movedDown).toBe(
      ["# First", "2 [] Beta", "1 [] Alpha", "# Second", "Plain note", "# Empty"].join("\n"),
    );

    const movedUnderEmptyHeader = moveMarkdownBlock(
      md,
      { startLine: 1, endLine: 1 },
      { line: 5, position: "after" },
    );
    expect(movedUnderEmptyHeader).toBe(
      ["# First", "2 [] Beta", "# Second", "Plain note", "# Empty", "1 [] Alpha"].join("\n"),
    );

    const movedUpAcrossSections = moveMarkdownBlock(
      md,
      { startLine: 4, endLine: 4 },
      { line: 1, position: "before" },
    );
    expect(movedUpAcrossSections).toBe(
      ["# First", "Plain note", "1 [] Alpha", "2 [] Beta", "# Second", "# Empty"].join("\n"),
    );

    const multiLineMd = ["# Code", "```ts", "const x = 1;", "```", "# Target", "1 [] After"].join(
      "\n",
    );
    const blocks = parseProjectMarkdown(multiLineMd);
    const codeBlock = blocks.find((b) => b.type === "code");
    expect(codeBlock?.line).toBe(1);
    expect(codeBlock?.endLine).toBe(3);

    const movedCode = moveMarkdownBlock(
      multiLineMd,
      { startLine: 1, endLine: 3 },
      { line: 5, position: "after" },
    );
    expect(movedCode).toBe(
      ["# Code", "# Target", "1 [] After", "```ts", "const x = 1;", "```"].join("\n"),
    );
  });

  it("nests Level 2 sections under Level 1 epics and groups descriptions with their parent tasks", () => {
    const md = [
      "# Epic Alpha",
      "## Task Group 1",
      "### Subtask Section",
      "[] Level 3 task",
      "  Description line 1",
      "  Description line 2",
      "## Task Group 2",
      "[] Another task",
      "# Epic Beta",
      "[] Beta task",
    ].join("\n");

    const blocks = parseProjectMarkdown(md);
    const sections = buildMarkdownSections(blocks);
    expect(sections).toHaveLength(2);
    expect(sections[0]?.heading?.text).toBe("Epic Alpha");
    expect(sections[0]?.children).toHaveLength(2);
    expect(sections[0]?.children[0]?.heading?.text).toBe("Task Group 1");
    expect(sections[0]?.children[0]?.children).toHaveLength(1);
    expect(sections[0]?.children[0]?.children[0]?.heading?.text).toBe("Subtask Section");

    const leafItems = sections[0]?.children[0]?.children[0]?.items ?? [];
    const grouped = groupTaskItems(leafItems);
    expect(grouped).toHaveLength(1);
    expect(grouped[0]?.kind).toBe("task-group");
    if (grouped[0]?.kind === "task-group") {
      expect(grouped[0].task.text).toBe("Level 3 task");
      expect(grouped[0].details.map((d) => d.text)).toEqual([
        "Description line 1",
        "Description line 2",
      ]);
    }
  });
});

describe("kapaUnseen", () => {
  it("tracks newly added and modified tasks and clears one task at a time on hover", () => {
    const oldMd = "[] Task A\n[] Task B";
    const newMd = "[] Task A\n[/] Task B\n[] Task C";

    const unseen = computeUnseenTaskKeys(newMd, oldMd);
    expect(Array.from(unseen).sort()).toEqual(["task b#1", "task c#1"]);

    const afterHoverB = markSingleTaskSeenInSnapshot(newMd, oldMd, "task b#1");
    expect(Array.from(computeUnseenTaskKeys(newMd, afterHoverB))).toEqual(["task c#1"]);

    const afterHoverC = markSingleTaskSeenInSnapshot(newMd, afterHoverB, "task c#1");
    expect(computeUnseenTaskKeys(newMd, afterHoverC).size).toBe(0);
  });

  it("detects unseen messages from peers and ignores own messages", () => {
    const messages = [
      { sender: "peer", created_at: "2026-12-06T10:00:00.000Z" },
      { sender: "me", created_at: "2026-12-06T10:05:00.000Z" },
    ];
    expect(hasUnseenMessages(messages, "2026-12-06T09:59:00.000Z", "me")).toBe(true);
    expect(hasUnseenMessages(messages, "2026-12-06T10:00:00.000Z", "me")).toBe(false);
  });
});
