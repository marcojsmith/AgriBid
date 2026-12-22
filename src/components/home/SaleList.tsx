import { Link } from "react-router-dom";
import { ChevronRight } from "lucide-react";

import { formatClosing } from "@/lib/countdown";
import { formatSastDate } from "@/lib/dates";
import { formatLotCount } from "@/lib/homeSales";
import { cn } from "@/lib/utils";

/** One live or upcoming sale in the list. */
export interface SaleListItem {
  _id: string;
  title: string;
  startTime: number;
  effectiveEndTime: number;
  lotCount: number;
  /** True when `lotCount` is a lower bound (the sale held more lots than were read). */
  lotCountCapped?: boolean;
  bucket: "live" | "upcoming";
}

interface SaleListProps {
  sales: readonly SaleListItem[];
  now: number;
  className?: string;
}

/**
 * Plain sale rows with dividers: the name, then "Closes 28 Mar · 22 lots" (a
 * countdown within 7 days; "Opens …" before it opens) and a chevron. Each row
 * opens the sale. One column on phones, up to three from `lg`.
 *
 * @param props - Component props
 * @param props.sales - The sales in display order
 * @param props.now - Current time (ms)
 * @param props.className - Extra classes merged onto the list
 * @returns The list
 */
export function SaleList({ sales, now, className }: SaleListProps) {
  return (
    <ul
      data-slot="sale-list"
      aria-label="Sales"
      className={cn(
        "border-t border-border lg:grid lg:grid-cols-3 lg:gap-x-8",
        className
      )}
    >
      {sales.map((sale) => (
        <li key={sale._id} className="border-b border-border">
          <Link
            to={`/auctions/${sale._id}`}
            className="flex min-h-14 items-center gap-3 rounded-sm py-2.5"
          >
            <span className="min-w-0 flex-1">
              <span className="block font-semibold">{sale.title}</span>
              <span className="num block text-sm text-muted-foreground">
                {sale.bucket === "live"
                  ? formatClosing(sale.effectiveEndTime, now)
                  : `Opens ${formatSastDate(sale.startTime)}`}
                {" · "}
                {formatLotCount(sale.lotCount, sale.lotCountCapped)}
              </span>
            </span>
            <ChevronRight
              aria-hidden="true"
              className="size-5 shrink-0 text-muted-foreground"
            />
          </Link>
        </li>
      ))}
    </ul>
  );
}
