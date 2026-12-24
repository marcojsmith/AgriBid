# Mobile audit, 2026-12-24

Lab test of the production build on a separate test backend, 375 x 812, 4x CPU slowdown, Lighthouse-style slow 4G. Medians of three runs. First visit = empty cache. Ready = real content shown, no loader. Finished = ready and the largest photo or text shown. Shift = cumulative layout shift (good is 0.1 or less, poor is over 0.25). Scripts: `scripts/perf/`.

**Correction (2026-12-24, package B):** these runs served the app over HTTP/1.1; production uses HTTP/2. First-visit times here are too high by up to about 4 s. Over HTTP/2 the same build of main was ready in about 5 s on Home and the lot page. Re-measure before comparing with these numbers.

## Public

| Screen         | First visit: ready | First visit: finished | Repeat visit: ready | Download | Shift | Blocked |
| -------------- | -----------------: | --------------------: | ------------------: | -------: | ----: | ------: |
| Home           |              8.8 s |                15.7 s |               2.1 s |   1.9 MB |  0.42 |   97 ms |
| Sign in        |              9.2 s |                 9.8 s |               2.5 s |   0.6 MB |  0.34 |  136 ms |
| Create account |              9.4 s |                 9.4 s |               2.6 s |   0.6 MB |  0.51 |  192 ms |
| Lot page       |              9.8 s |                17.6 s |               2.0 s |   3.6 MB |  0.16 |  182 ms |
| Seller page    |              8.4 s |                14.5 s |               2.2 s |   2.1 MB |  0.12 |  193 ms |
| FAQ            |              4.4 s |                 4.4 s |               1.9 s |   0.6 MB |  0.37 |    0 ms |
| Terms          |              4.4 s |                 4.5 s |               1.6 s |   0.6 MB |  0.12 |    0 ms |
| Privacy        |              4.4 s |                 4.4 s |               1.6 s |   0.6 MB |  0.14 |    0 ms |
| PAIA           |              4.4 s |                 4.4 s |               1.7 s |   0.6 MB |  0.14 |    0 ms |
| Sales list     |              5.1 s |                20.4 s |               1.8 s |   7.2 MB |  0.14 |  166 ms |
| Sale page      |              9.3 s |                 9.3 s |               2.1 s |   4.3 MB |  0.32 |  166 ms |
| Support        |              6.5 s |                 6.5 s |               2.1 s |   0.6 MB |  0.14 |  140 ms |
| Not found      |              3.7 s |                 4.1 s |               1.1 s |   0.6 MB |  0.03 |    0 ms |

## Buyer and seller

| Screen                | First visit: ready | First visit: finished | Repeat visit: ready | Download | Shift | Blocked |
| --------------------- | -----------------: | --------------------: | ------------------: | -------: | ----: | ------: |
| Sell                  |              9.5 s |                 9.8 s |               3.5 s |   0.6 MB |  0.59 |   97 ms |
| My bids               |             12.1 s |                12.2 s |               3.7 s |   2.6 MB |  0.82 |  188 ms |
| My listings           |              9.6 s |                 9.7 s |               3.9 s |   0.9 MB |  0.13 |  165 ms |
| Review top bid        |              8.9 s |                 8.9 s |               3.4 s |   0.9 MB |  0.20 |  347 ms |
| Sale details          |              8.4 s |                 8.5 s |               3.5 s |   0.8 MB |  0.26 |   44 ms |
| My tickets            |              7.9 s |                 7.9 s |               3.5 s |   0.6 MB |  0.15 |   65 ms |
| Ticket                |              8.1 s |                 8.1 s |               3.6 s |   0.6 MB |  0.29 |   34 ms |
| Notifications         |              7.9 s |                 7.9 s |               3.6 s |   0.6 MB |  0.13 |  127 ms |
| Account               |              9.8 s |                 9.8 s |               3.5 s |   0.6 MB |  0.38 |  114 ms |
| Seller details        |              8.8 s |                 8.9 s |               3.4 s |   0.6 MB |  0.43 |  142 ms |
| Account deposit       |              8.3 s |                 8.4 s |               3.2 s |   0.6 MB |  0.13 |   28 ms |
| Notification settings |              9.8 s |                 9.8 s |               3.4 s |   0.6 MB |  0.13 |   94 ms |

## Registration

| Screen         | First visit: ready | First visit: finished | Repeat visit: ready | Download | Shift | Blocked |
| -------------- | -----------------: | --------------------: | ------------------: | -------: | ----: | ------: |
| Register start |              7.7 s |                 7.8 s |               3.3 s |   0.6 MB |  0.43 |   31 ms |
| Details step   |              7.9 s |                 7.9 s |               3.2 s |   0.6 MB |  0.13 |   37 ms |
| ID step        |              8.5 s |                 8.5 s |               3.1 s |   0.6 MB |  0.13 |   32 ms |
| Address step   |              8.4 s |                 8.5 s |               3.1 s |   0.6 MB |  0.22 |   59 ms |
| Deposit step   |              7.7 s |                 7.8 s |               3.1 s |   0.6 MB |  0.13 |   22 ms |
| Status         |              8.3 s |                 8.3 s |               3.2 s |   0.6 MB |  0.22 |   28 ms |

## Admin

| Screen              | First visit: ready | First visit: finished | Repeat visit: ready | Download | Shift | Blocked |
| ------------------- | -----------------: | --------------------: | ------------------: | -------: | ----: | ------: |
| Today               |              8.4 s |                 8.5 s |               3.2 s |   1.2 MB |  0.11 |   27 ms |
| Lots                |             10.5 s |                10.5 s |               3.7 s |   1.4 MB |  0.19 |   25 ms |
| Finance             |              9.8 s |                10.0 s |               3.2 s |   0.6 MB |  0.00 |   49 ms |
| Moderation          |              8.4 s |                13.2 s |               3.4 s |   1.4 MB |  0.00 |   43 ms |
| Marketplace         |              8.8 s |                 8.8 s |               3.5 s |   0.6 MB |  0.00 |   81 ms |
| Auctions            |              7.8 s |                 7.8 s |               3.4 s |   0.6 MB |  0.00 |   28 ms |
| Auction detail      |              9.5 s |                 9.5 s |               4.0 s |   4.4 MB |  0.00 |  115 ms |
| Users               |              9.8 s |                 9.8 s |               3.5 s |   0.6 MB |  0.00 |   46 ms |
| Announcements       |              8.3 s |                 8.3 s |               3.4 s |   0.6 MB |  0.00 |   38 ms |
| Support             |              9.3 s |                 9.3 s |               3.7 s |   0.6 MB |  0.01 |   55 ms |
| Audit log           |              7.9 s |                 8.0 s |               3.5 s |   0.6 MB |  0.00 |   52 ms |
| Equipment catalogue |              8.6 s |                 8.6 s |               3.5 s |   0.6 MB |  0.00 |  122 ms |
| Settings            |              8.7 s |                 8.7 s |               3.7 s |   0.6 MB |  0.61 |   77 ms |
| Error reports       |              7.9 s |                 7.9 s |               3.6 s |   0.6 MB |  0.00 |   46 ms |
| Error reporting     |              8.5 s |                 8.5 s |               3.3 s |   0.6 MB |  0.00 |   57 ms |
| SEO                 |              7.6 s |                 7.8 s |               3.1 s |   0.6 MB |  0.00 |   61 ms |
| Business info       |              7.7 s |                 7.8 s |               3.1 s |   0.6 MB |  0.00 |   58 ms |
| FAQ editor          |              8.5 s |                 8.5 s |               3.4 s |   0.6 MB |  0.00 |   48 ms |
| Legal editor        |              8.3 s |                 8.5 s |               3.4 s |   0.6 MB |  0.00 |  160 ms |
| Fees                |              9.8 s |                 9.9 s |               3.8 s |   0.6 MB |  0.00 |   49 ms |
| Performance         |              8.9 s |                 8.9 s |               3.7 s |   0.6 MB |  0.43 |   57 ms |
| Deposits            |              8.4 s |                 8.4 s |               3.4 s |   0.6 MB |  0.00 |   45 ms |
| Payments            |              7.9 s |                 7.9 s |               3.4 s |   0.6 MB |  0.00 |   75 ms |
| Seller bios         |              8.1 s |                 8.1 s |               3.2 s |   0.6 MB |  0.00 |   66 ms |

## Actions (tap to visible result, median of three)

| Action                     |   Time |
| -------------------------- | -----: |
| Open a photo full screen   |  68 ms |
| Open the bid sheet         |  86 ms |
| Open the price filter      |  88 ms |
| Switch My bids to Won      | 263 ms |
| Save seller details        | 277 ms |
| Confirm a bid              | 558 ms |
| Search a sale after typing | 658 ms |

## Where a first visit goes

Clerk is about 300 kB in 8 or 9 requests. It starts at about 3.5 s, and signed-in screens show nothing until it finishes at about 8 s. Photos are 1.3 MB on Home and 3.2 MB in the first 28 s on the sales list.

## Limits

Build of `65f66fc2` (v0.73.4 code, before P8a) plus the inbox fix from #546. Served over HTTP/1.1 from this PC, with a 150 ms round trip added to live data. No real phone, no mobile carrier, and no delay for reaching the self-hosted backend.
