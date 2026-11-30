import {
  CheckCircle2,
  AlertCircle,
  Info,
  MessageCircle,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";
import type { Id } from "convex/_generated/dataModel";

/**
 * Selects an icon component that represents a notification type.
 *
 * @param type - Notification type; supported values: "success", "error", "warning". Any other value selects the default informational icon.
 * @returns The JSX icon element corresponding to the provided notification type.
 */
export function getNotificationIcon(type: string) {
  switch (type) {
    case "support_reply":
      return <MessageCircle className="h-4 w-4 text-primary" />;
    case "success":
      return <CheckCircle2 className="h-4 w-4 text-success" />;
    case "error":
      return <XCircle className="h-4 w-4 text-destructive" />;
    case "warning":
      return <AlertCircle className="h-4 w-4 text-warning" />;
    default:
      return <Info className="h-4 w-4 text-primary" />;
  }
}

/**
 * Mark a notification as read and navigate to an optional link.
 *
 * @param notificationId - Id of the notification to mark as read
 * @param link - Optional path to navigate to after handling the notification
 * @param navigate - Function that performs navigation to the given path
 * @param markReadFn - Async function that marks the notification as read; called with `{ notificationId }`
 * @description Errors from markReadFn are caught and logged to the console; navigation still occurs if a link is provided.
 */
export async function handleNotificationClick(
  notificationId: Id<"notifications">,
  link: string | undefined,
  navigate: (p: string) => void | Promise<void>,
  markReadFn: (args: {
    notificationId: Id<"notifications">;
  }) => Promise<unknown>
) {
  try {
    await markReadFn({ notificationId });
    if (link) void navigate(link);
  } catch (err) {
    console.error("Failed to mark notification as read:", err);
    toast.error("Could not mark notification as read");
    if (link) void navigate(link);
  }
}
