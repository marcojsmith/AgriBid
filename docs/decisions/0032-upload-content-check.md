# 0032. Lot files are checked by content before they can be attached

- Status: accepted
- Date: 2026-12-22

## Context

Browsers upload straight to Convex storage with a one-time URL, so no server
code sees the bytes. The attach mutations only had `_storage` metadata, whose
content type is whatever the client sent. Mutations cannot read file bytes.

## Decision

- The action `uploadChecks.checkUpload` claims the file for the caller, checks
  size and stored type, reads the leading bytes and records `uploads.checkedAs`.
- The attach mutations refuse a file that is new to a lot or sale and lacks the
  mark for that kind. A client that skips the action cannot attach.
- Files already attached are never rechecked.
- It is a Node action: a 50 MB video is too close to the default runtime's
  memory limit.

Uploading through an HTTP action was rejected: request bodies are capped at
20 MB, below the video limit.

## Consequences

- Only the leading bytes are checked. A file that starts like an image and holds
  other data passes; it is still served with an image or video type.
- A refused file stays in storage, unattached, until the orphan sweep removes it.
- Tabs opened before the deploy must reload to save a new file.
- No image moderation; that needs a paid provider.
