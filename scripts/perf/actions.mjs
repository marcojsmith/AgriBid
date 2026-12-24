/**
 * Times the main taps on a throttled phone-sized page, from tap to visible result.
 * Usage: node scripts/perf/actions.mjs [--runs 3] [--shots]. Places real bids on the TEST backend.
 */
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";
import { APP_URL, AUTH_DIR, HOME, RESULTS } from "./config.mjs";
import { serve, slowBackend } from "./server.mjs";

const at = process.argv.indexOf("--runs");
const RUNS = at < 0 ? 3 : Number(process.argv[at + 1]);
const OUT = path.join(RESULTS, "actions");
fs.mkdirSync(OUT, { recursive: true });
const ids = JSON.parse(fs.readFileSync(path.join(HOME, "ids.json"), "utf8"));
const lots = fs
  .readFileSync(path.join(HOME, "fixtures", "lots.jsonl"), "utf8")
  .trim()
  .split("\n")
  .map((l) => JSON.parse(l))
  .filter((l) => l.auctionId === ids.sale && l.status === "assigned");
// A fresh lot for every bid, so the buyer is never already leading. Offset by --lot.
const lotAt = process.argv.indexOf("--lot");
let nextLot = lotAt < 0 ? 20 : Number(process.argv[lotAt + 1]);

/** Taps, and returns ms from the tap to `done` first being true (checked every frame). */
async function tapUntil(page, locator, done, arg) {
  await page.evaluate(
    ([source, value]) => {
      const check = new Function("arg", `return (${source})(arg)`);
      window.__done = new Promise((resolve) => {
        document.addEventListener(
          "click",
          () => {
            const t0 = performance.now();
            const poll = () => {
              if (check(value))
                requestAnimationFrame(() => resolve(performance.now() - t0));
              else if (performance.now() - t0 > 30000) resolve(null);
              else requestAnimationFrame(poll);
            };
            requestAnimationFrame(poll);
          },
          { capture: true, once: true }
        );
      });
    },
    [done.toString(), arg]
  );
  await locator.click();
  return page.evaluate(() => window.__done);
}
const dialogOpen = () => Boolean(document.querySelector('[role="dialog"]'));

const ACTIONS = [
  {
    name: "Search within a sale (last key to results)",
    url: () => `/auctions/${ids.sale}`,
    run: async (page) => {
      const box = page
        .locator('main input[type="search"], main input[placeholder*="earch"]')
        .first();
      await box.waitFor();
      await page.evaluate(() => {
        const list = () =>
          [...document.querySelectorAll("main h3")]
            .map((h) => h.textContent)
            .join("|");
        const before = list();
        window.__done = new Promise((resolve) => {
          let t0 = 0;
          document.addEventListener(
            "input",
            () => (t0 = performance.now()),
            true
          );
          const poll = () => {
            const now = list();
            if (t0 && now !== before && /massey/i.test(now))
              return requestAnimationFrame(() =>
                resolve(performance.now() - t0)
              );
            if (t0 && performance.now() - t0 > 30000) return resolve(null);
            requestAnimationFrame(poll);
          };
          poll();
        });
      });
      await box.pressSequentially("massey", { delay: 80 });
      return page.evaluate(() => window.__done);
    },
  },
  {
    name: "Open the price filter on a sale",
    url: () => `/auctions/${ids.sale}`,
    run: (page) =>
      tapUntil(
        page,
        page
          .locator("main")
          .getByRole("button", { name: /^Price/ })
          .first(),
        dialogOpen
      ),
  },
  {
    name: "Open a photo full screen",
    url: () => `/auction/${ids.lot}`,
    run: (page) =>
      tapUntil(
        page,
        page.getByRole("button", { name: "Open photo 1 full screen" }),
        dialogOpen
      ),
  },
  {
    name: "Open the bid sheet",
    user: "buyer",
    url: () => `/auction/${lots[nextLot++]._id}`,
    run: (page) =>
      tapUntil(
        page,
        page
          .locator("section[aria-label='Bidding']")
          .getByRole("button", { name: /^Bid R/ }),
        dialogOpen
      ),
    then: {
      name: "Confirm a bid (tap to accepted)",
      run: (page) =>
        tapUntil(
          page,
          page
            .getByRole("dialog")
            .getByRole("button", { name: /^Confirm bid/ }),
          () =>
            !document.querySelector('[role="dialog"]') &&
            /raise my bid|you're leading|you are leading|highest bidder/i.test(
              document.querySelector("section[aria-label='Bidding']")
                ?.textContent ?? ""
            )
        ),
    },
  },
  {
    name: "Switch My bids tab to Won",
    user: "buyer",
    url: () => "/dashboard/bids",
    run: (page) =>
      tapUntil(
        page,
        page.getByRole("tab", { name: /^Won/ }),
        () =>
          /R\s?[\d ]+/.test(
            document.querySelector('[role="tabpanel"]')?.textContent ?? ""
          ) &&
          document
            .querySelector('[role="tab"][aria-selected="true"]')
            ?.textContent.startsWith("Won") &&
          !document.querySelector("main .animate-pulse")
      ),
  },
  {
    name: "Save seller details",
    user: "seller",
    url: () => "/account/seller",
    run: (page) =>
      tapUntil(
        page,
        page.getByRole("button", { name: "Save", exact: true }),
        () => /details saved/i.test(document.body.textContent)
      ),
  },
];

const server = await serve();
const proxy = await slowBackend();
const rows = [];
async function once(action, run) {
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const context = await browser.newContext({
      viewport: { width: 375, height: 812 },
      deviceScaleFactor: 3,
      isMobile: true,
      hasTouch: true,
      ...(action.user && {
        storageState: path.join(AUTH_DIR, `${action.user}.json`),
      }),
    });
    const page = await context.newPage();
    page.setDefaultTimeout(12000);
    // Load at full speed, then slow down: these numbers are about the tap only.
    await page.goto(APP_URL + action.url());
    await page.waitForLoadState("networkidle").catch(() => {});
    await page.waitForTimeout(1500);
    const cdp = await context.newCDPSession(page);
    await cdp.send("Network.enable");
    await cdp.send("Network.emulateNetworkConditions", {
      offline: false,
      latency: 562.5,
      downloadThroughput: (1474.56 * 1024) / 8,
      uploadThroughput: (675 * 1024) / 8,
    });
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
    for (const step of [action, action.then].filter(Boolean)) {
      try {
        const ms = await step.run(page);
        rows.push({ name: step.name, ms });
      } catch (e) {
        rows.push({ name: step.name, ms: null });
        console.log(
          `FAILED ${step.name}: ${e.message.split("\n").slice(0, 3).join(" ")}`
        );
      }
      if (run === 0)
        await page.screenshot({
          path: path.join(OUT, `${step.name.replace(/\W+/g, "_")}.png`),
        });
    }
  } finally {
    await browser.close();
  }
}
const jobs = Array.from({ length: RUNS }, (_, run) =>
  ACTIONS.map((a) => [a, run])
).flat();
await Promise.all(
  [0, 1].map(async () => {
    for (let j; (j = jobs.shift());)
      await once(...j).catch((e) =>
        console.log("ERROR", j[0].name, e.message.split("\n")[0])
      );
  })
);
server.close();
proxy.close();
fs.writeFileSync(path.join(OUT, "results.json"), JSON.stringify(rows, null, 1));
for (const name of new Set(rows.map((r) => r.name)))
  console.log(
    name,
    "|",
    rows
      .filter((r) => r.name === name)
      .map((r) => (r.ms === null ? "none" : Math.round(r.ms)))
      .join(" ")
  );
console.log(`next unused lot: ${nextLot}`);
process.exit(0);
