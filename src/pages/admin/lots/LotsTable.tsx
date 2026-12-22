import type { Id } from "convex/_generated/dataModel";

import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { useBulkOperations } from "@/hooks/admin/useBulkOperations";
import type { AdminLotSummary } from "@/types/auction";

import { LotRow, type LotRowActions } from "./LotRow";

type BulkOperations = ReturnType<typeof useBulkOperations>;

/** Props for {@link LotsTable}. */
interface LotsTableProps
  extends
    LotRowActions,
    Pick<
      BulkOperations,
      | "clearSelection"
      | "handleSelectAll"
      | "isBulkProcessing"
      | "setBulkStatusTarget"
    > {
  filteredAuctions: AdminLotSummary[];
  selectedAuctions: Id<"lots">[];
  isAllSelected: boolean;
  isPartiallySelected: boolean;
  auctionsStatus: "CanLoadMore" | "LoadingMore" | "Exhausted";
  loadMoreAuctions: (numItems: number) => void;
}

/**
 * Lots table with the bulk selection bar and "Load More" control.
 * @param props - Component props.
 * @param props.filteredAuctions - Lots matching the search.
 * @param props.selectedAuctions - Ids of the selected lots.
 * @param props.isAllSelected - Whether every shown lot is selected.
 * @param props.isPartiallySelected - Whether only some shown lots are selected.
 * @param props.auctionsStatus - Pagination status.
 * @param props.loadMoreAuctions - Loads the next page.
 * @param props.clearSelection - Clears the selection.
 * @param props.handleSelectAll - Selects or deselects all shown lots.
 * @param props.isBulkProcessing - Whether a bulk update is running.
 * @param props.setBulkStatusTarget - Starts a bulk status change.
 * @param props.handleToggleSelection - Selects or deselects one lot.
 * @param props.navigate - Router navigation.
 * @param props.setProvinceLot - Opens the province dialog.
 * @param props.setSpecsLot - Opens the specs dialog.
 * @param props.handleForceEnd - Opens the early-close confirmation.
 * @returns The card holding the table.
 */
export function LotsTable({
  filteredAuctions,
  selectedAuctions,
  isAllSelected,
  isPartiallySelected,
  auctionsStatus,
  loadMoreAuctions,
  clearSelection,
  handleSelectAll,
  isBulkProcessing,
  setBulkStatusTarget,
  handleToggleSelection,
  navigate,
  setProvinceLot,
  setSpecsLot,
  handleForceEnd,
}: LotsTableProps) {
  return (
    <Card className="border overflow-hidden bg-card/50 backdrop-blur-sm">
      {selectedAuctions.length > 0 && (
        <div className="bg-primary/10 border-b p-4 flex items-center justify-between animate-in slide-in-from-top-4">
          <p className="text-sm font-semibold">
            {selectedAuctions.length} Items Selected
          </p>
          <div className="flex gap-2">
            <Button
              size="sm"
              onClick={() => {
                setBulkStatusTarget("approved");
              }}
              disabled={isBulkProcessing}
              className="font-medium text-xs h-9"
            >
              Approve
            </Button>
            <Button
              size="sm"
              onClick={() => {
                setBulkStatusTarget("unsold");
              }}
              disabled={isBulkProcessing}
              variant="outline"
              className="font-medium text-xs h-9"
            >
              End Unsold
            </Button>
            <Button
              size="sm"
              onClick={() => {
                clearSelection();
              }}
              disabled={isBulkProcessing}
              variant="ghost"
              className="font-medium text-xs h-9"
            >
              Cancel
            </Button>
          </div>
        </div>
      )}
      <Table>
        <TableHeader className="bg-muted/50">
          <TableRow>
            <TableHead className="w-[50px]">
              <Checkbox
                checked={isPartiallySelected ? "indeterminate" : isAllSelected}
                onCheckedChange={(checked) => {
                  handleSelectAll(filteredAuctions, checked === true);
                }}
              />
            </TableHead>
            <TableHead className="text-xs font-medium py-4">Status</TableHead>
            <TableHead className="text-xs font-medium py-4">
              Lot Details
            </TableHead>
            <TableHead className="text-xs font-medium py-4">
              Price (Current/Res)
            </TableHead>
            <TableHead className="text-xs font-medium py-4">Ends</TableHead>
            <TableHead className="text-right text-xs font-medium py-4 pr-6">
              Actions
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {filteredAuctions.length === 0 ? (
            <TableRow>
              <TableCell
                colSpan={6}
                className="h-32 text-center text-muted-foreground italic font-medium"
              >
                No lots found matching your search.
              </TableCell>
            </TableRow>
          ) : (
            filteredAuctions.map((a) => (
              <LotRow
                key={a._id}
                a={a}
                selectedAuctions={selectedAuctions}
                handleToggleSelection={handleToggleSelection}
                navigate={navigate}
                setProvinceLot={setProvinceLot}
                setSpecsLot={setSpecsLot}
                handleForceEnd={handleForceEnd}
              />
            ))
          )}
        </TableBody>
      </Table>
      {auctionsStatus === "CanLoadMore" && (
        <div className="p-4 border-t bg-muted/20 flex justify-center">
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              loadMoreAuctions(50);
            }}
            className="font-medium text-xs border"
          >
            Load More
          </Button>
        </div>
      )}
    </Card>
  );
}
