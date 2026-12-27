# 0067 - Keep the compact live state experiment internal

Date: 2026-12-27 | Status: Accepted

## Context

The lot page currently subscribes to detailed lot data. Separating frequently changing state may reduce response size, but independent subscriptions can temporarily disagree about visibility, assignment, price and bidding state.

## Decision

Provide an internal-only query reading public lot and sale state in one transaction, bound to the expected sale. It has no public caller and does not replace any existing query. A mismatch or withheld lot returns null.

## Consequences

The query is a foundation for experimentation, not a projection or a production performance improvement. The original lot document is still read in full. A public implementation must independently establish access parity, safe subscription reconciliation, current bid and reserve semantics, and real-backend performance before activation.

The detailed activation prerequisites and lifecycle differences are tracked in the [efficiency plan](../../conductor/tracks/efficiency-10x_20261225/plan.md).
