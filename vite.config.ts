import fs from "node:fs";
import path from "path";

import { defineConfig, loadEnv, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

import pkg from "./package.json" with { type: "json" };
import { clerkPreloadScript, clerkScriptUrl } from "./src/lib/clerkPreload";
import { convexOrigin } from "./src/lib/convexOrigin";
import { VENDOR_GROUPS } from "./src/lib/vendorChunks";

export default defineConfig(({ mode }) => {
  // TLS cert issued by `tailscale cert` for this machine's MagicDNS name.
  // Enables a trusted HTTPS dev server reachable from any device on the
  // tailnet, and a secure browser context (required by Clerk's dev-browser
  // handshake). Set TAILSCALE_CERT_NAME in .env.local to your own machine's
  // name (see .env.example) — each developer's tailnet name differs.
  const env = loadEnv(mode, process.cwd(), "");
  const certDir = path.resolve(import.meta.dirname, "./certs");
  const certName = env.TAILSCALE_CERT_NAME;
  const keyPath = certName && path.join(certDir, `${certName}.key`);
  const certPath = certName && path.join(certDir, `${certName}.crt`);

  /* eslint-disable security/detect-non-literal-fs-filename -- certName comes from the local developer's own .env.local, not external input */
  const readCertFile = (filePath?: string): Buffer | undefined => {
    if (!filePath) return undefined;
    try {
      if (!fs.statSync(filePath).isFile()) return undefined;
      fs.accessSync(filePath, fs.constants.R_OK);
      return fs.readFileSync(filePath);
    } catch {
      return undefined;
    }
  };

  const key = readCertFile(keyPath);
  const cert = readCertFile(certPath);
  const https = key && cert ? { key, cert } : undefined;
  /* eslint-enable security/detect-non-literal-fs-filename */

  // Public origin written into index.html and the client bundle. Vercel sets
  // VERCEL_PROJECT_PRODUCTION_URL (no scheme) at build time.
  const productionHost = env.VERCEL_PROJECT_PRODUCTION_URL;
  const siteUrl = (
    env.VITE_SITE_URL ||
    (productionHost ? `https://${productionHost}` : "") ||
    "https://agribid-iota.vercel.app"
  ).replace(/\/+$/, "");
  const siteUrlPlugin: Plugin = {
    name: "agribid-site-url",
    transformIndexHtml: (html) => html.replaceAll("%SITE_URL%", siteUrl),
  };

  // Open the connection to the backend before the bundle asks for it.
  const backendOrigin = convexOrigin(env.VITE_CONVEX_URL);
  const preconnectPlugin: Plugin = {
    name: "agribid-convex-preconnect",
    transformIndexHtml: () =>
      backendOrigin
        ? [
            {
              tag: "link",
              attrs: { rel: "preconnect", href: backendOrigin },
              injectTo: "head-prepend",
            },
          ]
        : [],
  };

  // Fetch Clerk's script early where the page waits for it (clerkPreload.ts).
  const clerkUrl = clerkScriptUrl(env.VITE_CLERK_PUBLISHABLE_KEY);
  const clerkPreloadPlugin: Plugin = {
    name: "agribid-clerk-preload",
    transformIndexHtml: () =>
      clerkUrl
        ? [
            {
              tag: "script",
              children: clerkPreloadScript(clerkUrl),
              // Ahead of the stylesheet, which would otherwise hold it back.
              injectTo: "head-prepend",
            },
          ]
        : [],
  };

  return {
    plugins: [
      react(),
      tailwindcss(),
      siteUrlPlugin,
      preconnectPlugin,
      clerkPreloadPlugin,
    ],
    define: {
      "import.meta.env.VITE_SITE_URL": JSON.stringify(siteUrl),
      "import.meta.env.VITE_APP_VERSION": JSON.stringify(pkg.version),
    },
    server: {
      host: true,
      https,
      proxy: {},
    },
    resolve: {
      alias: {
        "@": path.resolve(import.meta.dirname, "./src"),
        "convex/_generated": path.resolve(
          import.meta.dirname,
          "./convex/_generated"
        ),
      },
    },
    build: {
      rolldownOptions: {
        output: { codeSplitting: { groups: VENDOR_GROUPS } },
      },
    },
  };
});
