# 0064: Retain bidder numbers when demo bids are removed

Date: 2026-12-27 | Status: Accepted

## Context

Demo retiming previously removed all stored bidder numbers when it removed any
demo bid. That changed real bidders' labels, including those with voided bids.

## Decision

Hold a lot unchanged when the bid scan reaches 500 rows or the number scan
exceeds 500. With complete scans, keep numbers only when every retained bidder, including voided demo bidders, has one. Unstamped lots with non-voided real history are held before per-lot writes. This reserves demo numbers and prevents their reuse. Clear the
numbers for partially numbered histories or histories with no retained bids, so all visible pages use
the same fallback.

## Consequences

Partly numbered real bidders can consequently be relabelled.

This is a limited integrity improvement, not a sale-wide safety check. Mixed
legacy histories with missing numbers, oversized histories and the retiming
job's multi-transaction coordination remain in the demo-retiming track. A sale can still move before its lots, and held lots do not make the sale safe.
