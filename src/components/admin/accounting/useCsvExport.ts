import { api } from "convex/_generated/api";
import { useConvex } from "convex/react";
import type { FunctionReturnType } from "convex/server";

import { exportFileName, type DayRange } from "@/lib/accounting";

import { saveCsvFile } from "./saveCsvFile";
import { useCancellableRun } from "./useCancellableRun";

/** The four exports, in the order listed. */
export const CSV_EXPORTS = [
  {
    kind: "fees",
    label: "Fees",
    detail: "Buyer and seller fees, by date charged",
    ref: api.admin.accountingExports.exportFees,
  },
  {
    kind: "lot-payments",
    label: "Lot payments",
    detail: "What buyers owe and paid, by date sold",
    ref: api.admin.accountingExports.exportLotPayments,
  },
  {
    kind: "deposits",
    label: "Deposits",
    detail: "Registration deposits, by date the reference was issued",
    ref: api.admin.accountingExports.exportDeposits,
  },
  {
    kind: "payouts",
    label: "Payouts",
    detail: "Seller payouts, by date the buyer’s payment was confirmed",
    ref: api.admin.accountingExports.exportPayouts,
  },
] as const;

/** One of {@link CSV_EXPORTS}. */
export type CsvExport = (typeof CSV_EXPORTS)[number];

type ExportPage = FunctionReturnType<
  typeof api.admin.accountingExports.exportFees
>;

/** Where one export has got to. */
export type ExportState =
  | { status: "running"; rows: number }
  | { status: "saved"; rows: number; filename: string }
  | { status: "empty" }
  | { status: "cancelled" }
  | { status: "failed"; rows: number };

/** The last outcome of each export. Only one can be running. */
export type ExportStates = ReadonlyMap<CsvExport["kind"], ExportState>;

/**
 * The states with one export's replaced.
 *
 * @param kind - The export
 * @param next - Its new state
 * @returns A function of the previous states
 */
function withState(kind: CsvExport["kind"], next: ExportState) {
  return (previous: ExportStates | null): ExportStates =>
    new Map(previous).set(kind, next);
}

/**
 * Downloads an export: asks for every page, then saves one file. Nothing is
 * saved unless every page arrived.
 *
 * @returns The state, and `start`, `cancel` and `reset`
 */
export function useCsvExport() {
  const convex = useConvex();
  const { state, begin, stop } = useCancellableRun<ExportStates>();
  const running = CSV_EXPORTS.find(
    (file) => state?.get(file.kind)?.status === "running"
  )?.kind;

  const start = async (file: CsvExport, { from, to }: DayRange) => {
    const { kind } = file;
    const run = begin(withState(kind, { status: "running", rows: 0 }));
    const publish = (next: ExportState) => {
      run.publish(withState(kind, next));
    };
    const parts: string[] = [];
    let rows = 0;
    try {
      let cursor: string | null = null;
      for (;;) {
        const page: ExportPage = await convex.mutation(file.ref, {
          from,
          to,
          cursor,
        });
        if (!run.isCurrent()) return;
        parts.push(page.csv);
        rows += page.rowCount;
        if (page.isDone) break;
        cursor = page.continueCursor;
        publish({ status: "running", rows });
      }
      if (rows === 0) {
        publish({ status: "empty" });
        return;
      }
      const filename = exportFileName(kind, from, to);
      saveCsvFile(filename, parts);
      publish({ status: "saved", rows, filename });
    } catch (error) {
      console.error("Accounting export failed", error);
      publish({ status: "failed", rows });
    }
  };

  return {
    state,
    /** The export being read, if any. */
    running,
    start,
    cancel: () => {
      if (running) stop(withState(running, { status: "cancelled" }));
    },
    reset: () => {
      stop(null);
    },
  };
}
