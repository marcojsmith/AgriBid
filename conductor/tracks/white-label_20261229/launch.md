# Launch: a new public repository with a clean history

Owner, 2026-12-29: publish to a **new public repository `open-auction-platform`** with one clean first commit; the current repository becomes a private archive. This replaces renaming it. Last work package of the track. Creating the repository, moving the live site and making this one private **each need the owner's OK at the time**. No custom domain: the live site stays on its free Vercel address.

Starts only when the brand settings are live and match today's look (AgriBid's look is in its database), and the code no longer depends on the old repository name (footer link, release script fallback, docs links).

## 1. Clean start

- Export only the tracked files of `main` (`git archive`) into a new, empty folder, then `git init` and one first commit with a GitHub noreply address.
- **Never push, mirror or fork this repository's `.git`.** The local copy holds T3 snapshot refs that contain a real env file (`.env.local.cloud-backup`, never on GitHub).
- Before the first push, scan the export for secrets, personal details (names, e-mail addresses, host names, server address) and old brand names. Report finds as file and type only.

## 2. What goes in

- Keep: code, tests, setup, deploy, backup and upgrade guides, architecture docs, decisions, contributing, security policy, licence.
- Changelog: a short summary and one entry for the first release.
- Leave out: conductor tracks, `docs/STATUS.md`, standing decisions and other agent working notes, unless a contributor needs them. `AGENTS.md` stays only if rewritten for contributors.
- Remove or reword references to old issue and pull request numbers; they would point nowhere or at the wrong thing.

## 3. One codebase afterwards

The live site deploys from the new repository and all further work happens there. There is no private copy to keep in step.

## 4. Set up again

| Item                                                                                   | Note                                                                                                                                           |
| -------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Actions secrets                                                                        | `RELEASE_TOKEN` (the owner creates a new one; the current one covers only this repository) and `CLAUDE_CODE_OAUTH_TOKEN`                       |
| Vercel Git connection                                                                  | Same Vercel project, so the address and variables stay; check the Convex deploy setup still works                                              |
| Branch protection, Dependabot, private security reporting, labels, topics, description | New repository settings                                                                                                                        |
| Open issues worth keeping                                                              | Recreate with reworded text rather than transfer, so old history does not travel with them                                                     |
| Scheduled tasks, T3 project, local remotes and worktrees                               | Point at the new repository                                                                                                                    |
| Admin error-report repository (`github_repo_owner`, `github_repo_name`)                | Stored in production; a live change                                                                                                            |
| First release                                                                          | The release workflow publishes the version in `package.json` if it has a changelog entry, and fails without one. Recommended: start at `1.0.0` |

## 5. Order, with a way back

1. New repository passes its required checks.
2. A preview deployment from it works.
3. The live site switches (owner OK). Way back: reconnect Vercel to this repository.
4. A few days later this repository goes private (owner OK). First check what private repositories lose on the owner's GitHub plan: on the free plan, branch protection and unlimited Actions minutes.

## Also needed before the README is final

Screenshots and links use the new repository address only after it exists.
