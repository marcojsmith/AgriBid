import { Search } from "lucide-react";
import { Link } from "react-router-dom";

import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";

/** Props for {@link LotsToolbar}. */
interface LotsToolbarProps {
  auctionSearch: string;
  setAuctionSearch: (value: string) => void;
  lotId: string | null;
  shownCount: number;
  adminStats: { totalLots: number } | null | undefined;
}

/**
 * Search box and lot count above the lots table.
 * @param props - Component props.
 * @param props.auctionSearch - Current search text.
 * @param props.setAuctionSearch - Updates the search text.
 * @param props.lotId - Lot id the list is filtered to, if any.
 * @param props.shownCount - Number of lots shown.
 * @param props.adminStats - Admin statistics, once loaded.
 * @returns The toolbar element.
 */
export function LotsToolbar({
  auctionSearch,
  setAuctionSearch,
  lotId,
  shownCount,
  adminStats,
}: LotsToolbarProps) {
  return (
    <div className="flex flex-col md:flex-row justify-between items-center gap-4 bg-muted/20 p-4 rounded-md border border-dashed">
      <div className="relative group w-64">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground group-focus-within:text-primary transition-colors" />
        <Input
          placeholder="Search lots..."
          className="pl-9 h-9 border rounded-md bg-background focus-visible:ring-primary/20"
          value={auctionSearch}
          onChange={(e) => {
            setAuctionSearch(e.target.value);
          }}
        />
      </div>
      <Badge variant="secondary" className="font-bold">
        {lotId && (
          <Link
            to="/admin/lots?view=all"
            className="mr-3 text-primary underline"
          >
            Show all lots
          </Link>
        )}
        Showing {shownCount} of {adminStats ? adminStats.totalLots : "—"} Lots
      </Badge>
    </div>
  );
}
