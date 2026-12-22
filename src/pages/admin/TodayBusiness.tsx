import { formatNumber, formatRand, formatRandCents } from "@/lib/currency";
import { formatSastDay, formatSastInput } from "@/lib/dates";

import type { TodayBusiness as BusinessData } from "./useTodayDashboard";

type Period = BusinessData["period"]["current"];
type FeeFigures = Extract<BusinessData["fees"], { available: true }>["current"];

const unavailable = "Not available yet";

function periodLabel({ from, to }: Period) {
  const [start] = formatSastDay(from).split(" ");
  const [end, month] = formatSastDay(to).split(" ");
  return start === end ? `${end} ${month}` : `${start}–${end} ${month}`;
}

function missingFeeRecords(fees: FeeFigures) {
  const gaps = [
    { count: fees.lotsMissingFees, label: "fee records" },
    { count: fees.lotsMissingBuyerVat, label: "buyer VAT" },
    { count: fees.lotsMissingSellerVat, label: "seller VAT" },
  ];
  return gaps
    .filter(({ count }) => count > 0)
    .map(
      ({ count, label }) =>
        `${label} missing for ${formatNumber(count)} ${count === 1 ? "lot" : "lots"}`
    )
    .join(", ");
}

/**
 * Compares sold lots, fees, tax and registrations through the same SAST cutoff.
 * @param props - Component props.
 * @param props.data - The bounded business comparison.
 * @returns A table of both periods, followed by any gaps in fee records.
 */
export function TodayBusiness({ data }: { data: BusinessData }) {
  const periodNames = ["This month", "Last month"] as const;
  const periods = [data.period.current, data.period.previous];
  const sales = [data.sales.current, data.sales.previous];
  const fees = data.fees.available
    ? [data.fees.current, data.fees.previous]
    : null;
  const notes = fees?.map(missingFeeRecords);
  const registrations = [
    data.registrations.current,
    data.registrations.previous,
  ];
  const metrics = [
    {
      label: "Sold value",
      values: sales.map(
        (period) => `${formatRand(period.soldValue)}${period.capped ? "+" : ""}`
      ),
    },
    {
      label: "AgriBid fees earned",
      detail: "Premium + commission",
      values: fees?.map((period) => formatRandCents(period.total)),
    },
    {
      label: "VAT on fees",
      values: fees?.map((period) =>
        formatRandCents(period.vatOnBuyerFees + period.vatOnSellerFees)
      ),
    },
    {
      label: "Lots sold",
      values: sales.map(
        (period) =>
          `${formatNumber(period.lotsSold)}${period.capped ? "+" : ""}`
      ),
    },
    {
      label: "Lots still unsold",
      values: sales.map(
        (period) =>
          `${formatNumber(period.lotsStillUnsold)}${period.capped ? "+" : ""}`
      ),
    },
    {
      label: "New registrations",
      values: registrations.map((period) =>
        period
          ? `${formatNumber(period.count)}${period.capped ? "+" : ""}`
          : unavailable
      ),
    },
  ];

  return (
    <>
      <table className="w-full table-fixed border-collapse text-meta">
        <caption className="sr-only">
          Month to date compared with the same cutoff last month
        </caption>
        <colgroup>
          <col className="w-2/5" />
          <col className="w-[30%]" />
          <col className="w-[30%]" />
        </colgroup>
        <thead>
          <tr className="border-b">
            <td />
            {periods.map((period, index) => (
              <th
                key={period.from}
                scope="col"
                className="py-2 pl-2 text-right align-top font-semibold"
              >
                {periodNames.at(index)}
                <span className="block font-normal text-muted-foreground">
                  {periodLabel(period)}
                  <br />
                  Through {formatSastInput(period.to).slice(11)} SAST
                </span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {metrics.map(({ label, detail, values }) => (
            <tr key={label} className="border-b">
              <th className="py-2 text-left font-semibold" scope="row">
                {label}
                {detail && (
                  <span className="block font-normal text-muted-foreground">
                    {detail}
                  </span>
                )}
              </th>
              {periodNames.map((name, index) => (
                <td
                  key={name}
                  className="py-2 pl-2 text-right tabular-nums wrap-anywhere first-of-type:font-semibold"
                >
                  {values?.at(index) ?? unavailable}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {[...sales, ...registrations].some((period) => period?.capped) && (
        <p className="mt-2 text-meta text-muted-foreground">
          Figures marked + are lower bounds.
        </p>
      )}
      {periodNames.map((name, index) => {
        const note = notes?.at(index);
        return note ? (
          <p key={name} className="mt-2 text-meta text-warn-fg">
            {name} · {note}.
          </p>
        ) : null;
      })}
    </>
  );
}
