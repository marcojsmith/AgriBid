# 0024 - Notification kinds, typed targets and dedupe

Date: 2026-12-08 | Status: Accepted

## Context

Notifications were free-text rows: a type, a title, a message and a link. The
inbox could not filter by bids or selling, could not show the current state of
the lot or payment a row is about, and could not tell a retried write from a
second event. The locked Notifications design (track `improve-screen-mockups`,
round 1) needs all of these, and must not put bank details, collection
addresses or phone numbers into history.

## Decision

- **Kinds.** `notifications.kind` is a union of literals (`notificationKindValidator`
  in `convex/lib/notificationSpecs.ts`). Each kind has one category (`bids`,
  `selling`, `account`, `admin`), one default severity, one default wording
  (built from the snapshot, so the push and the in-app row share the text),
  one default link and one push policy. Only the kinds the existing preferences
  already push can push: watched lots, lots you win, and support replies.
- **Targets.** `target` is a typed discriminated union (lot, payment, deposit,
  lot review, payout, seller bio, support ticket, sale, registration). It holds
  ids only. The inbox resolves it when read, so a row shows the current card,
  thumbnail and action, and checks the viewer's access. A target that no longer
  exists resolves to `removed` and keeps its snapshot title. A target the viewer
  may not see resolves to `withdrawn` and shows no title.
- **Snapshots.** `snapshot` keeps the historical values a row needs (amount,
  lot title and number, sale name, reason, reference, pay-by time, closing time,
  support subject). It never holds bank details, collection addresses or phone
  numbers. The validator only allows the fields above.
- **Dedupe.** `eventKey` identifies the event. `notify()` looks up
  `(recipientId, eventKey)` through `by_recipient_eventKey` and does nothing when
  a row exists. `onExisting: "refresh"` rewrites the row, marks it unread and
  moves it to now. The seller's single "New top bid" notice per open lot uses
  this, keyed by lot.
- **Keys per event.** Each event has a key that is unique for that event and
  nothing else: an outbid by amount and outbid leader, a closing alert by lot and
  close time (so a reassigned lot alerts again), a review or return by its
  timestamp (a resubmitted lot notifies again), a payment or payout by its id.
- **Inbox.** `listInbox` pages both streams (the user's personal rows, and the
  broadcasts for `all` and `account`) by `(createdAt, _id)`. The cursor carries
  both fields and the page never splits a timestamp group, so equal timestamps
  are neither skipped nor repeated. `admin` rows are served only to admins.
- **Unread count and mark-all-read.** The count reads at most 101 unread
  personal rows and the 100 latest broadcasts, and reports `capped` past 100.
  `markAllRead` marks one bounded batch of unread rows that existed when it ran,
  plus the latest broadcasts (by receipt). A larger backlog continues through an
  internal scheduled mutation with the same `asOf`, so later rows stay unread.

## Consequences

- Rows written before this change have no `kind`, `category`, `target` or
  `eventKey`. They appear under "All" only, open by their stored `link`, and
  have no action. No backfill: old rows fall back to their link.
- A timestamp group is read whole, bounded at 200 rows. More than 200 notices
  in the same millisecond for one recipient would be cut.
- Broadcasts are windowed to the latest 100 for the count and for mark-all.
  Older broadcasts stay readable in the inbox.
- Seller top-bid and reserve notices are in-app only, as the design asks. Pushes
  for the new kinds need a decision first.
- Migrating every emitter onto `notify()` means one scheduled push per recipient
  instead of one batch per event. Watched-lot alerts already bound the count.
- The bell still uses `getMyNotifications` and the old archive query. The
  inbox page moves to `listInbox` in the Notifications UI PR (N2).
