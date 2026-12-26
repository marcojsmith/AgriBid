/**
 * One thread of the load test: a share of the bidders and watchers, each with
 * a socket of its own, subscribed to what an open lot page subscribes to. It
 * is told when to start and stop, and hands back what it timed.
 */
import { monitorEventLoopDelay, performance } from "node:perf_hooks";
import { setTimeout as delay } from "node:timers/promises";
import { parentPort, workerData } from "node:worker_threads";
import { ConvexClient } from "convex/browser";
import { anyApi } from "convex/server";

import { assertLocal, CONVEX_URL } from "./guard.mjs";

const { adminKey, lotId, saleId, bidders, watchers, think } = workerData;
const now = () => performance.timeOrigin + performance.now();
/** A bid with no answer after this long is counted as an error. */
const ANSWER_MS = 30_000;

/** The signed-in lot page (`useLotPageData`) and its header. */
const PAGE_QUERIES = [
  [anyApi.admin.platformSettings.getPlatformSettings, {}],
  [anyApi.admin.getVatRate, {}],
  [anyApi.auctions.getLotSaleSummary, { auctionId: saleId }],
  [anyApi.auctions.getLotNeighbours, { lotId }],
  [anyApi.auctions.getLotBidHistory, { lotId, preview: true }],
  [anyApi.auctions.getMyLotBidState, { lotId }],
  [anyApi.registration.getMyBidEligibility, {}],
  [anyApi.watchlist.getWatchedLotIdsForLots, { lotIds: [lotId] }],
  [anyApi.notifications.getUnreadCount, {}],
  [anyApi.presence.getHeartbeatIntervalMs, {}],
];

const bids = [];
const seen = [];
const failures = new Set();
let queryErrors = 0;

/** Opens one person's socket and waits until every query has answered. */
async function connect(userId, watching) {
  const client = new ConvexClient(CONVEX_URL, { logger: false });
  client.setAdminAuth(adminKey, {
    subject: userId,
    issuer: "https://e2e.invalid",
  });
  const person = { userId, client, lot: undefined };
  const failed = (error) => {
    queryErrors += 1;
    failures.add(error.message.slice(0, 300));
  };
  const first = (query, args, onValue) =>
    new Promise((resolve, reject) => {
      client.onUpdate(
        query,
        args,
        (value) => {
          onValue?.(value);
          resolve();
        },
        (error) => {
          failed(error);
          reject(error);
        }
      );
    });
  await Promise.all([
    first(anyApi.auctions.queries.browse.getLotById, { lotId }, (lot) => {
      if (watching && lot.currentPrice !== person.lot?.currentPrice)
        seen.push({ price: lot.currentPrice, at: now() });
      person.lot = lot;
    }),
    ...PAGE_QUERIES.map(([query, args]) => first(query, args)),
  ]);
  return person;
}

/** Bids one step over the price on screen, after a think, until `stopAt`. */
async function bidUntil(person, stopAt) {
  // Spread the first bids over one think, so they do not arrive together.
  let wait = Math.random() * think.max;
  while (now() + wait < stopAt) {
    await delay(wait);
    wait = think.min + Math.random() * (think.max - think.min);
    const { currentPrice, minIncrement, winnerId } = person.lot;
    // The leader has nothing to answer.
    if (winnerId === person.userId) continue;
    const amount = currentPrice + minIncrement;
    const at = now();
    let outcome = "accepted";
    const deadline = new AbortController();
    try {
      await Promise.race([
        person.client.mutation(anyApi.auctions.mutations.bidding.placeBid, {
          lotId,
          amount,
        }),
        delay(ANSWER_MS, undefined, { signal: deadline.signal }).then(() => {
          throw new Error(`No answer in ${ANSWER_MS} ms`);
        }),
      ]);
    } catch (error) {
      const refusal = typeof error.data === "string" ? error.data : null;
      if (refusal?.startsWith("Bid amount must be at least"))
        outcome = "outbid";
      else outcome = refusal ? "refused" : "error";
      if (outcome !== "outbid")
        failures.add(String(refusal ?? error.message).slice(0, 300));
    } finally {
      deadline.abort();
    }
    bids.push({ at, ms: now() - at, amount, outcome });
  }
}

assertLocal(CONVEX_URL);
const people = [];
// A few at a time, as opening every socket at once measures only that.
for (const [ids, watching] of [
  [bidders, false],
  [watchers, true],
])
  for (let i = 0; i < ids.length; i += 10)
    people.push(
      ...(await Promise.all(
        ids.slice(i, i + 10).map((id) => connect(id, watching))
      ))
    );

parentPort.once("message", async ({ measureFrom, stopAt }) => {
  const loop = monitorEventLoopDelay({ resolution: 10 });
  setTimeout(() => loop.enable(), Math.max(0, measureFrom - now()));
  await Promise.all(
    people.slice(0, bidders.length).map((p) => bidUntil(p, stopAt))
  );
  loop.disable();
  const reconnects = people.reduce(
    (n, p) => n + p.client.client.connectionState().connectionRetries,
    0
  );
  await Promise.all(people.map((p) => p.client.close()));
  parentPort.postMessage({
    bids,
    seen,
    reconnects,
    queryErrors,
    failures: [...failures],
    loopDelayP99: loop.percentile(99) / 1e6,
  });
});
parentPort.postMessage("ready");
