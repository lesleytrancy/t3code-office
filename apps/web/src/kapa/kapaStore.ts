import { msg } from "gt-react";
import { create } from "zustand";

import { m } from "~/i18n/messages";

import {
  createKapaClient,
  DEFAULT_KAPA_PROJECT_TEMPLATE,
  loadKapaConfig,
  type KapaClient,
  type KapaConfig,
  type KapaMessageRow,
  type KapaPresenceEntry,
  type KapaProjectRow,
  type KapaRealtimeHandle,
} from "./kapaClient";
import { setLineTaskStatus, stampNewTaskDates } from "./kapaMarkdown";
import {
  computeUnseenTaskKeys,
  hasUnseenMessages,
  markSingleTaskSeenInSnapshot,
  readMessagesLastSeenAt,
  readSeenProjectSnapshots,
  writeMessagesLastSeenAt,
  writeSeenProjectSnapshots,
  type KapaSeenProjectSnapshots,
} from "./kapaUnseen";

const SELECTED_PROJECT_STORAGE_KEY = "t3code:kapa:selected-project-id:v1";
const TASKS_OVERLAY_OPEN_STORAGE_KEY = "t3code:kapa:tasks-overlay-open:v1";
const TASKS_OVERLAY_HEIGHT_STORAGE_KEY = "t3code:kapa:tasks-overlay-height:v1";
const DEFAULT_TASKS_OVERLAY_HEIGHT = 240;
export const MIN_TASKS_OVERLAY_HEIGHT = 110;

function readSelectedProjectId(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(SELECTED_PROJECT_STORAGE_KEY);
  } catch {
    return null;
  }
}

function writeSelectedProjectId(id: string | null): void {
  if (typeof window === "undefined") return;
  try {
    if (id) window.localStorage.setItem(SELECTED_PROJECT_STORAGE_KEY, id);
    else window.localStorage.removeItem(SELECTED_PROJECT_STORAGE_KEY);
  } catch {}
}

function readTasksOverlayOpen(): boolean {
  if (typeof window === "undefined") return true;
  try {
    const raw = window.localStorage.getItem(TASKS_OVERLAY_OPEN_STORAGE_KEY);
    return raw === null ? true : raw === "true";
  } catch {
    return true;
  }
}

function writeTasksOverlayOpen(open: boolean): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(TASKS_OVERLAY_OPEN_STORAGE_KEY, String(open));
  } catch {}
}

function readTasksOverlayHeight(): number {
  if (typeof window === "undefined") return DEFAULT_TASKS_OVERLAY_HEIGHT;
  try {
    const raw = window.localStorage.getItem(TASKS_OVERLAY_HEIGHT_STORAGE_KEY);
    if (!raw) return DEFAULT_TASKS_OVERLAY_HEIGHT;
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed >= MIN_TASKS_OVERLAY_HEIGHT
      ? Math.round(parsed)
      : DEFAULT_TASKS_OVERLAY_HEIGHT;
  } catch {
    return DEFAULT_TASKS_OVERLAY_HEIGHT;
  }
}

function writeTasksOverlayHeight(height: number): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(TASKS_OVERLAY_HEIGHT_STORAGE_KEY, String(Math.round(height)));
  } catch {}
}

function sortProjects(projects: readonly KapaProjectRow[]): KapaProjectRow[] {
  return [...projects].sort((a, b) => {
    if (a.position !== b.position) return a.position - b.position;
    return a.created_at.localeCompare(b.created_at);
  });
}

function sortMessages(messages: readonly KapaMessageRow[]): KapaMessageRow[] {
  return [...messages].sort((a, b) => a.created_at.localeCompare(b.created_at));
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error ?? "Unknown error");
}

export type KapaConnectionStatus = "idle" | "unconfigured" | "connecting" | "connected" | "error";

export interface KapaConflictState {
  readonly projectId: string;
  readonly draftContent: string;
  readonly latestProject: KapaProjectRow;
}

interface KapaStoreState {
  config: KapaConfig;
  status: KapaConnectionStatus;
  realtimeStatus: string | null;
  error: string | null;
  projects: readonly KapaProjectRow[];
  archivedProjects: readonly KapaProjectRow[];
  selectedProjectId: string | null;
  messages: readonly KapaMessageRow[];
  presence: readonly KapaPresenceEntry[];
  paneVisible: boolean;
  tasksOverlayOpen: boolean;
  tasksOverlayHeight: number;
  seenSnapshots: KapaSeenProjectSnapshots;
  messagesLastSeenAt: string | null;
  conflict: KapaConflictState | null;
  savingProjectId: string | null;
  sendingMessage: boolean;

  ensureConnected: () => void;
  reconnect: () => void;
  selectProject: (id: string) => void;
  cycleProject: (delta: -1 | 1) => void;
  setPaneVisible: (visible: boolean) => void;
  setTasksOverlayOpen: (open: boolean) => void;
  setTasksOverlayHeight: (height: number) => void;
  toggleTasksOverlayOpen: () => void;
  setEditingProject: (projectId: string | null) => void;

  markTaskSeen: (projectId: string, taskKey: string) => void;
  markMessagesSeen: () => void;

  createProject: (name: string) => Promise<KapaProjectRow | null>;
  renameProject: (id: string, name: string) => Promise<boolean>;
  archiveProject: (id: string) => Promise<boolean>;
  unarchiveProject: (id: string) => Promise<boolean>;
  deleteProject: (id: string) => Promise<boolean>;
  toggleTaskStatus: (projectId: string, lineIndex: number) => Promise<void>;
  saveProjectContent: (
    projectId: string,
    content: string,
    options?: { readonly force?: boolean },
  ) => Promise<boolean>;
  resolveConflictKeepMine: () => Promise<boolean>;
  resolveConflictUseLatest: () => void;

  sendMessage: (input: {
    readonly body: string;
    readonly files: readonly File[];
  }) => Promise<boolean>;
  deleteMessage: (message: KapaMessageRow) => Promise<boolean>;
  deleteAttachment: (message: KapaMessageRow, attachmentPath: string) => Promise<boolean>;
  getSignedUrl: (path: string) => Promise<string | null>;
}

let activeClient: KapaClient | null = null;
let activeRealtime: KapaRealtimeHandle | null = null;
let connectAttemptId = 0;
const inFlightSaves = new Set<string>();
const queuedSaves = new Map<string, { readonly content: string; readonly force: boolean }>();

function reconcileSelectedProjectId(
  projects: readonly KapaProjectRow[],
  currentId: string | null,
): string | null {
  if (projects.length === 0) return null;
  if (currentId && projects.some((project) => project.id === currentId)) {
    return currentId;
  }
  const firstId = projects[0]?.id ?? null;
  writeSelectedProjectId(firstId);
  return firstId;
}

export const useKapaStore = create<KapaStoreState>((set, get) => ({
  config: loadKapaConfig(),
  status: "idle",
  realtimeStatus: null,
  error: null,
  projects: [],
  archivedProjects: [],
  selectedProjectId: readSelectedProjectId(),
  messages: [],
  presence: [],
  paneVisible: false,
  tasksOverlayOpen: readTasksOverlayOpen(),
  tasksOverlayHeight: readTasksOverlayHeight(),
  seenSnapshots: readSeenProjectSnapshots(),
  messagesLastSeenAt: readMessagesLastSeenAt(),
  conflict: null,
  savingProjectId: null,
  sendingMessage: false,

  ensureConnected: () => {
    const { status } = get();
    if (status === "connecting" || status === "connected" || status === "unconfigured") {
      return;
    }
    get().reconnect();
  },

  reconnect: () => {
    const config = loadKapaConfig();
    if (!config.configured) {
      set({
        config,
        status: "unconfigured",
        error: null,
      });
      return;
    }

    activeRealtime?.unsubscribe();
    activeRealtime = null;
    activeClient = null;
    const attempt = ++connectAttemptId;
    set({ config, status: "connecting", error: null });

    void (async () => {
      try {
        const client = await createKapaClient(config);
        if (attempt !== connectAttemptId) return;
        activeClient = client;

        const [allProjects, messages] = await Promise.all([
          client.listProjects(),
          client.listMessages(120),
        ]);
        if (attempt !== connectAttemptId) return;

        const activeProjects = sortProjects(allProjects.filter((item) => !item.archived));
        const archivedProjects = sortProjects(allProjects.filter((item) => item.archived));

        // Seed seen snapshots for first-ever visit so pre-existing content doesn't flash all-unseen.
        const existingSnapshots = get().seenSnapshots;
        const nextSnapshots: KapaSeenProjectSnapshots = { ...existingSnapshots };
        let snapshotsChanged = false;
        if (Object.keys(existingSnapshots).length === 0) {
          for (const project of activeProjects) {
            nextSnapshots[project.id] = project.content;
            snapshotsChanged = true;
          }
          if (snapshotsChanged) writeSeenProjectSnapshots(nextSnapshots);
        }

        // Seed messages last-seen timestamp on first-ever visit so historical messages don't flash unseen.
        let nextMessagesLastSeenAt = get().messagesLastSeenAt;
        if (!nextMessagesLastSeenAt && messages.length > 0) {
          nextMessagesLastSeenAt = messages[messages.length - 1]?.created_at ?? null;
          if (nextMessagesLastSeenAt) writeMessagesLastSeenAt(nextMessagesLastSeenAt);
        }

        const selectedProjectId = reconcileSelectedProjectId(
          activeProjects,
          get().selectedProjectId,
        );
        set({
          status: "connected",
          error: null,
          projects: activeProjects,
          archivedProjects,
          selectedProjectId,
          messages: sortMessages(messages),
          seenSnapshots: nextSnapshots,
          messagesLastSeenAt: nextMessagesLastSeenAt,
        });

        activeRealtime = client.subscribe({
          onStatus: (realtimeStatus) => {
            if (attempt !== connectAttemptId) return;
            set({ realtimeStatus });
          },
          onPresence: (others) => {
            if (attempt !== connectAttemptId) return;
            set({ presence: others });
          },
          onProject: (payload) => {
            if (attempt !== connectAttemptId) return;
            set((state) => {
              let nextProjects = [...state.projects];
              let nextArchived = [...state.archivedProjects];
              const nextSnapshots = { ...state.seenSnapshots };
              let snapshotsUpdated = false;

              if (payload.eventType === "DELETE") {
                const deletedId = (payload.old as Partial<KapaProjectRow>)?.id;
                if (deletedId) {
                  nextProjects = nextProjects.filter((item) => item.id !== deletedId);
                  nextArchived = nextArchived.filter((item) => item.id !== deletedId);
                  if (deletedId in nextSnapshots) {
                    delete nextSnapshots[deletedId];
                    snapshotsUpdated = true;
                  }
                }
              } else {
                const row = payload.new as KapaProjectRow | undefined;
                if (row) {
                  if (row.archived) {
                    nextProjects = nextProjects.filter((item) => item.id !== row.id);
                    const archivedIdx = nextArchived.findIndex((item) => item.id === row.id);
                    if (archivedIdx >= 0) nextArchived[archivedIdx] = row;
                    else nextArchived.push(row);
                  } else if (inFlightSaves.has(row.id) || queuedSaves.has(row.id)) {
                    // Preserve optimistic local content while our own queued writes flush.
                    return state;
                  } else {
                    nextArchived = nextArchived.filter((item) => item.id !== row.id);
                    const idx = nextProjects.findIndex((item) => item.id === row.id);
                    if (idx >= 0) nextProjects[idx] = row;
                    else nextProjects.push(row);
                    // Own edits are immediately considered seen.
                    if (row.updated_by === client.sender) {
                      nextSnapshots[row.id] = row.content;
                      snapshotsUpdated = true;
                    }
                  }
                }
              }

              if (snapshotsUpdated) writeSeenProjectSnapshots(nextSnapshots);
              const sorted = sortProjects(nextProjects);
              return {
                projects: sorted,
                archivedProjects: sortProjects(nextArchived),
                selectedProjectId: reconcileSelectedProjectId(sorted, state.selectedProjectId),
                seenSnapshots: nextSnapshots,
              };
            });
          },
          onMessage: (payload) => {
            if (attempt !== connectAttemptId) return;
            set((state) => {
              let nextMessages = [...state.messages];
              let nextLastSeenAt = state.messagesLastSeenAt;
              if (payload.eventType === "DELETE") {
                const deletedId = (payload.old as Partial<KapaMessageRow>)?.id;
                if (deletedId) {
                  nextMessages = nextMessages.filter((item) => item.id !== deletedId);
                }
              } else {
                const rawRow = payload.new as KapaMessageRow | undefined;
                if (rawRow) {
                  const row: KapaMessageRow = {
                    ...rawRow,
                    attachments: Array.isArray(rawRow.attachments) ? rawRow.attachments : [],
                  };
                  const idx = nextMessages.findIndex((item) => item.id === row.id);
                  if (idx >= 0) nextMessages[idx] = row;
                  else nextMessages.push(row);
                  // Auto-mark seen when the messages pane is visible.
                  if (state.paneVisible) {
                    nextLastSeenAt = row.created_at;
                    writeMessagesLastSeenAt(nextLastSeenAt);
                  }
                }
              }
              return {
                messages: sortMessages(nextMessages),
                messagesLastSeenAt: nextLastSeenAt,
              };
            });
          },
        });
      } catch (error) {
        if (attempt !== connectAttemptId) return;
        set({
          status: "error",
          error: errorMessage(error),
        });
      }
    })();
  },

  selectProject: (id) => {
    writeSelectedProjectId(id);
    set({ selectedProjectId: id, conflict: null });
  },

  cycleProject: (delta) => {
    const { projects, selectedProjectId } = get();
    if (projects.length <= 1) return;
    const currentIndex = Math.max(
      0,
      projects.findIndex((project) => project.id === selectedProjectId),
    );
    const nextIndex = (currentIndex + delta + projects.length) % projects.length;
    const nextProject = projects[nextIndex];
    if (nextProject) {
      writeSelectedProjectId(nextProject.id);
      set({ selectedProjectId: nextProject.id, conflict: null });
    }
  },

  setPaneVisible: (visible) => {
    const prev = get().paneVisible;
    if (prev === visible) return;
    set({ paneVisible: visible });
    if (visible) {
      get().markMessagesSeen();
    }
  },

  setTasksOverlayOpen: (open) => {
    writeTasksOverlayOpen(open);
    set({ tasksOverlayOpen: open });
  },

  setTasksOverlayHeight: (height) => {
    const clamped = Math.max(MIN_TASKS_OVERLAY_HEIGHT, Math.round(height));
    writeTasksOverlayHeight(clamped);
    set({ tasksOverlayHeight: clamped });
  },

  toggleTasksOverlayOpen: () => {
    const next = !get().tasksOverlayOpen;
    get().setTasksOverlayOpen(next);
  },

  setEditingProject: (projectId) => {
    activeRealtime?.setEditingProject(projectId);
  },

  markTaskSeen: (projectId, taskKey) => {
    const state = get();
    const project = state.projects.find((item) => item.id === projectId);
    if (!project) return;
    const currentSnapshot = state.seenSnapshots[projectId];
    const nextSnapshot = markSingleTaskSeenInSnapshot(project.content, currentSnapshot, taskKey);
    if (nextSnapshot === currentSnapshot) return;
    const nextSnapshots: KapaSeenProjectSnapshots = {
      ...state.seenSnapshots,
      [projectId]: nextSnapshot,
    };
    writeSeenProjectSnapshots(nextSnapshots);
    set({ seenSnapshots: nextSnapshots });
  },

  markMessagesSeen: () => {
    const { messages, messagesLastSeenAt } = get();
    const latest = messages[messages.length - 1]?.created_at ?? new Date().toISOString();
    if (messagesLastSeenAt === latest) return;
    writeMessagesLastSeenAt(latest);
    set({ messagesLastSeenAt: latest });
  },

  createProject: async (name) => {
    if (!activeClient) return null;
    try {
      const created = await activeClient.createProject(name, DEFAULT_KAPA_PROJECT_TEMPLATE);
      set((state) => {
        const exists = state.projects.some((item) => item.id === created.id);
        const nextProjects = exists
          ? state.projects.map((item) => (item.id === created.id ? created : item))
          : sortProjects([...state.projects, created]);
        const nextSnapshots: KapaSeenProjectSnapshots = {
          ...state.seenSnapshots,
          [created.id]: created.content,
        };
        writeSeenProjectSnapshots(nextSnapshots);
        writeSelectedProjectId(created.id);
        return {
          projects: nextProjects,
          selectedProjectId: created.id,
          seenSnapshots: nextSnapshots,
          error: null,
        };
      });
      return created;
    } catch (error) {
      set({ error: errorMessage(error) });
      return null;
    }
  },

  renameProject: async (id, name) => {
    const trimmed = name.trim();
    if (!trimmed || !activeClient) return false;
    try {
      const updated = await activeClient.renameProject(id, trimmed);
      set((state) => ({
        projects: state.projects.map((item) => (item.id === updated.id ? updated : item)),
        archivedProjects: state.archivedProjects.map((item) =>
          item.id === updated.id ? updated : item,
        ),
        error: null,
      }));
      return true;
    } catch (error) {
      set({ error: errorMessage(error) });
      return false;
    }
  },

  archiveProject: async (id) => {
    if (!activeClient) return false;
    try {
      const updated = await activeClient.setProjectArchived(id, true);
      set((state) => {
        const nextProjects = state.projects.filter((item) => item.id !== id);
        const nextArchived = sortProjects([
          ...state.archivedProjects.filter((item) => item.id !== id),
          updated,
        ]);
        return {
          projects: nextProjects,
          archivedProjects: nextArchived,
          selectedProjectId: reconcileSelectedProjectId(nextProjects, state.selectedProjectId),
          conflict: state.conflict?.projectId === id ? null : state.conflict,
          error: null,
        };
      });
      return true;
    } catch (error) {
      set({ error: errorMessage(error) });
      return false;
    }
  },

  unarchiveProject: async (id) => {
    if (!activeClient) return false;
    try {
      const updated = await activeClient.setProjectArchived(id, false);
      set((state) => {
        const nextArchived = state.archivedProjects.filter((item) => item.id !== id);
        const nextProjects = sortProjects([
          ...state.projects.filter((item) => item.id !== id),
          updated,
        ]);
        writeSelectedProjectId(updated.id);
        return {
          projects: nextProjects,
          archivedProjects: nextArchived,
          selectedProjectId: updated.id,
          error: null,
        };
      });
      return true;
    } catch (error) {
      set({ error: errorMessage(error) });
      return false;
    }
  },

  deleteProject: async (id) => {
    if (!activeClient) return false;
    try {
      await activeClient.deleteProject(id);
      set((state) => {
        const nextProjects = state.projects.filter((item) => item.id !== id);
        const nextArchived = state.archivedProjects.filter((item) => item.id !== id);
        const nextSnapshots = { ...state.seenSnapshots };
        delete nextSnapshots[id];
        writeSeenProjectSnapshots(nextSnapshots);
        return {
          projects: nextProjects,
          archivedProjects: nextArchived,
          selectedProjectId: reconcileSelectedProjectId(nextProjects, state.selectedProjectId),
          seenSnapshots: nextSnapshots,
          conflict: state.conflict?.projectId === id ? null : state.conflict,
          error: null,
        };
      });
      return true;
    } catch (error) {
      set({ error: errorMessage(error) });
      return false;
    }
  },

  toggleTaskStatus: async (projectId, lineIndex) => {
    const project = get().projects.find((item) => item.id === projectId);
    if (!project) return;
    const nextContent = setLineTaskStatus(project.content, lineIndex, null, {
      now: new Date(),
      fallbackCreatedAt: project.created_at,
    });
    if (nextContent === project.content) return;
    await get().saveProjectContent(projectId, nextContent);
  },

  saveProjectContent: async (projectId, rawContent, options = {}) => {
    const project = get().projects.find((item) => item.id === projectId);
    if (!project) return false;
    const stampedContent = stampNewTaskDates(project.content, rawContent);

    // Optimistically apply the change client-side immediately so clicks and saves have zero delay.
    const optimisticSender = activeClient?.sender ?? get().config.sender;
    set((state) => {
      const nextProjects = state.projects.map((item) =>
        item.id === projectId
          ? { ...item, content: stampedContent, updated_by: optimisticSender }
          : item,
      );
      const nextSnapshots: KapaSeenProjectSnapshots = {
        ...state.seenSnapshots,
        [projectId]: stampedContent,
      };
      writeSeenProjectSnapshots(nextSnapshots);
      return {
        projects: nextProjects,
        seenSnapshots: nextSnapshots,
        error: null,
        conflict: state.conflict?.projectId === projectId ? null : state.conflict,
      };
    });

    if (!activeClient) return false;

    if (inFlightSaves.has(projectId)) {
      const existing = queuedSaves.get(projectId);
      queuedSaves.set(projectId, {
        content: stampedContent,
        force: Boolean(options.force || existing?.force),
      });
      return true;
    }

    inFlightSaves.add(projectId);
    let currentContent = stampedContent;
    let currentForce = Boolean(options.force);
    let expectedUpdatedAt: string | null = project.updated_at;
    let lastSuccess = true;

    set({ savingProjectId: projectId });
    try {
      while (true) {
        const result = await activeClient.updateProjectContent(projectId, currentContent, {
          expectedUpdatedAt: currentForce ? null : expectedUpdatedAt,
        });
        if (result.conflict) {
          queuedSaves.delete(projectId);
          if (result.latest) {
            set({
              savingProjectId: null,
              conflict: {
                projectId,
                draftContent: currentContent,
                latestProject: result.latest,
              },
            });
          } else {
            set({ savingProjectId: null, error: m(msg`Project was removed remotely.`) });
          }
          lastSuccess = false;
          break;
        }

        if (result.project) {
          expectedUpdatedAt = result.project.updated_at;
        }

        const nextQueued = queuedSaves.get(projectId);
        if (nextQueued) {
          queuedSaves.delete(projectId);
          currentContent = nextQueued.content;
          currentForce = nextQueued.force;
          continue;
        }

        if (result.project) {
          const updated = result.project;
          set((state) => {
            const nextProjects = state.projects.map((item) =>
              item.id === updated.id ? updated : item,
            );
            const nextSnapshots: KapaSeenProjectSnapshots = {
              ...state.seenSnapshots,
              [updated.id]: updated.content,
            };
            writeSeenProjectSnapshots(nextSnapshots);
            return {
              projects: nextProjects,
              seenSnapshots: nextSnapshots,
              savingProjectId: null,
              conflict: null,
            };
          });
        } else {
          set({ savingProjectId: null });
        }
        break;
      }
      return lastSuccess;
    } catch (error) {
      queuedSaves.delete(projectId);
      set({ savingProjectId: null, error: errorMessage(error) });
      return false;
    } finally {
      inFlightSaves.delete(projectId);
    }
  },

  resolveConflictKeepMine: async () => {
    const { conflict } = get();
    if (!conflict) return false;
    return get().saveProjectContent(conflict.projectId, conflict.draftContent, { force: true });
  },

  resolveConflictUseLatest: () => {
    const { conflict } = get();
    if (!conflict) return;
    const latest = conflict.latestProject;
    set((state) => ({
      projects: state.projects.map((item) => (item.id === latest.id ? latest : item)),
      conflict: null,
    }));
  },

  sendMessage: async ({ body, files }) => {
    if (!activeClient) return false;
    set({ sendingMessage: true, error: null });
    try {
      const created = await activeClient.sendMessage({ body, files });
      if (created) {
        set((state) => {
          const exists = state.messages.some((item) => item.id === created.id);
          const nextMessages = exists
            ? state.messages.map((item) => (item.id === created.id ? created : item))
            : sortMessages([...state.messages, created]);
          writeMessagesLastSeenAt(created.created_at);
          return {
            messages: nextMessages,
            messagesLastSeenAt: created.created_at,
            sendingMessage: false,
          };
        });
      } else {
        set({ sendingMessage: false });
      }
      return true;
    } catch (error) {
      set({ sendingMessage: false, error: errorMessage(error) });
      return false;
    }
  },

  deleteMessage: async (message) => {
    if (!activeClient) return false;
    try {
      await activeClient.deleteMessage(message);
      set((state) => ({
        messages: state.messages.filter((item) => item.id !== message.id),
        error: null,
      }));
      return true;
    } catch (error) {
      set({ error: errorMessage(error) });
      return false;
    }
  },

  deleteAttachment: async (message, attachmentPath) => {
    if (!activeClient) return false;
    try {
      const updated = await activeClient.deleteAttachment(message, attachmentPath);
      set((state) => ({
        messages: updated
          ? state.messages.map((item) => (item.id === updated.id ? updated : item))
          : state.messages.filter((item) => item.id !== message.id),
        error: null,
      }));
      return true;
    } catch (error) {
      set({ error: errorMessage(error) });
      return false;
    }
  },

  getSignedUrl: async (path) => {
    if (!activeClient) return null;
    try {
      return await activeClient.getSignedUrl(path);
    } catch {
      return null;
    }
  },
}));

export function selectProjectUnseenTaskKeys(
  project: KapaProjectRow | undefined,
  seenSnapshots: KapaSeenProjectSnapshots,
): Set<string> {
  if (!project) return new Set();
  return computeUnseenTaskKeys(project.content, seenSnapshots[project.id]);
}

export function selectHasProjectUnseenUpdates(
  project: KapaProjectRow,
  seenSnapshots: KapaSeenProjectSnapshots,
): boolean {
  return computeUnseenTaskKeys(project.content, seenSnapshots[project.id]).size > 0;
}

export function selectHasAnyUnseenUpdates(
  state: Pick<
    KapaStoreState,
    "projects" | "seenSnapshots" | "messages" | "messagesLastSeenAt" | "config"
  >,
): boolean {
  for (const project of state.projects) {
    if (selectHasProjectUnseenUpdates(project, state.seenSnapshots)) {
      return true;
    }
  }
  return hasUnseenMessages(state.messages, state.messagesLastSeenAt, state.config.sender);
}
