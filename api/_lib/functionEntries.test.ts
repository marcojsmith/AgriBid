// @vitest-environment node
import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

import { afterAll, beforeAll, describe, it } from "vitest";

const run = promisify(execFile);
let output: string;

// The compile takes about 7 s alone and several times that on a busy machine.
// Each child is killed before its hook or test times out, so none is left
// writing into the temporary folder while it is removed.
const COMPILE_TIMEOUT_MS = 90_000;
const COMPILE_HOOK_TIMEOUT_MS = 120_000;
const ENTRY_TIMEOUT_MS = 45_000;
const ENTRY_TEST_TIMEOUT_MS = 60_000;

beforeAll(async () => {
  output = await mkdtemp(path.resolve(".share-esm-"));
  // Emit the real entries and their dependencies without bundling or fixing
  // specifiers. Node must resolve the resulting graph without Vite's loader.
  await run(
    process.execPath,
    [
      "node_modules/typescript/lib/tsc.js",
      "--module",
      "esnext",
      "--moduleResolution",
      "bundler",
      "--target",
      "es2022",
      "--allowJs",
      "--noCheck",
      "--rootDir",
      ".",
      "--outDir",
      output,
      "api/share.ts",
      "api/og.ts",
      "api/sitemap.ts",
      "convex/_generated/api.js",
    ],
    { timeout: COMPILE_TIMEOUT_MS }
  );
}, COMPILE_HOOK_TIMEOUT_MS);

// Vitest runs this after a failed compile too, and reports that error itself.
afterAll(async () => {
  if (!output) return;
  try {
    // Windows can hold a just-written file open for a moment (ENOTEMPTY).
    await rm(output, {
      force: true,
      recursive: true,
      maxRetries: 10,
      retryDelay: 200,
    });
  } catch (error) {
    console.warn(`Could not remove ${output}`, error);
  }
}, 60_000);

describe("Vercel function entries in Node ESM", () => {
  it(
    "serves dynamic home preview HTML through the real share entry",
    async () => {
      await run(
        process.execPath,
        [
          "--input-type=module",
          "--eval",
          `
      import assert from "node:assert/strict";
      import { GET } from "./api/share.js";

      globalThis.fetch = async (url, init) => {
        assert.equal(url, "https://convex.example/api/query");
        assert.equal(JSON.parse(init.body).path, "share:getHomeShare");
        return Response.json({
          status: "success",
          value: {
            title: "Summer & Harvest",
            phase: "live",
            startTime: 0,
            effectiveEndTime: Date.now() + 86_400_000,
            lotCount: 3,
          },
        });
      };
      const response = await GET(new Request(
        "https://agribid.example/api/share?kind=home&path=/",
        { headers: { "User-Agent": "WhatsApp/2.23.20.0 A" } },
      ));
      assert.equal(response.status, 200);
      assert.equal(response.headers.get("Content-Type"), "text/html; charset=utf-8");
      const html = await response.text();
      assert.match(html, /Summer &amp; Harvest is live · 3 lots/);
      assert.ok(html.includes('property="og:url" content="https://agribid.example/"'));
      assert.ok(html.includes('property="og:image" content="https://agribid.example/api/og?kind=home&amp;v=live-'));
    `,
        ],
        {
          cwd: output,
          timeout: ENTRY_TIMEOUT_MS,
          env: {
            ...process.env,
            VITE_CONVEX_URL: "https://convex.example",
            SITE_URL: "https://agribid.example",
          },
        }
      );
    },
    ENTRY_TEST_TIMEOUT_MS
  );

  it(
    "serves the sitemap through the real entry",
    async () => {
      await run(
        process.execPath,
        [
          "--input-type=module",
          "--eval",
          `
      import assert from "node:assert/strict";
      import { GET } from "./api/sitemap.js";

      globalThis.fetch = async (url, init) => {
        const { path, args } = JSON.parse(init.body);
        assert.equal(path, "sitemap:getSitemapPage");
        const [{ section }] = args;
        return Response.json({
          status: "success",
          value: {
            entries: [{ key: section + "-key" }],
            isDone: true,
            continueCursor: "",
          },
        });
      };
      const response = await GET(new Request("https://agribid.example/sitemap.xml"));
      assert.equal(response.status, 200);
      const xml = await response.text();
      for (const loc of ["/auctions/sales-key", "/sellers/sellers-key", "/auction/lots-key"]) {
        assert.ok(xml.includes("<loc>https://agribid.example" + loc + "</loc>"), loc);
      }
    `,
        ],
        {
          cwd: output,
          timeout: ENTRY_TIMEOUT_MS,
          env: {
            ...process.env,
            VITE_CONVEX_URL: "https://convex.example",
            SITE_URL: "https://agribid.example",
          },
        }
      );
    },
    ENTRY_TEST_TIMEOUT_MS
  );

  it(
    "renders a 1200 × 630 JPEG through the real image entry",
    async () => {
      await run(
        process.execPath,
        [
          "--input-type=module",
          "--eval",
          `
      import assert from "node:assert/strict";
      import sharp from "sharp";
      import { GET } from "./api/og.js";

      process.chdir(process.env.SHARE_TEST_ROOT);
      const response = await GET(new Request("https://agribid.example/api/og?kind=home&v=none"));
      assert.equal(response.status, 200);
      assert.equal(response.headers.get("Content-Type"), "image/jpeg");
      assert.equal(response.headers.get("Cache-Control"), "public, s-maxage=300");
      const image = Buffer.from(await response.arrayBuffer());
      const { format, width, height } = await sharp(image).metadata();
      assert.deepEqual({ format, width, height }, { format: "jpeg", width: 1200, height: 630 });
    `,
        ],
        {
          cwd: output,
          timeout: ENTRY_TIMEOUT_MS,
          env: {
            ...process.env,
            VITE_CONVEX_URL: "",
            SHARE_TEST_ROOT: process.cwd(),
          },
        }
      );
    },
    ENTRY_TEST_TIMEOUT_MS
  );
});
