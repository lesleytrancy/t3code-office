import { cn } from "~/lib/utils";

/**
 * Luminous blue unseen-update indicator.
 * Uses a static radial glow rather than a continuous animation to avoid GPU repaints.
 */
export function KapaUnseenDot({
  className,
  size = "sm",
  title = "Unseen update",
}: {
  readonly className?: string;
  readonly size?: "xs" | "sm";
  readonly title?: string;
}) {
  return (
    <span
      aria-label={title}
      title={title}
      data-kapa-unseen-dot="true"
      className={cn(
        "inline-block shrink-0 rounded-full bg-sky-500 ring-2 ring-sky-400/35 shadow-[0_0_8px_2px_rgba(56,189,248,0.65)]",
        size === "xs" ? "size-1.5" : "size-2",
        className,
      )}
    />
  );
}
