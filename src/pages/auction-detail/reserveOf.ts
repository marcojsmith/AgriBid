import type { ReserveState } from "@/components/ds/ReservePill";

/**
 * Maps the server's reserve state to the pill state.
 *
 * @param state - `none`, `applies`, `met` or `not_met`
 * @returns The pill state
 */
export function reserveOf(
  state: "none" | "applies" | "met" | "not_met"
): ReserveState {
  return state === "not_met" ? "not-met" : state;
}
