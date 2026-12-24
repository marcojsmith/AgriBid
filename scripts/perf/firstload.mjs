/**
 * Cold first-load bytes and requests per route, unthrottled, with Clerk counted
 * apart. Usage: node scripts/perf/firstload.mjs [--old <dist>]
 *
 * `--old` also reports what a visitor who has the older build cached must
 * download again: the scripts and styles whose file names are not in it.
 */
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { chromium } from "playwright-core";
import { APP_URL, AUTH_DIR, DIST } from "./config.mjs";
import { SCREENS } from "./screens.mjs";
import { serve, slowBackend, LAUNCH } from "./server.mjs";

const ROUTES = [
  ["Home", null],
  ["Lot page", null],
  ["Sales list", null],
  ["Sign in", null],
  ["Home", "buyer"],
  ["Lot page", "buyer"],
  ["My bids", "buyer"],
];
const oldAt = process.argv.indexOf("--old");
const old =
  oldAt < 0
    ? null
    : new Set(fs.readdirSync(path.join(process.argv[oldAt + 1], "assets")));
const gzip = (url) =>
  zlib.gzipSync(fs.readFileSync(path.join(DIST, url))).length;

const server = await serve();
const proxy = await slowBackend();
const kB = (n) => (n / 1000).toFixed(1);
console.log(
  "route | user | js+css files | gzip kB | sent kB | all app requests | Clerk requests, kB" +
    (old ? " | repeat after deploy: files, gzip kB" : "")
);
for (const [name, user] of ROUTES) {
  const screen = SCREENS.find((s) => s.name === name);
  const browser = await chromium.launch(LAUNCH);
  const context = await browser.newContext({
    viewport: { width: 375, height: 812 },
    isMobile: true,
    hasTouch: true,
    ...(user && { storageState: path.join(AUTH_DIR, `${user}.json`) }),
  });
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send("Network.enable");
  const open = new Map();
  const done = [];
  let last = Date.now();
  cdp.on("Network.requestWillBeSent", (e) => {
    if (!/^(data|blob):/.test(e.request.url))
      open.set(e.requestId, e.request.url);
    last = Date.now();
  });
  cdp.on("Network.loadingFinished", (e) => {
    const url = open.get(e.requestId);
    if (url) done.push([new URL(url), e.encodedDataLength]);
    open.delete(e.requestId);
    last = Date.now();
  });
  cdp.on("Network.loadingFailed", (e) => {
    open.delete(e.requestId);
    last = Date.now();
  });
  await page.goto(APP_URL + screen.url, { waitUntil: "commit" });
  const start = Date.now();
  while (Date.now() - start < 30000) {
    await page.waitForTimeout(250);
    if (Date.now() - last > 3000 && Date.now() - start > 4000) break;
  }
  const own = done.filter(([u]) => u.origin === APP_URL);
  const code = own.filter(([u]) => /\.(js|css)$/.test(u.pathname));
  const clerk = done.filter(([u]) => u.host.includes("clerk"));
  const sum = (rows, f) => rows.reduce((total, row) => total + f(row), 0);
  const fresh = old
    ? code.filter(([u]) => !old.has(path.basename(u.pathname)))
    : [];
  console.log(
    [
      name,
      user ?? "guest",
      code.length,
      kB(sum(code, ([u]) => gzip(u.pathname))),
      kB(sum(code, ([, n]) => n)),
      own.length,
      `${clerk.length}, ${kB(sum(clerk, ([, n]) => n))}`,
      ...(old
        ? [`${fresh.length}, ${kB(sum(fresh, ([u]) => gzip(u.pathname)))}`]
        : []),
    ].join(" | ")
  );
  await browser.close();
}
server.close();
proxy.close();
process.exit(0);
