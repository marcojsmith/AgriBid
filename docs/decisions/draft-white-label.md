# White-label platform with the AgriBid brand outside the repository

Date: 2026-12-29 | Status: Proposed

## Context

The public repository presents AgriBid, a South African farm-equipment auction. The owner wants it to be a generic open-source auction platform that others can find and run, while the live AgriBid site looks as it does now.

## Decision

One repository ships a neutral brand, a generic locale and a general listing kind. A deployment supplies its brand as a small pack fetched at build time, picks a locale preset with an environment variable, and marks each category as `machinery` or `general`. AgriBid is one such deployment. No multi-tenancy, plugins or per-category custom fields.

Details and reasons: [spec](../../conductor/tracks/white-label_20261229/spec.md).

## Consequences

- AgriBid's settings must be in place before each neutral default ships, or the live site changes.
- Schema changes are widening only; stored data is not rewritten.
- Forks that need other fields or another locale add code.
