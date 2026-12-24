# Runbook: give existing lot photos their small versions

`scripts/backfill-photo-sizes.ts` makes the thumb (160 px), small (320 px) and large (640 px) WebP copies of every lot photo that has none, and records them in `lots.photoSizes` (ADR 0034). New imports make their own; new uploads get them in the browser. Lists and cards show them (performance P8b2); a photo without copies shows its original.

## What it may change

- **Adds** files, one `uploads` row per new copy (`userId` = the lot's seller, `lotId`, `versionOf`, never `checkedAs`) and `lots.photoSizes` entries.
- **Never** changes or deletes an original, `images`, or an original's `uploads` row.
- **Deletes** only copies it has just uploaded and could not attach (the photo was removed or got copies during the run, or a later step failed).

Removing a photo, or deleting its lot, deletes its copies from then on, like any other.

## Skipped

- **Retired demo lots** (`seedId` set and not starting with `wbt:`, the rule `retireOldDemo` uses), counted as `demoLots`.
- Refs that are not stored files (URLs, legacy values) or whose file is gone, counted in `photosSkipped`.

## Before you run it

1. The functions must be deployed (`convex/photoBackfill.ts`).
2. Take a backup: `bunx convex export --path <file>.zip` (add `--include-file-storage` to keep the files too).
3. Set `CONVEX_URL` and `CONVEX_ADMIN_KEY` in your shell, as for [the import](./import-wbt.md#environment). Never echo or commit the key. The machine must also reach the file URLs the deployment hands out (self-hosted: its `CONVEX_CLOUD_ORIGIN`).
4. Expect roughly 90 kB of new storage per photo (measured on one production photo), about 200 MB for the 2,191 imported photos.

## Run it

```bash
bun scripts/backfill-photo-sizes.ts          # dry run: counts, writes nothing
bun scripts/backfill-photo-sizes.ts --apply  # writes
```

It reads lots 20 at a time and works on 4 photos at once. It is safe to stop and run again: photos that already have copies are not touched. A photo that fails is printed as `lot <id> photo <ref>: <reason>`, the run goes on, and the exit code is 1; run it again to retry.

The totals:

| Field                | Meaning                                                  |
| -------------------- | -------------------------------------------------------- |
| `lots`, `demoLots`   | Lots read; retired demo lots left alone                  |
| `photosAlreadySized` | Had copies before this run                               |
| `photosToDo`         | Had none                                                 |
| `photosDone`         | Got their copies (0 in a dry run)                        |
| `photosSkipped`      | Not a stored file, or changed during the run             |
| `photosFailed`       | Download, resize, upload or a backend call failed        |
| `bytesAdded`         | Size of the copies attached (not counting failed photos) |

## Check it

1. Run the dry run again: `photosToDo` should be 0 (or only the failures), and `photosAlreadySized` should have grown by `photosDone`.
2. In the dashboard, open one lot: `photoSizes` has one entry per photo, and its `images` is as before.
3. The site looks the same: nothing reads the copies yet.

## Copies from a stopped run

A copy is registered as soon as it is uploaded. If the run is killed before attaching it, no lot refers to it, so the daily orphan sweep deletes it once the row is 7 days old (two runs, about a day apart; the sweep reads 200 old rows a run, so with many rows this can take some weeks). A file killed between its upload and its registration has no row: the sweep finds it only while it is among the newest 500 unregistered-or-not files aged 1 to 8 days.
