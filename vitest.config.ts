// app/vitest.config.ts
import path from "path";

import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

/** Backend tests need no DOM; every other test runs in jsdom. */
const BACKEND_DIRS = "{convex,api}/**";

/**
 * DOM tests that cannot run in the `vmThreads` pool, because jsdom's
 * `window`, `document` and `location` cannot be redefined there. A file that
 * fails with `TypeError: Cannot redefine property: ...` belongs here.
 */
const DOM_FORKS_TESTS = [
  // `vi.stubGlobal("location", …)`
  "src/components/ErrorBoundary.test.tsx",
  "src/components/RouteErrorBoundary.test.tsx",
  "src/lib/chunkReload.test.ts",
  // `Object.defineProperty(window, "location", …)`
  "src/components/admin/AdminConnectionError.test.tsx",
  // `vi.stubGlobal("document", …)`
  "src/lib/image-resize.test.ts",
  // Redefines `window` on `globalThis`.
  "src/lib/seo.test.ts",
];

const DOM_SETUP_FILES = ["./src/test/setup.shared.ts", "./src/test/setup.ts"];

export default defineConfig({
  plugins: [react()],
  test: {
    globals: true,
    // Modules are compiled when a test first loads them, and some tests insert
    // over a thousand rows or run axe over whole pages: on a loaded machine
    // that passes the 5 s default.
    testTimeout: 30_000,
    exclude: ["**/node_modules/**", ".claude/worktrees/**"],
    env: {
      ALLOW_DOCUMENT_DEV_FALLBACK: "true",
      ALLOW_PII_DEV_FALLBACK: "true",
      CONVEX_SITE_URL: "http://localhost:3000",
      PII_ENCRYPTION_KEY: "12345678901234567890123456789012",
    },
    // `extends: true` merges arrays with the root ones, so set `setupFiles`
    // only here.
    projects: [
      {
        extends: true,
        test: {
          name: "node",
          environment: "node",
          include: [`${BACKEND_DIRS}/*.{test,spec}.?(c|m)[jt]s?(x)`],
          setupFiles: ["./src/test/setup.shared.ts"],
        },
      },
      {
        extends: true,
        test: {
          name: "jsdom",
          environment: "jsdom",
          // Much faster than the default for DOM tests (ADR 0057). Not for the
          // node project, where it was no faster and failed intermittently.
          pool: "vmThreads",
          exclude: [BACKEND_DIRS, ...DOM_FORKS_TESTS],
          setupFiles: DOM_SETUP_FILES,
        },
      },
      {
        extends: true,
        test: {
          name: "jsdom-forks",
          environment: "jsdom",
          pool: "forks",
          include: DOM_FORKS_TESTS,
          setupFiles: DOM_SETUP_FILES,
        },
      },
    ],
    typecheck: {
      tsconfig: "./tsconfig.vitest.json",
    },
    coverage: {
      provider: "v8",
      // `coverage.include` is what makes Vitest measure files that no test
      // imports; the old `all: true` flag was removed in Vitest 4/5.
      include: ["src/**/*.{ts,tsx}", "convex/**/*.ts"],
      reporter: ["text", "json", "html"],
      exclude: [
        "src/test/**",
        "src/components/ui/**",
        "src/main.tsx",
        "node_modules/**",
        "**/*.test.ts",
        "**/*.spec.ts",
        "**/*.d.ts",
      ],
      thresholds: {
        // Global gate. Deliberately set above the 90% floor so small
        // regressions cannot flip the build; re-measure with
        // `bun run test:coverage` before lowering anything here.
        statements: 95,
        branches: 92,
        functions: 95,
        lines: 95,
        // Per-file floors. These used to be set far below what the tests
        // actually achieve and were only lowered to make the gate pass.
        "src/components/admin/FeeManager.tsx": {
          statements: 90,
          branches: 90,
          functions: 95,
          lines: 90,
        },
        "convex/admin/fees.ts": {
          statements: 93,
          branches: 94,
          functions: 68,
          lines: 93,
        },
        "convex/auctions/proxy_bidding.ts": {
          statements: 89,
          branches: 94,
          functions: 69,
          lines: 89,
        },
        "convex/auctions/mutations/adminCrud.ts": {
          statements: 95,
          branches: 85,
          functions: 95,
          lines: 95,
        },
        "convex/auctions/mutations/create.ts": {
          statements: 95,
          branches: 92,
          functions: 95,
          lines: 95,
        },
        "convex/auctions/queries/browse.ts": {
          statements: 93,
          branches: 92,
          functions: 83,
          lines: 93,
        },
        "convex/profileFlags.ts": {
          statements: 95,
          branches: 88,
          functions: 95,
          lines: 95,
        },
        "convex/reviews.ts": {
          statements: 95,
          branches: 95,
          functions: 95,
          lines: 95,
        },
        "src/hooks/useErrorHandler.ts": {
          statements: 95,
          branches: 95,
          functions: 95,
          lines: 95,
        },
        "src/pages/admin/AdminErrorReportingSettings.tsx": {
          statements: 92,
          branches: 92,
          functions: 85,
          lines: 92,
        },
        "src/pages/admin/AdminErrorReports.tsx": {
          statements: 97,
          branches: 90,
          functions: 97,
          lines: 97,
        },

        // Backend: Publish handlers (anonymous handlers in Convex mutations)
        "convex/auctions/mutations/publish.ts": {
          statements: 98,
          branches: 93,
          functions: 100,
          lines: 100,
        },
      },
    },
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
});
