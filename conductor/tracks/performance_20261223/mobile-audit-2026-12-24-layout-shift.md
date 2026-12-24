# Mobile audit, 2026-12-24, after the layout shift work

Lab test of the production build on the separate test backend, served over HTTP/2, 375 x 812, 4x CPU slowdown, slow 4G. Medians of three runs. First visit = empty cache. Before = main at `03566390` (v0.73.19). After = v0.73.20. Shift = cumulative layout shift, first visit / repeat visit (good is 0.1 or less, poor is over 0.25). All figures are measured.

**Like for like:** the before and after columns here (same machine, server, backend data and scripts, run the same day). **Not like for like:** the [earlier audit](./mobile-audit-2026-12-24.md), which was served over HTTP/1.1 (first-visit times up to about 4 s too high), used an older build and older test data. Do not compare its times with these.

## Summary

|                              | Before | After |
| ---------------------------- | -----: | ----: |
| Screens measured             |     55 |    55 |
| Screens with shift over 0.25 |     21 |     0 |
| Screens with shift over 0.1  |     27 |     0 |
| Worst shift                  |   0.96 |  0.09 |
| Median first-visit ready     |  5.7 s | 5.7 s |
| Median repeat-visit ready    |  3.1 s | 3.1 s |

## Public

| Screen         | Shift before | Shift after | First ready before | First ready after | Finished after | Repeat ready before | Repeat ready after |
| -------------- | -----------: | ----------: | -----------------: | ----------------: | -------------: | ------------------: | -----------------: |
| Home           |  0.03 / 0.00 | 0.03 / 0.00 |              4.7 s |             4.8 s |          9.9 s |               1.7 s |              1.7 s |
| Sign in        |  0.34 / 0.55 | 0.00 / 0.00 |              7.6 s |             7.6 s |          8.0 s |               2.1 s |              2.1 s |
| Create account |  0.51 / 0.85 | 0.00 / 0.00 |              7.6 s |             7.6 s |          7.6 s |               2.1 s |              2.1 s |
| Lot page       |  0.00 / 0.00 | 0.00 / 0.00 |              6.5 s |             6.5 s |         11.9 s |               1.9 s |              1.9 s |
| Seller page    |  0.00 / 0.00 | 0.00 / 0.00 |              5.1 s |             4.9 s |          6.9 s |               2.1 s |              2.0 s |
| FAQ            |  0.14 / 0.14 | 0.06 / 0.07 |              4.3 s |             4.2 s |          4.2 s |               1.8 s |              1.9 s |
| Terms          |  0.32 / 0.11 | 0.00 / 0.00 |              4.2 s |             4.2 s |          4.2 s |               1.5 s |              1.5 s |
| Privacy        |  0.32 / 0.11 | 0.00 / 0.00 |              4.2 s |             4.2 s |          4.2 s |               1.5 s |              1.5 s |
| PAIA           |  0.32 / 0.11 | 0.00 / 0.00 |              4.3 s |             4.2 s |          4.2 s |               1.5 s |              1.5 s |
| Sales list     |  0.00 / 0.00 | 0.00 / 0.00 |              4.1 s |             4.0 s |          7.9 s |               1.6 s |              1.6 s |
| Sale page      |  0.00 / 0.00 | 0.00 / 0.00 |              5.1 s |             5.1 s |          5.1 s |               2.0 s |              1.9 s |
| Support        |  0.26 / 0.19 | 0.00 / 0.00 |              5.9 s |             5.9 s |          5.9 s |               2.0 s |              1.9 s |
| Not found      |  0.14 / 0.03 | 0.00 / 0.00 |              3.6 s |             3.6 s |          3.6 s |               1.0 s |              1.0 s |

## Buyer and seller

| Screen                | Shift before | Shift after | First ready before | First ready after | Finished after | Repeat ready before | Repeat ready after |
| --------------------- | -----------: | ----------: | -----------------: | ----------------: | -------------: | ------------------: | -----------------: |
| Sell                  |  0.79 / 0.79 | 0.01 / 0.00 |              5.9 s |             5.9 s |          5.9 s |               3.1 s |              3.1 s |
| My bids               |  0.96 / 0.95 | 0.01 / 0.01 |              6.4 s |             6.2 s |          6.4 s |               3.2 s |              3.3 s |
| My listings           |  0.26 / 0.26 | 0.01 / 0.01 |              6.0 s |             6.0 s |          6.1 s |               3.3 s |              3.3 s |
| Review top bid        |  0.41 / 0.41 | 0.01 / 0.00 |              5.7 s |             5.6 s |          5.7 s |               3.1 s |              3.0 s |
| Sale details          |  0.45 / 0.45 | 0.01 / 0.00 |              5.8 s |             5.7 s |          5.8 s |               3.2 s |              3.1 s |
| My tickets            |  0.37 / 0.37 | 0.01 / 0.00 |              5.6 s |             5.7 s |          5.7 s |               3.0 s |              3.1 s |
| Ticket                |  0.50 / 0.50 | 0.01 / 0.00 |              5.8 s |             5.8 s |          5.9 s |               3.3 s |              3.2 s |
| Notifications         |  0.35 / 0.35 | 0.03 / 0.03 |              5.6 s |             5.7 s |          5.8 s |               3.1 s |              3.2 s |
| Account               |  0.55 / 0.55 | 0.01 / 0.00 |              5.8 s |             5.8 s |          5.9 s |               3.0 s |              3.2 s |
| Seller details        |  0.62 / 0.61 | 0.01 / 0.00 |              5.7 s |             5.7 s |          5.7 s |               3.2 s |              3.1 s |
| Notification settings |  0.30 / 0.29 | 0.01 / 0.00 |              5.7 s |             5.8 s |          5.8 s |               3.2 s |              3.1 s |
| Account deposit       |  0.33 / 0.33 | 0.01 / 0.00 |              5.7 s |             5.7 s |          5.7 s |               3.2 s |              3.1 s |

## Registration

| Screen         | Shift before | Shift after | First ready before | First ready after | Finished after | Repeat ready before | Repeat ready after |
| -------------- | -----------: | ----------: | -----------------: | ----------------: | -------------: | ------------------: | -----------------: |
| Register start |  0.32 / 0.32 | 0.01 / 0.00 |              5.6 s |             5.6 s |          5.6 s |               3.1 s |              3.2 s |
| Details step   |  0.01 / 0.00 | 0.01 / 0.00 |              5.6 s |             5.6 s |          5.6 s |               3.1 s |              3.1 s |
| ID step        |  0.02 / 0.02 | 0.01 / 0.00 |              5.6 s |             5.6 s |          5.7 s |               3.1 s |              3.2 s |
| Address step   |  0.11 / 0.11 | 0.01 / 0.00 |              5.7 s |             5.6 s |          5.7 s |               3.1 s |              3.1 s |
| Status         |  0.11 / 0.10 | 0.01 / 0.00 |              5.6 s |             5.6 s |          5.6 s |               3.1 s |              3.2 s |
| Deposit step   |  0.01 / 0.00 | 0.01 / 0.00 |              5.7 s |             5.7 s |          5.8 s |               3.1 s |              3.1 s |

## Admin

| Screen              | Shift before | Shift after | First ready before | First ready after | Finished after | Repeat ready before | Repeat ready after |
| ------------------- | -----------: | ----------: | -----------------: | ----------------: | -------------: | ------------------: | -----------------: |
| Today               |  0.11 / 0.11 | 0.09 / 0.09 |              5.8 s |             6.0 s |          6.0 s |               3.1 s |              3.1 s |
| Lots                |  0.19 / 0.19 | 0.01 / 0.01 |              6.3 s |             6.3 s |          6.3 s |               3.5 s |              3.5 s |
| Finance             |  0.01 / 0.00 | 0.01 / 0.00 |              5.7 s |             5.8 s |          5.9 s |               3.1 s |              3.1 s |
| Moderation          |  0.01 / 0.00 | 0.01 / 0.00 |              5.9 s |             5.8 s |         10.6 s |               3.1 s |              3.1 s |
| Marketplace         |  0.01 / 0.00 | 0.01 / 0.00 |              6.4 s |             6.2 s |          6.2 s |               3.4 s |              3.4 s |
| Auctions            |  0.01 / 0.00 | 0.01 / 0.00 |              5.7 s |             5.8 s |          5.8 s |               3.1 s |              3.1 s |
| Auction detail      |  0.01 / 0.00 | 0.01 / 0.00 |              6.3 s |             6.3 s |          6.3 s |               3.4 s |              3.5 s |
| Users               |  0.01 / 0.00 | 0.01 / 0.00 |              5.9 s |             6.0 s |          6.0 s |               3.2 s |              3.1 s |
| Announcements       |  0.01 / 0.00 | 0.01 / 0.00 |              5.6 s |             5.6 s |          5.6 s |               3.1 s |              3.1 s |
| Support             |  0.02 / 0.02 | 0.02 / 0.02 |              5.9 s |             6.0 s |          6.0 s |               3.3 s |              3.3 s |
| Audit log           |  0.01 / 0.00 | 0.01 / 0.00 |              5.7 s |             5.8 s |          5.8 s |               3.1 s |              3.1 s |
| Equipment catalogue |  0.01 / 0.00 | 0.01 / 0.00 |              5.9 s |             5.9 s |          5.9 s |               3.1 s |              3.1 s |
| Settings            |  0.56 / 0.61 | 0.01 / 0.00 |              5.9 s |             6.0 s |          6.0 s |               3.3 s |              3.3 s |
| Error reports       |  0.01 / 0.00 | 0.01 / 0.00 |              6.0 s |             6.0 s |          6.0 s |               3.2 s |              3.2 s |
| Error reporting     |  0.01 / 0.00 | 0.01 / 0.00 |              5.7 s |             5.7 s |          5.8 s |               3.2 s |              3.1 s |
| SEO                 |  0.01 / 0.00 | 0.01 / 0.00 |              5.6 s |             5.4 s |          5.4 s |               2.9 s |              2.9 s |
| Business info       |  0.01 / 0.00 | 0.01 / 0.00 |              5.4 s |             5.4 s |          5.5 s |               2.8 s |              2.8 s |
| FAQ editor          |  0.01 / 0.00 | 0.01 / 0.00 |              5.8 s |             5.9 s |          5.9 s |               3.1 s |              3.1 s |
| Legal editor        |  0.01 / 0.00 | 0.01 / 0.00 |              5.9 s |             5.9 s |          6.0 s |               3.1 s |              3.1 s |
| Fees                |  0.01 / 0.00 | 0.01 / 0.00 |              6.0 s |             6.1 s |          6.1 s |               3.3 s |              3.3 s |
| Performance         |  0.44 / 0.44 | 0.04 / 0.04 |              6.1 s |             6.1 s |          6.1 s |               3.3 s |              3.4 s |
| Deposits            |  0.01 / 0.00 | 0.01 / 0.00 |              5.7 s |             5.6 s |          5.6 s |               3.1 s |              3.1 s |
| Payments            |  0.01 / 0.00 | 0.01 / 0.00 |              5.6 s |             5.6 s |          5.6 s |               3.1 s |              3.2 s |
| Seller bios         |  0.01 / 0.00 | 0.01 / 0.00 |              5.6 s |             5.7 s |          5.7 s |               3.1 s |              3.1 s |

## Limits

Served from this PC with a 150 ms round trip added to live data. No real phone, mobile carrier or delay to the self-hosted backend. Tap times were not re-measured. Shift is measured on load only, not after taps.
