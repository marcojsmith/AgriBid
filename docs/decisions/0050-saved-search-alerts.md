# 0050 - Saved searches and their alerts

Date: 2026-12-24 | Status: Accepted (defaults the owner may change before a screen exists)

## Context

Buyers can search and filter lots but must come back to look. They should be able to save a search and hear when matching lots appear (#534), without a second definition of what matches and without slowing or endangering publication.

## Decision

- A signed-in user keeps at most 20 saved searches: the browse search term and filters, a name, and alerts on or off (on when saved). Owner-only; another user's search answers like a missing one. A search needs a term or at least one filter. It can be renamed, not edited. Writes are limited to 60 an hour.
- **Alerts follow publication, not the opening of bidding.** Publishing a sale, and adding a lot to a published sale, queue the matching job. A sale that has not started yet alerts at publication, when buyers can first open its lots.
- **One definition of a match.** `lib/lotMatch` holds the filter rules and the text search that browsing uses, and `publicLotCheck` decides what is public. Only `assigned` lots of the published sale that have not closed alert, never the searcher's own. A term is matched by the `search_text` index within that sale, which holds the title too (ADR 0045).
- **In-app only.** One `savedSearchMatch` notice per search and sale, giving how many of the sale's lots have matched. A later addition updates that notice and marks it unread. No push, no email.
- **Once per lot, search and sale.** `savedSearchAlerts` keeps the lots already counted, so publishing again, adding a lot back or re-running the job says nothing new. A lot that moves to a different sale alerts again there.
- **Matching never runs in the publish mutation.** `savedSearchAlerts.matchSale` walks the searches that had alerts on at the time of the event, 50 a batch, and queues one `matchSearch` for each, so each search has its own transaction and a failure stops no other. An error while queuing is logged and the publication stands.

## Consequences

- A search saved after a sale was published hears nothing about the lots already in it, only about later additions.
- A failed job is not retried. It is safe to run `matchSale` or `matchSearch` again by hand, and the next lot added to the sale re-checks that lot only.
- A published sale costs one job per saved search with alerts on, and so does each lot added later. With very many searches, indexing them by make or category would be the next step.
- Lots written straight into a published sale by the demo import do not alert.
- Editing a lot or a price inside a published sale does not alert: it did not become public.
- A notice keeps the count and name it was written with, even if lots are later withdrawn or the search is renamed or deleted.
- For the screen PR: the notice's "View sale" link opens the whole sale. It does not apply the saved search's term or filters.
