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

## Amendments (fix round, 2026-12-09)

- **Kinds.** `paymentClaimed` (the buyer's row for a claimed payment, in-app only) joins the 28 kinds, so there are 29.
- **Event keys are scoped by sale.** The sale-cycle keys (`sold`, `lost`, `decide`, `bid-with-seller`, `not-sold`, `in-sale`, `top-bid`, `reserve-met`) include the sale id (`saleScope`). A lot that goes unsold and is relisted gets fresh notices in the next sale.
- **One payment row.** Won, pay-by reminder, payment claimed and payment received share the key `payment:${paymentId}` with `onExisting: "refreshIfChanged"`. A kind change marks the row unread and moves it to now. New wording alone only updates the text, and an identical event does nothing (owner decision D-2).
- **Pinned until paid.** A buyer's payment row carries `pinnedUntilPaid` when it is unpaid and due within 24 hours. The inbox returns the flag, and N2 pins it to the top of Today. A seller's payment row links to their sale (`/dashboard/listings/{lot}/sale`).
- **Lost notices off the settlement path.** Settling a sold lot schedules `notifyLotLost`, which reads at most 500 bids in its own transaction. A large settlement batch cannot pass Convex's read limits.
- **Push tags.** Watched-lot and payment pushes carry a per-lot tag (`outbid-`, `closing-`, `won-`, `payby-`), so the latest push replaces the last one on the device. Other pushes use the event key.
- **Pay-by push text.** The lock-screen push names the lot and the deadline, with no rand amount ("Payment due today · JCB 3CX. Pay by 17:00."; owner decision D-1). The in-app row keeps the amount.
- **Push limits** (owner decision D-4). Applied in `notify`, not in the callers:
  - A watched-lot push is limited to one per user and lot per 30 minutes. A push inside the window is held in `pushThrottle`. The latest held state replaces any earlier one, and one flush sends it when the window ends.
  - Quiet hours (21:00 to 06:00 SAST) apply to watched-lot pushes and to the sale-opening reminder push. The simplest option is taken: a push in quiet hours is dropped, not held until 06:00. The in-app row is always written, so the notice is not lost.
  - Payment pushes are exempt from both limits.
- **Closing alerts** send one push batch per run, as before N1. The watcher notices are written with `collectPushInto`, and the run schedules the single batch.
- **Public lots in the inbox.** A lot in a public status (assigned, under consideration, sold or unsold; the same list as the public lot page) can be read by any signed-in user. Other lots stay limited to their seller, winner, bidders and admins.
- **Legacy queries.** `getMyNotifications` and `getNotificationArchive` return only the legacy fields until N2 retires them, so rows written by `notify` do not fail their validators. The bell and the archive keep their current paging until N2 replaces them with `listInbox`.
- **Publish numbering.** `publishAuctionContainer` reads the lots again after numbering, so each "approved in a sale" notice carries the final lot number. Report-hidden lots are skipped; publish already refuses them, so the skip is a guard.
- **For N2.** Retire the duplicate `NotificationListener` toasts for won, sold, lost and unsold; the inbox rows now carry them.

## Amendments (N2b, 2026-12-10)

- **Inbox list is one growing read.** The page reads `listInbox` with `numItems` = 20, then 40, up to 200 on Show more (`INBOX_PAGE_MAX`), and drops the client cursor. A paged list lost a row when a live notice moved the page boundary (see LESSONS). The server keeps its `(createdAt, _id)` cursor for any caller that sends one.
- **Filter chip counts.** `getUnreadCountsByCategory` returns `{ all, bids, selling, account, admin }`, each `{ count, capped }`. Each chip reads at most 101 unread rows of its own: All through `by_recipient`, and each category through the new index `by_recipientId_and_category_and_isRead_and_createdAt`. Reading the shared index alone (oldest first, no order) let older rows fill the window and hid a newer category row; that is the fix. Broadcasts come from the latest 100, the same window as the bell, and count under All and Account, as the inbox lists them. The admin count is for admins only. A chip at 99+ is capped. Broadcasts older than the latest 100 are not counted; a maintained counter is the fix if that matters.
- **"N new" is the count of the filter on screen, read on the server.** The new-only view calls `listInbox` with `unreadOnly`, so it holds every unread row of the filter, however far down the inbox, and pages the same way. Its count is that filter's chip count. The new index adds `createdAt` so a category's unread rows page in order.
- **A filter keeps its last list while the next read loads.** `useLastLoaded` holds the last loaded result for the same filter, so Show more and the new view do not blank the list. A different filter never shows the previous filter's rows.
- **Legacy queries deleted.** `getMyNotifications` and `getNotificationArchive` are gone. `toLegacyNotification` stays for the admin announcement list.
- **"Bid again" only where a bid is possible.** An outbid row offers "Bid again" (`/auction/<id>?bid=next`) only while the lot can be bid on: assigned, in a published sale, and inside its window (the lot page's rule). Otherwise it offers "View lot". The lot page opens the confirm sheet once at the minimum, for a signed-in buyer with eligibility `ok` on a live lot, who is not the seller and not already leading. It then removes the marker from the URL. It never places a bid.
- **Copy.** The reserve decision notice carries its deadline in a new snapshot field, `decideBy` (N-9). A pay-by `dueLabel` may be "today", "tomorrow" or a weekday name (N-10), so the title and the push match the date.
- **Settled-lot toasts retired.** `NotificationListener` is removed. The inbox rows cover the sold outcome for the winner, the losing bidders and the seller, and the unsold outcome for the top bidder and the seller. **Gap (follow-up):** the toasts reached more people than the rows do. Watchers of a SOLD lot no longer get the "has been sold" notice. A lot that sells for nothing now notifies only the top bidder and the seller, so other bidders and watchers of an unsold lot get no notice. Closing it needs `bidNotSold` sent to every bidder, a backend emitter change that is not in this PR.

## Amendment (final lot outcomes, 2026-12-11, #472)

- Once a lot sells or goes unsold, every bidder with a valid bid gets `lotLost` or `bidNotSold` in the Bids inbox, except the winner and seller. The winner gets the existing payment notice and the seller gets the existing sold or consideration result. The consideration path still tells the top bidder when bidding closes below reserve and when the decision is final. Final notices include settlements from the scheduled close, admin early closes and consideration accept, decline or expiry.
- People who watch the lot and have no valid bid get a short notice in Bids naming the lot and saying it sold or did not sell. Push delivery uses the platform’s watched-lot alerts setting, the buyer’s effective Watched lots switch and the 30-minute limit. Quiet hours (21:00 to 06:00 SAST) drop the push. Before sending a held push the worker checks that the watch and the same visible outcome still exist. Watcher notices carry only the lot title and number. A losing bidder sees the winning price only when it is public on the sold lot.
- Settlement schedules a worker that reads up to 100 rows per cursor. It pages through bids first and then watches, using the settlement time to exclude later bids and watches. Both passes share an outcome key per recipient, so a watcher who bid, a repeat bidder and a retried page each leave one row. The lot snapshot and sale id are captured before an unsold lot is detached from its sale. Jobs queued under the old `notifyLotLost` entry point continue through the new worker.

### PR #478 review

- Assignment records `lots.saleAssignedAt`, and new manual and automatic bids carry that assignment. Settlement ranks valid bids by amount and timestamp inside the assignment’s index. The outcome key carries the same assignment, so a lot re-added to the same sale gets a fresh notice. The scheduled valid-bid scan supplies all final bidder notices, including the top bidder’s. Someone whose only bid was voided receives the watcher notice if they still watch the lot. A proxy bid committed before close is eligible even if its ordering timestamp is one millisecond later.
- For older lots, a bounded lookup recovers the assignment audit. Both ranking and notice delivery read bids by `_creationTime` after that audit, including bids committed later in the same millisecond. A previous consideration decision can also supply a verified boundary. Legacy lots without evidence of an earlier sale use the sale opening. A legacy relist with no verified boundary or more than 200 bids to rank returns to `pending_review` before any payment, with its provisional winner cleared and a `LOT_SETTLEMENT_REVIEW` audit. The other lots still settle and the sale closes. A larger legacy lot can use the amount index when there are no earlier bids.
- The single-lot editor and bulk End Unsold keep their administrative unsold transition and queue the same outcome worker as other closes. If a legacy history cannot verify which bids belong to the sale, only generic watcher notices are sent. The inbox query redacts withdrawn rows to a generic notice and removes their kind, target, snapshot and link. Removed rows still show their saved lot title.
- Each inbox page commits with its continuation. Push preparation runs in a separate scheduled mutation, so failures such as duplicate platform settings leave the rows available. Settlement notices and scheduling use best-effort delivery. A missing profile suppresses watcher push even if a subscription remains. Profiles have no blocked or deleted state field.
- Deploy the optional assignment fields, updated functions, `bids.by_lotId_and_saleAssignedAt_and_status_and_amount_and_timestamp`, `bids.by_lotId_and_saleAssignedAt` and `auditLogs.by_action_and_targetId_and_details`. No data migration is needed. Follow-ups cover the winner notice’s inline transaction cost and standing proxy instructions that carry across assignments.

## Amendment (pay-by extension, 2026-12-22, #524)

- **Kind.** `payByExtended` (Bids, push under "Lots you win") tells the buyer an admin moved their pay-by date. It never carries the admin's reason.
- **Same payment row.** It shares `payment:${paymentId}` but uses `onExisting: "refresh"`, so a second extension marks the row unread again. `refresh` now also rewrites `kind`, `category` and `target`.
- **Push text.** "Lot 4: you now have until Wed 30 Dec to pay." No amount (D-1).
- **Days, not times.** The won notice, pay-by reminder and both pay-by pushes name the pay-by day only ("Pay by Tue 1 Dec."), matching the screens, which count a payment late from the next day. This replaces the "Pay by 17:00." example above.
- **Reminder.** Once per deadline: an extension clears `reminderSentAt`. A deadline at the end of a day is reminded from 06:00 on that day.

## Amendment (buyer payment handoff, 2026-12-23)

- Buyer payment notices and pushes open My Bids on `tab=won`. A resolved payment supplies its lot ID. My Bids reads that payment directly through the lot index, checks the buyer and reuses the paginated list's buyer-visible fields. It puts the linked lot first and shows it once even after the buyer loads its page.
- The inbox sends older personal payment notices without a target and notices for removed payments to Won without a lot ID. Legacy rows are recognised from their original title and link at read time. An already delivered push uses the URL it carried at delivery.
