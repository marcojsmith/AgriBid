/** Starts, fills and removes the throwaway backend, and serves the built app. */
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { composeCall } from "./composeCall.mjs";
import {
  APP_URL,
  assertBuild,
  assertLocal,
  CONVEX_URL,
  SITE_URL,
} from "./guard.mjs";

const E2E = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(E2E, "..");
const COMPOSE = path.join(E2E, "compose.yaml");

/**
 * Reads a value from the environment, else from the git-ignored `.env.local`.
 *
 * @param {string} name - Variable name
 * @returns {string} The value (never print it)
 */
export function setting(name) {
  if (process.env[name]) return process.env[name];
  const file = path.join(ROOT, ".env.local");
  const line = fs.existsSync(file)
    ? fs
        .readFileSync(file, "utf8")
        .split(/\r?\n/)
        .find((l) => l.startsWith(`${name}=`))
    : undefined;
  if (!line) throw new Error(`Set ${name} (environment or .env.local)`);
  return line
    .slice(name.length + 1)
    .replace(/^["']|["']$/g, "")
    .trim();
}

/**
 * Runs `docker compose` on one throwaway project.
 *
 * @param {string | undefined} project - As for `composeCall`
 * @param {...string} args - The compose command
 * @returns {string} What it printed
 */
export const compose = (project, ...args) => {
  const call = composeCall(process.env, COMPOSE, args, project);
  return execFileSync("docker", call.args, {
    env: call.env,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
};

/**
 * Holds a local port for the whole run, so that a second run stops before it
 * deletes the first one's backend.
 *
 * @returns {Promise<import("node:net").Server>} Close it when the run ends
 */
export const lockRun = () =>
  new Promise((resolve, reject) => {
    const lock = net.createServer();
    lock.on("error", () =>
      reject(new Error("Another browser test run is in progress (port 4181)"))
    );
    lock.listen(4181, "127.0.0.1", () => resolve(lock));
  });

/**
 * Removes the throwaway backend and its data.
 *
 * @param {string} [project] - As for `composeCall`
 */
export const removeBackend = (project) => compose(project, "down", "--volumes");

/**
 * Starts an empty backend.
 *
 * @param {string} [project] - As for `composeCall`
 * @returns {string} Its admin key (never print it)
 */
export function startBackend(project) {
  assertLocal(CONVEX_URL);
  removeBackend(project);
  compose(project, "up", "--detach", "--wait");
  const out = compose(
    project,
    "exec",
    "-T",
    "backend",
    "./generate_admin_key.sh"
  );
  const key = out.split(/\r?\n/).find((l) => l.includes("|"));
  if (!key) throw new Error("No admin key from the test backend");
  return key.trim();
}

/**
 * Runs the Convex CLI against the throwaway backend only.
 *
 * @param {{adminKey: string, work: string}} options - Run settings
 * @returns {(command: string[], ...args: string[]) => void} Runs one command
 */
function convexCli({ adminKey, work }) {
  const envFile = path.join(work, "convex.env");
  fs.writeFileSync(
    envFile,
    `CONVEX_SELF_HOSTED_URL=${CONVEX_URL}\nCONVEX_SELF_HOSTED_ADMIN_KEY='${adminKey}'\n`
  );
  // Nothing from the developer's shell may point the CLI somewhere else.
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([k]) => !k.startsWith("CONVEX_"))
  );
  return (command, ...args) => {
    try {
      execFileSync(
        process.execPath,
        [
          path.join(ROOT, "node_modules/convex/bin/main.js"),
          ...command,
          "--env-file",
          envFile,
          ...args,
        ],
        { cwd: ROOT, env, stdio: ["ignore", "pipe", "pipe"] }
      );
    } catch (error) {
      // Never echo the command line: it can carry a key.
      throw new Error(
        `convex ${command.join(" ")} failed:\n${String(error.stderr).replaceAll(adminKey, "<key>")}`
      );
    }
  };
}

/**
 * Appends rows to one table of the throwaway backend.
 *
 * @param {{adminKey: string, work: string, table: string, rows: object[]}} options
 */
export function importRows({ adminKey, work, table, rows }) {
  const file = path.join(work, `${table}.jsonl`);
  fs.writeFileSync(file, rows.map((r) => `${JSON.stringify(r)}\n`).join(""));
  convexCli({ adminKey, work })(
    ["import"],
    "--table",
    table,
    "--append",
    "--yes",
    file
  );
}

/**
 * Gives one user an admin profile before they first sign in: an empty database
 * has no admin who could promote anyone.
 *
 * @param {{adminKey: string, work: string, userId: string, email: string}} options
 */
export function seedFirstAdmin({ adminKey, work, userId, email }) {
  const now = Date.now();
  const profile = {
    userId,
    email,
    name: "E2E Admin",
    role: "admin",
    isVerified: true,
    createdAt: now,
    updatedAt: now,
  };
  importRows({ adminKey, work, table: "profiles", rows: [profile] });
}

/**
 * Sets the backend's variables and deploys the functions to it. Secrets are
 * made fresh for each run.
 *
 * @param {{adminKey: string, clerkIssuer: string, work: string}} options - Run settings
 */
export function deployBackend({ adminKey, clerkIssuer, work }) {
  const convex = convexCli({ adminKey, work });
  const variables = {
    CLERK_JWT_ISSUER_DOMAIN: clerkIssuer,
    ALLOWED_ORIGINS: APP_URL,
    PII_ENCRYPTION_KEY: randomBytes(24).toString("base64"),
    DOCUMENT_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
  };
  for (const [name, value] of Object.entries(variables))
    convex(["env", "set"], name, value);
  convex(["deploy"], "--codegen", "disable", "--typecheck", "disable", "--yes");
}

/**
 * Builds the app against the throwaway backend.
 *
 * @param {{work: string, publishableKey: string}} options - Run settings
 * @returns {string} The build folder
 */
export function buildApp({ work, publishableKey }) {
  const dist = path.join(work, "dist");
  execFileSync(
    process.execPath,
    [
      path.join(ROOT, "node_modules/vite/bin/vite.js"),
      "build",
      "--outDir",
      dist,
      "--emptyOutDir",
      "--logLevel",
      "error",
    ],
    {
      cwd: ROOT,
      stdio: "inherit",
      env: {
        ...process.env,
        VITE_CONVEX_URL: CONVEX_URL,
        VITE_CONVEX_SITE_URL: SITE_URL,
        VITE_CLERK_PUBLISHABLE_KEY: publishableKey,
        VITE_SITE_URL: APP_URL,
      },
    }
  );
  assertBuild(dist);
  return dist;
}

const TYPES = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".svg": "image/svg+xml",
  ".json": "application/json",
  ".webmanifest": "application/manifest+json",
  ".woff2": "font/woff2",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".webp": "image/webp",
  ".jpg": "image/jpeg",
};

/**
 * Serves the build with the single-page fallback.
 *
 * @param {string} dist - The build folder
 * @returns {Promise<import("node:http").Server>} The listening server
 */
export function serveApp(dist) {
  const files = new Map(
    fs
      .readdirSync(dist, { recursive: true, withFileTypes: true })
      .filter((e) => e.isFile())
      .map((e) => {
        const full = path.join(e.parentPath, e.name);
        return ["/" + path.relative(dist, full).replaceAll("\\", "/"), full];
      })
  );
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, APP_URL).pathname;
    let file = files.get(url);
    if (!file && url.startsWith("/assets/")) return res.writeHead(404).end();
    file ??= files.get("/index.html");
    res.writeHead(200, {
      "Content-Type": TYPES[path.extname(file)] ?? "application/octet-stream",
    });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((resolve, reject) => {
    server.on("error", reject);
    server.listen(Number(new URL(APP_URL).port), "localhost", () =>
      resolve(server)
    );
  });
}
