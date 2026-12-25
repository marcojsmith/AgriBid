import { Link } from "react-router-dom";

import { Banner } from "@/components/ds/Banner";
import { Button } from "@/components/ui/button";
import {
  countProblemLots,
  formatDayRange,
  groupByLot,
  ISSUE_LABELS,
  issueAmounts,
  type DayRange,
  type ProblemLot,
} from "@/lib/accounting";
import { formatCurrency, formatNumber } from "@/lib/currency";
import { formatBoundedCount } from "@/lib/payouts";

import { RunProgress } from "./RunProgress";
import type {
  CheckResult,
  CheckState,
  useReconciliationCheck,
} from "./useReconciliationCheck";

/**
 * One lot with problems and a link to it.
 *
 * @param props - Component props
 * @param props.lot - The lot and its problems
 * @returns The entry
 */
function ProblemLotEntry({ lot }: { lot: ProblemLot }) {
  const number = lot.lotNumber === undefined ? "" : String(lot.lotNumber);
  const name = number ? `Lot ${number} · ${lot.lotTitle}` : lot.lotTitle;
  return (
    <li className="border-b border-border py-3.5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="break-words font-sans text-body font-bold">{name}</h3>
          {lot.paymentReference ? (
            <p className="text-sm text-muted-foreground">
              Payment {lot.paymentReference}
            </p>
          ) : null}
        </div>
        <Link
          to={`/admin/lots?${new URLSearchParams({ view: "all", lotId: lot.lotId }).toString()}`}
          aria-label={`Open lot ${number ? `${number}, ` : ""}${lot.lotTitle}`}
          className="-my-2.5 inline-flex min-h-11 shrink-0 items-center text-sm font-semibold text-primary underline"
        >
          Open lot
        </Link>
      </div>
      {lot.issues.map((issue) => (
        <div key={issue.type} className="mt-2.5">
          <p className="text-sm font-semibold">{ISSUE_LABELS[issue.type]}</p>
          <dl className="grid grid-cols-[auto_auto] justify-start gap-x-4 text-sm">
            {issueAmounts(issue).map(([label, amount]) => (
              <div key={label} className="contents">
                <dt className="text-muted-foreground">{label}</dt>
                <dd className="num text-right whitespace-nowrap">
                  {formatCurrency(amount)}
                </dd>
              </div>
            ))}
          </dl>
        </div>
      ))}
    </li>
  );
}

/**
 * A finished check: the headline, each lot with problems, and what was left out.
 *
 * @param props - Component props
 * @param props.result - The complete result
 * @returns The result
 */
function Result({ result }: { result: CheckResult }) {
  const { lotsChecked, issues, demoLotsWithoutPayment, undatedSoldLots } =
    result;
  const days = formatDayRange(result.from, result.to);
  const sold = `${formatNumber(lotsChecked)} ${lotsChecked === 1 ? "lot" : "lots"} sold ${days}`;
  const lots = groupByLot(issues);
  const counts = [
    {
      count: demoLotsWithoutPayment,
      text: formatNumber(demoLotsWithoutPayment),
      title: "Demo sales with no payment",
      detail: "Expected: demo bidders never pay. Not counted as problems.",
    },
    {
      count: undatedSoldLots.count,
      text: formatBoundedCount(undatedSoldLots),
      title: "Sold lots with no sale date",
      detail:
        "Not checked: no date range can include them. Counted across all time.",
    },
  ].filter((row) => row.count > 0);

  return (
    <>
      {lotsChecked === 0 ? (
        <Banner kind="info" className="mt-3.5">
          No lots sold {days}
        </Banner>
      ) : (
        <Banner kind={lots.length ? "warn" : "ok"} className="mt-3.5">
          <span className="block">
            {lots.length
              ? countProblemLots(issues.length, lots.length)
              : "No problems found"}
          </span>
          <span className="block text-sm font-normal">{sold}</span>
        </Banner>
      )}
      <ul>
        {lots.map((lot) => (
          <ProblemLotEntry key={lot.lotId} lot={lot} />
        ))}
      </ul>
      <dl>
        {counts.map((row) => (
          <div
            key={row.title}
            className="grid grid-cols-[3.5rem_1fr] gap-2 border-b border-border py-2.5"
          >
            <dd className="num order-first text-right text-lg font-bold">
              {row.text}
            </dd>
            <dt className="text-sm">
              {row.title}
              <span className="block text-muted-foreground">{row.detail}</span>
            </dt>
          </div>
        ))}
      </dl>
    </>
  );
}

/**
 * What the check shows below its heading.
 *
 * @param props - Component props
 * @param props.state - Where the check has got to
 * @returns The content
 */
function CheckOutcome({ state }: { state: CheckState }) {
  switch (state.status) {
    case "running":
      return (
        <div className="mt-3.5">
          <RunProgress
            text={`${formatNumber(state.lots)} lots checked so far`}
          />
        </div>
      );
    case "done":
      return <Result result={state.result} />;
    case "cancelled":
      return (
        <p role="status" className="mt-3.5 text-sm font-semibold">
          Check cancelled. Nothing is reported.
        </p>
      );
    case "failed":
      return (
        <p
          role="alert"
          className="mt-3.5 text-sm font-semibold text-destructive"
        >
          {state.lots === 0
            ? "The check failed. Nothing is reported."
            : `Stopped after ${formatNumber(state.lots)} lots. The check is not complete, so nothing is reported.`}
        </p>
      );
  }
}

/**
 * The reconciliation check: runs only when asked, and changes nothing.
 *
 * @param props - Component props
 * @param props.range - The chosen days
 * @param props.disabled - True when the range can't be used
 * @param props.check - The check state and actions
 * @returns The section
 */
export function ReconciliationSection({
  range,
  disabled,
  check,
}: {
  range: DayRange;
  disabled: boolean;
  check: ReturnType<typeof useReconciliationCheck>;
}) {
  const { state } = check;
  const running = state?.status === "running";
  const ran = state !== null && !running;
  return (
    <section
      aria-labelledby="accounting-check"
      className="mt-6 border-t-8 border-muted pt-5 xl:mt-0 xl:border-t-0"
    >
      <div className="flex items-center justify-between gap-3">
        <h2 id="accounting-check" className="font-sans text-base font-bold">
          Reconciliation check
        </h2>
        <Button
          variant={state === null ? "default" : "outline"}
          disabled={!running && disabled}
          aria-label={
            running ? "Cancel check" : ran ? "Run check again" : "Run check"
          }
          onClick={() => {
            if (running) check.cancel();
            else void check.start(range);
          }}
        >
          {running ? "Cancel" : ran ? "Run again" : "Run check"}
        </Button>
      </div>
      <p className="mt-2 text-sm text-muted-foreground">
        Compares fees, payments, deposit credits and payouts for lots{" "}
        <strong>sold</strong> in these dates. Changes nothing.
      </p>
      {state ? <CheckOutcome state={state} /> : null}
    </section>
  );
}
