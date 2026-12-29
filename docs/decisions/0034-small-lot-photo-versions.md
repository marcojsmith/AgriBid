# 0034. Small lot photo versions are made in the browser and kept on the lot

- Status: accepted
- Date: 2026-12-23

## Context

Cards and thumbnails load the full 1600 px photo. The backend is self-hosted
and may not load native image libraries, and the orphan sweep deletes any file
no scanned table refers to.

## Decision

- The browser makes three versions (longest edge 160, 320 and 640 px, never
  upscaled; WebP, else JPEG) after the original passes its content check.
- They are ordinary `lot_photo` uploads. `uploads.recordPhotoSizes` records them
  on the original's registry row; the save that puts the original on a lot
  writes `lots.photoSizes`, keyed by the ref in `images`, and binds their rows.
- `lots` is already scanned by the sweep, so no new table is needed. A separate
  table naming the original would keep it for ever.
- A version is never attachable in its own right (`uploads.versionOf`).
- After a lot can no longer be edited, versions can't be added to it, so a
  seller can't change what an approved lot will show.
- Photos that never passed through a browser (imported and older ones) get
  their versions from the importer or `scripts/backfill-photo-sizes.ts`, made
  with sharp on the maintainer's computer. Their version rows carry `versionOf` (the
  original's row, else the first version's) and no `checkedAs`, and no row is
  ever added for an original, so cleanup still keeps it (P8b1).

## Consequences

- A client makes the versions, so they are not proven to match the original.
  They pass the same content check as any lot photo.
- A photo can be saved without versions; readers must fall back to the original.
- Every write of `lots.images` and every lot delete must keep `photoSizes` and
  its files in step (`convex/lib/photoSizes.ts`, `deleteLotVersionFiles`).
- Queries hand out copy URLs, never the record or storage ids (`convex/lib/photoViews.ts`).
  Cards choose between the 320 and 640 px copies with `srcset`; small fixed views get one copy.
  Main photo, zoom, share previews and edit forms keep the original (P8b2).
  The Home hero and a sale card with a single photo offer the 640 px copy or the original.
- The `srcset` widths are the longest edge. A portrait copy is narrower than declared,
  so tall photos are slightly softer on high-density screens.

## 2026-12-25 amendment: gallery and moderation previews

The gallery offers the 640 px copy and original as responsive candidates, and may use the copy for the video poster. The original remains available for full-screen detail and as fallback. Only the initial photo or poster receives high priority; nearby slides are mounted as the reader moves and remain mounted once visited. Moderation previews use the existing responsive card copies while the review flow retains the originals. Photo ordering and storage do not change. Copy availability and network behavior still need an equivalent current-build trace; these choices do not assert a measured latency improvement.
