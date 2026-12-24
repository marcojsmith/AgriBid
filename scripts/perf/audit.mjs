/**
 * Mobile load audit: every screen, cold then warm, with phone-like throttling.
 * Usage: node scripts/perf/audit.mjs [--runs 5] [--workers 2] [--cold-only] [--deposit] [--only text] [--shots] [--no-throttle] [--out name]
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright-core";
import { APP_URL, AUTH_DIR, RESULTS } from "./config.mjs";
import { SCREENS } from "./screens.mjs";
import { serve, slowBackend, LAUNCH } from "./server.mjs";

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i < 0 ? fallback : (process.argv[i + 1] ?? true);
};
const has = (name) => process.argv.includes(`--${name}`);
const RUNS = Number(arg("runs", 5));
const WORKERS = Number(arg("workers", 2));
const ONLY = arg("only", "");
const OUT = path.join(RESULTS, arg("out", "latest"));
// Lighthouse's "slow 4G" and mid-range phone, as applied (not simulated) throttling.
const NETWORK = {
  offline: false,
  latency: 562.5,
  downloadThroughput: (1474.56 * 1024) / 8,
  uploadThroughput: (675 * 1024) / 8,
};
const CPU = 4;
const MAX_MS = Number(arg("max", 45)) * 1000;
/** Below this much free memory new pages wait: this PC also runs the live backend. */
const MIN_FREE_GB = 3;

/** Runs in the page: records paint, shift, long tasks and content samples. */
function probe() {
  const p = (window.__perf = {
    lcp: 0,
    lcpEl: "",
    cls: 0,
    fcp: 0,
    shifts: [],
    tasks: [],
    samples: [],
  });
  const watch = (type, fn) =>
    new PerformanceObserver((l) => l.getEntries().forEach(fn)).observe({
      type,
      buffered: true,
    });
  watch("largest-contentful-paint", (e) => {
    p.lcp = e.startTime;
    p.lcpEl = `${e.element?.tagName ?? "?"} ${(e.element?.textContent ?? "").trim().slice(0, 40)}`;
  });
  watch("paint", (e) => {
    if (e.name === "first-contentful-paint") p.fcp = e.startTime;
  });
  watch("longtask", (e) => p.tasks.push([e.startTime, e.duration]));
  let win = 0,
    first = 0,
    last = 0;
  const box = (r) =>
    [r.x, r.y, r.width, r.height].map((n) => Math.round(n)).join(",");
  const describe = (node) => {
    const el = node?.nodeType === 1 ? node : node?.parentElement;
    if (!el) return "?";
    const cls = String(el.getAttribute("class") ?? "").slice(0, 60);
    return `${el.tagName}.${cls} "${(el.textContent ?? "").trim().slice(0, 30)}"`;
  };
  watch("layout-shift", (e) => {
    if (e.hadRecentInput) return;
    p.shifts.push({
      at: Math.round(e.startTime),
      value: Number(e.value.toFixed(3)),
      sources: (e.sources ?? []).map(
        (s) =>
          `${describe(s.node)} [${box(s.previousRect)}] -> [${box(s.currentRect)}]`
      ),
    });
    if (e.startTime - last > 1000 || e.startTime - first > 5000) {
      win = 0;
      first = e.startTime;
    }
    last = e.startTime;
    win += e.value;
    p.cls = Math.max(p.cls, win);
  });
  const LOADING =
    '.animate-pulse, .animate-spin, [aria-busy="true"], [role="status"][aria-label^="Loading"], [role="status"][aria-label^="Verifying"]';
  setInterval(() => {
    const main = document.querySelector("main");
    const loading =
      !main ||
      [...main.querySelectorAll(LOADING)].some(
        (el) =>
          el.getBoundingClientRect().width > 16 &&
          !el.textContent.includes("LIVE")
      );
    const n = main ? main.querySelectorAll("*").length : 0;
    const prev = p.samples.at(-1);
    if (!prev || prev[1] !== loading || prev[2] !== n)
      p.samples.push([performance.now(), loading, n]);
  }, 100);
}
/** First moment from which main shows no loader and at least 90% of its final elements. */
function readyAt(samples) {
  const final = samples.at(-1);
  if (!final || final[1] || final[2] < 3) return null;
  let t = final[0];
  for (let i = samples.length - 1; i >= 0; i--) {
    if (samples[i][1] || samples[i][2] < final[2] * 0.9) break;
    t = samples[i][0];
  }
  return t;
}

async function load(page, cdp, screen, net) {
  Object.assign(net, {
    bytes: 0,
    requests: 0,
    open: new Map(),
    ws: 0,
    last: Date.now(),
    failed: [],
  });
  const start = Date.now();
  await page.goto(APP_URL + screen.url, { waitUntil: "commit" });
  let state;
  for (;;) {
    await page.waitForTimeout(250);
    state = await page.evaluate(() => window.__perf);
    const lastChange = state?.samples.at(-1)?.[0] ?? 0;
    const now = await page.evaluate(() => performance.now());
    const quiet =
      net.open.size === 0 &&
      Date.now() - net.last > 1500 &&
      now - lastChange > 2000;
    if (
      (quiet && readyAt(state.samples) !== null) ||
      Date.now() - start > MAX_MS
    ) {
      if (!quiet)
        console.log(
          `  ${screen.name} never settled: open ${[...net.open.values()].map((u) => u.slice(0, 90)).join(" , ")}; last content change ${Math.round(now - lastChange)} ms ago`
        );
      break;
    }
  }
  const dom = readyAt(state.samples);
  const ready = dom === null ? null : Math.max(dom, state.fcp);
  const end = Math.max(ready ?? 0, state.lcp);
  const tbt = state.tasks
    .filter(([s]) => s >= state.fcp && s <= end)
    .reduce((sum, [, d]) => sum + Math.max(0, d - 50), 0);
  return {
    fcp: state.fcp,
    lcp: state.lcp,
    lcpEl: state.lcpEl,
    cls: state.cls,
    shifts: state.shifts,
    tbt,
    ready,
    kb: net.bytes / 1024,
    wsKb: net.ws / 1024,
    requests: net.requests,
    failed: net.failed,
    finalUrl: new URL(page.url()).pathname,
    title: await page.evaluate(
      () =>
        document
          .querySelector("main h1, main h2")
          ?.textContent?.trim()
          .slice(0, 60) ?? ""
    ),
  };
}

async function measure(screen, run) {
  // A new browser each time: a true cold start, and Chrome crashed on a second context.
  const browser = await chromium.launch(LAUNCH);
  const context = await browser.newContext({
    viewport: { width: 375, height: 812 },
    deviceScaleFactor: 3,
    isMobile: true,
    hasTouch: true,
    userAgent:
      "Mozilla/5.0 (Linux; Android 11; moto g power (2022)) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36",
    ...(screen.user && {
      storageState: path.join(AUTH_DIR, `${screen.user}.json`),
    }),
  });
  try {
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    const net = {};
    await cdp.send("Network.enable");
    cdp.on("Network.requestWillBeSent", (e) => {
      net.requests++;
      if (!/^(data|blob):/.test(e.request.url))
        net.open.set(e.requestId, e.request.url);
      net.last = Date.now();
    });
    cdp.on("Network.loadingFinished", (e) => {
      net.bytes += e.encodedDataLength;
      net.open.delete(e.requestId);
      net.last = Date.now();
    });
    cdp.on("Network.loadingFailed", (e) => {
      net.open.delete(e.requestId);
      net.last = Date.now();
      if (!e.canceled) net.failed.push(e.errorText);
    });
    cdp.on("Network.webSocketFrameReceived", (e) => {
      net.ws += e.response.payloadData.length;
    });
    if (!has("no-throttle")) {
      await cdp.send("Network.emulateNetworkConditions", NETWORK);
      await cdp.send("Emulation.setCPUThrottlingRate", { rate: CPU });
    }
    await page.addInitScript(probe);
    const cold = await load(page, cdp, screen, net);
    if (has("shots") && run === 0)
      await page.screenshot({
        path: path.join(
          OUT,
          `${screen.group}-${screen.name}.png`.replaceAll(" ", "_")
        ),
      });
    if (has("cold-only")) return { cold, warm: cold };
    await page.goto("about:blank");
    const warm = await load(page, cdp, screen, net);
    return { cold, warm };
  } finally {
    await browser.close();
  }
}

fs.mkdirSync(OUT, { recursive: true });
const DEPOSIT = has("deposit");
const screens = SCREENS.filter(
  (s) =>
    Boolean(s.deposit) === DEPOSIT &&
    `${s.group} ${s.name}`.toLowerCase().includes(String(ONLY).toLowerCase())
);
const jobs = Array.from({ length: RUNS }, (_, run) =>
  screens.map((screen) => ({ screen, run }))
).flat();
const results = new Map(screens.map((s) => [s, []]));
const server = await serve();
const proxy = await slowBackend();
const started = Date.now();
const timeout = (ms) =>
  new Promise((_, reject) =>
    setTimeout(() => reject(new Error("timed out")), ms).unref()
  );
await Promise.all(
  Array.from({ length: WORKERS }, async () => {
    for (let job; (job = jobs.shift());) {
      while (os.freemem() / 1024 ** 3 < MIN_FREE_GB)
        await new Promise((r) => setTimeout(r, 1000));
      const row = await Promise.race([
        measure(job.screen, job.run),
        timeout(2 * MAX_MS + 10_000),
      ]).catch((e) => ({ error: e.message.split("\n")[0] }));
      results.get(job.screen).push(row);
      if (has("verbose"))
        console.log(
          `${((Date.now() - started) / 1000).toFixed(0)}s ${job.screen.name}`
        );
      if (row.error) console.log(`ERROR ${job.screen.name}: ${row.error}`);
    }
  })
);
server.close();
proxy.close();
const rows = [...results].map(([screen, runs]) => ({ ...screen, runs }));
fs.writeFileSync(path.join(OUT, "results.json"), JSON.stringify(rows, null, 1));
const median = (a) => {
  const s = a
    .filter((x) => x !== null && x !== undefined)
    .sort((x, y) => x - y);
  return s.length ? s[s.length >> 1] : null;
};
const f = (x) => (x === null ? "-" : (x / 1000).toFixed(1));
console.log(
  `${((Date.now() - started) / 1000).toFixed(0)} s total\nscreen | fcp lcp ready tbt cls kB req | warm lcp ready | url title`
);
for (const { name, url, runs } of rows) {
  const ok = runs.filter((r) => !r.error);
  if (!ok.length) {
    console.log(`${name} | no result`);
    continue;
  }
  const m = (phase, key) => median(ok.map((r) => r[phase][key]));
  const last = ok[0].cold;
  console.log(
    `${name} | ${f(m("cold", "fcp"))} ${f(m("cold", "lcp"))} ${f(m("cold", "ready"))} ${m("cold", "tbt").toFixed(0)} ${m("cold", "cls").toFixed(3)} ${m("cold", "kb").toFixed(0)} ${m("cold", "requests")} | ${f(m("warm", "lcp"))} ${f(m("warm", "ready"))} | ${last.finalUrl === url ? "" : `-> ${last.finalUrl} `}${last.title} [${last.lcpEl}] ${last.failed.join(",")}`
  );
}
