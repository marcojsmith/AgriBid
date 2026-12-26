import { api } from "convex/_generated/api";
import { useConvex } from "convex/react";
import type { FunctionReturnType } from "convex/server";

import type { DayRange, ReconciliationIssue } from "@/lib/accounting";

import { useCancellableRun } from "./useCancellableRun";

type CheckPage = FunctionReturnType<
  typeof api.admin.reconciliation.checkReconciliation
>;

/** A finished check over every lot sold in the range. */
export interface CheckResult extends DayRange {
  lotsChecked: number;
  demoLotsWithoutPayment: number;
  issues: ReconciliationIssue[];
  undatedSoldLots: CheckPage["undatedSoldLots"];
}

/** Where the check has got to. Only `done` carries findings. */
export type CheckState =
  | { status: "running"; lots: number }
  | { status: "done"; result: CheckResult }
  | { status: "cancelled" }
  | { status: "failed"; lots: number };

/**
 * Runs the reconciliation check on request, page by page, and reports only when
 * the last page is in.
 *
 * @returns The state, and `start`, `cancel` and `reset`
 */
export function useReconciliationCheck() {
  const convex = useConvex();
  const { state, begin, stop } = useCancellableRun<CheckState>();

  const start = async ({ from, to }: DayRange) => {
    const run = begin({ status: "running", lots: 0 });
    let lots = 0;
    let demo = 0;
    const issues: ReconciliationIssue[] = [];
    try {
      let cursor: string | null = null;
      for (;;) {
        const page: CheckPage = await convex.query(
          api.admin.reconciliation.checkReconciliation,
          { from, to, cursor }
        );
        if (!run.isCurrent()) return;
        lots += page.lotsChecked;
        demo += page.demoLotsWithoutPayment;
        issues.push(...page.issues);
        if (page.isDone) {
          run.publish({
            status: "done",
            result: {
              from,
              to,
              lotsChecked: lots,
              demoLotsWithoutPayment: demo,
              issues,
              undatedSoldLots: page.undatedSoldLots,
            },
          });
          return;
        }
        cursor = page.continueCursor;
        run.publish({ status: "running", lots });
      }
    } catch (error) {
      console.error("Reconciliation check failed", error);
      run.publish({ status: "failed", lots });
    }
  };

  return {
    state,
    start,
    cancel: () => {
      stop({ status: "cancelled" });
    },
    reset: () => {
      stop(null);
    },
  };
}
