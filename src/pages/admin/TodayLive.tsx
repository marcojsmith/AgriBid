import { Link } from "react-router-dom";

import { PhotoFrame } from "@/components/ds/PhotoFrame";
import { formatClosesIn } from "@/lib/countdown";
import { formatNumber } from "@/lib/currency";
import { formatSastDate } from "@/lib/dates";

import type { TodayBids, TodaySales } from "./useTodayDashboard";

/**
 * Shows the nearest live sales, bid activity and busiest open lots.
 * @param props - Component props.
 * @param props.sales - The live sales summary.
 * @param props.bids - The daily bid totals and busiest lots.
 * @param props.now - The current wall time in milliseconds.
 * @returns The live dashboard rows.
 */
export function TodayLive({
  sales,
  bids,
  now,
}: {
  sales: TodaySales;
  bids: TodayBids;
  now: number;
}) {
  const capped = bids.bidsToday.capped;
  return (
    <div className="divide-y border-b">
      <p className="py-3 tabular-nums">
        <strong>
          {formatNumber(bids.bidsToday.count)}
          {capped ? "+" : ""}
        </strong>{" "}
        bids today
      </p>
      {sales.salesCapped && (
        <p className="py-2 text-meta text-warn-fg">
          The list of sales closing next may be incomplete.
        </p>
      )}
      {sales.closingSoon.length === 0 && !sales.salesCapped && (
        <p className="py-3 text-muted-foreground">No open sales.</p>
      )}
      {sales.closingSoon.length > 0 && (
        <ul className="divide-y" aria-label="Sales closing next">
          {sales.closingSoon.map((sale) => (
            <li key={sale.auctionId}>
              <Link
                to={`/admin/auctions/${sale.auctionId}`}
                className="grid min-h-[53px] grid-cols-[minmax(0,1fr)_minmax(0,1fr)] items-center gap-3 rounded px-1 py-2 hover:bg-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
              >
                <span className="min-w-0">
                  <span className="block font-semibold wrap-break-word">
                    {sale.title}
                  </span>
                  <span className="text-meta text-muted-foreground">
                    {formatNumber(sale.openLots)}
                    {sale.openLotsCapped ? "+" : ""} open{" "}
                    {sale.openLots === 1 && !sale.openLotsCapped
                      ? "lot"
                      : "lots"}
                  </span>
                </span>
                {sale.closeUncertain || sale.closesAt === null ? (
                  <span className="text-right text-meta text-warn-fg">
                    Closing time may be earlier
                  </span>
                ) : (
                  <time
                    dateTime={new Date(sale.closesAt).toISOString()}
                    className="text-right text-meta"
                  >
                    {formatClosesIn(sale.closesAt - now)} ·{" "}
                    {formatSastDate(sale.closesAt)}
                  </time>
                )}
              </Link>
            </li>
          ))}
        </ul>
      )}
      {bids.topLots.length > 0 && (
        <div>
          <h3 className="px-1 pt-3 pb-1 font-sans text-meta font-medium text-muted-foreground">
            {capped
              ? "Top lots from the latest bids"
              : "Top lots by bids today"}
          </h3>
          <ul className="divide-y">
            {bids.topLots.map((lot) => (
              <li key={lot.lotId}>
                <Link
                  to={`/auction/${lot.lotId}`}
                  className="flex min-h-[53px] items-center gap-2 rounded px-1 py-2 hover:bg-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
                >
                  {lot.thumbnail && (
                    <span aria-hidden="true">
                      <PhotoFrame
                        src={lot.thumbnail}
                        alt=""
                        className="w-12 rounded [&>span]:hidden [&>svg]:size-5"
                      />
                    </span>
                  )}
                  <span className="flex-1 font-semibold wrap-break-word">
                    {lot.title}
                  </span>
                  <span className="shrink-0 text-meta font-semibold tabular-nums">
                    {formatNumber(lot.bidsToday)}
                    {capped ? "+" : ""}{" "}
                    {lot.bidsToday === 1 && !capped ? "bid" : "bids"}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
