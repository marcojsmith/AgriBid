/** The arithmetic of the load test, apart so that it can be tested. */

/** The target of #530: p95 bid submission latency under this. */
export const TARGET_MS = 200;

/**
 * Nearest-rank percentile.
 *
 * @param {number[]} values - Samples, in any order
 * @param {number} p - 0 to 100
 * @returns {number | null} Null with no samples
 */
export function percentile(values, p) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.ceil((p / 100) * sorted.length);
  return sorted[Math.max(0, rank - 1)];
}

/**
 * Sums up the bids one level submitted.
 *
 * @param {{ms: number, outcome: "accepted" | "outbid" | "refused" | "error"}[]} bids
 * @returns {object} Counts, percentiles and whether the target was met. It is
 * met only if both all submissions and the accepted ones have a p95 under
 * `TARGET_MS`, and nothing but "outbid" was refused.
 */
export function summarise(bids) {
  const count = (outcome) => bids.filter((b) => b.outcome === outcome).length;
  const ms = bids.map((b) => b.ms);
  const acceptedMs = bids
    .filter((b) => b.outcome === "accepted")
    .map((b) => b.ms);
  const summary = {
    submitted: bids.length,
    accepted: acceptedMs.length,
    outbid: count("outbid"),
    refused: count("refused"),
    errors: count("error"),
    p50: percentile(ms, 50),
    p95: percentile(ms, 95),
    p99: percentile(ms, 99),
    max: percentile(ms, 100),
    acceptedP95: percentile(acceptedMs, 95),
    // With under 20 samples the nearest-rank p95 is the slowest one.
    acceptedP95IsMax: acceptedMs.length > 0 && acceptedMs.length < 20,
  };
  const met =
    summary.acceptedP95 !== null &&
    summary.p95 < TARGET_MS &&
    summary.acceptedP95 < TARGET_MS &&
    summary.refused === 0 &&
    summary.errors === 0;
  return { ...summary, met };
}

/**
 * The most bidders the target held for: every smaller level met it too.
 *
 * @param {{bidders: number, met: boolean}[]} levels - In ascending order
 * @returns {number | null} Null when the first level already missed
 */
export function reachedAt(levels) {
  let reached = null;
  for (const level of levels) {
    if (!level.met) break;
    reached = level.bidders;
  }
  return reached;
}
