import {
  DownloadIcon,
  FileIcon,
  PaperclipIcon,
  SendHorizontalIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import {
  type ClipboardEvent as ReactClipboardEvent,
  type DragEvent as ReactDragEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  useEffect,
  useRef,
  useState,
} from "react";

import { Button } from "~/components/ui/button";
import {
  ChatBubble,
  ChatBubbleAction,
  ChatBubbleAvatar,
  ChatBubbleMessage,
  ChatBubbleTimestamp,
  ChatInput,
  ChatMessageList,
} from "~/components/ui/chat";
import { ScrollArea } from "~/components/ui/scroll-area";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import type { KapaMessageAttachment, KapaMessageRow } from "~/kapa/kapaClient";
import { useKapaStore } from "~/kapa/kapaStore";
import { cn } from "~/lib/utils";

function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatMessageTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function isImageMime(mimeType: string): boolean {
  return mimeType.toLowerCase().startsWith("image/");
}

function KapaAttachmentItem({
  message,
  attachment,
  onDeleteAttachment,
}: {
  readonly message: KapaMessageRow;
  readonly attachment: KapaMessageAttachment;
  readonly onDeleteAttachment: (message: KapaMessageRow, path: string) => void;
}) {
  const getSignedUrl = useKapaStore((state) => state.getSignedUrl);
  const [signedUrl, setSignedUrl] = useState<string | null>(null);
  const [removing, setRemoving] = useState(false);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- resolves a signed Supabase Storage URL for this attachment
  useEffect(() => {
    let cancelled = false;
    void getSignedUrl(attachment.path).then((url) => {
      if (!cancelled) setSignedUrl(url);
    });
    return () => {
      cancelled = true;
    };
  }, [attachment.path, getSignedUrl]);

  const handleRemove = () => {
    if (removing) return;
    setRemoving(true);
    onDeleteAttachment(message, attachment.path);
  };

  if (isImageMime(attachment.mime_type)) {
    return (
      <div className="group/att relative mt-1.5 overflow-hidden rounded-lg border border-border/60 bg-background/60">
        {signedUrl ? (
          <a href={signedUrl} target="_blank" rel="noopener noreferrer" className="block">
            <img
              src={signedUrl}
              alt={attachment.name}
              loading="lazy"
              className="max-h-72 max-w-full rounded-lg object-contain"
            />
          </a>
        ) : (
          <div className="flex h-24 w-36 items-center justify-center text-[11px] text-muted-foreground">
            Loading image…
          </div>
        )}
        <button
          type="button"
          aria-label={`Remove ${attachment.name}`}
          disabled={removing}
          onClick={handleRemove}
          className="absolute top-1 right-1 flex size-5 cursor-pointer items-center justify-center rounded-full bg-background/85 text-muted-foreground opacity-0 shadow-xs ring-1 ring-border/70 transition-opacity group-hover/att:opacity-100 hover:text-destructive"
        >
          <XIcon className="size-3" />
        </button>
      </div>
    );
  }

  return (
    <div className="group/att mt-1.5 flex items-center gap-2 rounded-lg border border-border/60 bg-background/60 px-2 py-1 text-[11px]">
      <FileIcon className="size-3.5 shrink-0 text-muted-foreground" />
      <div className="min-w-0 flex-1">
        {signedUrl ? (
          <a
            href={signedUrl}
            target="_blank"
            rel="noopener noreferrer"
            download={attachment.name}
            className="flex items-center gap-1 truncate font-medium text-foreground hover:underline"
          >
            <span className="truncate">{attachment.name}</span>
            <DownloadIcon className="size-3 shrink-0 text-muted-foreground" />
          </a>
        ) : (
          <span className="truncate text-muted-foreground">{attachment.name}</span>
        )}
        <div className="text-[10px] text-muted-foreground">{formatFileSize(attachment.size)}</div>
      </div>
      <button
        type="button"
        aria-label={`Remove ${attachment.name}`}
        disabled={removing}
        onClick={handleRemove}
        className="flex size-5 shrink-0 cursor-pointer items-center justify-center rounded text-muted-foreground opacity-0 transition-opacity group-hover/att:opacity-100 hover:text-destructive"
      >
        <XIcon className="size-3" />
      </button>
    </div>
  );
}

export function KapaGlobalChat() {
  const messages = useKapaStore((state) => state.messages);
  const localSender = useKapaStore((state) => state.config.sender);
  const sendingMessage = useKapaStore((state) => state.sendingMessage);

  const sendMessage = useKapaStore((state) => state.sendMessage);
  const deleteMessage = useKapaStore((state) => state.deleteMessage);
  const deleteAttachment = useKapaStore((state) => state.deleteAttachment);

  const [body, setBody] = useState("");
  const [stagedFiles, setStagedFiles] = useState<readonly File[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const bottomAnchorRef = useRef<HTMLDivElement | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- scrolls the message list to the latest message when new messages arrive
  useEffect(() => {
    bottomAnchorRef.current?.scrollIntoView({ behavior: "auto", block: "end" });
  }, [messages.length]);

  const appendFiles = (incoming: FileList | readonly File[] | null) => {
    if (!incoming) return;
    const list = Array.from(incoming).filter((file) => file.size >= 0);
    if (list.length === 0) return;
    setStagedFiles((current) => [...current, ...list]);
  };

  const removeStagedFile = (index: number) => {
    setStagedFiles((current) => current.filter((_, idx) => idx !== index));
  };

  const handleSend = async () => {
    const trimmed = body.trim();
    if ((!trimmed && stagedFiles.length === 0) || sendingMessage) return;
    const filesToSend = stagedFiles;
    const ok = await sendMessage({ body: trimmed, files: filesToSend });
    if (ok) {
      setBody("");
      setStagedFiles([]);
    }
  };

  const handleInputKeyDown = (event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void handleSend();
    }
  };

  const handlePaste = (event: ReactClipboardEvent<HTMLTextAreaElement>) => {
    const items = event.clipboardData?.items;
    if (!items) return;
    const pastedFiles: File[] = [];
    for (const item of Array.from(items)) {
      if (item.kind === "file") {
        const file = item.getAsFile();
        if (file) pastedFiles.push(file);
      }
    }
    if (pastedFiles.length > 0) {
      appendFiles(pastedFiles);
    }
  };

  const handleDragOver = (event: ReactDragEvent<HTMLDivElement>) => {
    if (event.dataTransfer.types.includes("Files")) {
      event.preventDefault();
      setDragOver(true);
    }
  };

  const handleDragLeave = (event: ReactDragEvent<HTMLDivElement>) => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
      setDragOver(false);
    }
  };

  const handleDrop = (event: ReactDragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragOver(false);
    if (event.dataTransfer.files.length > 0) {
      appendFiles(event.dataTransfer.files);
    }
  };

  return (
    <section
      aria-label="Messages"
      data-kapa-chat-section="true"
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className={cn(
        "flex min-h-0 flex-1 flex-col bg-background transition-colors",
        dragOver && "ring-2 ring-inset ring-sky-500/60 bg-sky-500/5",
      )}
    >
      <ScrollArea className="min-h-0 flex-1">
        <div className="flex min-h-full flex-col justify-end">
          {messages.length === 0 ? (
            <div className="flex items-center justify-center px-6 py-10 text-center text-xs text-muted-foreground">
              No messages yet. Drop a file, paste an image, or say hello.
            </div>
          ) : (
            <ChatMessageList className="pt-16 pb-3">
              {messages.map((message) => {
                const isMine = message.sender === localSender;
                const variant = isMine ? "sent" : "received";
                return (
                  <ChatBubble key={message.id} variant={variant}>
                    <ChatBubbleAvatar fallback={message.sender || "?"} variant={variant} />
                    <div
                      className={cn(
                        "flex min-w-0 flex-col gap-0.5",
                        isMine ? "items-end" : "items-start",
                      )}
                    >
                      <div className="flex items-center gap-1.5 px-1">
                        <span className="text-[11px] font-medium text-muted-foreground">
                          {message.sender}
                        </span>
                        <ChatBubbleTimestamp timestamp={formatMessageTime(message.created_at)} />
                      </div>
                      <div className="flex items-center gap-1">
                        {isMine ? (
                          <div className="opacity-0 transition-opacity group-hover/bubble:opacity-100">
                            <ChatBubbleAction
                              label="Delete message"
                              icon={
                                <Trash2Icon className="size-3 text-muted-foreground hover:text-destructive" />
                              }
                              onClick={() => {
                                void deleteMessage(message);
                              }}
                            />
                          </div>
                        ) : null}
                        <ChatBubbleMessage variant={variant}>
                          {message.body ? (
                            <div className="whitespace-pre-wrap">{message.body}</div>
                          ) : null}
                          {message.attachments.map((attachment) => (
                            <KapaAttachmentItem
                              key={attachment.path}
                              message={message}
                              attachment={attachment}
                              onDeleteAttachment={(msg, path) => {
                                void deleteAttachment(msg, path);
                              }}
                            />
                          ))}
                        </ChatBubbleMessage>
                        {!isMine ? (
                          <div className="opacity-0 transition-opacity group-hover/bubble:opacity-100">
                            <ChatBubbleAction
                              label="Delete message"
                              icon={
                                <Trash2Icon className="size-3 text-muted-foreground hover:text-destructive" />
                              }
                              onClick={() => {
                                void deleteMessage(message);
                              }}
                            />
                          </div>
                        ) : null}
                      </div>
                    </div>
                  </ChatBubble>
                );
              })}
              <div ref={bottomAnchorRef} />
            </ChatMessageList>
          )}
        </div>
      </ScrollArea>

      {/* Staged attachments */}
      {stagedFiles.length > 0 ? (
        <div className="mx-2.5 mb-1.5 flex shrink-0 flex-wrap gap-1.5">
          {stagedFiles.map((file, idx) => (
            <span
              key={`${file.name}-${file.size}-${idx}`}
              className="inline-flex max-w-44 items-center gap-1 rounded-lg border border-border/60 bg-card px-2 py-0.5 text-[11px] text-foreground shadow-2xs"
            >
              <FileIcon className="size-3 shrink-0 text-muted-foreground" />
              <span className="truncate">{file.name}</span>
              <button
                type="button"
                aria-label={`Remove ${file.name}`}
                onClick={() => removeStagedFile(idx)}
                className="cursor-pointer text-muted-foreground hover:text-foreground"
              >
                <XIcon className="size-3" />
              </button>
            </span>
          ))}
        </div>
      ) : null}

      {/* Floating rounded composer */}
      <div className="mx-2.5 mb-2.5 flex shrink-0 items-center gap-1.5 rounded-2xl border border-border/70 bg-card/85 px-2 py-1.5 shadow-xs backdrop-blur-sm">
        <input
          ref={fileInputRef}
          type="file"
          multiple
          className="hidden"
          onChange={(event) => {
            appendFiles(event.target.files);
            event.target.value = "";
          }}
        />
        <SharedTooltipTrigger
          render={
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label="Attach files"
              onClick={() => fileInputRef.current?.click()}
            />
          }
          label="Attach files (or paste / drag-and-drop)"
          side="top"
        >
          <PaperclipIcon className="size-3.5" />
        </SharedTooltipTrigger>

        <ChatInput
          placeholder="Message… (paste or drop files)"
          value={body}
          disabled={sendingMessage}
          onChange={(event) => setBody(event.target.value)}
          onKeyDown={handleInputKeyDown}
          onPaste={handlePaste}
        />

        <SharedTooltipTrigger
          render={
            <Button
              type="button"
              variant="default"
              size="icon-xs"
              aria-label="Send message"
              disabled={sendingMessage || (!body.trim() && stagedFiles.length === 0)}
              onClick={() => void handleSend()}
            />
          }
          label="Send message"
          side="top"
        >
          <SendHorizontalIcon className="size-3.5" />
        </SharedTooltipTrigger>
      </div>
    </section>
  );
}
