# 0033 - Public fork-and-run auction platform

Date: 2026-12-23 | Status: Accepted

## Context

The public MIT-licensed repository presents AgriBid as a farm-machinery site. The owner wants people to discover the auction software, fork the repository and set up their own installation.

## Decision

Publish and maintain the repository as a general-purpose, self-serve auction platform. Each fork operator provisions and controls its own deployment, identity, storage, settings and credentials. The public project and fresh installs lead with general auction functionality. AgriBid remains a named example and compatibility baseline.

## Consequences

Upstream owns the documented setup, documented capabilities and upgrade path. Operators own hosting, data, policy choices and application of updates. Installation branding, categories and supported policies belong in editable configuration so operators can follow upstream releases. The [generic platform track](../../conductor/tracks/generic-platform/plan.md) defines the proposed implementation phases.
