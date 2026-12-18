# 0027 - Node.js support and jsdom 31

Date: 2026-12-18 | Status: Accepted

## Context

AgriBid declared Node `>=22`, and GitHub Actions used the runner's default
Node version. The locked Vite and Vitest versions require at least 22.12.0
on Node 22. ESLint requires at least 22.13.0 on that line. The installed
`eslint-plugin-jsdoc` 65.4.8 already requires `^22.22.2 || >=24.15.0`.
The previous declaration also included Node 23 and 25, which Vitest 5.0.5
excludes. [Vitest 5 migration guide](https://vitest.dev/guide/migration/)

jsdom 31.3.0 declares `^22.22.2 || ^24.15.0 || >=26.0.0`. On Node 22.14.0, its
Undici dependency fails during import before Vitest can start a DOM worker.

## Decision

Support `^22.22.2 || ^24.15.0 || ^26.0.0` and update jsdom to 31.3.0. These
are the three current Node LTS lines, and their minimum versions satisfy the
locked tooling, including Vite, Vitest, ESLint, `eslint-plugin-jsdoc`, and
jsdom. The caret ranges confine support to those major versions.
[Node.js releases](https://nodejs.org/en/about/previous-releases)

Use exactly Node 22.22.2 for CI lint, type check, test and build jobs. When a
dependency raises the required Node version, update `engines.node`, the README
prerequisite and the CI pin together.

## Consequences

Developers on older Node 22 or 24 releases need to update their Node
installation. The supported majors match the Node versions available on
Vercel. [Vercel Node.js versions](https://vercel.com/docs/functions/runtimes/node-js/node-js-versions)
