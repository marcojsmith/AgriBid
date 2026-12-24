/**
 * Prints a throttled first visit in order: finished requests, live-data messages
 * and the queries they carry. Usage: node scripts/perf/timeline.mjs /path [user]
 * (in Git Bash set MSYS_NO_PATHCONV=1, or the path is rewritten).
 */
import path from "node:path";
import { chromium } from "playwright-core";
import { APP_URL, AUTH_DIR } from "./config.mjs";
import { serve, slowBackend, LAUNCH } from "./server.mjs";

const [url = "/", user] = process.argv.slice(2);
const server = await serve();
const proxy = await slowBackend();
const browser = await chromium.launch(LAUNCH);
const context = await browser.newContext({
  viewport: { width: 375, height: 812 },
  deviceScaleFactor: 3,
  isMobile: true,
  hasTouch: true,
  ...(user && { storageState: path.join(AUTH_DIR, `${user}.json`) }),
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
let t0 = 0;
const log = (t, s) => console.log((t - t0).toFixed(2).padStart(6), s);
const reqs = new Map();
const names = new Map();
cdp.on("Network.requestWillBeSent", (e) => {
  t0 ||= e.timestamp;
  if (!/^(blob|data):/.test(e.request.url))
    reqs.set(e.requestId, [e.request.url, e.timestamp]);
});
cdp.on("Network.loadingFinished", (e) => {
  const r = reqs.get(e.requestId);
  if (!r) return;
  const u = new URL(r[0]);
  if (/storage/.test(u.pathname)) return;
  log(
    e.timestamp,
    `http ${(r[1] - t0).toFixed(2)}-> ${u.host.slice(0, 28)}${u.pathname.slice(0, 60)} ${(e.encodedDataLength / 1024).toFixed(0)}kB`
  );
});
cdp.on("Network.webSocketCreated", (e) => console.log("ws created", e.url));
cdp.on("Network.webSocketWillSendHandshakeRequest", (e) =>
  log(e.timestamp, "ws handshake")
);
cdp.on("Network.webSocketFrameSent", (e) => {
  const m = JSON.parse(e.response.payloadData);
  if (m.type === "ModifyQuerySet") {
    for (const c of m.modifications)
      if (c.type === "Add") names.set(c.queryId, c.udfPath);
    log(
      e.timestamp,
      `> query ${m.modifications.map((c) => (c.type === "Add" ? c.udfPath : "-" + names.get(c.queryId))).join(" ")}`
    );
  } else log(e.timestamp, `> ${m.type} ${m.udfPath ?? m.tokenType ?? ""}`);
});
cdp.on("Network.webSocketFrameReceived", (e) => {
  let m;
  try {
    m = JSON.parse(e.response.payloadData);
  } catch {
    return;
  }
  if (m.type === "Transition")
    log(
      e.timestamp,
      `< ${m.modifications.map((c) => names.get(c.queryId)).join(" ") || "Transition(empty)"}${m.endVersion?.identity !== m.startVersion?.identity ? " [identity]" : ""}`
    );
  else if (m.type !== "Ping") log(e.timestamp, `< ${m.type}`);
});
await page.goto(APP_URL + url, { waitUntil: "commit" });
await page.waitForTimeout(16000);
await browser.close();
server.close();
proxy.close();
process.exit(0);
