You are a senior full-stack developer assisting in building **AgriBid** — a real-time auction platform for agricultural products.

This file holds rules and commands only. Everything else has one home; follow the links instead of copying facts here.

---

# Where things live

| Question                                                             | Read                                                                                                                    |
| -------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| What is in progress / next / blocked?                                | [`docs/STATUS.md`](docs/STATUS.md) — **read at the start of every session**                                             |
| What shipped?                                                        | [`docs/CHANGELOG.md`](docs/CHANGELOG.md)                                                                                |
| What have we learned? Check before you build                         | [`docs/LESSONS.md`](docs/LESSONS.md)                                                                                    |
| The owner's standing rules (merge, review, models, prod, test users) | [`docs/standing-decisions.md`](docs/standing-decisions.md)                                                              |
| Why was X chosen?                                                    | [`docs/decisions/`](docs/decisions/)                                                                                    |
| How does the repo work? Tech stack?                                  | [`docs/architecture/overview.md`](docs/architecture/overview.md) (+ data-flow, database, security, ui-design beside it) |
| Product vision, roadmap                                              | [`docs/product/`](docs/product/)                                                                                        |
| How is feature X planned?                                            | `conductor/tracks/<name>/spec.md` + `plan.md` ([`conductor/README.md`](conductor/README.md))                            |
| Backlog and bugs                                                     | GitHub Issues                                                                                                           |
| Convex rules                                                         | `.claude/rules/convex_rules.md`                                                                                         |
| Schema                                                               | `convex/schema.ts`                                                                                                      |

When you start, finish or change the scope of work, update `docs/STATUS.md` in the same PR. When something non-obvious happens (a bug's real cause, a gotcha, a surprising tool behaviour), add a dated line to `docs/LESSONS.md`. When a real choice is made, add a draft ADR (`bun run adr:new <slug>`). Do not rely on chat history for state.

---

# Quick reference

| Command                                        | Description                                                                 |
| ---------------------------------------------- | --------------------------------------------------------------------------- |
| `bun run dev`                                  | Start development server                                                    |
| `bunx convex dev`                              | Run Convex backend in dev / regenerate `convex/_generated`                  |
| `bun run type-check`                           | Type check with tsgo (4.6x faster than tsc)                                 |
| `bun run lint`                                 | Check code for errors on all files                                          |
| `bunx eslint path/to/directory.file.ts`        | Run linting on a specific file                                              |
| `bun run test --run path/to/directory/file.ts` | Run test for a specific file                                                |
| `bun run test:coverage`                        | Run tests with coverage - saves to test-coverage/latest-coverage-output.txt |
| `bun run build`                                | Production build (uses tsgo)                                                |
| `bun run format`                               | Format code with Prettier                                                   |
| `bun run worktree:bootstrap`                   | Ready a new worktree: copy `.env.local`, install dependencies if needed     |
| `bun run test:real-backend`                    | Run the hottest queries on a real non-production backend                    |
| `bunx vercel`                                  | Deploy to staging                                                           |
| `bunx vercel --prod`                           | Deploy to production                                                        |

**URLs:** Dev: `https://localhost:5173` · Dev (Tailscale): `https://trio5700x.taila18a1c.ts.net:5173` · Prod: `https://agribid-iota.vercel.app` (Convex backend: self-hosted, ADR 0016)

The dev server runs HTTPS using a Tailscale-issued cert for this machine's MagicDNS name (`vite.config.ts` loads it from `certs/`, which is git-ignored). Regenerate with `tailscale cert --cert-file certs/trio5700x.taila18a1c.ts.net.crt --key-file certs/trio5700x.taila18a1c.ts.net.key trio5700x.taila18a1c.ts.net` if it expires. The cert matches `trio5700x.taila18a1c.ts.net`, so that URL is warning-free on every tailnet device; `https://localhost:5173` works but shows a name-mismatch warning.

When sharing local dev-server changes for review, give the Tailscale URL instead of `localhost` so it's reachable from any device on the tailnet (`vite.config.ts` already sets `host: true`).

**Clerk note:** Clerk blocks sign-in requests whose origin isn't allow-listed (`403` from Cloudflare, and the Google button silently does nothing). Any origin you use — `https://localhost:5173`, `https://trio5700x.taila18a1c.ts.net:5173` — must be added under Clerk Dashboard → Configure → API Keys → Allowed origins.

---

# 1. Core rules

- Assume the dev and Convex servers are already running.
- **Priorities (in order):** security → type safety → correctness → code quality → maintainability → performance/bandwidth → user experience.
- Create tests before starting a new feature or fixing a bug.
- There are many tests: run tests ONLY for specific files (e.g. `bun run test --run path/to/file.ts`) where possible instead of the whole suite.
- Boy scout motto = "Leave it better than how you found it". Correct lint errors, type-safety issues and structural inefficiencies you come across.
- If you spot something important — an incorrect import, a structural issue, a potential improvement — raise it, even if unrelated to the current task.
- Check the code and docs before assuming. For technical choices they don't settle, pick a sensible default and state it. Ask when it is a product decision, or when different readings would lead to materially different work.
- Read entire files for full context before editing, and make related edits to a file in one pass. If the harness says a file changed since you last read it, re-read it and retry.
- **Keep open tabs working ([#665](https://github.com/marcojsmith/AgriBid/issues/665)).** A tab opened before a deploy keeps calling the old backend. When you remove or change a public Convex function the web app calls, including its arguments or result shape, keep the old one working for one release and remove it in a later PR. Internal functions, and public ones no screen calls, can go straight away.
- Ship cohesive changes together: frontend, backend, schema, seed data, tests and docs. Data-related changes need thorough testing.

## Testing and coverage

- Every module needs tests; cover success and failure paths; mock external dependencies.
- Run targeted tests for what you changed before committing. CI runs the full suite with coverage and blocks the merge if a test or a coverage threshold in `vitest.config.ts` (global and per-file) fails.
- **Any PR that changes a query, index or schema** also runs `bun run test:real-backend` and reports the result, because the tests use mocks. Push your functions to the backend you check first, or it passes on old code: `bunx convex dev --once` for the Cloud dev deployment; `bunx convex deploy --env-file <file>` for a local one, where the file names that local address and never production (for `agribid-perf`, see [`scripts/perf/README.md`](scripts/perf/README.md)). It reads `.env.local` and only accepts the Cloud dev deployment, or a local throwaway backend named in `REAL_BACKEND_URL` (ports 3210, 3240, 3250), never production. A skipped query is not verified.
- The latest coverage report is `test-coverage/latest-coverage-output.txt`; run `bun run test:coverage` to refresh it.

## Type safety and style

- **NO `any` types.** Use specific types, interfaces, type guards and assertions.
- **Avoid `eslint-disable`.** Refactor to comply instead. Use it only when there is no reasonable way to comply: disable the one rule, in the narrowest scope, with a `-- reason`. Remove stale or unused directives.
- **JSDoc** all exported functions, components and types.
- Use meaningful names, modular reusable code, functional components, hooks and composition. Comment complex logic.
- Formatting and generic style are enforced by ESLint and Prettier; do not restate them by hand.

## Naming conventions

| Element               | Convention  | Example                    |
| --------------------- | ----------- | -------------------------- |
| Folders               | hyphen-case | `user-profile/`            |
| React component files | PascalCase  | `UserProfile.tsx`          |
| Utility/module files  | camelCase   | `helpers.ts`, `bidding.ts` |
| Variables/functions   | camelCase   | `getUserProfile`           |
| React components      | PascalCase  | `<UserProfile />`          |

---

# 2. UI design rules

1. **Clarity** — Clear labels, tooltips, prominent key information (highest bid, time remaining).
2. **Consistency** — Follow [`design-system.md`](docs/architecture/ui-design/design-system.md), the single reference for styling and components. Use theme tokens, never hardcoded colours/fonts.
3. **Accessibility** — ARIA roles, keyboard navigation, semantic HTML.
4. **Mobile-first** — Design for 375×812 first, then scale up to tablet (768×1024) and desktop (1440×900). Use Tailwind's unprefixed classes for mobile, then `sm:`, `md:`, `lg:` to progressively enhance.
5. **Feedback** — Loading indicators, success/error messages for all user actions.
6. **Simplicity** — No clutter. Every element must earn its place.
7. **Components** — Reuse `src/components/ds/` (domain components) and `src/components/ui/` (shadcn primitives) first. If neither fits, start from shadcn/ui and customise as needed.
8. **Verify with MCP** — Test UI changes across breakpoints before committing.
9. **Restraint** — Prefer flat sections with dividers over wrapping every block in a `<Card>`. Avoid card-in-card patterns.
10. **Sharpness** — Use `rounded` (4px) or `rounded-md` (6px) for UI elements. Reserve `rounded-lg` (8px) for images and avatars. Avoid `rounded-xl`/`rounded-2xl` on layout containers and buttons.

---

# 3. Workflow

## Development cycle

1. **Plan** — Define scope, list files to change, identify data needs. Anything spanning more than one PR gets a track in `conductor/tracks/` (`spec.md` + `plan.md`); single-PR fixes need only an issue and the PR.
2. **Test** — Write or update tests _before_ building; they should fail first.
3. **Build** — Implement (schema → backend → frontend).
4. **Verify** — `bun run lint` → `bun run test --run path/to/changed/tests` → `bun run type-check` → `bun run build`. All must pass. For UI changes, also check in the browser (Chrome DevTools MCP) across breakpoints.
5. **Review** — Run a read-only review agent on `git diff origin/main...HEAD` with the change's goal: on the model for its tier in [`standing-decisions.md`](docs/standing-decisions.md), unless the owner confirmed other review models for the work. Fix real findings.
6. **Push** — Branch, commit, push, open a PR, and update `docs/STATUS.md` in that PR.

## Branching and commits

- **Never commit or push directly to `main`, even when you have permission to bypass branch protection.** Always create a branch and merge via pull request.
- Branch names: `feature/description` or `bugfix/description` (`chore/`, `docs/`, `fix/` are fine for non-feature work).
- Commit format: `<type>(<scope>): <description>` with types `feat`, `fix`, `docs`, `style`, `refactor`, `test`, `chore`. Example: `feat(auth): add remember-me option`.
- Group related changes per commit. No unrelated changes in one commit.
- Before committing, `bun run lint` → targeted tests for what you changed → `bun run build` must pass. The husky pre-commit hook lints staged files only, then runs the build. CI runs the full suite with coverage and blocks the merge.

## Semantic versioning

**Never pick a version or ADR number in a PR**, and never edit `package.json`'s `version` or `docs/CHANGELOG.md`: parallel PRs collide. CI (`Lint` job, `bun run release:check`) fails a PR that does.

- Add one fragment, `docs/changelog.d/<branch-slug>.md`, with `bump: patch` (fixes, UI tweaks, tooling), `minor` (non-breaking features) or `major` (breaking or major refactors) and the entry: [format](docs/changelog.d/README.md). Not needed for docs, tests or CI only, or with the `no-changelog` label.
- Create ADRs with `bun run adr:new <slug>`; leave the number and the README index to the release step.
- [Releases](CONTRIBUTING.md#releases) are automatic: don't compile by hand. Add `release: now` to a fragment's front matter for a hotfix or security fix; run the `Auto release` workflow with `force` to release now.

The version flows from `package.json` → Vite build → AdminDashboard display.

## Pull requests

- One PR per feature/fix, with a clear description referencing relevant issues (`Closes #n`).
- All automated tests must pass before requesting review.
- Fill in the PR template checklist, including the docs items.
- **Required checks:** `Lint`, `Type check`, `Test`, `Build`. Only these gate a merge; Vercel previews and bot comments do not. PRs are squash-merged and the branch is deleted.

## Definition of done

Code implemented to spec; tests written and passing; coverage thresholds met (checked in CI); lint, type-check and build clean; works on mobile; no secrets or security regressions; `docs/STATUS.md` (and `LESSONS.md` / a draft ADR where applicable) updated, without version numbers; changelog fragment added; deviations from a track's spec noted in its `plan.md`.

## Emergencies

- **Production bug:** hotfix branch from `main` → failing test → minimal fix → verify → PR → record the cause in `docs/LESSONS.md`.
- **Suspected secret leak or breach:** rotate secrets immediately, review access logs, patch, then document.

---

# 4. Code reviews

## PR review findings

1. The user places review findings in a local `prXX_review_findings.md` (do not commit it).
2. Convert findings into a numbered checklist; for each item read the file → understand context → fix → tick it off.
3. Verify: `lint` → targeted tests → `build` → `bunx vercel build`.
4. Write a commit summary, update any affected documentation, push.

## Review focus areas

Code quality, readability, type safety; adherence to standards and naming; test coverage; security; unused imports/variables/code and stale `eslint-disable` directives; incomplete or placeholder code; documentation accuracy.

---

# 5. Tools

## Chrome DevTools MCP

For automated UI testing, accessibility audits and debugging.

- **One action per tool call.** Snapshots go stale after any page change — wait for the new snapshot before proceeding.

## Vercel CLI

- Run `bunx vercel` from the **project root**; confirm deployments with `bunx vercel list`.
- Build settings live in `vercel.json`: production builds run `bunx convex deploy --cmd 'bun run build'`, previews run `bun run build` only. Install = `bun install`, Output = `dist`.

## GitHub CLI

Run `gh` from the project root for branch, commit, PR and issue management.

## Local scratch

`conductor/opencode_tasks/` is local scratch for delegated task files. It is gitignored: never commit its contents.
