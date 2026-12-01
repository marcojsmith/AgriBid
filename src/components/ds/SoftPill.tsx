import type { HTMLAttributes, ReactNode } from "react";
import type { LucideIcon } from "lucide-react";

import { cn } from "@/lib/utils";

/** The colour of a soft pill. */
export type PillTone = "ok" | "warn" | "urgent" | "sold" | "passed" | "outline";

/**
 * The colour classes of a tone.
 *
 * @param tone - The tone
 * @returns Background and text classes
 */
function pillToneClasses(tone: PillTone): string {
  switch (tone) {
    case "ok":
      return "bg-ok-soft text-ok-fg";
    case "warn":
      return "bg-warn-soft text-warn-fg";
    case "urgent":
      return "bg-urgent-soft text-urgent-fg";
    case "sold":
      return "bg-sold-soft text-sold-fg";
    case "passed":
      return "bg-passed-soft text-passed-fg";
    case "outline":
      return "bg-transparent text-muted-foreground ring-1 ring-inset ring-border";
  }
}

interface SoftPillProps extends HTMLAttributes<HTMLSpanElement> {
  /** Colour: ok (done, paid), warn (waiting on someone), outline (neutral). */
  tone: PillTone;
  /** The 14px icon before the text, so status is never colour alone. */
  icon: LucideIcon;
  children: ReactNode;
  className?: string;
}

/**
 * A soft status pill: 14px/600 text with a leading icon, 4px radius, never
 * wraps. The generic shape behind the row pills on My bids and My listings
 * ("Buyer paid", "Waiting for approval", "Under consideration"). For a lot's
 * reserve use `ReservePill`; for a lot's outcome on public pages `StatusPill`.
 *
 * @param props - Component props
 * @param props.tone - Chooses the colours
 * @param props.icon - The leading icon
 * @param props.children - The label
 * @param props.className - Extra classes merged onto the pill
 * @returns The pill
 */
export function SoftPill({
  tone,
  icon: Icon,
  children,
  className,
  ...rest
}: SoftPillProps) {
  return (
    <span
      data-slot="soft-pill"
      data-tone={tone}
      {...rest}
      className={cn(
        "inline-flex w-fit items-center gap-1 rounded-sm px-2 py-0.5 text-sm leading-snug font-semibold whitespace-nowrap [&>svg]:size-3.5",
        pillToneClasses(tone),
        className
      )}
    >
      <Icon aria-hidden="true" />
      {children}
    </span>
  );
}
