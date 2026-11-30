// app/src/pages/dashboard/MyListings.tsx
import { useState, useMemo } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { usePaginatedQuery, useMutation, useQuery } from "convex/react";
import {
  Plus,
  LayoutDashboard,
  Trash2,
  Edit,
  Eye,
  Loader2,
  Send,
  Undo2,
} from "lucide-react";
import { toast } from "sonner";
import { api } from "convex/_generated/api";
import type { Id } from "convex/_generated/dataModel";

import { Banner } from "@/components/ds/Banner";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  getAuctionStatusLabel,
  AUCTION_STATUS_BADGE_VARIANTS,
} from "@/lib/auction-badges";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { DashboardListSkeleton } from "@/components/DashboardListSkeleton";
import { ConsiderationActions } from "@/components/lot/ConsiderationActions";
import { formatSastDate } from "@/lib/dates";
import { formatCurrency } from "@/lib/currency";
import { normalizeListingImages } from "@/lib/normalize-images";
import {
  DASHBOARD_PAGINATION_INITIAL_ITEMS,
  DASHBOARD_PAGINATION_LOAD_MORE_ITEMS,
} from "@/lib/constants";

type StatusFilter =
  | "all"
  | "draft"
  | "pending_review"
  | "active"
  | "under_consideration"
  | "sold"
  | "unsold"
  | "rejected";

const TYPED_BADGE_VARIANTS = AUCTION_STATUS_BADGE_VARIANTS;

/**
 * Effective closing time for a lot: per-lot soft-close extension when set,
 * otherwise the parent auction's end time. Replaces the superseded legacy
 * `lots.endTime` field.
 * @param lot - Lot summary or detail.
 * @param lot.extendedEndTime - Per-lot soft-close extension, if any.
 * @param lot.auctionEndTime - Parent auction's end time, if assigned.
 * @returns The effective end timestamp in milliseconds, or undefined if unknown.
 */
function effectiveLotEndTime(lot: {
  extendedEndTime?: number;
  auctionEndTime?: number;
}): number | undefined {
  return lot.extendedEndTime ?? lot.auctionEndTime;
}

/**
 * Dashboard page for users to manage their own auction listings.
 * @returns React component
 */
export default function MyListings() {
  const navigate = useNavigate();
  const location = useLocation();
  // Set by the Sell wizard after "Send for approval".
  const sentForApproval =
    (location.state as { sentForApproval?: boolean } | null)
      ?.sentForApproval === true;
  const sellSettings = useQuery(
    api.sell.getSellSettings,
    sentForApproval ? {} : "skip"
  );
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [deletingId, setDeletingId] = useState<Id<"lots"> | null>(null);
  const [publishingId, setPublishingId] = useState<Id<"lots"> | null>(null);
  const [withdrawingId, setWithdrawingId] = useState<Id<"lots"> | null>(null);

  const {
    results: listings,
    status,
    loadMore,
  } = usePaginatedQuery(
    api.auctions.getMyListings,
    {},
    { initialNumItems: DASHBOARD_PAGINATION_INITIAL_ITEMS }
  );

  const submitForReview = useMutation(
    api.lots.mutations.lifecycle.submitLotForReview
  );
  const deleteDraft = useMutation(api.auctions.mutations.delete.deleteDraft);
  const withdrawLot = useMutation(api.lots.mutations.lifecycle.withdrawLot);
  const listingStats = useQuery(api.auctions.getMyListingsStats);

  const filteredListings = useMemo(() => {
    if (statusFilter === "all") return listings;
    // Both "approved" and "assigned" lots surface as the "active" tab,
    // mirroring getMyListingsStats's combined bucket.
    if (statusFilter === "active") {
      return listings.filter(
        (listing) =>
          listing.status === "approved" || listing.status === "assigned"
      );
    }
    return listings.filter((listing) => listing.status === statusFilter);
  }, [listings, statusFilter]);

  const handleSubmitForReview = async (lotId: Id<"lots">) => {
    if (publishingId) return;
    setPublishingId(lotId);
    try {
      await submitForReview({ lotId });
      toast.success("Listing submitted for review!");
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Failed to submit for review"
      );
    } finally {
      setPublishingId(null);
    }
  };

  const handleDeleteDraft = async (lotId: Id<"lots">) => {
    setDeletingId(lotId);
    try {
      await deleteDraft({ lotId });
      toast.success("Draft deleted successfully");
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Failed to delete draft"
      );
    } finally {
      setDeletingId(null);
    }
  };

  const handleWithdraw = async (lotId: Id<"lots">) => {
    if (withdrawingId) return;
    setWithdrawingId(lotId);
    try {
      await withdrawLot({ lotId });
      toast.success("Withdrawn. It's a draft again, so you can edit it.");
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Failed to withdraw the lot"
      );
    } finally {
      setWithdrawingId(null);
    }
  };

  /**
   * Opens a draft or a not-approved lot in the Sell wizard, which loads it
   * from the server (`sell.getMyDraft`).
   *
   * @param lotId - The lot
   */
  const handleEdit = (lotId: Id<"lots">) => {
    void navigate(`/sell?edit=${lotId}`);
  };

  const getStatusCount = (s: StatusFilter) => {
    if (!listingStats) return 0;
    switch (s) {
      case "all":
        return (
          listingStats.active +
          listingStats.pending_review +
          listingStats.draft +
          listingStats.under_consideration +
          listingStats.sold +
          listingStats.unsold +
          listingStats.rejected
        );
      case "active":
        return listingStats.active;
      case "pending_review":
        return listingStats.pending_review;
      case "draft":
        return listingStats.draft;
      case "under_consideration":
        return listingStats.under_consideration;
      case "sold":
        return listingStats.sold;
      case "unsold":
        return listingStats.unsold;
      case "rejected":
        return listingStats.rejected;
      default:
        return 0;
    }
  };

  if (status === "LoadingFirstPage") {
    return (
      <div className="flex h-[60vh] items-center justify-center bg-background">
        <DashboardListSkeleton variant="listings" />
      </div>
    );
  }

  return (
    <div className="space-y-8 pb-12">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <div className="h-12 w-12 rounded-full bg-primary/10 flex items-center justify-center">
            <LayoutDashboard className="h-6 w-6 text-primary" />
          </div>
          <h1 className="text-4xl font-bold tracking-tight text-primary">
            My Listings
          </h1>
        </div>
        <Button
          size="lg"
          className="rounded-md font-bold shadow-lg shadow-primary/20"
          onClick={() => {
            void navigate("/sell?new=1");
          }}
        >
          <Plus className="h-4 w-4 mr-2" />
          Create Listing
        </Button>
      </div>

      {sentForApproval ? (
        <div className="space-y-2">
          <Banner kind="ok">Sent for approval</Banner>
          <p className="text-[15px] text-muted-foreground">
            {sellSettings
              ? `We check it within ${String(sellSettings.approvalBusinessDays)} business days and tell you here. Then we add it to the next sale.`
              : "We check it and tell you here. Then we add it to the next sale."}
          </p>
        </div>
      ) : null}

      <Tabs
        value={statusFilter}
        onValueChange={(s) => {
          setStatusFilter(s as StatusFilter);
        }}
      >
        <TabsList className="flex flex-wrap h-auto gap-1">
          <TabsTrigger value="all" className="flex-1 min-w-[80px]">
            All ({getStatusCount("all")})
          </TabsTrigger>
          <TabsTrigger value="draft" className="flex-1 min-w-[80px]">
            Drafts ({getStatusCount("draft")})
          </TabsTrigger>
          <TabsTrigger value="pending_review" className="flex-1 min-w-[80px]">
            Pending ({getStatusCount("pending_review")})
          </TabsTrigger>
          <TabsTrigger value="active" className="flex-1 min-w-[80px]">
            Active ({getStatusCount("active")})
          </TabsTrigger>
          <TabsTrigger
            value="under_consideration"
            className="flex-1 min-w-[80px]"
          >
            Deciding ({getStatusCount("under_consideration")})
          </TabsTrigger>
          <TabsTrigger value="sold" className="flex-1 min-w-[80px]">
            Sold ({getStatusCount("sold")})
          </TabsTrigger>
          <TabsTrigger value="unsold" className="flex-1 min-w-[80px]">
            Unsold ({getStatusCount("unsold")})
          </TabsTrigger>
          <TabsTrigger value="rejected" className="flex-1 min-w-[80px]">
            Rejected ({getStatusCount("rejected")})
          </TabsTrigger>
        </TabsList>
      </Tabs>

      {filteredListings.length === 0 ? (
        <div className="max-w-4xl mx-auto space-y-8 py-24 text-center bg-card border border-dashed rounded-lg border-primary/10">
          <p className="text-muted-foreground text-lg max-w-md mx-auto font-bold">
            {statusFilter === "all"
              ? "You haven't listed any equipment yet."
              : `No listings with status: ${statusFilter.replace("_", " ")}`}
          </p>
          {statusFilter === "all" && (
            <Button
              size="lg"
              className="h-14 px-12 rounded-lg font-semibold text-xl shadow-xl shadow-primary/20"
              asChild
            >
              <Link to="/sell">Start Selling</Link>
            </Button>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          {filteredListings.map((auction) => (
            <div
              key={auction._id}
              className="bg-card border rounded-lg p-4 flex flex-col md:flex-row gap-6 items-start md:items-center group hover:border-primary/50 transition-colors"
            >
              <div className="w-full md:w-48 aspect-video bg-muted rounded-lg overflow-hidden shrink-0">
                {(() => {
                  const normalizedImages = normalizeListingImages(
                    auction.images
                  );
                  const thumbnailUrl =
                    normalizedImages.front ?? normalizedImages.additional[0];
                  return thumbnailUrl ? (
                    <img
                      src={thumbnailUrl}
                      alt={auction.title}
                      className="w-full h-full object-cover"
                    />
                  ) : null;
                })()}
              </div>

              <div className="flex-1 space-y-2">
                <div className="flex items-start justify-between gap-4">
                  <h3 className="font-bold text-xl leading-tight">
                    {auction.title}
                  </h3>
                  <Badge
                    variant={TYPED_BADGE_VARIANTS[auction.status] ?? "outline"}
                    className="font-bold shrink-0"
                  >
                    {getAuctionStatusLabel(auction.status)}
                  </Badge>
                </div>
                <div className="flex flex-wrap gap-4 text-sm text-muted-foreground">
                  <span className="font-medium">
                    Reserve: {formatCurrency(auction.reservePrice)}
                  </span>
                  <span className="font-medium">
                    Current:{" "}
                    <span className="text-primary font-bold">
                      {formatCurrency(auction.currentPrice)}
                    </span>
                  </span>
                  {auction.status === "under_consideration" &&
                  auction.considerationDeadline !== undefined ? (
                    <span className="font-semibold text-foreground">
                      Decide by {formatSastDate(auction.considerationDeadline)}
                    </span>
                  ) : (
                    <span>
                      {effectiveLotEndTime(auction) !== undefined
                        ? new Date(
                            effectiveLotEndTime(auction) ?? 0
                          ).toLocaleDateString("en-ZA")
                        : "—"}
                    </span>
                  )}
                </div>
                {auction.status === "rejected" && auction.rejectionReason ? (
                  <p className="text-sm">
                    <span className="font-semibold">Not approved: </span>
                    {auction.rejectionReason}
                  </p>
                ) : null}
              </div>

              <div className="flex flex-wrap md:flex-nowrap gap-2 w-full md:w-auto">
                {auction.status === "under_consideration" ? (
                  <>
                    <Button
                      variant="outline"
                      size="sm"
                      className="flex-1 md:flex-none font-bold"
                      asChild
                    >
                      <Link to={`/auction/${auction._id}`}>
                        <Eye className="h-4 w-4 mr-2" />
                        View
                      </Link>
                    </Button>
                    <ConsiderationActions
                      lotId={auction._id}
                      amount={auction.currentPrice}
                      deadline={auction.considerationDeadline}
                      layout="inline"
                      className="w-full md:w-auto"
                    />
                  </>
                ) : auction.status === "sold" ? (
                  <Button
                    variant="outline"
                    size="sm"
                    className="flex-1 md:flex-none font-bold"
                    asChild
                  >
                    <Link to={`/auction/${auction._id}`}>
                      <Eye className="h-4 w-4 mr-2" />
                      View Sale
                    </Link>
                  </Button>
                ) : (
                  <>
                    <Button
                      variant="outline"
                      size="sm"
                      className="flex-1 md:flex-none font-bold"
                      asChild
                    >
                      <Link to={`/auction/${auction._id}`}>
                        <Eye className="h-4 w-4 mr-2" />
                        View
                      </Link>
                    </Button>

                    {auction.status === "pending_review" && (
                      <Button
                        variant="secondary"
                        size="sm"
                        className="flex-1 md:flex-none font-bold"
                        disabled={withdrawingId === auction._id}
                        onClick={() => {
                          void handleWithdraw(auction._id);
                        }}
                      >
                        {withdrawingId === auction._id ? (
                          <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                        ) : (
                          <Undo2 className="h-4 w-4 mr-2" />
                        )}
                        Withdraw
                      </Button>
                    )}

                    {auction.status === "rejected" && (
                      <Button
                        variant="default"
                        size="sm"
                        className="flex-1 md:flex-none font-bold"
                        onClick={() => {
                          handleEdit(auction._id);
                        }}
                      >
                        <Edit className="h-4 w-4 mr-2" />
                        Edit and send again
                      </Button>
                    )}

                    {auction.status === "draft" && (
                      <>
                        <Button
                          variant="secondary"
                          size="sm"
                          className="flex-1 md:flex-none font-bold"
                          onClick={() => {
                            handleEdit(auction._id);
                          }}
                        >
                          <Edit className="h-4 w-4 mr-2" />
                          Edit
                        </Button>
                        <Button
                          variant="default"
                          size="sm"
                          className="flex-1 md:flex-none font-bold"
                          disabled={publishingId === auction._id}
                          onClick={() => {
                            void handleSubmitForReview(auction._id);
                          }}
                        >
                          {publishingId === auction._id ? (
                            <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                          ) : (
                            <Send className="h-4 w-4 mr-2" />
                          )}
                          Submit
                        </Button>
                        <AlertDialog>
                          <AlertDialogTrigger asChild>
                            <Button
                              variant="destructive"
                              size="sm"
                              className="flex-1 md:flex-none font-bold"
                              disabled={deletingId === auction._id}
                            >
                              {deletingId === auction._id ? (
                                <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                              ) : (
                                <Trash2 className="h-4 w-4 mr-2" />
                              )}
                              Delete
                            </Button>
                          </AlertDialogTrigger>
                          <AlertDialogContent>
                            <AlertDialogHeader>
                              <AlertDialogTitle>Delete Draft</AlertDialogTitle>
                              <AlertDialogDescription>
                                Are you sure you want to delete this draft? This
                                action cannot be undone.
                              </AlertDialogDescription>
                            </AlertDialogHeader>
                            <AlertDialogFooter>
                              <AlertDialogCancel>Cancel</AlertDialogCancel>
                              <AlertDialogAction
                                onClick={() => {
                                  void handleDeleteDraft(auction._id);
                                }}
                                className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                              >
                                Delete
                              </AlertDialogAction>
                            </AlertDialogFooter>
                          </AlertDialogContent>
                        </AlertDialog>
                      </>
                    )}
                  </>
                )}
              </div>
            </div>
          ))}

          <div className="flex flex-col items-center gap-4 pt-8">
            <p className="text-xs font-semibold text-muted-foreground">
              Showing {filteredListings.length.toString()}
              {getStatusCount(statusFilter) > 0
                ? ` of ${getStatusCount(statusFilter).toString()}`
                : ""}{" "}
              Listings
            </p>
            {status === "CanLoadMore" &&
            filteredListings.length < getStatusCount(statusFilter) ? (
              <Button
                variant="outline"
                onClick={() => {
                  loadMore(DASHBOARD_PAGINATION_LOAD_MORE_ITEMS);
                }}
                className="font-bold min-w-[200px]"
              >
                Load More Listings
              </Button>
            ) : status === "LoadingMore" ? (
              <Button disabled variant="outline" className="min-w-[200px]">
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                Loading...
              </Button>
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
}
