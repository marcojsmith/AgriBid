/** Refuses to run unless everything read from the perf folder points at the test backend. */
import fs from "node:fs";
import path from "node:path";

const BACKEND = "http://127.0.0.1:3240";
const PROXY = "http://127.0.0.1:3242";
const SITE = "http://127.0.0.1:3241";
const PRODUCTION = /duckdns\.org|(127\.0\.0\.1|localhost):323[01]/;

/** Throws unless the Convex CLI env file names the test backend and nothing else. */
export function assertPerfEnv(home) {
  const lines = fs
    .readFileSync(path.join(home, "convex.env"), "utf8")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("#"));
  const urls = lines.filter((l) => l.startsWith("CONVEX_SELF_HOSTED_URL="));
  const other = lines.filter(
    (l) => !/^CONVEX_SELF_HOSTED_(URL|ADMIN_KEY)=/.test(l)
  );
  if (urls.join() !== `CONVEX_SELF_HOSTED_URL=${BACKEND}` || other.length)
    throw new Error(
      `Refusing to run: convex.env must hold only the self-hosted URL ${BACKEND} and its admin key`
    );
}

/** Throws unless the built app talks only to the test backend: live data and HTTP actions. */
export function assertPerfBuild(dist) {
  const code = fs
    .readdirSync(dist, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile() && /\.(html|js)$/.test(e.name))
    .map((e) => fs.readFileSync(path.join(e.parentPath, e.name), "utf8"));
  const has = (text) => code.some((c) => c.includes(text));
  if (!has(PROXY) || !has(SITE) || code.some((c) => PRODUCTION.test(c)))
    throw new Error(
      `Refusing to run: build the app with VITE_CONVEX_URL=${PROXY} and VITE_CONVEX_SITE_URL=${SITE}`
    );
}
