---
bump: patch
release: now
---

- **Seeding and dev tools can no longer give a real account extra rights.** Seeding made any account with `admin@agribid.com` an admin, and any with `mock-seller@farm.com` a verified seller. A public dev-only mutation could also make an admin without sign-in. The showcase seller is now always a synthetic profile.
  - **Upgrade notes.**
    - To create an admin, sign in once, then run `bunx convex run setup:makeAdmin '{"email":"you@example.com"}'`. Existing admins keep their role.
    - Remove the `ALLOW_DEV_ADMIN_PROMOTION` variable from your deployment if you set it; nothing reads it.
    - Seeding leaves accounts it promoted before unchanged. Check your admin and verified seller accounts.
