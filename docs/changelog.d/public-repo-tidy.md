---
bump: patch
---

- **Public repository tidy-up.** Archived plans, finished mockups, unused agent-tool folders and the maintainer's machine details are no longer in the repository.
  - **Upgrade notes.**
    - The HTTPS dev server has no default certificate name: set `TAILSCALE_CERT_NAME` in `.env.local` if you use one.
