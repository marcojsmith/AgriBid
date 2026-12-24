import type { ReserveState } from "./ReservePill";

const NOTE: Record<ReserveState, string | null> = {
  applies:
    "Reserve applies. The reserve is the seller's minimum for an automatic sale.",
  "not-met":
    "Reserve not met. If bidding ends below it, the seller decides whether to accept the top bid.",
  met: "Reserve met.",
  none: null,
};

/**
 * The reserve explanation underneath the opening or current bid.
 *
 * @param props - Component props
 * @param props.state - Public reserve state of the lot
 * @returns The explanation when the lot has a reserve
 */
export function ReserveNote({ state }: { state: ReserveState }) {
  const text = NOTE[state];
  return text && <p className="mt-1 text-sm text-muted-foreground">{text}</p>;
}
