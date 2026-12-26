/**
 * The harness only ever talks to this machine's throwaway backend. These
 * checks run before anything is deleted, deployed or signed in.
 */
import fs from "node:fs";
import path from "node:path";

/** Addresses of the throwaway stack; `compose.yaml` publishes the same ports. */
export const CONVEX_URL = "http://127.0.0.1:3250";
export const SITE_URL = "http://127.0.0.1:3251";
export const APP_URL = "http://localhost:4180";

/** Production: its public host and the local ports it is served from. */
const PRODUCTION = /duckdns\.org|(127\.0\.0\.1|localhost):323[01]\b/;
const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost"]);

/**
 * Throws unless `url` is plain HTTP on this machine and not a production port.
 *
 * @param {string} url - The address to check
 */
export function assertLocal(url) {
  const { protocol, hostname } = new URL(url);
  if (
    protocol !== "http:" ||
    !LOCAL_HOSTS.has(hostname) ||
    PRODUCTION.test(url)
  )
    throw new Error(
      `Refusing to run: ${url} is not the local throwaway backend`
    );
}

/**
 * Throws unless both Clerk keys belong to a development instance.
 *
 * @param {{publishable: string, secret: string}} keys - Clerk keys
 */
export function assertTestKeys({ publishable, secret }) {
  if (!publishable.startsWith("pk_test_") || !secret.startsWith("sk_test_"))
    throw new Error("Refusing to run: the Clerk keys are not test keys");
}

/**
 * Throws unless the built app names the throwaway backend and no production one.
 *
 * @param {string} dist - The build folder
 */
export function assertBuild(dist) {
  const code = fs
    .readdirSync(dist, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile() && /\.(html|js)$/.test(e.name))
    .map((e) => fs.readFileSync(path.join(e.parentPath, e.name), "utf8"));
  const has = (text) => code.some((c) => c.includes(text));
  if (
    !has(CONVEX_URL) ||
    !has(SITE_URL) ||
    code.some((c) => PRODUCTION.test(c))
  )
    throw new Error("Refusing to run: the build does not use the test backend");
}
