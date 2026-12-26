# 0056 - DOM tests run in Vitest's vmThreads pool

Date: 2026-12-26 | Status: Accepted

## Context

The full suite dominated the pre-commit hook and CI. In the DOM tests, building a jsdom environment in a fresh process for each of about 315 files was the largest cost (#600).

## Decision

- The `jsdom` Vitest project uses `pool: "vmThreads"`. Files that redefine `window`, `document` or `location` cannot run there and are listed in `DOM_FORKS_TESTS` (`vitest.config.ts`), which runs them in a `jsdom-forks` project.
- The `node` project keeps the default `forks` pool. Under `vmThreads` it was no faster, and 1 of 5 runs failed 10 tests in `documentsHttp.test.ts`.
- Measured on one 16-thread Windows machine, 8,100 tests: 99 s before and 42 s after; 219 s and 79 s with 4 workers. Seven deliberate source breakages failed the same 288 tests under both pools.

Not chosen: `--no-isolate` (hundreds of failures), the `threads` pool (about 4% faster), removing tests (no single test is a meaningful share of the run).

## Consequences

- Each file runs in a VM context inside a reused thread. It is still isolated, but globals come from another realm, and Vitest warns that VM pools can use more memory.
- A new test that redefines one of those globals fails with `Cannot redefine property`; add it to the list, or stub the member instead of the whole object.
- If DOM tests start failing only in the full run, rerun with `--pool=forks` to tell a pool problem from a real one.
