# 0018 - Per-lot encrypted collection address

Date: 2026-11-29 | Status: Accepted

## Context

Until now a seller had one collection address, `profiles.collectionAddress`: free text, encrypted with the PII key, and shown to a winner only after an admin confirms their payment (`lotPayments.getMyCollectionDetails`). Separately, every lot asked for a public `location` (town) and `province`.

In the Sell redesign (`improve-screen-mockups`, sell round 1) the owner overrode the "one address for now" recommendation (decision 6). A farmer with two farms must be able to say where each machine stands without editing Account each time. The lot's town and province must come from that address, and the street address must stay private until payment is confirmed.

## Decision

- **New optional field:** `lots.collectionAddress` holds the AES-GCM ciphertext (`encryptPII`, the same key as the profile address) of a JSON object `{ line, town, postalCode?, province }`. Helpers live in `convex/lib/lotAddress.ts`.
- **Structured input:** the wizard sends the address as structured fields (`collectionAddressValidator`) on `saveDraft` or `createLot`. The server trims it, validates it (line and town required, postal code 4 digits) and encrypts it. It also copies `town` to `lots.location` and `province` to `lots.province`, the public fields that lot cards and sale pages already use. `null` clears the address.
- **One source for town and province:** once a lot has an address, separately sent `location` and `province` values are ignored (`saveDraft`, `updateLot`), so they cannot drift from the address.
- **On submit:** `submitLotForReview` / `sendLotForApproval` re-copy town and province from the decrypted address. A lot with no address of its own (saved by the old wizard) gets a snapshot of the Account address plus its own town and province. With neither, submit fails with "Add where the machine stands.", so every lot sent for approval carries its own address.
- **Known addresses:** `sell.getMyCollectionAddresses` (owner only) decrypts the caller's lots (newest 200), removes duplicates while ignoring case, spacing and punctuation, sorts them by last save, then appends the Account address unless the same text is already listed. The Account address is free text, so it comes back with `town` and `province` set to null, and the wizard asks for those.
- **Collection details:** `getMyCollectionDetails` returns the lot's address, formatted. It falls back to the Account address only when the lot has no address of its own. If the lot's address can't be decrypted it returns no address and logs an error, instead of quietly showing the Account address. The release gate is unchanged: only the payment's buyer, only after admin confirmation.
- **Admin read:** `admin.lotAddress.getLotCollectionAddress` (admin only) returns a lot's decrypted address. It is a mutation so every read is written to the audit log (`VIEW_LOT_COLLECTION_ADDRESS`), the same pattern as the KYC profile read.
- **No exposure:** every lot query maps lots through explicit summary validators, none of which carries `collectionAddress`. `publicLeaks.test.ts` now fails if the key or its value appears in a public result.

### Sell lifecycle rules decided alongside (S1)

- **Drafts before the ID check (owner, 2026-11-29):** `saveDraft` and draft photo upload need only a signed-in user with a profile, not KYC. `submitLotForReview` (and `createLot` when not a draft) requires a verified ID: the typed `SELLER_DETAILS_REQUIRED` error lists `idVerified` first, then `sellerType` and `vatRegistered`. `sell.getMySellerReadiness` reports the same list. The 20-draft cap still applies.
- **No edits while waiting for approval:** a `pending_review` lot can't be edited through `saveDraft` or `updateLot` ("Withdraw it to make changes."). `withdrawLot` moves it back to draft.
- **Stale reviews:** submit stamps `lots.submittedAt`. `approveLot` and `rejectLot` take the `submittedAt` the admin saw and refuse if it changed ("This lot changed since you opened it.").
- **Photos are our uploads:** photo refs must be image files in our storage, or refs already on the lot (legacy lots keep theirs). The eight-angle and minimum-photo checks count only valid uploads. Legacy photos are never dropped.
- **No reserve stays 0:** the reserve is never defaulted to the opening bid.

## Consequences

- Additive schema only (optional fields plus the `by_status_and_updatedAt` index), so backups and restores stay compatible. No migration: older lots fall back to the Account address.
- One AES-GCM decrypt per lot when listing known addresses (at most 200), which is acceptable for an owner-only query.
- Encryption uses a random IV, so ciphertexts cannot be compared: de-duplication happens after decryption, on the server.
- A seller can build a whole listing before their ID is checked, but can't send it until it is.
- If the PII key is rotated, lot addresses need re-encrypting along with every other PII field.
