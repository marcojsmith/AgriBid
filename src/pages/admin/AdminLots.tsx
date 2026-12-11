import { useMemo, useState } from "react";
import { useQuery, usePaginatedQuery, useMutation } from "convex/react";
import { api } from "convex/_generated/api";
import {
  Clock,
  MoreVertical,
  Eye,
  AlertCircle,
  MapPin,
  Search,
  Wrench,
} from "lucide-react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { toast } from "sonner";

import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Badge } from "@/components/ui/badge";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { ConsiderationActions } from "@/components/lot/ConsiderationActions";
import { formatCurrency } from "@/lib/currency";
import { formatSastDate } from "@/lib/dates";
import type { LotSpecValues } from "@/lib/lotSpecs";
import { getErrorMessage } from "@/lib/utils";
import type { Province } from "@/lib/provinces";
import { AdminLayout } from "@/components/admin/AdminLayout";
import { LoadingIndicator } from "@/components/LoadingIndicator";
import type { AdminLotSummary } from "@/types/auction";
import { useBulkOperations } from "@/hooks/admin/useBulkOperations";

import { BulkActionDialog } from "./dialogs/BulkActionDialog";
import { LotProvinceDialog } from "./dialogs/LotProvinceDialog";
import { LotSpecsDialog } from "./dialogs/LotSpecsDialog";

/**
 * Format time remaining until a given timestamp.
 * @param endTime - The timestamp when the lot ends
 * @returns A human-readable string representing the time remaining
 */
function formatTimeRemaining(endTime: number): string {
  const now = Date.now();
  const diff = endTime - now;

  if (diff <= 0) return "Ended";

  const seconds = Math.floor(diff / 1000);
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);

  if (days > 0) {
    const remainingHours = hours % 24;
    return `${String(days)} day${days > 1 ? "s" : ""}, ${String(remainingHours)} hour${remainingHours !== 1 ? "s" : ""}`;
  }
  if (hours > 0) {
    const remainingMinutes = minutes % 60;
    return `${String(hours)} hour${hours > 1 ? "s" : ""}, ${String(remainingMinutes)} min`;
  }
  if (minutes > 0) {
    return `${String(minutes)} minute${minutes > 1 ? "s" : ""}`;
  }
  return `${String(seconds)} second${seconds !== 1 ? "s" : ""}`;
}

/**
 * Effective closing time for a lot: its per-lot soft-close extension when set,
 * otherwise its parent auction's end time. Replaces the superseded legacy
 * `lots.endTime` field.
 * @param lot - The lot summary.
 * @returns The effective end timestamp in milliseconds, or undefined if unknown.
 */
function effectiveLotEndTime(lot: AdminLotSummary): number | undefined {
  return lot.extendedEndTime ?? lot.auctionEndTime;
}

/**
 * Admin lots management UI with search, selectable paginated listings, per-row actions and bulk status update workflows.
 *
 * Renders a searchable table of lots with status badges, row selection (including indeterminate state), contextual actions per row, "Load More" pagination and a confirmation dialog for bulk status changes.
 *
 * @returns A React element that renders the admin lots management interface
 */
export default function AdminLots() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const lotId = searchParams.get("lotId");
  const adminStats = useQuery(api.admin.getAdminStats);
  const {
    results: allAuctions,
    status: auctionsStatus,
    loadMore: loadMoreAuctions,
  } = usePaginatedQuery(api.auctions.getAllLots, lotId ? { lotId } : {}, {
    initialNumItems: 50,
  });

  // Use custom hook for all auction selection and bulk operation state
  const {
    auctionSearch,
    setAuctionSearch,
    selectedAuctions,
    clearSelection,
    handleSelectAll,
    handleToggleSelection,
    isBulkProcessing,
    bulkStatusTarget,
    setBulkStatusTarget,
    getSelectionState,
    handleBulkStatusUpdate,
  } = useBulkOperations();

  const [closingAuction, setClosingAuction] = useState<AdminLotSummary | null>(
    null
  );
  const [isClosing, setIsClosing] = useState(false);

  const [provinceLot, setProvinceLot] = useState<AdminLotSummary | null>(null);
  const [isSavingProvince, setIsSavingProvince] = useState(false);
  const adminUpdateLot = useMutation(api.auctions.adminUpdateLot);

  /**
   * Saves the chosen province for the lot being edited, or clears it.
   * @param province - The new province, or `null` to remove the lot's province.
   */
  const handleSaveProvince = async (
    province: Province | null
  ): Promise<void> => {
    if (!provinceLot) return;
    setIsSavingProvince(true);
    try {
      await adminUpdateLot({
        lotId: provinceLot._id,
        updates: province ? { province } : { clearProvince: true },
      });
      toast.success(province ? "Lot province updated" : "Lot province cleared");
      setProvinceLot(null);
    } catch (err) {
      console.error("Failed to update lot province:", err);
      toast.error("Failed to update province");
    } finally {
      setIsSavingProvince(false);
    }
  };

  const [specsLot, setSpecsLot] = useState<AdminLotSummary | null>(null);
  const [isSavingSpecs, setIsSavingSpecs] = useState(false);

  /**
   * Saves the filled-in specs for the lot being edited.
   * @param specs - The spec values to store.
   */
  const handleSaveSpecs = async (specs: LotSpecValues): Promise<void> => {
    if (!specsLot) return;
    setIsSavingSpecs(true);
    try {
      await adminUpdateLot({ lotId: specsLot._id, updates: specs });
      toast.success("Lot specs updated");
      setSpecsLot(null);
    } catch (err) {
      console.error("Failed to update lot specs:", err);
      toast.error(getErrorMessage(err, "Failed to update specs"));
    } finally {
      setIsSavingSpecs(false);
    }
  };

  const closeLotEarly = useMutation(
    api.auctions.mutations.publish.closeLotEarly
  );

  /**
   * Opens the confirmation dialog to force end a lot.
   * @param auction - The lot to close early
   */
  const handleForceEnd = (auction: AdminLotSummary): void => {
    setClosingAuction(auction);
  };

  /**
   * Closes the lot early after user confirmation.
   * Calls the backend mutation and shows appropriate toast feedback.
   * @param e - The click event to prevent automatic dialog close
   */
  const handleCloseAuction = async (e: React.MouseEvent): Promise<void> => {
    e.preventDefault();
    if (!closingAuction) return;

    setIsClosing(true);
    try {
      const result = await closeLotEarly({ lotId: closingAuction._id });

      if (result.success) {
        if (
          result.finalStatus === "sold" &&
          result.winnerId &&
          result.winningAmount !== undefined
        ) {
          toast.success(
            `Lot closed successfully. Awarded to highest bidder for ${formatCurrency(result.winningAmount)}`
          );
        } else if (result.finalStatus === "pending_review") {
          toast.info("Lot moved to admin review to check the bids.");
        } else if (result.finalStatus === "under_consideration") {
          toast.success(
            "Lot closed. Reserve price not met—the seller has 48 hours to accept the top bid"
          );
        } else {
          toast.success("Lot closed with no bids—marked as unsold");
        }
      } else {
        toast.error(result.error ?? "Failed to close lot");
      }
    } catch {
      toast.error("Network error—please try again");
    } finally {
      setIsClosing(false);
      setClosingAuction(null);
    }
  };

  const filteredAuctions = useMemo(() => {
    // `results` is typed non-nullable but the loading-state path feeds
    // `undefined`, so the empty-array fallback is kept intentionally.
    const auctions = allAuctions as AdminLotSummary[] | undefined;
    return (auctions ?? []).filter(
      (a) =>
        a.title.toLowerCase().includes(auctionSearch.toLowerCase()) ||
        a.make.toLowerCase().includes(auctionSearch.toLowerCase()) ||
        a.model.toLowerCase().includes(auctionSearch.toLowerCase()) ||
        a.categoryName.toLowerCase().includes(auctionSearch.toLowerCase())
    );
  }, [allAuctions, auctionSearch]);

  // Get computed selection state based on filtered auctions
  const { isAllSelected, isPartiallySelected } = useMemo(
    () => getSelectionState(filteredAuctions),
    [filteredAuctions, getSelectionState]
  );

  const getStatusBadge = (status: string) => {
    switch (status) {
      case "assigned":
        return (
          <Badge className="bg-success/10 text-success border-success/20 font-semibold text-xs">
            Live
          </Badge>
        );
      case "approved":
        return (
          <Badge className="bg-primary/10 text-primary border-primary/20 font-semibold text-xs">
            Approved
          </Badge>
        );
      case "pending_review":
        return (
          <Badge className="bg-warning/10 text-warning border-warning/20 font-semibold text-xs">
            Pending
          </Badge>
        );
      case "draft":
        return (
          <Badge className="bg-muted text-muted-foreground font-semibold text-xs">
            Draft
          </Badge>
        );
      case "under_consideration":
        return (
          <Badge
            variant="outline"
            className="text-muted-foreground font-semibold text-xs"
          >
            Under consideration
          </Badge>
        );
      case "sold":
        return (
          <Badge className="bg-primary/10 text-primary border-primary/20 font-semibold text-xs">
            Sold
          </Badge>
        );
      case "unsold":
        return (
          <Badge className="bg-muted text-muted-foreground font-semibold text-xs">
            Unsold
          </Badge>
        );
      case "rejected":
        return (
          <Badge variant="destructive" className="font-semibold text-xs">
            Rejected
          </Badge>
        );
      default:
        return <Badge variant="outline">{status}</Badge>;
    }
  };

  if (auctionsStatus === "LoadingFirstPage") {
    return (
      <AdminLayout
        title="All lots"
        subtitle="Comprehensive Listing & Inventory Management"
      >
        <div className="h-64 flex items-center justify-center">
          <LoadingIndicator />
        </div>
      </AdminLayout>
    );
  }

  return (
    <AdminLayout
      title="All lots"
      subtitle="Comprehensive Listing & Inventory Management"
    >
      <div className="space-y-6">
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
            Showing {filteredAuctions.length} of{" "}
            {adminStats ? adminStats.totalLots : "—"} Lots
          </Badge>
        </div>
        <Link
          to="/admin/lots"
          className="inline-flex text-sm font-medium text-primary hover:underline"
        >
          To review
        </Link>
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
                    checked={
                      isPartiallySelected ? "indeterminate" : isAllSelected
                    }
                    onCheckedChange={(checked) => {
                      handleSelectAll(filteredAuctions, checked === true);
                    }}
                  />
                </TableHead>
                <TableHead className="text-xs font-medium py-4">
                  Status
                </TableHead>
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
                  <TableRow
                    key={a._id}
                    className="group hover:bg-muted/20 transition-colors"
                  >
                    <TableCell>
                      <Checkbox
                        checked={selectedAuctions.includes(a._id)}
                        onCheckedChange={(checked) => {
                          handleToggleSelection(a._id, checked as boolean);
                        }}
                      />
                    </TableCell>
                    <TableCell>{getStatusBadge(a.status)}</TableCell>
                    <TableCell>
                      <div className="space-y-0.5">
                        <p className="font-bold text-sm leading-tight group-hover:text-primary transition-colors">
                          {a.title}
                        </p>
                        <div className="text-xs font-medium text-muted-foreground flex gap-1 items-center">
                          <Badge
                            variant="outline"
                            className="text-[8px] h-4 py-0 px-1 border-primary/20 text-primary bg-primary/5"
                          >
                            {a.categoryName}
                          </Badge>
                          <span>{a.make}</span>
                          <span>{a.model}</span>
                          <span>•</span>
                          <span>{a.year}</span>
                        </div>
                      </div>
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-col text-xs font-bold font-mono">
                        <span className="text-success">
                          {formatCurrency(a.currentPrice)}
                        </span>
                        <span className="text-muted-foreground/60 text-[10px]">
                          {formatCurrency(a.reservePrice)} (Res)
                        </span>
                      </div>
                    </TableCell>
                    <TableCell>
                      <div className="text-xs font-medium text-muted-foreground flex items-center gap-1.5">
                        <Clock className="h-3 w-3" />
                        {a.status === "under_consideration" &&
                        a.considerationDeadline !== undefined
                          ? `Decide by ${formatSastDate(a.considerationDeadline)}`
                          : effectiveLotEndTime(a)
                            ? new Date(
                                effectiveLotEndTime(a) ?? 0
                              ).toLocaleDateString()
                            : "—"}
                      </div>
                    </TableCell>
                    <TableCell className="text-right pr-6">
                      {a.status === "under_consideration" ? (
                        <ConsiderationActions
                          lotId={a._id}
                          amount={a.currentPrice}
                          deadline={a.considerationDeadline}
                          layout="inline"
                          className="mb-1 justify-end"
                        />
                      ) : null}
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-8 w-8"
                          >
                            <MoreVertical className="h-4 w-4" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent
                          align="end"
                          className="w-48 rounded-md p-2 border"
                        >
                          <DropdownMenuItem
                            onClick={() => navigate(`/auction/${a._id}`)}
                            className="rounded-lg font-bold gap-2"
                          >
                            <Eye className="h-4 w-4" /> View Details
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            onClick={() => {
                              setProvinceLot(a);
                            }}
                            className="rounded-lg font-bold gap-2"
                          >
                            <MapPin className="h-4 w-4" /> Set Province
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            onClick={() => {
                              setSpecsLot(a);
                            }}
                            className="rounded-lg font-bold gap-2"
                          >
                            <Wrench className="h-4 w-4" /> Edit Specs
                          </DropdownMenuItem>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem
                            className="text-destructive font-bold rounded-lg gap-2"
                            disabled={a.status !== "assigned"}
                            onClick={() => {
                              if (a.status === "assigned") handleForceEnd(a);
                            }}
                          >
                            <AlertCircle className="h-4 w-4" /> Force End
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </TableCell>
                  </TableRow>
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
      </div>
      <LotProvinceDialog
        lot={provinceLot}
        isSaving={isSavingProvince}
        onClose={() => {
          setProvinceLot(null);
        }}
        onSave={(province) => {
          void handleSaveProvince(province);
        }}
        onClear={() => {
          void handleSaveProvince(null);
        }}
      />
      <LotSpecsDialog
        lot={specsLot}
        isSaving={isSavingSpecs}
        onClose={() => {
          setSpecsLot(null);
        }}
        onSave={(specs) => {
          void handleSaveSpecs(specs);
        }}
      />
      <BulkActionDialog
        isOpen={!!bulkStatusTarget}
        onClose={() => {
          setBulkStatusTarget(null);
        }}
        onConfirm={() => {
          void handleBulkStatusUpdate();
        }}
        isProcessing={isBulkProcessing}
        selectedCount={selectedAuctions.length}
        targetStatus={bulkStatusTarget}
      />
      <AlertDialog
        open={!!closingAuction}
        onOpenChange={(open) => {
          if (isClosing) return;
          if (!open) setClosingAuction(null);
        }}
      >
        <AlertDialogContent className="rounded-md border">
          <AlertDialogHeader>
            <AlertDialogTitle className="font-semibold">
              Close Lot Early?
            </AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="font-medium text-sm">
                {closingAuction && (
                  <div className="space-y-3 mt-2">
                    <div className="font-bold text-foreground">
                      {closingAuction.title}
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-sm">
                      <div>
                        <span className="text-muted-foreground">
                          Current Bid:
                        </span>
                        <div className="font-bold text-primary">
                          {formatCurrency(closingAuction.currentPrice)}
                        </div>
                      </div>
                      <div>
                        <span className="text-muted-foreground">Reserve:</span>
                        <div className="font-bold">
                          {formatCurrency(closingAuction.reservePrice)}{" "}
                          {closingAuction.currentPrice >=
                          closingAuction.reservePrice ? (
                            <span className="text-success">✓ Met</span>
                          ) : (
                            <span className="text-destructive">✗ Not Met</span>
                          )}
                        </div>
                      </div>
                    </div>
                    {effectiveLotEndTime(closingAuction) !== undefined && (
                      <div className="text-sm">
                        <span className="text-muted-foreground">
                          Time Remaining:
                        </span>{" "}
                        <span className="font-bold">
                          {formatTimeRemaining(
                            effectiveLotEndTime(closingAuction) ?? 0
                          )}
                        </span>
                      </div>
                    )}
                    <div className="pt-2 border-t text-warning text-sm font-medium">
                      ⚠️ This action will immediately close the lot. If the
                      reserve price is met, the highest bidder will be awarded
                      the item. If not met, the seller gets 48 hours to accept
                      the top bid; with no bids the lot is marked as unsold.
                    </div>
                  </div>
                )}
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel
              className="rounded-md border font-medium text-xs"
              disabled={isClosing}
            >
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={handleCloseAuction}
              disabled={isClosing}
              className="rounded-md bg-destructive text-destructive-foreground font-semibold text-xs"
            >
              {isClosing ? (
                <LoadingIndicator size="sm" className="mr-2" />
              ) : null}
              Close Lot
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </AdminLayout>
  );
}
