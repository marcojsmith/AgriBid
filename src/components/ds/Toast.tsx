import type { ReactNode } from "react";
import { AlertCircle, Check } from "lucide-react";

import { cn } from "@/lib/utils";

/** How a toast reads: a confirmation or a failure. */
export type ToastTone = "success" | "error";

interface ToastProps {
  children: ReactNode;
  /** success (default): check icon. error: alert icon and a destructive tint. */
  tone?: ToastTone;
  className?: string;
}

/**
 * The toast: a dark 6px-radius message with a check icon and white 15px text.
 * The error tone swaps the icon for an alert and uses the destructive fill and
 * its foreground colour.
 * It floats 16px from both sides and 24px above the bottom of the screen; the
 * floating layer is the one place shadows are allowed.
 *
 * This is the presentation only. Show it with `showToast` (Sonner), or render
 * it directly in a fixed container.
 *
 * @param props - Component props
 * @param props.children - The message, e.g. "Watching. We'll notify you 1 hour before close and if you're outbid."
 * @param props.tone - success (default) or error
 * @param props.className - Extra classes merged onto the root element
 * @returns The toast
 */
export function Toast({ children, tone = "success", className }: ToastProps) {
  const Icon = tone === "error" ? AlertCircle : Check;
  return (
    <div
      role="status"
      data-slot="toast"
      data-tone={tone}
      className={cn(
        "flex w-full items-start gap-2.5 rounded-md px-3.5 py-3 text-body leading-snug shadow-toast",
        tone === "error"
          ? "bg-destructive text-destructive-foreground"
          : "bg-toast/96 text-white",
        className
      )}
    >
      <Icon aria-hidden="true" className="mt-0.5 size-[18px] shrink-0" />
      <span>{children}</span>
    </div>
  );
}
