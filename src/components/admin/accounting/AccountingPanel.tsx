import { useState } from "react";

import { SegmentedControl } from "@/components/ds/SegmentedControl";
import { TextField } from "@/components/ds/TextField";
import {
  presetRange,
  rangeErrors,
  type DayRange,
  type PeriodPreset,
} from "@/lib/accounting";

import { ExportList } from "./ExportList";
import { ReconciliationSection } from "./ReconciliationSection";
import { useCsvExport } from "./useCsvExport";
import { useReconciliationCheck } from "./useReconciliationCheck";

const PRESETS = [
  { value: "last-month", label: "Last month" },
  { value: "this-month", label: "This month" },
  { value: "custom", label: "Custom" },
] as const;

/**
 * Admin → Finance → Accounting: a date range, the four CSV exports and the
 * reconciliation check (ADR 0046). Both loop over pages in this screen, so
 * leaving it ends them.
 *
 * @returns The panel
 */
export function AccountingPanel() {
  const [period, setPeriod] = useState<DayRange & { preset: PeriodPreset }>(
    () => ({
      preset: "last-month",
      ...presetRange("last-month", Date.now()),
    })
  );
  const csv = useCsvExport();
  const check = useReconciliationCheck();

  const errors = rangeErrors(period.from, period.to);
  const invalid = Boolean(errors.from ?? errors.to);
  // The dates are locked while something is being read for them.
  const busy = csv.running !== undefined || check.state?.status === "running";

  // A result belongs to its dates: new dates clear it.
  const change = (next: DayRange & { preset: PeriodPreset }) => {
    if (next.from !== period.from || next.to !== period.to) {
      csv.reset();
      check.reset();
    }
    setPeriod(next);
  };

  return (
    <div>
      <fieldset
        disabled={busy}
        className="min-w-0 border-b border-border pb-1.5 disabled:opacity-60"
      >
        <legend className="mb-2.5 text-base font-bold">Dates</legend>
        <div className="flex flex-col gap-2.5 xl:flex-row xl:flex-wrap xl:items-start xl:gap-x-6">
          <SegmentedControl
            ariaLabel="Period"
            value={period.preset}
            onChange={(preset) => {
              change(
                preset === "custom"
                  ? { ...period, preset }
                  : { preset, ...presetRange(preset, Date.now()) }
              );
            }}
            options={PRESETS}
            className="flex lg:self-start xl:mt-6 [&>button]:flex-1 [&>button]:whitespace-nowrap lg:[&>button]:px-5"
          />
          <div className="grid grid-cols-2 gap-2 lg:w-96">
            <TextField
              id="accounting-from"
              type="date"
              label="From"
              value={period.from}
              onChange={(from) => {
                change({ ...period, from, preset: "custom" });
              }}
              error={errors.from}
              className="min-w-0"
            />
            <TextField
              id="accounting-to"
              type="date"
              label="To"
              value={period.to}
              onChange={(to) => {
                change({ ...period, to, preset: "custom" });
              }}
              error={errors.to}
              className="min-w-0"
            />
          </div>
          <p className="mb-3.5 text-sm text-muted-foreground xl:mt-9">
            Both days included, South African time.
          </p>
        </div>
      </fieldset>
      <div className="xl:grid xl:grid-cols-2 xl:items-start xl:gap-12">
        <ExportList range={period} disabled={invalid} csv={csv} />
        <div className="xl:pt-5">
          <ReconciliationSection
            range={period}
            disabled={invalid}
            check={check}
          />
        </div>
      </div>
    </div>
  );
}
