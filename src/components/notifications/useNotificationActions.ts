import { useMutation } from "convex/react";
import { api } from "convex/_generated/api";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";

import { handleNotificationClick } from "@/lib/notifications";

import { rowHref, type InboxRow } from "./notificationView";

/** The two things a row can do, shared by the bell and the inbox. */
export interface NotificationActions {
  /** Marks the row read, then opens its destination (if it has one). */
  openRow: (row: InboxRow) => Promise<void>;
  /** Marks the row read and stays where it is. */
  markRead: (row: InboxRow) => Promise<void>;
}

/**
 * The row actions. A failed mark-read still opens the destination: the
 * shared click handler shows a toast and navigates anyway.
 *
 * @returns The open and mark-read actions
 */
export function useNotificationActions(): NotificationActions {
  const navigate = useNavigate();
  const markAsRead = useMutation(api.notifications.markAsRead);

  const openRow = (row: InboxRow) =>
    handleNotificationClick(row._id, rowHref(row), navigate, markAsRead);

  const markRead = async (row: InboxRow) => {
    try {
      await markAsRead({ notificationId: row._id });
    } catch (error) {
      console.error("Failed to mark notification as read:", error);
      toast.error("Could not mark notification as read");
    }
  };

  return { openRow, markRead };
}
