import { useState, type ReactNode } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "convex/_generated/api";
import { Bell } from "lucide-react";
import { Link } from "react-router-dom";
import { toast } from "sonner";

import { BottomSheet } from "@/components/ds/BottomSheet";
import { UnreadBadge } from "@/components/ds/UnreadBadge";
import { LoadingIndicator } from "@/components/LoadingIndicator";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { NotificationRow } from "@/components/notifications/NotificationRow";
import {
  emphasisFor,
  emphasizedRowId,
  type InboxRow,
} from "@/components/notifications/notificationView";
import { useNotificationActions } from "@/components/notifications/useNotificationActions";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import { useNow } from "@/hooks/useNow";

/** Rows the bell lists: the five newest. */
const BELL_ROWS = 5;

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

interface PanelProps {
  /** The five newest rows, or undefined while loading. */
  rows: InboxRow[] | undefined;
  /** The time the labels are written against. */
  now: number;
  /** Whether any row is unread (shows "Mark all as read"). */
  hasUnread: boolean;
  /** Called when "Mark all as read" is pressed. */
  onMarkAll: () => void;
  /** Called when a row is opened. */
  onOpen: (row: InboxRow) => void;
  /** Called when a row's unread mark is pressed. */
  onMarkRead: (row: InboxRow) => void;
  /** Whether the panel is in the bottom sheet, which already has a title. */
  inSheet: boolean;
}

/**
 * The bell's list: the header with "Mark all as read", the five rows, and a
 * "See all" link to the inbox. The same panel sits in the popover on desktop
 * and in the sheet on phones.
 *
 * @param props - Component props
 * @param props.rows - The five newest rows, or undefined while loading
 * @param props.now - The time the labels are written against
 * @param props.hasUnread - Whether to show "Mark all as read"
 * @param props.onMarkAll - Called when "Mark all as read" is pressed
 * @param props.onOpen - Called when a row is opened
 * @param props.onMarkRead - Called when a row's unread mark is pressed
 * @param props.inSheet - Whether the panel sits in the bottom sheet
 * @returns The panel
 */
function BellPanel({
  rows,
  now,
  hasUnread,
  onMarkAll,
  onOpen,
  onMarkRead,
  inSheet,
}: PanelProps) {
  const emphasizedId = rows ? emphasizedRowId(rows) : null;
  let body: ReactNode;
  if (rows === undefined) {
    body = (
      <div className="py-10 text-center">
        <LoadingIndicator className="mx-auto" />
        <p className="mt-2 text-meta text-muted-foreground">Syncing...</p>
      </div>
    );
  } else if (rows.length === 0) {
    body = (
      <p className="py-8 text-center text-sm text-muted-foreground">
        You&apos;re all caught up.
      </p>
    );
  } else {
    body = (
      <ul className="px-4">
        {rows.map((row) => (
          <NotificationRow
            key={row._id}
            row={row}
            now={now}
            emphasis={emphasisFor(row, emphasizedId)}
            variant="compact"
            onOpen={onOpen}
            onMarkRead={onMarkRead}
          />
        ))}
      </ul>
    );
  }

  return (
    <div className="flex flex-col">
      <div className="flex items-center justify-between gap-2 px-4 py-2">
        {inSheet ? (
          <span />
        ) : (
          <p className="text-sm font-semibold">Notifications</p>
        )}
        {hasUnread ? (
          <Button
            variant="ghost"
            className="h-11 px-2 text-sm font-semibold"
            onClick={onMarkAll}
          >
            Mark all as read
          </Button>
        ) : null}
      </div>
      <div className="max-h-[60vh] overflow-y-auto">{body}</div>
      <div className="border-t p-2">
        <Link
          to="/notifications"
          className="flex h-11 items-center justify-center rounded-md text-sm font-semibold hover:bg-muted"
        >
          See all
        </Link>
      </div>
    </div>
  );
}

/**
 * The header bell: an icon button with the unread badge, opening the five
 * newest notifications. A popover on desktop, the bottom sheet on phones.
 * Opening a row marks it read and goes to its destination.
 *
 * @returns The bell button and its panel
 */
export function NotificationDropdown() {
  const isDesktop = useMediaQuery("(min-width: 768px)");
  const [open, setOpen] = useState(false);
  const now = useNow(60_000);
  const inbox = useQuery(api.notifications.listInbox, {
    filter: "all",
    paginationOpts: { numItems: BELL_ROWS, cursor: null },
  });
  const unread = useQuery(api.notifications.getUnreadCount, {});
  const markAllRead = useMutation(api.notifications.markAllRead);
  const { openRow, markRead } = useNotificationActions();

  const count = unread?.count ?? 0;
  const capped = unread?.capped ?? false;
  const rows = inbox === undefined ? undefined : inbox.page;

  const handleMarkAll = async () => {
    try {
      await markAllRead();
      toast.success("All notifications marked as read");
    } catch (error) {
      console.error("Failed to mark all as read:", error);
      toast.error("Action failed");
    }
  };

  const handleOpen = (row: InboxRow) => {
    setOpen(false);
    void openRow(row);
  };

  const handleMarkRead = (row: InboxRow) => {
    void markRead(row);
  };

  const panelProps = {
    rows,
    now,
    hasUnread: count > 0,
    onMarkAll: () => {
      void handleMarkAll();
    },
    onOpen: handleOpen,
    onMarkRead: handleMarkRead,
  };

  /**
   * The bell button. A popover trigger passes its own click handler through
   * `asChild`; the phone button opens the sheet directly.
   *
   * @param onClick - Optional click handler
   * @returns The button
   */
  const bellButton = (onClick?: () => void) => (
    <Button
      variant="ghost"
      size="icon"
      className="relative h-11 w-11 rounded-full border transition-all hover:bg-muted"
      aria-label={bellLabel(count, capped)}
      onClick={onClick}
    >
      <Bell className="h-5 w-5" aria-hidden="true" />
      <UnreadBadge
        count={count}
        capped={capped}
        className="absolute -top-1 -right-1 border border-background"
      />
    </Button>
  );

  if (!isDesktop) {
    return (
      <>
        {bellButton(() => {
          setOpen(true);
        })}
        <BottomSheet open={open} onOpenChange={setOpen} title="Notifications">
          <BellPanel {...panelProps} inSheet />
        </BottomSheet>
      </>
    );
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{bellButton()}</PopoverTrigger>
      <PopoverContent
        align="end"
        aria-label="Notifications"
        className="w-96 p-0"
      >
        <BellPanel {...panelProps} inSheet={false} />
      </PopoverContent>
    </Popover>
  );
}
