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

/** Where a link goes when it is not a path inside the app. */
export const FALLBACK_INTERNAL_PATH = "/auctions";

/**
 * Whether a string holds an ASCII control character (U+0000 to U+001F, or
 * U+007F). Browsers drop tabs and newlines from a URL, so `/\t/evil.example`
 * is read as `//evil.example`.
 *
 * @param value - The string to check
 * @returns True when a control character appears anywhere in it
 */
function hasControlCharacter(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

/**
 * Keeps a link only when it is a path inside the app. An absolute URL, a
 * protocol-relative `//` or `/\` link, a link with a control character in it
 * (a tab or newline the browser would strip), a `javascript:` link or a bare
 * word all go to the auctions page instead, so a stored link can never send a
 * user off the site.
 *
 * @param link - The link to check, or undefined when there is none
 * @returns The link when it is an in-app path, the auctions page when it is
 * not, and undefined when there is no link
 */
export function safeInternalLink(link: string | undefined): string | undefined {
  if (!link) return undefined;
  const isInternalPath =
    link.startsWith("/") &&
    !link.startsWith("//") &&
    !link.startsWith("/\\") &&
    !hasControlCharacter(link);
  return isInternalPath ? link : FALLBACK_INTERNAL_PATH;
}

/**
 * Mark a notification as read and navigate to an optional link.
 *
 * @param notificationId - Id of the notification to mark as read
 * @param link - Optional path to navigate to after handling the notification; only in-app paths are followed (see {@link safeInternalLink})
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
  const target = safeInternalLink(link);
  try {
    await markReadFn({ notificationId });
    if (target) void navigate(target);
  } catch (err) {
    console.error("Failed to mark notification as read:", err);
    toast.error("Could not mark notification as read");
    if (target) void navigate(target);
  }
}
