# Read API and webhooks

A read-only API over public catalogue data, and signed webhooks for three events. Design: [ADR 0053](../decisions/0053-read-api-and-webhooks.md).

Base URL: your deployment's HTTP actions address (`VITE_CONVEX_SITE_URL`), written `https://convex-site.example.com` below.

## Managing keys and endpoints

Admins use **System > API access** (`/admin/api-access`) to create, list and revoke keys and webhook endpoints. Each active webhook shows its latest delivery: delivered, failed or retrying, when, and the HTTP status or the reason. Delivery records are kept 30 days.

The same functions can be run from the Convex dashboard ("Act as a user" with an admin's Clerk user id) or with the CLI and the deployment's admin key:

```bash
bunx convex run apiKeys:createApiKey '{"name":"Partner"}' --identity '{"subject":"<admin user id>"}'
bunx convex run apiKeys:listApiKeys '{}' --identity '{"subject":"<admin user id>"}'
bunx convex run apiKeys:revokeApiKey '{"keyId":"<id>"}' --identity '{"subject":"<admin user id>"}'

bunx convex run webhooks:createWebhookEndpoint '{"url":"https://example.com/hook","events":["sale.published","lot.sold","payment.confirmed"]}' --identity '{"subject":"<admin user id>"}'
bunx convex run webhooks:listWebhookEndpoints '{}' --identity '{"subject":"<admin user id>"}'
bunx convex run webhooks:revokeWebhookEndpoint '{"endpointId":"<id>"}' --identity '{"subject":"<admin user id>"}'
```

A key (`abk_...`) and a signing secret (`whsec_...`) are returned once, when created. If one is lost, revoke it and make another.

## API

Send the key in the `X-API-Key` header. It is for server-to-server use: there is no CORS, and a key must not be put in a web page.

```bash
curl -H "X-API-Key: $KEY" "https://convex-site.example.com/v1/sales"
```

| Request                   | Returns                        |
| ------------------------- | ------------------------------ |
| `GET /v1/sales`           | Sales, latest start first      |
| `GET /v1/sales/{id}`      | One sale                       |
| `GET /v1/sales/{id}/lots` | The sale's lots, by lot number |
| `GET /v1/lots/{id}`       | One lot                        |

Query parameters:

- `status` (`/v1/sales` only): `published` (default) or `closed`.
- `limit` (lists): 1 to 50, default 20.
- `cursor` (lists): the previous reply's `nextCursor`. A `null` `nextCursor` means the end. A page can hold fewer than `limit` rows, even none, before the end.

A list reply is `{"data": [...], "nextCursor": "..." | null}`; a single item is `{"data": {...}}`. Times are milliseconds since 1970 (UTC). Prices are in rand, before the buyer's premium and VAT.

**Sale:** `id`, `title`, `description`, `status` (`published` or `closed`), `startTime`, `endTime`.

**Lot:** `id`, `saleId`, `lotNumber`, `title`, `make`, `model`, `year`, `operatingHours`, `location`, `province` (such as `free_state`), `status` (`assigned`: in its sale; `under_consideration`; `sold`; `unsold`), `startingPrice`, `currentPrice` (the leading bid, or the sold price; `null` when unsold), `closesAt` (only while `assigned`; a late bid can move it), `soldAt`. Unknown values are `null`.

Errors are `{"error": {"code", "message"}}`:

| Status | Code           | Meaning                                                |
| ------ | -------------- | ------------------------------------------------------ |
| 400    | `bad_request`  | A bad `status`, `limit` or `cursor`                    |
| 401    | `unauthorized` | No key, or an unknown or revoked one                   |
| 404    | `not_found`    | No such thing, or it is not public                     |
| 429    | `rate_limited` | Over 120 requests a minute; wait `Retry-After` seconds |

## Webhooks

Each event is a `POST` of JSON to the endpoint:

```json
{
  "id": "lot.sold:<lot id>:1798185554010",
  "type": "lot.sold",
  "createdAt": 1798185554010,
  "data": {
    "lotId": "...",
    "saleId": "...",
    "lotNumber": 7,
    "title": "John Deere 8R",
    "soldPrice": 8000,
    "soldAt": 1798185554010
  }
}
```

| Type                | `data`                                                         |
| ------------------- | -------------------------------------------------------------- |
| `sale.published`    | `saleId`, `title`, `startTime`, `endTime`                      |
| `lot.sold`          | `lotId`, `saleId`, `lotNumber`, `title`, `soldPrice`, `soldAt` |
| `payment.confirmed` | `lotId`, `saleId`, `lotNumber`, `confirmedAt`                  |

Headers:

| Header                | Value                                 |
| --------------------- | ------------------------------------- |
| `X-AgriBid-Event`     | The type                              |
| `X-AgriBid-Delivery`  | The event id                          |
| `X-AgriBid-Timestamp` | When this attempt was sent, seconds   |
| `X-AgriBid-Signature` | `v1=<hex HMAC-SHA256 of the message>` |

The signed message is the timestamp, a dot, and the raw body.

### Verifying a signature

Check the raw bytes before parsing them, compare in constant time and refuse old timestamps, which stops a captured request being replayed.

```js
import { createHmac, timingSafeEqual } from "node:crypto";

export function verify(rawBody, headers, secret) {
  const timestamp = headers["x-agribid-timestamp"];
  if (!(Math.abs(Date.now() / 1000 - Number(timestamp)) <= 300)) return false;
  const expected = Buffer.from(
    "v1=" +
      createHmac("sha256", secret)
        .update(`${timestamp}.${rawBody}`)
        .digest("hex")
  );
  const given = Buffer.from(headers["x-agribid-signature"] ?? "");
  return given.length === expected.length && timingSafeEqual(given, expected);
}
```

### Delivery

- Answer with any `2xx` within 10 seconds. Redirects are not followed and count as failures.
- A failed send is retried after 1 minute, 5 minutes, 30 minutes, 2 hours and 6 hours, then dropped. The body is the same each time; the timestamp and signature are new.
- An event can arrive more than once: de-duplicate on `id`.
- Events can arrive out of order. When a registration deposit covers the amount due, `payment.confirmed` can arrive before `lot.sold` for the same lot.
- The URL must be `https` on port 443, at a public address. Private, loopback and link-local addresses are refused.
- Lots hidden by reports and demo sales send nothing.
