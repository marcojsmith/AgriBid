# 0029 - Two-phase orphaned-upload sweep

Date: 2026-12-22 | Status: Accepted

## Context

The sweep deletes files, and a missed reference is permanent data loss (#395). It ignored the `uploads` registry and help reply attachments, deleted on a single scan, and could not see files referenced by URL.

## Decision

- **Two scans.** The first scan to find a file unused writes it to `storageSweepCandidates`. A later scan, at least 20 hours on, deletes it only if it is still unused.
- **Scan for the candidates, not for every id.** Each table page is searched for the candidates' ids and URL tails, in any string or object key, so a new field on a scanned table is covered.
- **New tables fail a test.** A table with a `_storage` id or a file-like field name must be in `REFERENCE_TABLES` or `SWEEP_EXCLUDED_TABLES`.
- **Registered, unattached uploads are kept for good.** A `uploads` row with no lot and no ticket protects its file, because the client may still hold the id (a draft in progress).
- **No reverse index.** It would need every write path to maintain it and a backfill; a stale index deletes files.

## Consequences

- An enabled run reads, once a day, every row of `lots`, `profiles`, `auctions`, `registrationDocuments`, `supportTickets`, `supportTicketMessages`, `pendingPlainDeletes`, `legalPages`, `faqItems` and `settings`, and up to about 6,000 index and file lookups for at most 1,000 candidates. With nothing to check it reads no tables. Read bytes grow with those tables; check usage before enabling on a metered plan.
- Abandoned uploads that were registered but never attached are never deleted. Expiring them needs a decision on how long a draft may hold one.
- A file unused for a day could still be lost if a client saves its id onto an existing row during the second scan, after that table was read.
- Each run looks only at the newest 500 files between 1 and 8 days old, referenced or not. With more than about 500 uploads in a day, or many referenced files filling those places, older unused files are never examined, so they are kept for good. That leaks storage and loses nothing; paging the window with a stored watermark would close it.
