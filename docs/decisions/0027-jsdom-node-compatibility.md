# 0027 - jsdom compatibility with Node 22

Date: 2026-12-18 | Status: Accepted

## Context

The project declares Node `>=22`. The jsdom 31.3.0 update in [PR #408](https://github.com/marcojsmith/AgriBid/pull/408)
requires Node `^22.22.2 || ^24.15.0 || >=26.0.0`. Its Undici dependency fails
to load on Node 22.14.0, before Vitest can run any DOM tests.

jsdom 27.0.0 and 27.0.1 advertise Node `>=20`. Their resolved CSS dependencies
fail to load on Node 22.0.0 with `ERR_REQUIRE_ESM`. jsdom 27.1 through 29 specify
a Node 22 minimum of 22.12 or 22.13. jsdom 26.1.0 is the newest release that
loaded and created a DOM on Node 22.0.0 with its resolved dependencies.
[jsdom 27.0.1 release notes](https://github.com/jsdom/jsdom/releases/tag/27.0.1)

## Decision

Pin the test-only jsdom dependency to 26.1.0 and keep the Node engine declaration
at `>=22`. Verify the resolved dependency directly on Node 22.0.0 and run the
existing DOM suites on Node 22.12.0 and 22.14.0.

Run API and Convex tests in the Node environment. Convex storage tests need
`Blob.arrayBuffer()`, which jsdom 26 does not implement. Keep jsdom for DOM tests.
Lock jsdom's `ws` dependency to 8.23.3, which includes the fix for
[GHSA-37g9-w4hg-h9qr](https://github.com/advisories/GHSA-37g9-w4hg-h9qr).

## Consequences

The test environment moves from jsdom 28.1.0 to 26.1.0. The installed Vitest 5
and Vite 8 still require Node 22.12.0 or later within the Node 22 line, so Node
22.0.0 can verify jsdom itself while the test runner has its own minimum.
