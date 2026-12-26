/**
 * One command for the browser tests: the app built against a local backend,
 * then each run in Chromium on an empty backend of its own, then everything
 * removed. Usage: `bun run test:e2e` (see README.md).
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright-core";

import { failurePaths } from "./failure-paths.mjs";
import { fullPath } from "./full-path.mjs";
import { assertTestKeys } from "./guard.mjs";
import {
  buildApp,
  deployBackend,
  lockRun,
  removeBackend,
  ROOT,
  serveApp,
  setting,
  startBackend,
} from "./stack.mjs";

const keep = process.argv.includes("--keep");
const headed = process.argv.includes("--headed");
const only = process.argv.find((a) => a.startsWith("--only="))?.slice(7);
const RUNS = { sale: fullPath, failures: failurePaths };
if (only !== undefined && !Object.hasOwn(RUNS, only))
  throw new Error(`--only takes ${Object.keys(RUNS).join(" or ")}`);

const publishable = setting("VITE_CLERK_PUBLISHABLE_KEY");
const secret = setting("CLERK_SECRET_KEY");
assertTestKeys({ publishable, secret });
// A development publishable key is the base64 of the instance's host and "$".
const clerkHost = Buffer.from(publishable.split("_")[2], "base64")
  .toString()
  .replace(/\$$/, "");

const lock = await lockRun();
const artifacts = path.join(ROOT, "e2e", "artifacts");
fs.rmSync(artifacts, { recursive: true, force: true });
const work = fs.mkdtempSync(path.join(os.tmpdir(), "agribid-e2e-"));
const started = Date.now();
let browser;
let server;
let failed = false;

/**
 * Runs one named step, saving a picture of every open page if it fails.
 *
 * @param {string} name - What the step does
 * @param {() => Promise<unknown>} fn - The step
 */
async function step(name, fn) {
  const from = Date.now();
  try {
    await fn();
    console.log(`ok    ${name} (${Math.round((Date.now() - from) / 1000)}s)`);
  } catch (error) {
    console.log(`FAIL  ${name}`);
    fs.mkdirSync(artifacts, { recursive: true });
    const pages = browser?.contexts().flatMap((c) => c.pages()) ?? [];
    for (const [i, page] of pages.entries()) {
      const file = path.join(artifacts, `page-${i}`);
      await page.screenshot({ path: `${file}.png` }).catch(() => undefined);
      const tree = await page
        .locator("body")
        .ariaSnapshot()
        .catch(() => "");
      fs.writeFileSync(`${file}.txt`, `${page.url()}\n${tree}\n`);
    }
    throw error;
  }
}

try {
  await step("build and serve the app", async () => {
    server = await serveApp(buildApp({ work, publishableKey: publishable }));
  });
  browser = await chromium.launch({
    headless: !headed,
    ...(process.env.E2E_CHANNEL && { channel: process.env.E2E_CHANNEL }),
  });
  // Pages come from `browser.newContext`, so set the timeout on each.
  const newContext = browser.newContext.bind(browser);
  browser.newContext = async (options) => {
    const context = await newContext(options);
    context.setDefaultTimeout(30_000);
    return context;
  };
  for (const [name, run] of Object.entries(RUNS)) {
    if (only !== undefined && name !== only) continue;
    console.log(`--    ${name}`);
    // Signed-in pages of the run before belong to a backend that is gone.
    await Promise.all(browser.contexts().map((c) => c.close()));
    let adminKey;
    await step("start an empty local backend", async () => {
      adminKey = startBackend();
    });
    await step("deploy the functions", async () =>
      deployBackend({ adminKey, clerkIssuer: `https://${clerkHost}`, work })
    );
    await run({ browser, secret, adminKey, work, step });
  }
  console.log(`PASS in ${Math.round((Date.now() - started) / 1000)}s`);
} catch (error) {
  failed = true;
  console.error(error.message);
  console.error(`See ${artifacts} for pictures of each page.`);
} finally {
  await browser?.close();
  server?.close();
  if (!keep) removeBackend();
  fs.rmSync(work, { recursive: true, force: true });
  lock.close();
}
process.exit(failed ? 1 : 0);
