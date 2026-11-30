# 0018 - Per-lot encrypted collection address

Date: 2026-11-29 | Status: Accepted

## Context

Until now a seller had one collection address, `profiles.collectionAddress`: free text, encrypted with the PII key, and shown to a winner only after an admin confirms their payment (`lotPayments.getMyCollectionDetails`). Separately, every lot asked for a public `location` (town) and `province`.

In the Sell redesign (`improve-screen-mockups`, sell round 1) the owner overrode the "one address for now" recommendation (decision 6). A farmer with two farms must be able to say where each machine stands without editing Account each time. The lot's town and province must come from that address, and the street address must stay private until payment is confirmed.

## Decision

- **New optional field:** `lots.collectionAddress` holds the AES-GCM ciphertext (`encryptPII`, the same key as the profile address) of a JSON object `{ line, town, postalCode?, province }`. Helpers live in `convex/lib/lotAddress.ts`.
- **Structured input:** the wizard sends the address as structured fields (`collectionAddressValidator`) on `saveDraft` or `createLot`. The server trims it, validates it (line and town required, postal code 4 digits) and encrypts it. It also copies `town` to `lots.location` and `province` to `lots.province`, the public fields that lot cards and sale pages already use. `null` clears the address.
- **One source for town and province:** once a lot has an address, separately sent `location` and `province` values are ignored (`saveDraft`, `updateLot`, and the admin's `adminUpdateLot` including `clearProvince`), so they cannot drift from the address.
- **On submit:** `submitLotForReview` / `sendLotForApproval` re-copy town and province from the decrypted address. A lot whose address exists but can't be decrypted is refused ("We couldn't read where this machine stands…"), logged, and never overwritten. A lot with no address of its own (saved by the old wizard) gets a snapshot of the Account address plus its own town and province. With neither, submit fails with "Add where the machine stands.", so every lot sent for approval carries its own address.
- **Known addresses:** `sell.getMyCollectionAddresses` (owner only) decrypts the caller's lots (newest 200), removes duplicates while ignoring case, spacing and punctuation, sorts them by last save, then appends the Account address unless the same text is already listed. The Account address is free text, so it comes back with `town` and `province` set to null, and the wizard asks for those.
- **Collection details:** `getMyCollectionDetails` returns the lot's address, formatted. It falls back to the Account address only when the lot has no address of its own. If the lot's address can't be decrypted it returns no address and logs an error, instead of quietly showing the Account address. The release gate is unchanged: only the payment's buyer, only after admin confirmation.
- **Admin read:** `admin.lotAddress.getLotCollectionAddress` (admin only) returns a lot's decrypted address. It is a mutation so every read is written to the audit log (`VIEW_LOT_COLLECTION_ADDRESS`), the same pattern as the KYC profile read.
- **No exposure:** every lot query maps lots through explicit summary validators, none of which carries `collectionAddress`. `publicLeaks.test.ts` now fails if the key or its value appears in a public result.

### Sell lifecycle rules decided alongside (S1)

- **Drafts before the ID check (owner, 2026-11-29):** `saveDraft` and draft photo upload need only a signed-in user with a profile, not KYC. `submitLotForReview` (and `createLot` when not a draft) requires a verified ID: the typed `SELLER_DETAILS_REQUIRED` error lists `idVerified` first, then `sellerType` and `vatRegistered`. `sell.getMySellerReadiness` reports the same list. The 20-draft cap still applies.
- **No edits while waiting for approval:** a `pending_review` lot can't be edited through `saveDraft` or `updateLot` ("Withdraw it to make changes."). `withdrawLot` moves it back to draft.
- **Stale reviews:** submit stamps `lots.submittedAt`. `approveLot` and `rejectLot` take the `submittedAt` the admin saw and refuse if it changed ("This lot changed since you opened it.").
- **Photos are the seller's own uploads (upload registry):** a new `uploads` table records who uploaded each lot file (`storageId`, `userId`, `kind`, `lotId`). The wizard calls `uploads.registerUpload` right after each upload; an unregistered file less than 24 hours old is claimed by the first seller who attaches it (older clients). A lot accepts a new photo, cold start video or condition report only when the registry says the seller uploaded it and it is not on another lot; refs already on the lot (legacy or imported) stay. The eight-angle and minimum-photo checks count only image uploads. Legacy photos are never dropped, and an existing lot's extra photos may exceed the usual cap (also in `updateLot`).
- **Deleting files:** draft delete, the abandoned-draft cleanup, condition-report replace or delete, and cold-start-video replace delete a file only when the lot's seller owns it in the registry and it is bound to that lot. Files from before the registry (no row) are never deleted by these paths, because they may be shared.
- **Flags:** auto-hide records `hiddenByFlagsAt`. Withdrawing (and sending again) clears the hide. Dismissing a flag restores only a lot not sent again since it was hidden; anything else waits for normal approval.
- **Admin status changes:** an admin can't move a draft or not-approved lot to review or approved (`adminUpdateLot` refuses, `bulkUpdateLots` skips it), so the submit checks can't be skipped.
- **Drafts:** the 20-draft cap limits creating new drafts only (a bounded read); withdrawing or reopening a not-approved lot may take a seller over it. `getMyDraft()` returns the most recently saved draft (`by_sellerId_and_status_and_updatedAt`).
- **No reserve stays 0:** the reserve is never defaulted to the opening bid.

## Consequences

- Additive schema only (optional fields plus the `by_status_and_updatedAt` index), so backups and restores stay compatible. No migration: older lots fall back to the Account address.
- One AES-GCM decrypt per lot when listing known addresses (at most 200), which is acceptable for an owner-only query.
- Encryption uses a random IV, so ciphertexts cannot be compared: de-duplication happens after decryption, on the server.
- A seller can build a whole listing before their ID is checked, but can't send it until it is.
- Files uploaded before the registry stay in storage when their lot is deleted (a small storage cost, never a lost photo). A backfill that registers existing lot files to their sellers could be added later; it is not needed for correctness.
- The current wizard keeps working: it registers uploads, loads a resumed lot's own photo refs (not display URLs) before saving photos, shows the server's message on a refused submit and opens the step to fix (or links to Account), and My listings offers Withdraw for a lot waiting for approval.
- If the PII key is rotated, lot addresses need re-encrypting along with every other PII field.
