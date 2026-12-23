/** Shows where a cold throttled load spends its bytes and time. Usage: node scripts/perf/breakdown.mjs "Home" "Account" */
import path from "node:path";
import { chromium } from "playwright-core";
import { APP_URL, AUTH_DIR } from "./config.mjs";
import { SCREENS } from "./screens.mjs";
import { serve, slowBackend } from "./server.mjs";

const server = await serve();
const proxy = await slowBackend();
await Promise.all(
  process.argv.slice(2).map(async (name) => {
    const screen = SCREENS.find((s) => s.name === name);
    const browser = await chromium.launch({ channel: "chrome" });
    const context = await browser.newContext({
      viewport: { width: 375, height: 812 },
      deviceScaleFactor: 3,
      isMobile: true,
      hasTouch: true,
      ...(screen.user && {
        storageState: path.join(AUTH_DIR, `${screen.user}.json`),
      }),
    });
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    await cdp.send("Network.enable");
    await cdp.send("Network.emulateNetworkConditions", {
      offline: false,
      latency: 562.5,
      downloadThroughput: (1474.56 * 1024) / 8,
      uploadThroughput: (675 * 1024) / 8,
    });
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
    const urls = new Map(),
      groups = {};
    let t0 = 0,
      firstData = 0;
    cdp.on("Network.requestWillBeSent", (e) => {
      t0 ||= e.timestamp;
      if (!/^(blob|data):/.test(e.request.url))
        urls.set(e.requestId, [e.request.url, e.type, e.timestamp]);
    });
    cdp.on("Network.loadingFinished", (e) => {
      const [url, type, start] = urls.get(e.requestId) ?? [];
      if (!url) return;
      const host = new URL(url).host;
      const key = host.includes("clerk")
        ? "Clerk"
        : host.includes("3240")
          ? "Photos"
          : type === "Font"
            ? "Fonts"
            : "App code";
      const g = (groups[key] ??= { kB: 0, requests: 0, from: 99, to: 0 });
      g.kB += e.encodedDataLength / 1024;
      g.requests++;
      g.from = Math.min(g.from, start - t0);
      g.to = Math.max(g.to, e.timestamp - t0);
    });
    cdp.on("Network.webSocketFrameReceived", (e) => {
      if (!firstData && e.response.payloadData.includes("QueryUpdated"))
        firstData = e.timestamp - t0;
    });
    await page.goto(APP_URL + screen.url, { waitUntil: "commit" });
    await page.waitForTimeout(28000);
    console.log(`${name}: first live data ${firstData.toFixed(1)} s`);
    for (const [k, g] of Object.entries(groups))
      console.log(
        `   ${k}: ${g.kB.toFixed(0)} kB, ${g.requests} requests, ${g.from.toFixed(1)}-${g.to.toFixed(1)} s`
      );
    await browser.close();
  })
);
server.close();
proxy.close();
process.exit(0);
