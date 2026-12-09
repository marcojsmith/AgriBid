import { Button } from "@/components/ui/button";
import { getNotificationIcon } from "@/lib/notifications";
import { cn } from "@/lib/utils";

import {
  actionAccessibleName,
  formatRowTime,
  rowFactLine,
  rowObjectLabel,
  rowTitle,
  type InboxRow,
  type RowEmphasis,
} from "./notificationView";

interface NotificationRowProps {
  /** The inbox row to show. */
  row: InboxRow;
  /** The current time in epoch ms, for the time label. */
  now: number;
  /** How to draw the action; a withdrawn row never has one. */
  emphasis: RowEmphasis;
  /** `compact` omits the fact line. */
  variant?: "compact" | "full";
  /** Called when the row's body or its action is tapped. */
  onOpen: (row: InboxRow) => void;
  /** Called when the unread mark is tapped. */
  onMarkRead: (row: InboxRow) => void;
}

/** Marks the buttons that handle their own click, so the row does not. */
const OWN_CLICK_ATTR = { "data-own-click": "" } as const;
const OWN_CLICK_SELECTOR = "[data-own-click]";

/**
 * The button variant for an action emphasis; `none` draws no button.
 *
 * @param emphasis - How the action is drawn
 * @returns The button variant, or undefined when no button is drawn
 */
function actionVariantFor(
  emphasis: RowEmphasis
): "default" | "outline" | "link" | undefined {
  switch (emphasis) {
    case "filled":
      return "default";
    case "outline":
      return "outline";
    case "link":
      return "link";
    case "none":
      return undefined;
  }
}

/**
 * One inbox row: the unread mark, a media slot, the title with its object and
 * fact line, and the action above its time. The mark, the body and the action
 * are sibling buttons, so the body and the action both open the row.
 *
 * @param props - Component props
 * @param props.row - The inbox row
 * @param props.now - The current time in epoch ms
 * @param props.emphasis - How to draw the action
 * @param props.variant - `compact` omits the fact line
 * @param props.onOpen - Called with the row when it is opened
 * @param props.onMarkRead - Called with the row when it is marked read
 * @returns The row
 */
export function NotificationRow({
  row,
  now,
  emphasis,
  variant = "full",
  onOpen,
  onMarkRead,
}: NotificationRowProps) {
  const actionVariant = actionVariantFor(emphasis);
  const action = row.resolution === "withdrawn" ? undefined : row.action;
  const object = rowObjectLabel(row);
  const fact = variant === "full" ? rowFactLine(row) : undefined;
  const open = () => {
    onOpen(row);
  };

  return (
    <li
      data-slot="notification-row"
      data-emphasis={emphasis}
      data-read={row.isRead}
      className="flex items-center gap-3 border-b border-border py-3"
      onClick={(event) => {
        // The mark and the action button report their own click.
        if (
          event.target instanceof Element &&
          event.target.closest(OWN_CLICK_SELECTOR) !== null
        ) {
          return;
        }
        open();
      }}
    >
      {row.isRead ? (
        <span aria-hidden="true" className="w-11 shrink-0" />
      ) : (
        <>
          <span className="sr-only">Unread</span>
          <button
            type="button"
            {...OWN_CLICK_ATTR}
            aria-label={`Mark as read: ${rowTitle(row)}`}
            onClick={() => {
              onMarkRead(row);
            }}
            className="flex size-11 shrink-0 items-center justify-center rounded"
          >
            <span
              data-slot="unread-dot"
              aria-hidden="true"
              className="size-2.5 rounded-full bg-primary"
            />
          </button>
        </>
      )}
      <button
        type="button"
        {...OWN_CLICK_ATTR}
        onClick={open}
        className="flex min-h-11 min-w-0 flex-1 items-center gap-3 rounded text-left"
      >
        {row.card?.thumbnailUrl ? (
          <img
            src={row.card.thumbnailUrl}
            alt=""
            loading="lazy"
            className="size-14 shrink-0 rounded-lg object-cover"
          />
        ) : (
          <span
            data-slot="notification-icon-tile"
            aria-hidden="true"
            className="flex size-11 shrink-0 items-center justify-center rounded-md bg-muted"
          >
            {getNotificationIcon(row.type)}
          </span>
        )}
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span
            className={cn(
              "text-sm leading-snug",
              row.isRead ? "font-medium" : "font-semibold"
            )}
          >
            {rowTitle(row)}
          </span>
          {object ? (
            <span className="text-meta text-muted-foreground">{object}</span>
          ) : null}
          {fact ? (
            <span className="text-meta text-muted-foreground">{fact}</span>
          ) : null}
        </span>
      </button>
      <span className="flex w-28 shrink-0 flex-col items-end gap-1">
        {action && actionVariant ? (
          <Button
            variant={actionVariant}
            {...OWN_CLICK_ATTR}
            aria-label={actionAccessibleName(row)}
            onClick={open}
            className={cn(
              "w-full max-w-28 px-2 text-meta",
              emphasis === "link" ? "h-auto min-h-11" : "h-12"
            )}
          >
            {action.label}
          </Button>
        ) : null}
        <span className="text-meta text-muted-foreground tabular-nums">
          {formatRowTime(row.createdAt, now)}
        </span>
      </span>
    </li>
  );
}
