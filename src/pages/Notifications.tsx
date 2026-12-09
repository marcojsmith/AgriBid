import { useEffect, useState, type ReactNode } from "react";
import { useMutation, usePaginatedQuery, useQuery } from "convex/react";
import { api } from "convex/_generated/api";
import { Helmet } from "react-helmet-async";
import { Link } from "react-router-dom";
import { toast } from "sonner";

import { LoadingIndicator } from "@/components/LoadingIndicator";
import { Button } from "@/components/ui/button";
import { NotificationRow } from "@/components/notifications/NotificationRow";
import {
  emphasisFor,
  emphasizedRowId,
  groupInboxRows,
  readLastVisit,
  safeLocalStorage,
  sinceLabel,
  uniqueRowsById,
  writeLastVisit,
  type InboxRow,
} from "@/components/notifications/notificationView";
import { useNotificationActions } from "@/components/notifications/useNotificationActions";
import { useNow } from "@/hooks/useNow";
import { useUserProfile } from "@/hooks/useUserProfile";
import { buildTitle } from "@/lib/seo";
import { cn } from "@/lib/utils";

/** The inbox filters. `admin` is shown only to admins. */
type InboxFilter = "all" | "bids" | "selling" | "account" | "admin";

interface FilterOption {
  value: InboxFilter;
  label: string;
  adminOnly: boolean;
}

const FILTERS: readonly FilterOption[] = [
  { value: "all", label: "All", adminOnly: false },
  { value: "bids", label: "Bids", adminOnly: false },
  { value: "selling", label: "Selling", adminOnly: false },
  { value: "account", label: "Account", adminOnly: false },
  { value: "admin", label: "Admin", adminOnly: true },
];

/** Rows per page, and per "Show more". */
const PAGE_SIZE = 20;

/** Empty-state copy for the All feed (N-6). */
const EMPTY_COPY =
  "No notifications yet. We'll tell you when you're outbid, when a lot you watch is closing, and when to pay. Tap ♡ on a lot to watch it.";

/** The filter chip look, the same as the Home category chips. */
const CHIP =
  "inline-flex h-11 shrink-0 items-center gap-1.5 rounded-md border px-3.5 text-body whitespace-nowrap transition-colors";

interface RowsProps {
  /** The rows to list, in order. */
  rows: InboxRow[];
  /** The time the labels are written against. */
  now: number;
  /** The row with the filled button, or null. */
  emphasizedId: InboxRow["_id"] | null;
  /** Called when a row is opened. */
  onOpen: (row: InboxRow) => void;
  /** Called when a row's unread mark is pressed. */
  onMarkRead: (row: InboxRow) => void;
}

/**
 * A list of inbox rows.
 *
 * @param props - Component props
 * @param props.rows - The rows
 * @param props.now - The time the labels are written against
 * @param props.emphasizedId - The row with the filled button
 * @param props.onOpen - Called when a row is opened
 * @param props.onMarkRead - Called when a row's unread mark is pressed
 * @returns The list
 */
function RowList({ rows, now, emphasizedId, onOpen, onMarkRead }: RowsProps) {
  return (
    <ul className="divide-y-0">
      {rows.map((row) => (
        <NotificationRow
          key={row._id}
          row={row}
          now={now}
          emphasis={emphasisFor(row, emphasizedId)}
          variant="full"
          onOpen={onOpen}
          onMarkRead={onMarkRead}
        />
      ))}
    </ul>
  );
}

/**
 * The inbox page: filters, the Today and Earlier groups in South African
 * time, the "new" count, Show more, Mark all as read and the empty state.
 *
 * @returns The Notifications page
 */
export default function Notifications() {
  const profile = useUserProfile();
  const isAdmin = profile?.profile?.role === "admin";
  const [filter, setFilter] = useState<InboxFilter>("all");
  const [unreadOnly, setUnreadOnly] = useState(false);
  // Refreshed every minute, and on return to the tab, so the labels stay right.
  const now = useNow(60_000);
  const [lastVisit] = useState<number | null>(() => {
    const storage = safeLocalStorage();
    return storage ? readLastVisit(storage) : null;
  });
  useEffect(() => {
    const storage = safeLocalStorage();
    if (storage) writeLastVisit(storage, Date.now());
  }, []);

  const inbox = usePaginatedQuery(
    api.notifications.listInbox,
    { filter },
    { initialNumItems: PAGE_SIZE }
  );
  const unread = useQuery(api.notifications.getUnreadCount, {});
  const markAllRead = useMutation(api.notifications.markAllRead);
  const { openRow, markRead } = useNotificationActions();

  const unreadCount = unread?.count ?? 0;
  const unreadCapped = unread?.capped ?? false;
  // The "new" view only applies while something is unread. Once the last row
  // is read the full list returns, and the toggle still offers "Show all".
  const newOnly = unreadOnly && unreadCount > 0;
  // Pages can overlap after a live update, so de-duplicate by _id first.
  const allRows = uniqueRowsById(inbox.results);
  const visible = newOnly ? allRows.filter((row) => !row.isRead) : allRows;
  const emphasizedId = emphasizedRowId(visible);
  const grouped = groupInboxRows(visible, now);
  const since = sinceLabel(lastVisit, now);
  const filterLabel = FILTERS.find((option) => option.value === filter)?.label;

  const handleMarkAll = async () => {
    try {
      await markAllRead();
      toast.success("All notifications marked as read");
    } catch (error) {
      console.error("Mark all read failed:", error);
      toast.error("Action failed");
    }
  };

  const handleOpen = (row: InboxRow) => {
    void openRow(row);
  };

  const handleMarkRead = (row: InboxRow) => {
    void markRead(row);
  };

  let body: ReactNode;
  if (inbox.status === "LoadingFirstPage") {
    body = (
      <div className="py-16 text-center">
        <LoadingIndicator className="mx-auto" />
        <p className="mt-3 text-meta text-muted-foreground">Syncing...</p>
      </div>
    );
  } else if (visible.length === 0) {
    body = newOnly ? (
      <p className="py-12 text-center text-sm text-muted-foreground">
        Nothing unread.
      </p>
    ) : filter === "all" ? (
      <div data-slot="inbox-empty" className="space-y-4 py-12 text-center">
        <p className="mx-auto max-w-md text-sm text-muted-foreground">
          {EMPTY_COPY}
        </p>
        <Button asChild className="h-12 rounded-md px-5">
          <Link to="/auctions">Browse auctions</Link>
        </Button>
      </div>
    ) : (
      <p className="py-12 text-center text-sm text-muted-foreground">
        Nothing in {filterLabel} yet.
      </p>
    );
  } else if (filter === "admin") {
    body = (
      <RowList
        rows={visible}
        now={now}
        emphasizedId={emphasizedId}
        onOpen={handleOpen}
        onMarkRead={handleMarkRead}
      />
    );
  } else {
    body = (
      <div className="space-y-2">
        {grouped.today.length > 0 ? (
          <section aria-labelledby="inbox-today">
            <h2
              id="inbox-today"
              className="py-2 text-sm font-semibold text-muted-foreground"
            >
              Today
            </h2>
            <RowList
              rows={grouped.today}
              now={now}
              emphasizedId={emphasizedId}
              onOpen={handleOpen}
              onMarkRead={handleMarkRead}
            />
          </section>
        ) : null}
        {grouped.earlier.length > 0 ? (
          <section aria-labelledby="inbox-earlier">
            <h2
              id="inbox-earlier"
              className="py-2 text-sm font-semibold text-muted-foreground"
            >
              Earlier
            </h2>
            <RowList
              rows={grouped.earlier}
              now={now}
              emphasizedId={emphasizedId}
              onOpen={handleOpen}
              onMarkRead={handleMarkRead}
            />
          </section>
        ) : null}
      </div>
    );
  }

  return (
    <>
      <Helmet>
        <title>{buildTitle("Notifications")}</title>
        <meta name="robots" content="noindex" />
      </Helmet>
      <div className="mx-auto max-w-3xl space-y-4 px-4 py-6 md:py-10">
        <h1 className="text-title-lg font-semibold tracking-tight">
          Notifications
        </h1>

        <div
          role="group"
          aria-label="Filter notifications"
          className="flex gap-2 overflow-x-auto pb-1"
        >
          {FILTERS.filter((option) => !option.adminOnly || isAdmin).map(
            (option) => {
              const selected = option.value === filter;
              return (
                <button
                  key={option.value}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => {
                    setFilter(option.value);
                    setUnreadOnly(false);
                  }}
                  className={cn(
                    CHIP,
                    selected
                      ? "border-primary bg-primary font-semibold text-primary-foreground"
                      : "border-border bg-card hover:bg-accent"
                  )}
                >
                  {option.label}
                </button>
              );
            }
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-2">
          <div className="flex flex-wrap items-center gap-x-2 text-sm">
            {unreadCount > 0 ? (
              <>
                {/* Labelled by what is showing: "Show all" only while the new-only view is on. */}
                <button
                  type="button"
                  aria-pressed={newOnly}
                  onClick={() => {
                    setUnreadOnly((on) => !on);
                  }}
                  className="inline-flex h-11 items-center rounded-md px-1 font-semibold text-primary hover:underline"
                >
                  {newOnly
                    ? "Show all"
                    : `${unreadCapped ? "99+" : String(unreadCount)} new`}
                </button>
                {since && !newOnly ? (
                  <span className="text-meta text-muted-foreground">
                    · {since}
                  </span>
                ) : null}
              </>
            ) : null}
          </div>
          {unreadCount > 0 ? (
            <Button
              variant="outline"
              className="h-12 rounded-md px-4 text-sm font-semibold"
              onClick={() => {
                void handleMarkAll();
              }}
            >
              Mark all as read
            </Button>
          ) : null}
        </div>

        {body}

        {inbox.status === "CanLoadMore" || inbox.status === "LoadingMore" ? (
          <div className="flex justify-center pt-2">
            <Button
              variant="outline"
              className="h-12 rounded-md px-5"
              disabled={inbox.status === "LoadingMore"}
              onClick={() => {
                inbox.loadMore(PAGE_SIZE);
              }}
            >
              Show more
            </Button>
          </div>
        ) : null}
      </div>
    </>
  );
}
