# 0029 - Two-phase orphaned-upload sweep

Date: 2026-12-22 | Status: Accepted

## Context

The sweep deletes files, and a missed reference is permanent data loss (#395). It ignored the `uploads` registry and help reply attachments, deleted on a single scan, and could not see files referenced by URL.

## Decision

- **Two scans.** The first scan to find a file unused writes it to `storageSweepCandidates`. A later scan, at least 20 hours on, deletes it only if it is still unused.
- **Scan for the candidates, not for every id.** Each table page is searched for the candidates' ids and URL tails, in any string or object key, so a new field on a scanned table is covered.
- **New tables fail a test.** A table with a `_storage` id or a file-like field name must be in `REFERENCE_TABLES` or `SWEEP_EXCLUDED_TABLES`.
- **Registered uploads expire after 7 days unattached** (owner decision, 2026-12-22; before this they were kept for good). A file younger than that is kept, because a form may still hold its id. After that only real references keep it: the registry row's `lotId` and `ticketId` do not. So a file a lot has dropped, or whose lot or ticket is gone, goes too. The lot or ticket the row names is read again at delete time.
- **Two walks over `uploads` find expired rows**, each 200 rows a run, with a saved position that starts again at the end. One covers rows with no lot and no ticket, so an abandoned upload does not queue behind attached ones; one covers every row. The position is saved only after a run that applied every file. The walks overlap (unattached rows are in both), so a run covers 200 to 400 distinct rows.
- **No reverse index.** It would need every write path to maintain it and a backfill; a stale index deletes files.

## Consequences

- The job is switched on in production (2026-12-22).
- An enabled run reads, once a day, every row of `lots`, `profiles`, `auctions`, `registrationDocuments`, `supportTickets`, `supportTicketMessages`, `pendingPlainDeletes`, `legalPages`, `faqItems` and `settings`, up to 400 `uploads` rows with their lots or tickets, and up to about 10,000 index and file lookups for at most 1,400 candidates. With nothing to check it reads no reference tables. Read bytes grow with those tables; check usage before enabling on a metered plan.
- Deletion happens some days after the seventh: two daily runs at least, plus the wait for the walk to reach the row (rows divided by 200, in days).
- A client that saves a deleted id is refused (photos, video, condition report, sale banner). Saved drafts are unaffected: their files are on the lot.
- A file unused for a day could still be lost if a client saves its id onto an existing row during the second scan, after that table was read.
- Each run looks only at the newest 500 files between 1 and 8 days old, referenced or not. With more than about 500 uploads in a day, or many referenced files filling those places, older unused files are not found this way. Registered ones are still reached by the walks; unregistered ones are kept for good, which leaks storage and loses nothing.

## Update (2026-12-23, #498)

The queued plain-file deletion (`migrations:deletePlainFileIfUnused`) now pages the same `REFERENCE_TABLES` (without the queue itself), treats any `uploads` row as a use, and re-checks in the mutation that deletes. One scan is enough there because the file is known: the migration has just replaced it. It can still miss an older row edited during the scan to point at the file without an upload record, such as admin-written text.
