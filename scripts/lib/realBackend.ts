/**
 * Runs the hottest public queries against a real, non-production Convex
 * backend. Query and index changes are otherwise only checked against mocks.
 */

/** Local throwaway backends: Convex local dev, mobile audit, browser tests. */
const LOCAL_PORTS = new Set(["3210", "3240", "3250"]);
/** Production: the self-hosted host and ports, and the old Cloud deployment. */
const PRODUCTION = /duckdns\.org|:323[01]\b|tangible-marmot-95/i;
/** How long one query may take. */
const QUERY_TIMEOUT_MS = 60_000;

/**
 * Picks the backend to check, allowing only known non-production ones: the
 * Convex Cloud dev deployment named by `CONVEX_DEPLOYMENT`, or a local
 * throwaway backend given in `REAL_BACKEND_URL`.
 *
 * @param env - Environment variables
 * @returns The backend's address, without a trailing slash
 * @throws When the target is production or cannot be proven not to be
 */
export function resolveTarget(env: Record<string, string | undefined>): string {
  const local = env.REAL_BACKEND_URL;
  const url = local || env.VITE_CONVEX_URL;
  if (!url) throw new Error("Set VITE_CONVEX_URL (bunx convex dev writes it)");
  const refuse = (why: string): never => {
    throw new Error(`Refusing to run: ${why}`);
  };
  if (PRODUCTION.test(url) || PRODUCTION.test(env.CONVEX_DEPLOYMENT ?? "")) {
    return refuse("that is production");
  }
  const { protocol, hostname, port, origin } = new URL(url);
  if (local) {
    if (
      protocol !== "http:" ||
      !["127.0.0.1", "localhost"].includes(hostname) ||
      !LOCAL_PORTS.has(port)
    ) {
      return refuse(
        `REAL_BACKEND_URL must be a local throwaway backend (ports ${[...LOCAL_PORTS].join(", ")})`
      );
    }
    return origin;
  }
  // "dev:name # team: ..." as written by `bunx convex dev`.
  const name = /^dev:([a-z0-9-]+)/.exec(env.CONVEX_DEPLOYMENT ?? "")?.[1];
  if (!name) return refuse("CONVEX_DEPLOYMENT is not a dev: deployment");
  if (
    protocol !== "https:" ||
    !hostname.endsWith(".convex.cloud") ||
    hostname.split(".")[0] !== name
  ) {
    return refuse("VITE_CONVEX_URL is not the CONVEX_DEPLOYMENT dev backend");
  }
  return origin;
}

/** Ids found by earlier queries, for the ones that need them. */
interface Found {
  auctionId?: string;
  lotId?: string;
}

/** One query to run. */
interface Check {
  /** `file:function`, as the app calls it. */
  path: string;
  /** Its arguments, or null when there is no data to ask about. */
  args: (found: Found) => Record<string, unknown> | null;
  /** Remembers ids for later checks. */
  keep?: (value: unknown, found: Found) => void;
}

/**
 * The first `_id` in a paginated result.
 *
 * @param value - A query's return value
 * @returns The id, if there is one
 */
function firstId(value: unknown): string | undefined {
  return (value as { page?: { _id: string }[] }).page?.[0]?._id;
}

const PAGE = { numItems: 24, cursor: null };

/** The public queries behind the sale list, browse, sale page and lot page. */
export const CHECKS: readonly Check[] = [
  {
    path: "auctions:getPublishedAuctions",
    args: () => ({ paginationOpts: PAGE }),
    keep: (value, found) => {
      found.auctionId = firstId(value);
    },
  },
  {
    path: "auctions:getActiveLots",
    args: () => ({ paginationOpts: PAGE, statusFilter: "all", view: "card" }),
    keep: (value, found) => {
      found.lotId = firstId(value);
    },
  },
  {
    path: "auctions:getEventLots",
    args: ({ auctionId }) => (auctionId ? { auctionId } : null),
  },
  {
    path: "auctions/queries/browse:getLotById",
    args: ({ lotId }) => (lotId ? { lotId } : null),
  },
  {
    path: "auctions:getLotBidHistory",
    args: ({ lotId }) => (lotId ? { lotId, preview: true } : null),
  },
];

/** What one query did. */
export interface CheckResult {
  path: string;
  status: "ok" | "skipped" | "failed";
  ms?: number;
  bytes?: number;
  error?: string;
}

/**
 * Runs every check in order. A failure does not stop the ones after it.
 *
 * @param url - A backend from {@link resolveTarget}
 * @param send - `fetch`, replaceable in tests
 * @returns One result per check
 */
export async function runChecks(
  url: string,
  send: typeof fetch = fetch
): Promise<CheckResult[]> {
  const found: Found = {};
  const results: CheckResult[] = [];
  for (const { path, args, keep } of CHECKS) {
    const callArgs = args(found);
    if (!callArgs) {
      results.push({ path, status: "skipped" });
      continue;
    }
    const started = performance.now();
    try {
      const response = await send(`${url}/api/query`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path, args: callArgs, format: "json" }),
        signal: AbortSignal.timeout(QUERY_TIMEOUT_MS),
      });
      const text = await response.text();
      const ms = Math.round(performance.now() - started);
      let body: { status?: string; value?: unknown; errorMessage?: string };
      try {
        body = JSON.parse(text) as typeof body;
      } catch {
        throw new Error(`HTTP ${response.status.toString()}`);
      }
      if (body.status !== "success") {
        throw new Error(
          body.errorMessage ?? `HTTP ${response.status.toString()}`
        );
      }
      keep?.(body.value, found);
      const bytes = new TextEncoder().encode(JSON.stringify(body.value)).length;
      results.push({ path, status: "ok", ms, bytes });
    } catch (error) {
      results.push({
        path,
        status: "failed",
        error: error instanceof Error ? error.message.trim() : String(error),
      });
    }
  }
  return results;
}
