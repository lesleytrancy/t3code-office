import {
  createClient,
  type RealtimePostgresChangesPayload,
  type SupabaseClient,
} from "@supabase/supabase-js";
import { randomUUID } from "~/lib/utils";

const KAPA_ATTACHMENTS_BUCKET = "chat-attachments";
const SIGNED_URL_TTL_SECONDS = 3600;
const SIGNED_URL_CACHE_MS = 50 * 60 * 1000;

export const DEFAULT_KAPA_PROJECT_TEMPLATE = [
  "# Overview",
  "",
  "## Functions",
  "1 [] First high-priority task to build",
  "  Optional note or description indented underneath",
  "2 [/] Task currently in progress",
  "",
  "## Ideas",
  "- Plain bullet notes stay bullets",
  "",
  "## Bugs",
  "4 [x] Completed issue",
  "",
].join("\n");

export interface KapaProjectRow {
  readonly id: string;
  readonly slug: string;
  readonly name: string;
  readonly content: string;
  readonly updated_by: string;
  readonly position: number;
  readonly archived: boolean;
  readonly created_at: string;
  readonly updated_at: string;
}

export interface KapaMessageAttachment {
  readonly path: string;
  readonly name: string;
  readonly mime_type: string;
  readonly size: number;
}

export interface KapaMessageRow {
  readonly id: string;
  readonly sender: string;
  readonly body: string;
  readonly attachments: readonly KapaMessageAttachment[];
  readonly reply_to_id: string | null;
  readonly edited_at: string | null;
  readonly created_at: string;
  readonly updated_at: string;
}

export interface KapaPresenceEntry {
  readonly sender?: string;
  readonly editingProjectId?: string | null;
}

export interface KapaConfig {
  readonly configured: boolean;
  readonly missing: readonly string[];
  readonly url: string;
  readonly anonKey: string;
  readonly email: string;
  readonly password: string;
  readonly sender: string;
}

export type KapaUpdateProjectResult =
  | { readonly conflict: false; readonly project: KapaProjectRow | null }
  | { readonly conflict: true; readonly latest: KapaProjectRow | null };

export interface KapaRealtimeHandle {
  readonly setEditingProject: (editingProjectId: string | null) => void;
  readonly unsubscribe: () => void;
}

export interface KapaClient {
  readonly supabase: SupabaseClient;
  readonly sender: string;
  readonly clientId: string;
  readonly listProjects: () => Promise<KapaProjectRow[]>;
  readonly createProject: (name: string, content?: string) => Promise<KapaProjectRow>;
  readonly renameProject: (id: string, name: string) => Promise<KapaProjectRow>;
  readonly setProjectArchived: (id: string, archived: boolean) => Promise<KapaProjectRow>;
  readonly updateProjectContent: (
    id: string,
    content: string,
    options?: { readonly expectedUpdatedAt?: string | null },
  ) => Promise<KapaUpdateProjectResult>;
  readonly deleteProject: (id: string) => Promise<void>;
  readonly listMessages: (limit?: number) => Promise<KapaMessageRow[]>;
  readonly sendMessage: (input: {
    readonly sender?: string;
    readonly body?: string;
    readonly files?: readonly File[];
  }) => Promise<KapaMessageRow | null>;
  readonly deleteMessage: (message: KapaMessageRow) => Promise<void>;
  readonly deleteAttachment: (
    message: KapaMessageRow,
    attachmentPath: string,
  ) => Promise<KapaMessageRow | null>;
  readonly getSignedUrl: (path: string) => Promise<string>;
  readonly subscribe: (handlers: {
    readonly onProject?: (payload: RealtimePostgresChangesPayload<KapaProjectRow>) => void;
    readonly onMessage?: (payload: RealtimePostgresChangesPayload<KapaMessageRow>) => void;
    readonly onPresence?: (others: readonly KapaPresenceEntry[]) => void;
    readonly onStatus?: (status: string) => void;
  }) => KapaRealtimeHandle;
}

function slugifyProject(name: string): string {
  const base = String(name ?? "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return base || `project-${Date.now().toString(36)}`;
}

function sanitizeFilename(name: string): string {
  const cleaned = String(name ?? "file")
    .trim()
    .replace(/[^a-zA-Z0-9._-]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return cleaned.slice(0, 120) || "file";
}

const DEFAULT_KAPA_SENDER = "lesley";

export function loadKapaConfig(): KapaConfig {
  const env = import.meta.env;
  const url = (env.VITE_SUPABASE_URL ?? "").trim();
  const anonKey = (env.VITE_SUPABASE_ANON_KEY ?? "").trim();
  const email = (env.VITE_SUPABASE_EMAIL ?? "").trim();
  const password = (env.VITE_SUPABASE_PASSWORD ?? "").trim();
  const rawSender = (env.VITE_COLLAB_SENDER ?? "").trim();
  const sender = !rawSender || rawSender.toLowerCase() === "me" ? DEFAULT_KAPA_SENDER : rawSender;
  const missing: string[] = [];
  if (!url) missing.push("SUPABASE_URL");
  if (!anonKey) missing.push("SUPABASE_ANON_KEY");
  if (!email) missing.push("SUPABASE_EMAIL");
  if (!password) missing.push("SUPABASE_PASSWORD");
  return {
    configured: missing.length === 0,
    missing,
    url,
    anonKey,
    email,
    password,
    sender,
  };
}

function normalizeMessageRow(row: KapaMessageRow): KapaMessageRow {
  return {
    ...row,
    attachments: Array.isArray(row.attachments) ? row.attachments : [],
  };
}

export async function createKapaClient(config: KapaConfig): Promise<KapaClient> {
  let baseUrl = String(config.url ?? "").trim();
  try {
    if (baseUrl) baseUrl = new URL(baseUrl).origin;
  } catch {}

  const supabase = createClient(baseUrl, config.anonKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
    },
  });

  const { data: sessionData } = await supabase.auth.getSession();
  if (!sessionData?.session) {
    const { error } = await supabase.auth.signInWithPassword({
      email: config.email,
      password: config.password,
    });
    if (error) {
      throw new Error(`Supabase sign-in failed: ${error.message}`);
    }
  }

  const signedUrlCache = new Map<string, { readonly url: string; readonly expiresAt: number }>();
  const sender = config.sender || DEFAULT_KAPA_SENDER;
  const clientId = randomUUID().slice(0, 8);

  async function getSignedUrl(path: string): Promise<string> {
    const cached = signedUrlCache.get(path);
    if (cached && cached.expiresAt > Date.now()) return cached.url;
    const { data, error } = await supabase.storage
      .from(KAPA_ATTACHMENTS_BUCKET)
      .createSignedUrl(path, SIGNED_URL_TTL_SECONDS);
    if (error) throw error;
    signedUrlCache.set(path, {
      url: data.signedUrl,
      expiresAt: Date.now() + SIGNED_URL_CACHE_MS,
    });
    return data.signedUrl;
  }

  return {
    supabase,
    sender,
    clientId,

    async listProjects() {
      const { data, error } = await supabase
        .from("projects")
        .select("*")
        .order("position", { ascending: true })
        .order("created_at", { ascending: true });
      if (error) throw error;
      return (data ?? []) as KapaProjectRow[];
    },

    async createProject(name, content = DEFAULT_KAPA_PROJECT_TEMPLATE) {
      const trimmed = String(name ?? "").trim();
      if (!trimmed) throw new Error("Project name is required.");
      const slug = slugifyProject(trimmed);
      const { data, error } = await supabase
        .from("projects")
        .insert({
          slug,
          name: trimmed,
          content: String(content ?? ""),
          updated_by: sender,
          position: Date.now(),
        })
        .select("*")
        .single();
      if (error) throw error;
      return data as KapaProjectRow;
    },

    async renameProject(id, name) {
      const trimmed = String(name ?? "").trim();
      if (!trimmed) throw new Error("Project name is required.");
      const { data, error } = await supabase
        .from("projects")
        .update({ name: trimmed, updated_by: sender })
        .eq("id", id)
        .select("*")
        .single();
      if (error) throw error;
      return data as KapaProjectRow;
    },

    async setProjectArchived(id, archived) {
      const { data, error } = await supabase
        .from("projects")
        .update({ archived, updated_by: sender })
        .eq("id", id)
        .select("*")
        .single();
      if (error) throw error;
      return data as KapaProjectRow;
    },

    async updateProjectContent(id, content, options = {}) {
      let query = supabase
        .from("projects")
        .update({ content: String(content ?? ""), updated_by: sender })
        .eq("id", id);
      if (options.expectedUpdatedAt) {
        query = query.eq("updated_at", options.expectedUpdatedAt);
      }
      const { data, error } = await query.select("*").maybeSingle();
      if (error) throw error;
      if (!data && options.expectedUpdatedAt) {
        const { data: latest } = await supabase
          .from("projects")
          .select("*")
          .eq("id", id)
          .maybeSingle();
        return { conflict: true, latest: (latest as KapaProjectRow | null) ?? null };
      }
      return { conflict: false, project: (data as KapaProjectRow | null) ?? null };
    },

    async deleteProject(id) {
      const { error } = await supabase.from("projects").delete().eq("id", id);
      if (error) throw error;
    },

    async listMessages(limit = 100) {
      const { data, error } = await supabase
        .from("messages")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(limit);
      if (error) throw error;
      return ((data ?? []) as KapaMessageRow[]).map(normalizeMessageRow).reverse();
    },

    async sendMessage({ sender: overrideSender, body = "", files = [] }) {
      const trimmed = String(body ?? "").trim();
      const fileList = Array.from(files ?? []);
      if (!trimmed && fileList.length === 0) return null;

      const messageId = randomUUID();
      const attachments: KapaMessageAttachment[] = [];
      try {
        for (const file of fileList) {
          const safeName = sanitizeFilename(file.name);
          const storagePath = `messages/${messageId}/${randomUUID()}-${safeName}`;
          const { error: uploadError } = await supabase.storage
            .from(KAPA_ATTACHMENTS_BUCKET)
            .upload(storagePath, file, {
              contentType: file.type || "application/octet-stream",
              upsert: false,
            });
          if (uploadError) throw uploadError;
          attachments.push({
            path: storagePath,
            name: file.name || safeName,
            mime_type: file.type || "application/octet-stream",
            size: file.size || 0,
          });
        }

        const { data, error } = await supabase
          .from("messages")
          .insert({
            id: messageId,
            sender: overrideSender || sender,
            body: trimmed,
            attachments,
          })
          .select("*")
          .single();
        if (error) throw error;
        return normalizeMessageRow(data as KapaMessageRow);
      } catch (error) {
        if (attachments.length > 0) {
          await supabase.storage
            .from(KAPA_ATTACHMENTS_BUCKET)
            .remove(attachments.map((item) => item.path))
            .catch(() => {});
        }
        throw error;
      }
    },

    async deleteMessage(message) {
      const paths = Array.isArray(message.attachments)
        ? message.attachments.map((item) => item.path).filter(Boolean)
        : [];
      if (paths.length > 0) {
        const { error: storageError } = await supabase.storage
          .from(KAPA_ATTACHMENTS_BUCKET)
          .remove(paths);
        if (storageError) throw storageError;
        for (const path of paths) signedUrlCache.delete(path);
      }
      const { error } = await supabase.from("messages").delete().eq("id", message.id);
      if (error) throw error;
    },

    async deleteAttachment(message, attachmentPath) {
      const { error: storageError } = await supabase.storage
        .from(KAPA_ATTACHMENTS_BUCKET)
        .remove([attachmentPath]);
      if (storageError) throw storageError;
      signedUrlCache.delete(attachmentPath);
      const remaining = (message.attachments ?? []).filter((item) => item.path !== attachmentPath);
      if (remaining.length === 0 && !String(message.body ?? "").trim()) {
        const { error } = await supabase.from("messages").delete().eq("id", message.id);
        if (error) throw error;
        return null;
      }
      const { data, error } = await supabase
        .from("messages")
        .update({ attachments: remaining, edited_at: new Date().toISOString() })
        .eq("id", message.id)
        .select("*")
        .single();
      if (error) throw error;
      return normalizeMessageRow(data as KapaMessageRow);
    },

    getSignedUrl,

    subscribe({ onProject, onMessage, onPresence, onStatus }) {
      const channel = supabase
        .channel("collab-sync-shared", {
          config: { presence: { key: clientId } },
        })
        .on("postgres_changes", { event: "*", schema: "public", table: "projects" }, (payload) =>
          onProject?.(payload as RealtimePostgresChangesPayload<KapaProjectRow>),
        )
        .on("postgres_changes", { event: "*", schema: "public", table: "messages" }, (payload) =>
          onMessage?.(payload as RealtimePostgresChangesPayload<KapaMessageRow>),
        )
        .on("presence", { event: "sync" }, () => {
          const state = channel.presenceState<KapaPresenceEntry>();
          const others = Object.entries(state)
            .filter(([key]) => key !== clientId)
            .flatMap(([, entries]) => entries ?? []);
          onPresence?.(others);
        })
        .subscribe((status) => {
          onStatus?.(status);
          if (status === "SUBSCRIBED") {
            void channel.track({ sender, editingProjectId: null }).catch(() => {});
          }
        });

      return {
        setEditingProject(editingProjectId) {
          void channel
            .track({ sender, editingProjectId: editingProjectId ?? null })
            .catch(() => {});
        },
        unsubscribe() {
          void supabase.removeChannel(channel);
        },
      };
    },
  };
}
