import { useEffect, useState, type ReactNode } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "convex/_generated/api";
import type { FunctionReturnType } from "convex/server";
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
import {
  closingAlertsAllowed,
  outbidAlertsAllowed,
  type AlertPrefs,
} from "@/lib/account";
import { useNow } from "@/hooks/useNow";
import { useLastLoaded } from "@/hooks/useLastLoaded";
import { useUserProfile } from "@/hooks/useUserProfile";
import { buildTitle } from "@/lib/seo";
import { cn } from "@/lib/utils";

/** The inbox filters. `admin` is shown only to admins. */
type InboxFilter = "all" | "bids" | "selling" | "account" | "admin";

/** The unread counts the server reports for the filter chips. */
type UnreadCounts = FunctionReturnType<
  typeof api.notifications.getUnreadCountsByCategory
>;

/** One chip's unread count. */
type UnreadChip = UnreadCounts["all"];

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

/** Rows added per "Show more". */
const PAGE_SIZE = 20;
/** The longest list the inbox loads (the server reads at most this many). */
const LIST_MAX = 200;

/**
 * Empty-state copy for the All feed (N-6). It promises only the notices this
 * buyer will get, and nothing while that is still loading.
 *
 * @param paused - The admin switch, or undefined while loading
 * @param prefs - The saved preferences, or undefined while loading
 * @returns The sentence
 */
function emptyCopy(
  paused: boolean | undefined,
  prefs: AlertPrefs | null | undefined
): string {
  const start = "No notifications yet.";
  if (paused === undefined || prefs === undefined) return start;
  if (paused) {
    return `${start} We'll tell you when to pay. Outbid alerts are paused, so check My bids.`;
  }
  const closing = closingAlertsAllowed(prefs)
    ? "when a lot you watch is closing, and "
    : "";
  if (!outbidAlertsAllowed(prefs)) {
    return `${start} We'll tell you ${closing}when to pay. Outbid alerts are off in your settings, so check My bids.`;
  }
  return `${start} We'll tell you when you're outbid, ${closing || "and "}when to pay. Tap ♡ on a lot to watch it.`;
}

/** The filter chip look, the same as the Home category chips. */
const CHIP =
  "inline-flex h-11 shrink-0 items-center gap-1.5 rounded-md border px-3.5 text-body whitespace-nowrap transition-colors";

/** No unread rows: the chip count before the counts load. */
const NO_UNREAD: UnreadChip = { count: 0, capped: false };

/**
 * The unread count of one filter's chip.
 *
 * @param counts - The counts from the server, or undefined while loading
 * @param filter - The filter
 * @returns The chip's count and cap flag
 */
function chipCount(
  counts: UnreadCounts | undefined,
  filter: InboxFilter
): UnreadChip {
  if (counts === undefined) return NO_UNREAD;
  switch (filter) {
    case "all":
      return counts.all;
    case "bids":
      return counts.bids;
    case "selling":
      return counts.selling;
    case "account":
      return counts.account;
    case "admin":
      return counts.admin;
  }
}

/**
 * How a count reads: the number, or "99+" at the cap.
 *
 * @param chip - The count and cap flag
 * @returns The text to show
 */
function countText(chip: UnreadChip): string {
  return chip.capped ? "99+" : String(chip.count);
}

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
 * The inbox page: filters with unread counts, the Today and Earlier groups in
 * South African time, the "new" count for the filter on screen, Show more,
 * Mark all as read and the empty state.
 *
 * The list is one read that grows with Show more, so the rows are always the
 * exact top of the inbox, live updates included: no row is dropped between
 * pages and none repeats.
 *
 * @returns The Notifications page
 */
export default function Notifications() {
  const profile = useUserProfile();
  const isAdmin = profile?.profile?.role === "admin";
  const [filter, setFilter] = useState<InboxFilter>("all");
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [limit, setLimit] = useState(PAGE_SIZE);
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

  const counts = useQuery(api.notifications.getUnreadCountsByCategory, {});
  const settings = useQuery(api.admin.platformSettings.getPlatformSettings);
  const prefs = useQuery(api.userPreferences.getMyPreferences);
  const markAllRead = useMutation(api.notifications.markAllRead);
  const { openRow, markRead } = useNotificationActions();

  const shownCount = chipCount(counts, filter);
  const allUnread = chipCount(counts, "all");
  // The "new" view only applies while this filter has something unread. Once
  // its last row is read the full list returns, and the toggle still offers
  // "Show all".
  const newOnly = unreadOnly && shownCount.count > 0;
  // The new view is read on the server, so it holds every unread row of the
  // filter, not only those among the newest rows. A filter's last list stays on
  // screen while Show more or the new view loads, but never another filter's.
  const inbox = useLastLoaded(
    useQuery(api.notifications.listInbox, {
      filter,
      unreadOnly: newOnly,
      paginationOpts: { numItems: limit, cursor: null },
    }),
    filter
  );
  // Overlapping live updates can repeat a row, so de-duplicate by _id first.
  const allRows = uniqueRowsById(inbox?.page ?? []);
  // Still filtered here, so the view stays right while a new read is pending.
  const visible = newOnly ? allRows.filter((row) => !row.isRead) : allRows;
  const emphasizedId = emphasizedRowId(visible);
  const grouped = groupInboxRows(visible, now);
  const since = sinceLabel(lastVisit, now);
  const filterLabel = FILTERS.find((option) => option.value === filter)?.label;
  const canShowMore = inbox !== undefined && !inbox.isDone && limit < LIST_MAX;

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
  if (inbox === undefined) {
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
          {emptyCopy(
            settings === undefined ? undefined : !settings.watchAlertsEnabled,
            prefs
          )}
        </p>
        <Button asChild className="h-12 rounded-md px-5">
          <Link to="/auctions">Browse sales</Link>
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
              const chip = chipCount(counts, option.value);
              return (
                <button
                  key={option.value}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => {
                    setFilter(option.value);
                    setUnreadOnly(false);
                    setLimit(PAGE_SIZE);
                  }}
                  className={cn(
                    CHIP,
                    selected
                      ? "border-primary bg-primary font-semibold text-primary-foreground"
                      : "border-border bg-card hover:bg-accent"
                  )}
                >
                  {option.label}
                  {chip.count > 0 ? (
                    <>
                      <span
                        aria-hidden="true"
                        className="text-meta text-muted-foreground"
                      >
                        {countText(chip)}
                      </span>
                      <span className="sr-only">{`, ${countText(chip)} unread`}</span>
                    </>
                  ) : null}
                </button>
              );
            }
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-2">
          <div className="flex flex-wrap items-center gap-x-2 text-sm">
            {shownCount.count > 0 ? (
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
                  {newOnly ? "Show all" : `${countText(shownCount)} new`}
                </button>
                {since && !newOnly ? (
                  <span className="text-meta text-muted-foreground">
                    · {since}
                  </span>
                ) : null}
              </>
            ) : null}
          </div>
          {allUnread.count > 0 ? (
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

        {canShowMore ? (
          <div className="flex justify-center pt-2">
            <Button
              variant="outline"
              className="h-12 rounded-md px-5"
              onClick={() => {
                setLimit(Math.min(limit + PAGE_SIZE, LIST_MAX));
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
