/**
 * Load test of the closing minutes (#530): many bidders and watchers on one
 * lot that is about to close, on a throwaway local backend. Reports the p95
 * bid submission latency at each bidder count. Usage: `bun run test:load`
 * (see README.md).
 *
 * The people are profiles imported into the throwaway backend. They act under
 * its admin key, so no Clerk key is read and no Clerk user exists or changes.
 */
import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { setTimeout as delay } from "node:timers/promises";
import { parseArgs, promisify } from "node:util";
import { Worker } from "node:worker_threads";
import { anyApi } from "convex/server";

import { percentile, reachedAt, summarise, TARGET_MS } from "./loadStats.mjs";
import {
  compose,
  deployBackend,
  importRows,
  lockRun,
  removeBackend,
  ROOT,
  startBackend,
} from "./stack.mjs";
import { composeCall } from "./composeCall.mjs";
import { clientFor } from "./steps.mjs";

const PROJECT = "agribid-load";
const ADMIN = "load-admin";
const SELLER = "load-seller";
/** CPU use of the whole PC above which it is not idle enough to measure. */
const IDLE_PERCENT = 25;
/** How long the sockets stay open after the last bid is answered. */
const DRAIN_MS = 20_000;
/** How long a level waits for the PC to be idle before the run gives up. */
const IDLE_WAIT_MS = 30 * 60_000;

const { values } = parseArgs({
  options: {
    bidders: { type: "string", default: "10,25,50,100,200" },
    watchers: { type: "string", default: "2" },
    seconds: { type: "string", default: "120" },
    warmup: { type: "string", default: "15" },
    think: { type: "string", default: "5-15" },
    "busy-ok": { type: "boolean", default: false },
    keep: { type: "boolean", default: false },
  },
});
const number = (name, text, min) => {
  const n = Number(text);
  if (!Number.isInteger(n) || n < min)
    throw new Error(`--${name} takes whole numbers of at least ${min}`);
  return n;
};
const levels = values.bidders.split(",").map((t) => number("bidders", t, 2));
levels.sort((a, b) => a - b);
const perBidder = number("watchers", values.watchers, 0);
const seconds = number("seconds", values.seconds, 10);
const warmup = number("warmup", values.warmup, 0);
const [thinkMin, thinkMax] = values.think
  .split("-")
  .map((t) => number("think", t, 1) * 1000);
// The backend allows one bid a second from each person.
if (!(thinkMax >= thinkMin)) throw new Error("--think takes min-max seconds");

const now = () => performance.timeOrigin + performance.now();
const round = (n) => (n === null ? null : Math.round(n));

/** Busy share of all cores since `from`, in percent. */
function cpuSince(from) {
  const sum = (cpus, keys) =>
    cpus.reduce((n, c) => n + keys.reduce((m, k) => m + c.times[k], 0), 0);
  const all = ["user", "nice", "sys", "idle", "irq"];
  const to = os.cpus();
  const total = sum(to, all) - sum(from, all);
  const idle = sum(to, ["idle"]) - sum(from, ["idle"]);
  return Math.round((100 * (total - idle)) / total);
}

/**
 * Waits for 10 seconds in a row with the PC idle.
 *
 * @returns {Promise<number>} CPU use over those seconds, in percent
 */
async function idleCpuPercent() {
  const giveUp = now() + IDLE_WAIT_MS;
  for (;;) {
    const from = os.cpus();
    await delay(10_000);
    const cpu = cpuSince(from);
    if (cpu <= IDLE_PERCENT || values["busy-ok"]) return cpu;
    if (now() > giveUp)
      throw new Error(
        `The PC stayed over ${IDLE_PERCENT}% CPU. Stop other work, or pass --busy-ok.`
      );
    console.log(`      waiting for an idle PC (${cpu}% CPU)`);
  }
}

/** CPU (100% is one core) and memory of the backend container, until told. */
function watchBackend(id) {
  const samples = [];
  let done = false;
  // As for `docker compose`: the shell cannot point this at another daemon.
  const { env } = composeCall(process.env, "", [], PROJECT);
  const loop = (async () => {
    while (!done) {
      const { stdout } = await promisify(execFile)(
        "docker",
        ["stats", "--no-stream", "--format", "{{.CPUPerc}};{{.MemUsage}}", id],
        { env }
      );
      const [cpu, memory] = stdout.trim().split(";");
      samples.push({ cpu: parseFloat(cpu), memory: memory.split(" / ")[0] });
    }
  })().catch(() => undefined);
  return async () => {
    done = true;
    await loop;
    const cpu = samples.map((s) => s.cpu);
    return {
      cpuMean: round(cpu.reduce((n, c) => n + c, 0) / (cpu.length || 1)),
      cpuMedian: round(percentile(cpu, 50)),
      cpuMax: round(percentile(cpu, 100)),
      memory: samples.at(-1)?.memory ?? null,
    };
  };
}

/** One lot in a sale that closes in under two minutes: every bid extends it. */
async function closingLot({ adminKey, work, admin, level }) {
  const title = `Load ${level}`;
  const at = Date.now();
  importRows({
    adminKey,
    work,
    table: "auctions",
    rows: [
      {
        title,
        status: "published",
        startTime: at - 3_600_000,
        endTime: at + 110_000,
        createdBy: ADMIN,
        createdAt: at,
        updatedAt: at,
      },
    ],
  });
  const sales = await admin.query(anyApi.auctions.getPublishedAuctions, {
    status: "active",
    paginationOpts: { numItems: 50, cursor: null },
  });
  const saleId = sales.page.find((s) => s.title === title)?._id;
  if (!saleId) throw new Error(`The sale "${title}" was not imported`);
  importRows({
    adminKey,
    work,
    table: "lots",
    rows: [
      {
        title: `${title} tractor`,
        make: "John Deere",
        model: `L${level}`,
        year: 2018,
        operatingHours: 3200,
        location: "Bethlehem",
        reservePrice: 0,
        startingPrice: 100_000,
        currentPrice: 100_000,
        minIncrement: 1000,
        sellerId: SELLER,
        status: "assigned",
        auctionId: saleId,
        saleAssignedAt: at,
        lotNumber: 1,
        images: [],
      },
    ],
  });
  const lots = await admin.query(anyApi.auctions.getMoreInSale, {
    auctionId: saleId,
  });
  if (lots.length !== 1) throw new Error("The load lot was not imported");
  return { saleId, lotId: lots[0]._id };
}

/** Starts one thread and resolves once all its people are connected. */
function startWorker(data) {
  const worker = new Worker(new URL("./load-worker.mjs", import.meta.url), {
    workerData: data,
  });
  const next = () =>
    new Promise((resolve, reject) => {
      worker.once("message", resolve);
      worker.once("error", reject);
      worker.once("exit", (code) =>
        reject(new Error(`A load thread stopped (${code})`))
      );
    });
  return { worker, next, ready: next() };
}

/** Runs one bidder count and returns what it measured. */
async function runLevel({ adminKey, work, admin, container, level }) {
  const idleCpu = await idleCpuPercent();
  const ids = await closingLot({ adminKey, work, admin, level });
  const bidders = Array.from({ length: level }, (_, i) => `load-bidder-${i}`);
  const watchers = Array.from(
    { length: level * perBidder },
    (_, i) => `load-watcher-${i}`
  );
  const threads = Math.min(8, Math.ceil(os.availableParallelism() / 2), level);
  const share = (list, t) => list.filter((_, i) => i % threads === t);
  const from = now();
  const workers = Array.from({ length: threads }, (_, t) =>
    startWorker({
      adminKey,
      ...ids,
      bidders: share(bidders, t),
      watchers: share(watchers, t),
      think: { min: thinkMin, max: thinkMax },
    })
  );
  try {
    await Promise.all(workers.map((w) => w.ready));
    const connectSeconds = Math.round((now() - from) / 1000);
    const measureFrom = now() + warmup * 1000;
    const stopAt = measureFrom + seconds * 1000;
    const results = workers.map((w) => w.next());
    for (const w of workers) w.worker.postMessage({ measureFrom, stopAt });
    await delay(warmup * 1000);
    const cpuFrom = os.cpus();
    const ownFrom = process.cpuUsage();
    const stop = watchBackend(container);
    await delay(Math.max(0, stopAt - now()));
    const hostCpu = cpuSince(cpuFrom);
    // This process, load threads included, in percent of one core.
    const own = process.cpuUsage(ownFrom);
    const generatorCpu = Math.round((own.user + own.system) / 10_000 / seconds);
    const backend = await stop();
    await Promise.all(results);
    await delay(DRAIN_MS);
    const closed = workers.map((w) => w.next());
    for (const w of workers) w.worker.postMessage("close");
    const done = await Promise.all(closed);

    const all = done.flatMap((r) => r.bids);
    const bids = all.filter((b) => b.at >= measureFrom && b.at < stopAt);
    // From sending a bid to a watcher's page showing its price.
    const sentAt = new Map(
      bids.filter((b) => b.outcome === "accepted").map((b) => [b.amount, b.at])
    );
    const shown = done
      .flatMap((r) => r.seen)
      .filter((s) => sentAt.has(s.price))
      .map((s) => s.at - sentAt.get(s.price));
    const summary = summarise(bids);
    const sum = (key) => done.reduce((n, r) => n + r[key], 0);
    return {
      bidders: level,
      watchers: watchers.length,
      ...summary,
      met:
        summary.met &&
        ["queryErrors", "reconnects", "disconnected"].every((k) => !sum(k)),
      acceptedPerSecond: Number((summary.accepted / seconds).toFixed(1)),
      watcherP95: round(percentile(shown, 95)),
      queryErrors: sum("queryErrors"),
      reconnects: sum("reconnects"),
      disconnected: sum("disconnected"),
      connectSeconds,
      idleCpu,
      hostCpu,
      // What neither the backend nor the generator accounts for. Rough.
      otherCpu: Math.max(
        0,
        hostCpu -
          Math.round(
            (backend.cpuMean + generatorCpu) / os.availableParallelism()
          )
      ),
      generatorCpu,
      backend,
      generatorLoopP99: round(Math.max(...done.map((r) => r.loopDelayP99))),
      failures: [...new Set(done.flatMap((r) => r.failures))],
    };
  } finally {
    await Promise.all(workers.map((w) => w.worker.terminate()));
  }
}

const lock = await lockRun();

const work = fs.mkdtempSync(path.join(os.tmpdir(), "agribid-load-"));
const results = [];
let failed = false;
try {
  const idleCpu = await idleCpuPercent();
  console.log(
    `PC before the run: ${idleCpu}% CPU over 10 s, ${(os.freemem() / 2 ** 30).toFixed(1)} GiB free of ${(os.totalmem() / 2 ** 30).toFixed(1)}`
  );
  console.log("Starting an empty backend and deploying to it");
  const adminKey = startBackend(PROJECT);
  // Nobody signs in, so the issuer is a name that resolves to nothing.
  deployBackend({ adminKey, clerkIssuer: "https://e2e.invalid", work });
  const at = Date.now();
  const profile = (userId, role) => ({
    userId,
    email: `${userId}@example.invalid`,
    name: userId,
    role,
    isVerified: true,
    createdAt: at,
    updatedAt: at,
  });
  const most = levels.at(-1);
  importRows({
    adminKey,
    work,
    table: "profiles",
    rows: [
      profile(ADMIN, "admin"),
      profile(SELLER, "seller"),
      ...Array.from({ length: most }, (_, i) =>
        profile(`load-bidder-${i}`, "buyer")
      ),
      ...Array.from({ length: most * perBidder }, (_, i) =>
        profile(`load-watcher-${i}`, "buyer")
      ),
    ],
  });
  const admin = clientFor(adminKey, ADMIN);
  // Off, as on the live site.
  await admin.mutation(
    anyApi.admin.platformSettings.updateRegistrationDeposit,
    { enabled: false, amount: 1000, refundDays: 7 }
  );
  const container = compose(PROJECT, "ps", "--quiet", "backend").trim();

  for (const level of levels) {
    console.log(`--    ${level} bidders, ${level * perBidder} watchers`);
    const result = await runLevel({
      adminKey,
      work,
      admin,
      container,
      level,
    });
    results.push(result);
    console.log(
      `      bids ${result.submitted} (accepted ${result.accepted}, outbid ${result.outbid}, refused ${result.refused}, errors ${result.errors}); ` +
        `latency ms p50 ${round(result.p50)}, p95 ${round(result.p95)}, p99 ${round(result.p99)}, max ${round(result.max)}; accepted p95 ${round(result.acceptedP95)}${result.acceptedP95IsMax ? " (the slowest: under 20 accepted)" : ""}\n` +
        `      watchers saw the price p95 ${result.watcherP95} ms after the bid; backend CPU ${result.backend.cpuMedian}% (max ${result.backend.cpuMax}%, 100% = one core), ${result.backend.memory}; ` +
        `PC CPU ${result.idleCpu}% before, ${result.hostCpu}% during (about ${result.otherCpu}% from other programs); reconnects ${result.reconnects}, disconnected ${result.disconnected}; generator loop delay p99 ${result.generatorLoopP99} ms; connected in ${result.connectSeconds} s`
    );
    for (const failure of result.failures) console.log(`      ! ${failure}`);
  }

  const reached = reachedAt(results);
  console.log(
    reached === null
      ? `TARGET MISSED: p95 under ${TARGET_MS} ms did not hold at ${levels[0]} bidders`
      : `p95 under ${TARGET_MS} ms held up to ${reached} bidders` +
          (reached === most ? " (the most tried)" : "")
  );
  const artifacts = path.join(ROOT, "e2e", "artifacts");
  fs.mkdirSync(artifacts, { recursive: true });
  const report = path.join(artifacts, "load.json");
  fs.writeFileSync(
    report,
    JSON.stringify(
      {
        at: new Date().toISOString(),
        pc: {
          cpu: os.cpus()[0].model,
          cores: os.availableParallelism(),
          idleCpu,
        },
        options: { seconds, warmup, think: values.think, perBidder },
        reached,
        results,
      },
      null,
      2
    )
  );
  console.log(`Figures: ${report}`);
} catch (error) {
  failed = true;
  console.error(error.message);
} finally {
  if (!values.keep) removeBackend(PROJECT);
  fs.rmSync(work, { recursive: true, force: true });
  lock.close();
}
process.exit(failed ? 1 : 0);
