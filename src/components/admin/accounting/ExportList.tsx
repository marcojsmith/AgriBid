import { AlertTriangle, CheckCircle2, Download } from "lucide-react";

import { Button } from "@/components/ui/button";
import type { DayRange } from "@/lib/accounting";
import { formatNumber } from "@/lib/currency";

import { RunProgress } from "./RunProgress";
import {
  CSV_EXPORTS,
  type CsvExport,
  type ExportState,
  type useCsvExport,
} from "./useCsvExport";

/**
 * What happened to one export, under its row.
 *
 * @param props - Component props
 * @param props.state - The export's state
 * @returns The line
 */
function Outcome({ state }: { state: ExportState }) {
  switch (state.status) {
    case "running":
      return (
        <RunProgress
          text={`${formatNumber(state.rows)} rows so far. Keep this page open.`}
        />
      );
    case "saved":
      return (
        <p
          role="status"
          className="flex w-full items-start gap-1.5 text-sm font-semibold text-success"
        >
          <CheckCircle2 aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          <span className="min-w-0 break-words">
            Saved {state.filename} · {formatNumber(state.rows)}{" "}
            {state.rows === 1 ? "row" : "rows"}
          </span>
        </p>
      );
    case "failed":
      return (
        <p
          role="alert"
          className="flex w-full items-start gap-1.5 text-sm font-semibold text-destructive"
        >
          <AlertTriangle
            aria-hidden="true"
            className="mt-0.5 size-4 shrink-0"
          />
          <span>
            {state.rows === 0
              ? "The download failed."
              : `Stopped after ${formatNumber(state.rows)} rows.`}{" "}
            No file was saved.
          </span>
        </p>
      );
    case "empty":
      return (
        <p role="status" className="w-full text-sm font-semibold">
          No rows in these dates. No file was saved.
        </p>
      );
    case "cancelled":
      return (
        <p role="status" className="w-full text-sm font-semibold">
          Cancelled. No file was saved.
        </p>
      );
  }
}

/**
 * The four CSV downloads. One runs at a time; its button cancels it.
 *
 * @param props - Component props
 * @param props.range - The chosen days
 * @param props.disabled - True when the range can't be used
 * @param props.csv - The download state and actions
 * @returns The section
 */
export function ExportList({
  range,
  disabled,
  csv,
}: {
  range: DayRange;
  disabled: boolean;
  csv: ReturnType<typeof useCsvExport>;
}) {
  const running = csv.running !== undefined;

  const rowButton = (file: CsvExport, own: ExportState | undefined) => {
    const cancels = own?.status === "running";
    const retry = own?.status === "failed";
    return (
      <Button
        variant="outline"
        disabled={!cancels && (disabled || running)}
        aria-label={
          cancels
            ? `Cancel ${file.label} download`
            : retry
              ? `Try ${file.label} again`
              : `Download ${file.label}`
        }
        onClick={() => {
          if (cancels) csv.cancel();
          else void csv.start(file, range);
        }}
      >
        {cancels ? (
          "Cancel"
        ) : retry ? (
          "Try again"
        ) : (
          <>
            <Download aria-hidden="true" />
            Download
          </>
        )}
      </Button>
    );
  };

  return (
    <section aria-labelledby="accounting-downloads" className="pt-5">
      <h2 id="accounting-downloads" className="font-sans text-base font-bold">
        Downloads (CSV)
      </h2>
      <ul>
        {CSV_EXPORTS.map((file) => {
          const own = csv.state?.get(file.kind);
          return (
            <li
              key={file.kind}
              className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-border py-3"
            >
              <div className="min-w-0 flex-1">
                <h3 className="font-sans text-body font-bold">{file.label}</h3>
                <p className="text-sm text-muted-foreground">{file.detail}</p>
              </div>
              {rowButton(file, own)}
              {own ? <Outcome state={own} /> : null}
            </li>
          );
        })}
      </ul>
      <p className="pt-3 text-sm text-muted-foreground">
        Demo sales are included; Fees and Lot payments mark them. A past month
        can still gain fee and payout rows: see “Recorded at”. Each download
        goes in the audit log.
      </p>
    </section>
  );
}
