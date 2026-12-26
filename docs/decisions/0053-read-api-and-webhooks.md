# 0053 - Read API and signed webhooks

Date: 2026-12-25 | Status: Accepted

## Context

Integrators want to read the catalogue and hear about events (#536). The owner decided: an admin issues API keys, the API serves public data only, webhooks cover three events (sale published, lot sold, payment confirmed), and the first release had no admin screen (one was added in v0.89.0).

Production is self-hosted on a home network. HTTP actions are already public on port 8443 and nginx passes every path, so nothing in production had to change.

## Decision

The request and payload formats are in [`features/public-api.md`](../features/public-api.md).

**Keys and secrets**

- Both are 32 random bytes, made in an action (queries and mutations have seeded randomness) and shown once.
- A key is stored as its SHA-256 hash. A signing secret has to be read back to sign, so it is stored encrypted with `PII_ENCRYPTION_KEY`.
- Create, list and revoke are admin-only functions. Create and revoke are audited. At most 50 active keys and 10 active endpoints.

**Read API** (`GET /v1/...`)

- The key goes in `X-API-Key`, so it is never read as a sign-in token. No CORS headers: it is for servers.
- Every reply is built field by field, and the `returns` validators are the allow-list. Visibility is `publicLotCheck`, the anonymous visitor's rule.
- Left out: reserve and reserve state, seller, winner, bidders, serial number, collection address, photos, and the lot description, which is free text from sellers and can hold phone numbers. A sale has no location: the stored one is admin-only, and the public card shows its first lot's, which each lot already carries.
- Sold lots carry their price, as lot and sale pages show it to anyone. `sold_price_visibility` (ADR 0049) governs the history by make and model only, and the API has no such list.
- 120 requests a minute per key, on the existing `rateLimits` table. A request with no valid key writes nothing and is not limited.

**Webhooks**

- The triggering mutation only checks that an endpoint exists and queues `webhooks.fanOut`; an error there is logged and swallowed. Building and sending happen afterwards, so a bid, settlement or payment cannot wait for or fail on a receiver.
- Payloads hold ids, public lot and sale facts and timestamps. No person, no payment amount or reference. Report-hidden lots, drafts and demo bidders' wins send nothing; this is checked again before every attempt.
- A send is tried six times over about 8.5 hours. Each attempt queues the next before it sends, so an attempt that dies is still retried. Delivery records are kept 30 days.
- Sending is a Node action. HTTPS on port 443 only; the host is resolved, every address must be public, and the connection goes to the checked address (the certificate is still checked against the name). Redirects are not followed, the reply body is not read, and each attempt has 10 seconds.

## Consequences

- Delivery is at least once and unordered (`payment.confirmed` can precede `lot.sold` when a deposit covers the amount): receivers de-duplicate on the event id.
- An event is lost if queuing it fails, and there is no replay. The admin screen shows each endpoint's latest delivery only; earlier failures are visible in the logs and the `webhookDeliveries` table.
- Settlement pays one more read per event. It was near its read limit, so `createLotPayment` no longer re-reads the payment it just wrote.
- The address check covers private, loopback, link-local and reserved ranges. It does not know the owner's own public address, so an endpoint could name a service already exposed to the internet. Only admins add endpoints.
- If `PII_ENCRYPTION_KEY` is rotated, endpoints must be made again.
- A sale's lots page can hold fewer rows than `limit` when some are hidden.
