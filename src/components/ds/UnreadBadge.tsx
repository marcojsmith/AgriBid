import { cn } from "@/lib/utils";

interface UnreadBadgeProps {
  /** The unread count. Nothing renders at 0. */
  count: number;
  /** The count is at or over the cap: show "99+". */
  capped?: boolean;
  className?: string;
}

/**
 * The solid pill on the bell showing how many notices are unread. It is
 * hidden from assistive technology because the bell button carries the count
 * in its accessible name.
 *
 * @param props - Component props
 * @param props.count - The unread count
 * @param props.capped - Show "99+" instead of the count
 * @param props.className - Extra classes merged onto the badge
 * @returns The badge, or null at zero
 */
export function UnreadBadge({
  count,
  capped = false,
  className,
}: UnreadBadgeProps) {
  if (count <= 0 && !capped) return null;
  return (
    <span
      data-slot="unread-badge"
      aria-hidden="true"
      className={cn(
        "inline-flex h-4.5 min-w-4.5 items-center justify-center rounded-full bg-primary px-1.5 text-xs font-semibold text-primary-foreground tabular-nums",
        className
      )}
    >
      {capped ? "99+" : String(count)}
    </span>
  );
}
