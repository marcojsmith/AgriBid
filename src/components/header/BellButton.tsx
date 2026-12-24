import type { ComponentProps } from "react";
import { Bell } from "lucide-react";

import { UnreadBadge } from "@/components/ds/UnreadBadge";
import { Button } from "@/components/ui/button";

/**
 * The bell's accessible name: the unread count, "99+" when capped.
 *
 * @param count - The unread count
 * @param capped - Whether the count is at the cap
 * @returns The accessible name of the bell
 */
function bellLabel(count: number, capped: boolean): string {
  if (count <= 0 && !capped) return "Notifications";
  return `Notifications, ${capped ? "99+" : String(count)} unread`;
}

/**
 * The header's bell button with its unread badge. It is shown before the
 * notification panel has loaded and is the panel's trigger afterwards.
 *
 * @param props - Button props, plus the unread count
 * @param props.count - The unread count
 * @param props.capped - Whether the count is at the cap
 * @returns The button
 */
export function BellButton({
  count,
  capped,
  ...props
}: ComponentProps<typeof Button> & { count: number; capped: boolean }) {
  return (
    <Button
      variant="ghost"
      size="icon"
      className="relative h-11 w-11 rounded-full border transition-all hover:bg-muted"
      aria-label={bellLabel(count, capped)}
      {...props}
    >
      <Bell className="h-5 w-5" aria-hidden="true" />
      <UnreadBadge
        count={count}
        capped={capped}
        className="absolute -top-1 -right-1 border border-background"
      />
    </Button>
  );
}
