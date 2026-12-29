# Contributing to AgriBid

Thanks for helping. By taking part you agree to follow the [Code of Conduct](CODE_OF_CONDUCT.md).

**Found a security problem?** Do not open an issue. Follow the [security policy](SECURITY.md).

## Before you start

- Pick or open a [GitHub issue](https://github.com/marcojsmith/AgriBid/issues). There are forms for bug reports and feature requests.
- Read [`AGENTS.md`](AGENTS.md) (coding rules, naming, UI rules, workflow) and [`docs/STATUS.md`](docs/STATUS.md) (what is in progress).
- How the code fits together: [`docs/architecture/overview.md`](docs/architecture/overview.md).

AgriBid is released under the [MIT License](LICENSE).

## Setup

You need:

- [Node.js](https://nodejs.org/) 22.22.2 or later in 22.x, 24.15.0 or later in 24.x, or 26.x
- [Bun](https://bun.sh/)
- A [Convex](https://www.convex.dev/) deployment and a [Clerk](https://clerk.com/) application of your own

1. Fork the repository on GitHub, then clone your fork and install:

   ```bash
   git clone https://github.com/<your-username>/AgriBid.git
   cd AgriBid
   bun install
   ```

2. Create your Convex deployment:

   ```bash
   bunx convex dev
   ```

   This writes `.env.local`, including `VITE_CONVEX_URL` and `VITE_CONVEX_SITE_URL`. Expect this first run to fail because backend variables are missing; the next steps set them.

3. In the Clerk dashboard, create a JWT template named `convex` with the claim `"aud": "convex"`. The app requests this template by name. Its Issuer URL is your `CLERK_JWT_ISSUER_DOMAIN`.
4. Set the backend variables on your Convex deployment; Convex does not read them from `.env.local`.

   ```bash
   bunx convex env set CLERK_JWT_ISSUER_DOMAIN https://your-instance.clerk.accounts.dev
   bunx convex env set ALLOWED_ORIGINS http://localhost:5173
   bunx convex env set PII_ENCRYPTION_KEY "$(openssl rand -base64 24)"
   ```

   - `PII_ENCRYPTION_KEY` must be exactly 32 characters, which `openssl rand -base64 24` produces. On Windows, run it in Git Bash if `openssl` is not found. Set it once: data encrypted with one key cannot be read with another. For local development only, you can set `ALLOW_PII_DEV_FALLBACK=true` instead.
   - Uploading identity documents also needs `DOCUMENT_ENCRYPTION_KEY` (see `.env.example`), or `ALLOW_DOCUMENT_DEV_FALLBACK=true` for local development only.

5. Add your Clerk publishable key to `.env.local`:

   ```bash
   VITE_CLERK_PUBLISHABLE_KEY=your_clerk_publishable_key
   ```

   `.env.example` lists the other variables. If you copy it over `.env.local`, replace its `VITE_CONVEX_SITE_URL` placeholder with your deployment's `https://<name>.convex.site` address, or delete that line.

6. Start the backend and the frontend in two terminals:

   ```bash
   bunx convex dev
   bun run dev
   ```

The dev server uses HTTP unless it finds `certs/<name>.crt` and `certs/<name>.key`, where `<name>` is `TAILSCALE_CERT_NAME` from `.env.local` (see `vite.config.ts`). If you use HTTPS or another address, add that origin to `ALLOWED_ORIGINS`. If sign-in does not work, check the JWT template and `CLERK_JWT_ISSUER_DOMAIN`. To load sample data, follow [Seeding Data](README.md#seeding-data). Never seed a production deployment with mock data.

### The first admin

No e-mail address or seed grants admin rights. Sign in to the app once, so your profile exists, then run this against your own deployment:

```bash
bunx convex run setup:makeAdmin '{"email":"you@example.com"}'
```

`setup:makeAdmin` is an internal function: only someone with access to the deployment can run it. The e-mail must belong to exactly one account that is not suspended. After that, admins promote others in the app.

## Commands

| Command                             | What it does                             |
| ----------------------------------- | ---------------------------------------- |
| `bun run dev`                       | Start the development server             |
| `bunx convex dev`                   | Run the backend and regenerate its types |
| `bun run lint`                      | Lint the whole project                   |
| `bun run type-check`                | Type check                               |
| `bun run test --run`                | Run all tests once                       |
| `bun run test --run path/to/a/test` | Run one test file                        |
| `bun run test:coverage`             | Run tests with coverage                  |
| `bun run build`                     | Production build                         |
| `bun run format`                    | Format the whole project with Prettier   |

## Making a change

- Write or update tests before the change. Run the tests for what you changed before committing. CI runs the full suite with coverage and blocks the merge if a test or a coverage threshold in `vitest.config.ts` fails.
- No `any` types. Avoid `eslint-disable`; if there is no other way, disable one rule in the narrowest scope with a `-- reason`.
- Test UI changes on a phone-sized screen (375 px) as well as tablet and desktop.
- Ship the frontend, backend, schema, seed data, tests and docs for one change together.

## Branches and commits

- Never commit to `main`. Branch from it, using `feature/description` or `bugfix/description` (`chore/`, `docs/` and `fix/` are fine for other work).
- Commit messages are `<type>(<scope>): <description>`, with type `feat`, `fix`, `docs`, `style`, `refactor`, `test` or `chore`. For example: `feat(auth): add remember-me option`.
- Keep unrelated changes out of a commit.
- The pre-commit hook checks for new `eslint-disable` lines without a reason, lints, formats and type-checks staged files, then runs the build.

## Pull requests

1. Run `bun run lint`, `bun run test --run path/to/a/test` for what you changed, `bun run type-check` and `bun run build`.
2. Update the docs your change affects: `docs/STATUS.md`, and where they apply `docs/LESSONS.md` and a draft ADR (`bun run adr:new <slug>`).
3. Add one [changelog fragment](docs/changelog.d/README.md) saying how big the change is (`bump: patch`, `minor` or `major`). Leave `version` in `package.json` and `docs/CHANGELOG.md` alone; CI fails a pull request that edits them or numbers an ADR.
4. Open one pull request per feature or fix against `main`, reference the issue (for example `Closes #n`) and fill in the template checklist.

The required checks are `Lint`, `Type check`, `Test` and `Build`. Maintainers squash-merge pull requests.

## Releases

Versions and ADR numbers are given out after merging, so that parallel pull requests cannot pick the same one. This is automatic. The `Auto release` workflow runs when CI passes on `main`, daily at 04:00 UTC and by hand. It releases when any of these is true:

- 5 or more fragments are pending;
- a `minor` or `major` fragment is at least 24 hours old, so that related pull requests can land with it;
- the oldest fragment is 3 or more days old;
- a fragment has `release: now` in its front matter (hotfixes and security fixes).

To release at once, run the workflow by hand with `force`; if that run shows as cancelled because a newer one replaced it, run it again. It does nothing while a `release/` pull request is open, or with no fragments.

It compiles the fragments: the largest `bump` sets `version` in `package.json`, [`docs/CHANGELOG.md`](docs/CHANGELOG.md) gets one dated section, the fragments are deleted, and each `docs/decisions/draft-*.md` gets the next free number. Claude writes the section's highlights and groups the entries, and may raise (never lower) the bump with a reason in the pull request; if that step fails, the entries are listed as written. The workflow then opens a `release/vX.Y.Z` pull request, waits for the required checks and merges it, skipping the code owner review for that pull request only. If `main` moves while the checks run, the pull request is closed and the next run rebuilds it. If a check fails, the pull request stays open and the run fails: fix the cause, then close it (or merge it) so releases resume.

It needs two repository secrets: `CLAUDE_CODE_OAUTH_TOKEN`, and `RELEASE_TOKEN`, an admin's token with read and write access to contents and pull requests. To compile by hand instead, run `bun run release:compile` on a `release/` branch off `origin/main` and merge it as a pull request.

When CI passes on `main` for a `version` in `package.json` that has no release, the `Release` workflow tags the commit that set the version `vX.Y.Z` and publishes a GitHub release. If CI did not pass on that commit, it tags the first later one it can that did. The notes are that version's entries in `docs/CHANGELOG.md` as of the commit CI passed on.

- **Upgrade notes** are optional. Add them to a fragment only when someone running the app has to do something: a backfill, a new setting or environment variable, or another manual step. Indent the line by two spaces and its items by four. They appear under their own heading in the release.

A version with a published release is left alone. A tag with no release gets one, on that tag. A draft release fails the workflow until you publish or delete it. If the workflow failed, fix the cause; the next push that passes CI, or a manual run of the workflow on `main`, publishes the current version.
