# 0017 - Per-lot encrypted collection address

Date: 2026-11-29 | Status: Accepted

## Context

Until now a seller had one collection address, `profiles.collectionAddress`: free text, encrypted with the PII key, and shown to a winner only after an admin confirms their payment (`lotPayments.getMyCollectionDetails`). Separately, every lot asked for a public `location` (town) and `province`.

In the Sell redesign (`improve-screen-mockups`, sell round 1) the owner overrode the "one address for now" recommendation (decision 6). A farmer with two farms must be able to say where each machine stands without editing Account each time. The lot's town and province must come from that address, and the street address must stay private until payment is confirmed.

## Decision

- **New optional field:** `lots.collectionAddress` holds the AES-GCM ciphertext (`encryptPII`, the same key as the profile address) of a JSON object `{ line, town, postalCode?, province }`. Helpers live in `convex/lib/lotAddress.ts`.
- **Structured input:** the wizard sends the address as structured fields (`collectionAddressValidator`) on `saveDraft` or `createLot`. The server trims it, validates it (line and town required, postal code 4 digits) and encrypts it. It also copies `town` to `lots.location` and `province` to `lots.province`, the public fields that lot cards and sale pages already use. `null` clears the address.
- **On submit:** `submitLotForReview` / `sendLotForApproval` re-copy town and province from the decrypted address. A lot with no address of its own (saved by the old wizard) gets a snapshot of the Account address plus its own town and province. With neither, submit fails with "Add where the machine stands.", so every lot sent for approval carries its own address.
- **Known addresses:** `sell.getMyCollectionAddresses` (owner only) decrypts the caller's lots (newest 200), removes duplicates while ignoring case, spacing and punctuation, sorts them by last save, then appends the Account address unless the same text is already listed. The Account address is free text, so it comes back with `town` and `province` set to null, and the wizard asks for those.
- **Collection details:** `getMyCollectionDetails` returns the lot's address, formatted, falling back to the Account address for older lots. The release gate is unchanged: only the payment's buyer, only after admin confirmation.
- **No exposure:** every lot query maps lots through explicit summary validators, none of which carries `collectionAddress`. `publicLeaks.test.ts` now fails if the key or its value appears in a public result.

## Consequences

- Additive schema only (optional field), so backups and restores stay compatible. No migration: older lots fall back to the Account address.
- One AES-GCM decrypt per lot when listing known addresses (at most 200), which is acceptable for an owner-only query.
- Encryption uses a random IV, so ciphertexts cannot be compared: de-duplication happens after decryption, on the server.
- Admins cannot see a lot's address in the admin UI yet. Add an admin-only read if support needs it.
- If the PII key is rotated, lot addresses need re-encrypting along with every other PII field.
