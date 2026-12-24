/** Serves the audit build like production: HTTP/2, brotli, immutable assets, SPA fallback. */
import { execFileSync } from "node:child_process";
import { createHash, createPublicKey } from "node:crypto";
import fs from "node:fs";
import http2 from "node:http2";
import net from "node:net";
import path from "node:path";
import zlib from "node:zlib";
import { APP_URL, DIST, HOME } from "./config.mjs";
import { assertPerfBuild } from "./guard.mjs";

assertPerfBuild(DIST);

/**
 * A throwaway certificate for localhost, made once with openssl. HTTP/2 needs
 * TLS: over HTTP/1.1 a page's many small files queue six at a time, which
 * production (HTTP/2) does not do.
 */
const KEY = path.join(HOME, "tls.key");
const CERT = path.join(HOME, "tls.crt");
if (!fs.existsSync(KEY) || !fs.existsSync(CERT))
  execFileSync(
    "openssl",
    [
      ...["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "3650"],
      ...["-subj", "/CN=localhost", "-addext", "subjectAltName=DNS:localhost"],
      ...["-keyout", KEY, "-out", CERT],
    ],
    { stdio: "ignore", env: { ...process.env, MSYS_NO_PATHCONV: "1" } }
  );
const tls = { key: fs.readFileSync(KEY), cert: fs.readFileSync(CERT) };

/**
 * Chrome options that trust exactly that certificate. Ignoring certificate
 * errors altogether would also turn off the HTTP cache of the repeat visit.
 */
export const LAUNCH = {
  channel: "chrome",
  args: [
    `--ignore-certificate-errors-spki-list=${createHash("sha256")
      .update(createPublicKey(tls.cert).export({ type: "spki", format: "der" }))
      .digest("base64")}`,
  ],
};

const TYPES = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".svg": "image/svg+xml",
  ".json": "application/json",
  ".woff2": "font/woff2",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".webp": "image/webp",
  ".jpg": "image/jpeg",
  ".webmanifest": "application/manifest+json",
};
const files = new Map();
for (const entry of fs.readdirSync(DIST, {
  recursive: true,
  withFileTypes: true,
})) {
  if (!entry.isFile()) continue;
  const full = path.join(entry.parentPath, entry.name);
  const body = fs.readFileSync(full);
  const ext = path.extname(full);
  const text = [
    ".html",
    ".js",
    ".css",
    ".svg",
    ".json",
    ".webmanifest",
  ].includes(ext);
  files.set("/" + path.relative(DIST, full).replaceAll("\\", "/"), {
    type: TYPES[ext] ?? "application/octet-stream",
    body: text
      ? zlib.brotliCompressSync(body, {
          params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5 },
        })
      : body,
    text,
  });
}
/** Starts the server and resolves with it. */
export const serve = () =>
  new Promise((resolve) => {
    const server = http2.createSecureServer({ ...tls, allowHTTP1: true });
    server.on("request", (req, res) => {
      const url = new URL(req.url, APP_URL).pathname;
      let file = files.get(url);
      if (!file && (url.startsWith("/assets/") || url.startsWith("/_vercel/")))
        return res.writeHead(404).end();
      file ??= files.get("/index.html");
      res.writeHead(200, {
        "Content-Type": file.type,
        "Content-Length": file.body.length,
        ...(file.text && { "Content-Encoding": "br" }),
        "Cache-Control": url.startsWith("/assets/")
          ? "public, max-age=31536000, immutable"
          : "public, max-age=0, must-revalidate",
      });
      res.end(file.body);
    });
    server.listen(4173, "localhost", () => resolve(server));
  });

/** One-way delay on live-data messages: Chrome's throttling skips open WebSockets (150 ms round trip). */
const ONE_WAY_MS = 75;
/** The build talks to this port; it forwards to the test backend on 3240 with a delay. */
export const PROXY_PORT = 3242;
/** Starts the delaying proxy and resolves with it. */
export const slowBackend = () =>
  new Promise((resolve) => {
    const proxy = net.createServer((client) => {
      const upstream = net.connect(3240, "127.0.0.1");
      const link = (from, to) => {
        from.on("data", (chunk) =>
          setTimeout(() => to.writable && to.write(chunk), ONE_WAY_MS)
        );
        from.on("close", () => setTimeout(() => to.destroy(), ONE_WAY_MS));
        from.on("error", () => to.destroy());
      };
      link(client, upstream);
      link(upstream, client);
    });
    proxy.listen(PROXY_PORT, "127.0.0.1", () => resolve(proxy));
  });
