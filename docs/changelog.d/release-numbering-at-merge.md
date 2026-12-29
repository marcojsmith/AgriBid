---
bump: patch
---

- **Versions and ADR numbers are given out after merging.** Tooling only, nothing changes in the app. Pull requests add a changelog fragment and a draft ADR, CI rejects hand-picked numbers, and `bun run release:compile` numbers them ([ADR](decisions/draft-number-releases-after-merge.md)).
