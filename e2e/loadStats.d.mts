/** Types of `loadStats.mjs`, for its test in `convex/`. */
export const TARGET_MS: number;

export function percentile(values: number[], p: number): number | null;

export function summarise(
  bids: { ms: number; outcome: "accepted" | "outbid" | "refused" | "error" }[]
): {
  submitted: number;
  accepted: number;
  outbid: number;
  refused: number;
  errors: number;
  p50: number | null;
  p95: number | null;
  p99: number | null;
  max: number | null;
  acceptedP95: number | null;
  acceptedP95IsMax: boolean;
  met: boolean;
};

export function reachedAt(
  levels: { bidders: number; met: boolean }[]
): number | null;
