import { useMemo } from "react";
import { useQuery, usePaginatedQuery } from "convex/react";
import { api } from "convex/_generated/api";
import { Link, useNavigate, useSearchParams } from "react-router-dom";

import { AdminLayout } from "@/components/admin/AdminLayout";
import { LoadingIndicator } from "@/components/LoadingIndicator";
import type { AdminLotSummary } from "@/types/auction";
import { useBulkOperations } from "@/hooks/admin/useBulkOperations";

import { BulkActionDialog } from "./dialogs/BulkActionDialog";
import { LotProvinceDialog } from "./dialogs/LotProvinceDialog";
import { LotSpecsDialog } from "./dialogs/LotSpecsDialog";
import { CloseLotDialog } from "./lots/CloseLotDialog";
import { LotsTable } from "./lots/LotsTable";
import { LotsToolbar } from "./lots/LotsToolbar";
import { useCloseLot } from "./lots/useCloseLot";
import { useLotEditing } from "./lots/useLotEditing";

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

  const {
    provinceLot,
    setProvinceLot,
    isSavingProvince,
    handleSaveProvince,
    specsLot,
    setSpecsLot,
    isSavingSpecs,
    handleSaveSpecs,
  } = useLotEditing();

  const {
    closingAuction,
    setClosingAuction,
    isClosing,
    handleForceEnd,
    handleCloseAuction,
  } = useCloseLot();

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
        <LotsToolbar
          auctionSearch={auctionSearch}
          setAuctionSearch={setAuctionSearch}
          lotId={lotId}
          shownCount={filteredAuctions.length}
          adminStats={adminStats}
        />
        <Link
          to="/admin/lots"
          className="inline-flex text-sm font-medium text-primary hover:underline"
        >
          To review
        </Link>
        <LotsTable
          filteredAuctions={filteredAuctions}
          selectedAuctions={selectedAuctions}
          isAllSelected={isAllSelected}
          isPartiallySelected={isPartiallySelected}
          auctionsStatus={auctionsStatus}
          loadMoreAuctions={loadMoreAuctions}
          clearSelection={clearSelection}
          handleSelectAll={handleSelectAll}
          isBulkProcessing={isBulkProcessing}
          setBulkStatusTarget={setBulkStatusTarget}
          handleToggleSelection={handleToggleSelection}
          navigate={navigate}
          setProvinceLot={setProvinceLot}
          setSpecsLot={setSpecsLot}
          handleForceEnd={handleForceEnd}
        />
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
        onSave={(changes) => {
          void handleSaveSpecs(changes);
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
      <CloseLotDialog
        closingAuction={closingAuction}
        isClosing={isClosing}
        setClosingAuction={setClosingAuction}
        handleCloseAuction={handleCloseAuction}
      />
    </AdminLayout>
  );
}
