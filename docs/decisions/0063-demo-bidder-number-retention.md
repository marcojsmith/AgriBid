# 0063: Retain bidder numbers when demo bids are removed

2026-12-27

Demo retiming previously removed all stored bidder numbers when it removed any
demo bid. That changed real bidders' labels, including those with voided bids.
Keep all numbers when a real bidder number exists or either bounded scan fills.
This also reserves the demo numbers and prevents their reuse. When the scan is
complete and all stored numbers belong to demo bidders, retain the existing
cleanup behavior so legacy unnumbered histories continue using the fallback.

This is a limited integrity improvement, not a sale-wide safety check. Mixed
legacy histories with missing numbers, oversized histories and the retiming
job's multi-transaction coordination remain in the demo-retiming track.
