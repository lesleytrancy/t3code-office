import { cva, type VariantProps } from "class-variance-authority";
import type { ComponentProps, ReactNode } from "react";

import { cn } from "~/lib/utils";
import { Button } from "./button";

const chatBubbleVariant = cva("group/bubble relative flex max-w-[92%] items-end gap-2.5", {
  variants: {
    variant: {
      received: "self-start",
      sent: "flex-row-reverse self-end",
    },
    layout: {
      default: "",
      compact: "max-w-full",
    },
  },
  defaultVariants: {
    variant: "received",
    layout: "default",
  },
});

export function ChatMessageList({ className, children, ...props }: ComponentProps<"div">) {
  return (
    <div
      data-slot="chat-message-list"
      className={cn("flex flex-col gap-3.5 px-3.5 py-3", className)}
      {...props}
    >
      {children}
    </div>
  );
}

export function ChatBubble({
  className,
  variant,
  layout,
  children,
  ...props
}: ComponentProps<"div"> & VariantProps<typeof chatBubbleVariant>) {
  return (
    <div
      data-slot="chat-bubble"
      className={cn(chatBubbleVariant({ variant, layout, className }))}
      {...props}
    >
      {children}
    </div>
  );
}

export function ChatBubbleAvatar({
  fallback,
  variant = "received",
  className,
}: {
  readonly fallback: string;
  readonly variant?: "sent" | "received";
  readonly className?: string;
}) {
  return (
    <div
      data-slot="chat-bubble-avatar"
      aria-hidden="true"
      className={cn(
        "flex size-7 shrink-0 items-center justify-center rounded-full border text-[11px] font-semibold uppercase select-none",
        variant === "sent"
          ? "border-primary/25 bg-primary/12 text-primary"
          : "border-border/70 bg-muted text-muted-foreground",
        className,
      )}
    >
      {fallback.slice(0, 2)}
    </div>
  );
}

const chatBubbleMessageVariants = cva("rounded-2xl px-4 py-3 text-sm leading-relaxed break-words", {
  variants: {
    variant: {
      received: "border border-border/60 bg-card text-card-foreground",
      sent: "border border-primary/20 bg-primary/10 text-foreground",
    },
  },
  defaultVariants: {
    variant: "received",
  },
});

export function ChatBubbleMessage({
  className,
  variant,
  children,
  ...props
}: ComponentProps<"div"> & VariantProps<typeof chatBubbleMessageVariants>) {
  return (
    <div
      data-slot="chat-bubble-message"
      className={cn(chatBubbleMessageVariants({ variant, className }))}
      {...props}
    >
      {children}
    </div>
  );
}

export function ChatBubbleTimestamp({
  timestamp,
  className,
}: {
  readonly timestamp: string;
  readonly className?: string;
}) {
  return (
    <span
      data-slot="chat-bubble-timestamp"
      className={cn("text-[11px] text-muted-foreground/75 tabular-nums", className)}
    >
      {timestamp}
    </span>
  );
}

export function ChatBubbleAction({
  icon,
  label,
  onClick,
  disabled,
}: {
  readonly icon: ReactNode;
  readonly label: string;
  readonly onClick: () => void;
  readonly disabled?: boolean;
}) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-xs"
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
    >
      {icon}
    </Button>
  );
}

export function ChatInput({ className, ...props }: ComponentProps<"textarea">) {
  return (
    <textarea
      data-slot="chat-input"
      rows={1}
      className={cn(
        "max-h-28 min-h-7 w-full resize-none bg-transparent px-2 py-1 text-xs leading-5 text-foreground placeholder:text-muted-foreground/70 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50",
        className,
      )}
      {...props}
    />
  );
}
