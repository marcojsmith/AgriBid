# White-label platform with the AgriBid brand outside the repository

Date: 2026-12-29 | Status: Proposed

## Context

The public repository presents AgriBid, a South African farm-equipment auction. The owner wants it to be a generic open-source auction platform that others can find and run, while the live AgriBid site looks as it does now.

## Decision

One repository ships neutral defaults. Brand, theme, icons, locale and category fields are admin-edited settings stored in Convex; each deployment's values live in its own database. Environment variables are left only for secrets and for what is needed before the database can be reached. No multi-tenancy or plugins.

Details and reasons: [spec](../../conductor/tracks/white-label_20261229/spec.md).

## Consequences

- AgriBid's values must be written to its database before fallbacks turn neutral, or the live site changes.
- Pages depend on a small brand reader at first paint, with cached and neutral fallbacks.
- Schema changes are widening only; stored data is not rewritten.
- Forks configure fields in admin; a country with its own identity or holiday rules adds code.
