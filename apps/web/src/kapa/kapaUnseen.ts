import { extractTaskFingerprints } from "./kapaMarkdown";

const PROJECT_SNAPSHOTS_STORAGE_KEY = "t3code:kapa:project-seen-snapshots:v1";
const MESSAGES_LAST_SEEN_STORAGE_KEY = "t3code:kapa:messages-last-seen-at:v1";

export type KapaSeenProjectSnapshots = Record<string, string>;

export function readSeenProjectSnapshots(): KapaSeenProjectSnapshots {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(PROJECT_SNAPSHOTS_STORAGE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return {};
    const out: KapaSeenProjectSnapshots = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof value === "string") {
        out[key] = value;
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function writeSeenProjectSnapshots(snapshots: KapaSeenProjectSnapshots): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(PROJECT_SNAPSHOTS_STORAGE_KEY, JSON.stringify(snapshots));
  } catch {}
}

export function readMessagesLastSeenAt(): string | null {
  if (typeof window === "undefined") return null;
  try {
    const value = window.localStorage.getItem(MESSAGES_LAST_SEEN_STORAGE_KEY);
    return value && value.trim().length > 0 ? value : null;
  } catch {
    return null;
  }
}

export function writeMessagesLastSeenAt(timestamp: string): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(MESSAGES_LAST_SEEN_STORAGE_KEY, timestamp);
  } catch {}
}

/**
 * Compute task keys in `currentMarkdown` that are newly added or modified
 * compared to `seenSnapshot`. If `seenSnapshot` is undefined (brand-new remote
 * project not yet seen by this client), every task in the project is unseen.
 */
export function computeUnseenTaskKeys(
  currentMarkdown: string,
  seenSnapshot: string | undefined,
): Set<string> {
  const currentTasks = extractTaskFingerprints(currentMarkdown);
  if (seenSnapshot === undefined) {
    return new Set(currentTasks.keys());
  }
  if (seenSnapshot === currentMarkdown) {
    return new Set();
  }
  const seenTasks = extractTaskFingerprints(seenSnapshot);
  const unseen = new Set<string>();
  for (const [taskKey, task] of currentTasks) {
    const previous = seenTasks.get(taskKey);
    if (!previous || previous.rawLine !== task.rawLine) {
      unseen.add(taskKey);
    }
  }
  return unseen;
}

/**
 * Record a single task as seen by updating or appending its line in the stored
 * seen snapshot, while preserving any remaining unseen tasks as unseen.
 */
export function markSingleTaskSeenInSnapshot(
  currentMarkdown: string,
  seenSnapshot: string | undefined,
  taskKey: string,
): string {
  const currentTasks = extractTaskFingerprints(currentMarkdown);
  const target = currentTasks.get(taskKey);
  if (!target) return seenSnapshot ?? currentMarkdown;

  const baseSnapshot = seenSnapshot ?? "";
  const seenLines = baseSnapshot ? baseSnapshot.split("\n") : [];
  const seenTasks = extractTaskFingerprints(baseSnapshot);

  if (seenTasks.has(taskKey)) {
    // Replace the matching task occurrence in seenLines
    const baseNormalized = taskKey.slice(0, taskKey.lastIndexOf("#"));
    const occurrenceTarget = Number(taskKey.slice(taskKey.lastIndexOf("#") + 1)) || 1;
    let seenCount = 0;
    const nextLines = seenLines.map((line) => {
      const parsed = extractTaskFingerprints(line);
      const first = parsed.values().next().value;
      if (first) {
        const keyBase = first.taskKey.slice(0, first.taskKey.lastIndexOf("#"));
        if (keyBase === baseNormalized) {
          seenCount += 1;
          if (seenCount === occurrenceTarget) {
            return target.rawLine;
          }
        }
      }
      return line;
    });
    const candidate = nextLines.join("\n");
    return computeUnseenTaskKeys(currentMarkdown, candidate).size === 0
      ? currentMarkdown
      : candidate;
  }

  const nextSnapshot = baseSnapshot ? `${baseSnapshot}\n${target.rawLine}` : target.rawLine;
  return computeUnseenTaskKeys(currentMarkdown, nextSnapshot).size === 0
    ? currentMarkdown
    : nextSnapshot;
}

export function hasUnseenMessages(
  messages: ReadonlyArray<{ readonly created_at: string; readonly sender: string }>,
  lastSeenAt: string | null,
  localSender: string,
): boolean {
  if (messages.length === 0) return false;
  const lastSeenMs = lastSeenAt ? Date.parse(lastSeenAt) : Number.NaN;
  for (let idx = messages.length - 1; idx >= 0; idx -= 1) {
    const message = messages[idx];
    if (!message) continue;
    if (message.sender === localSender) continue;
    const createdMs = Date.parse(message.created_at);
    if (!Number.isFinite(lastSeenMs)) return true;
    if (Number.isFinite(createdMs) && createdMs > lastSeenMs) return true;
    return false;
  }
  return false;
}
