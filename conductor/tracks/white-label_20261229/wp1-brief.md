# WP1 brief: nobody becomes admin or verified seller by choosing an e-mail address

Worker: Claude Sonnet 5.6. Final review: Claude Opus (auth). Report to the white-label coordinator thread.

## Problem

- `convex/seeding/mockUsers.ts` (about line 100) makes any profile whose e-mail is `MOCK_ADMIN_EMAIL` (`admin@agribid.com`, `convex/seeding/mockData.ts:15`) an admin. `seed:runSeed` and `seed:weeklyReset` both reach it.
- The same file promotes any profile with `MOCK_SELLER_EMAIL` to a verified seller, skipping identity checks.
- `convex/admin_debug.ts` exposes a public `promoteToAdmin` mutation that needs no sign-in while `ALLOW_DEV_ADMIN_PROMOTION=true`.

Anyone who registers one of those addresses, on the live site or on someone's fork, can gain rights.

## Do

1. Tests first: a signed-up profile with either address keeps its role and verification after both seed entry points.
2. Seeding never changes the role or verification of a real account. Remove the admin promotion. The showcase seller is the synthetic `mock-*` profile (see `ensureMockSellerProfile` in `convex/seed.ts`); `runSeed` creates it too, so no sign-in is needed. Existing admins are not demoted.
3. Replace `convex/admin_debug.ts` with `convex/setup.ts`: `makeAdmin` as an `internalMutation` `{ email }` with args and returns validators. It requires exactly one existing profile, refuses suspended accounts, sets `role: "admin"` and `isVerified: true`, and writes the audit log with the masked e-mail. Run with `bunx convex run setup:makeAdmin '{"email":"..."}'`. Running it twice is harmless.
4. Delete `admin_debug.ts`, its test and `ALLOW_DEV_ADMIN_PROMOTION` references. Update `seed.test.ts`, `.env.example`, README and CONTRIBUTING (how to create the first admin), and add a line to `docs/LESSONS.md`. Regenerate `convex/_generated`.

## Boundaries

Code and tests only. Do not read or change any live setting, live user record or production deployment. Do not touch the importer, retiming code or `users.promoteToAdmin` (the in-app action by an existing admin). Do not add attribution or features.

## Done

The new tests pass with `bun run test --run` on the changed files; `bun run lint`, `bun run type-check`, `bun run build` pass; self-review by a read-only Sonnet agent; PR opened. Follow `AGENTS.md` for version and changelog (use `docs/changelog.d/` fragments and no hand-set version if #654 has merged).

End with `DONE WP1: PR <url>, head <SHA>, checks, review findings, open questions` sent to the coordinator thread.
