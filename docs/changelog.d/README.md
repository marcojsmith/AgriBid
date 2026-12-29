# Changelog fragments

Each pull request that changes the app or its tooling adds **one** file here, `<branch-slug>.md` (for branch `feature/bid-alerts`, `bid-alerts.md`):

```markdown
---
bump: patch
---

- **What changed (part of #n).** Details.
  - **Upgrade notes.**
    - Run `bunx convex run <module>:<backfill> '{}'` once.
```

- `bump` is `patch` (fixes, UI tweaks, tooling), `minor` (non-breaking features) or `major` (breaking changes or major refactors).
- Add `release: now` under `bump` only for a hotfix or security fix that cannot wait for the [usual rules](../../CONTRIBUTING.md#releases).
- Each entry is a bullet with a bold title. Leave the version out; it is added at release.
- **Upgrade notes** are optional: only when someone running the app has to do something. Indent the line by two spaces and its items by four.
- Write links relative to `docs/`, where the entry ends up, for example `decisions/draft-my-choice.md`.
- Don't delete another pull request's fragment.
- Docs, tests and CI changes need no fragment; other exceptions need the `no-changelog` label.

[Releases](../../CONTRIBUTING.md#releases) says how the files are compiled. Don't edit `docs/CHANGELOG.md` or `version` in `package.json` by hand.
