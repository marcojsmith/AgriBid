import { usePaginatedQuery } from "convex/react";
import { api } from "convex/_generated/api";
import { Link, useSearchParams } from "react-router-dom";
import { ChevronRight, Plus } from "lucide-react";

import { AdminLayout } from "@/components/admin/AdminLayout";
import { SegmentedControl } from "@/components/ds/SegmentedControl";
import { LoadingIndicator } from "@/components/LoadingIndicator";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { useNow } from "@/hooks/useNow";
import { formatSastDate } from "@/lib/dates";

const statuses = [
  { value: "published", label: "Published" },
  { value: "draft", label: "Draft" },
  { value: "closed", label: "Closed" },
] as const;

/**
 * Lists sales by status with date windows, lot counts and builder links.
 * @returns The sales index.
 */
export default function AdminAuctions() {
  const now = useNow();
  const [params, setParams] = useSearchParams();
  const status =
    statuses.find((entry) => entry.value === params.get("status"))?.value ??
    "published";
  const sales = usePaginatedQuery(
    api.auctions.queries.saleBuilder.listSales,
    { status },
    { initialNumItems: 12 }
  );

  return (
    <AdminLayout compact title="Auctions">
      <div className="flex flex-wrap items-center justify-between gap-3 pb-4">
        <SegmentedControl
          options={statuses}
          value={status}
          onChange={(next) => {
            setParams({ status: next }, { replace: true });
          }}
          ariaLabel="Sale status"
        />
        <Button asChild size="sm">
          <Link to="/admin/auctions/new">
            <Plus aria-hidden="true" />
            New sale
          </Link>
        </Button>
      </div>
      {sales.status === "LoadingFirstPage" ? (
        <LoadingIndicator />
      ) : (
        sales.results.length === 0 && (
          <p className="border-t py-6 text-sm text-muted-foreground">
            No {status} sales.
          </p>
        )
      )}
      <ul className="divide-y border-y empty:border-0">
        {sales.results.map((sale) => {
          const live =
            sale.status === "published" &&
            sale.startTime <= now &&
            sale.endTime > now;
          const label = live
            ? "Live"
            : sale.status === "published" && sale.endTime <= now
              ? "Closing"
              : statuses.find((entry) => entry.value === sale.status)?.label;
          return (
            <li key={sale._id}>
              <Link
                to={`/admin/auctions/${sale._id}`}
                className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 px-1 py-3 hover:bg-muted lg:grid-cols-[minmax(0,1fr)_auto_minmax(0,2fr)_auto]"
              >
                <span className="min-w-0">
                  <strong className="block break-words">{sale.title}</strong>
                  {sale.location && (
                    <span className="text-sm text-muted-foreground">
                      {sale.location}
                    </span>
                  )}
                </span>
                <Badge
                  variant="outline"
                  className={live ? "bg-ok-soft text-ok-fg" : ""}
                >
                  {label}
                </Badge>
                <span className="flex flex-wrap gap-x-4 text-sm text-muted-foreground">
                  {sale.status !== "closed" && !live && sale.endTime > now && (
                    <span>Opens {formatSastDate(sale.startTime)}</span>
                  )}
                  <span>
                    {sale.status === "closed" ? "Closed" : "Closes"}{" "}
                    {formatSastDate(sale.endTime)}
                  </span>
                </span>
                <span className="flex items-center gap-2 text-sm tabular-nums">
                  {sale.count}
                  {sale.capped ? "+" : ""} {sale.count === 1 ? "lot" : "lots"}
                  <ChevronRight aria-hidden="true" className="size-4" />
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
      {(sales.status === "CanLoadMore" || sales.status === "LoadingMore") && (
        <Button
          size="sm"
          variant="outline"
          className="mt-4"
          disabled={sales.status === "LoadingMore"}
          onClick={() => {
            sales.loadMore(12);
          }}
        >
          {sales.status === "LoadingMore" ? "Loading…" : "More sales"}
        </Button>
      )}
    </AdminLayout>
  );
}
