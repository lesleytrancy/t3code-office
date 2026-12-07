import { describe, expect, it } from "vite-plus/test";

import {
  buildMarkdownSections,
  formatConciseTaskDate,
  groupTaskItems,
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
