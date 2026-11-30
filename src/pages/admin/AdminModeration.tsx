import { useState } from "react";
import { useQuery, useMutation } from "convex/react";
import { api } from "convex/_generated/api";
import { ConvexError } from "convex/values";
import {
  Check,
  AlertTriangle,
  Flag,
  ExternalLink,
  X,
  UserX,
} from "lucide-react";
import { toast } from "sonner";
import { useNavigate } from "react-router-dom";
import type { Id } from "convex/_generated/dataModel";

import { ModerationCard } from "@/components/admin/ModerationCard";
import { getErrorMessage } from "@/lib/utils";
import { LoadingIndicator } from "@/components/LoadingIndicator";
import { AdminLayout } from "@/components/admin/AdminLayout";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { FLAG_REASON_BADGE_VARIANTS } from "@/lib/auction-badges";
import { PROFILE_FLAG_REASON_LABELS } from "@/lib/profile-utils";
import type { ProfileFlagReason } from "@/types/profile";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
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

interface PendingFlag {
  _id: Id<"lotFlags">;
  _creationTime: number;
  lotId: Id<"lots">;
  reporterId: string;
  reason: "misleading" | "inappropriate" | "suspicious" | "other";
  details?: string;
  status: "pending" | "reviewed" | "dismissed";
  lotTitle: string;
  reporterName: string;
  createdAt: number;
}

interface PendingProfileFlag {
  _id: Id<"profileFlags">;
  _creationTime: number;
  reportedUserId: string;
  reporterId: string;
  reason: ProfileFlagReason;
  details?: string;
  status: "pending" | "reviewed" | "dismissed";
  adminNotes?: string;
  reporterName: string;
  reportedUserName: string;
  createdAt: number;
}

/** A lot in the review queue, as far as approve and reject need it. */
interface ReviewedLot {
  _id: Id<"lots">;
  title: string;
  /** When the seller sent it; the server refuses if it changed since. */
  submittedAt?: number;
}

/**
 * The server's own message for an expected refusal (e.g. "This lot changed
 * since you opened it"), else the generic fallback.
 * @param err - The caught error.
 * @param fallback - Message for unexpected errors.
 * @returns The message to show.
 */
function serverMessage(err: unknown, fallback: string): string {
  return err instanceof ConvexError ? getErrorMessage(err, fallback) : fallback;
}

/** Longest "not approved" reason the server accepts. */
const MAX_REJECTION_REASON_LENGTH = 500;

/**
 * Renders the admin moderation queue for pending auctions, flagged listings, and reported profiles.
 *
 * @returns The moderation page with loading, review, action, and empty-queue states.
 */
export default function AdminModeration() {
  const navigate = useNavigate();
  const [selectedFlag, setSelectedFlag] = useState<PendingFlag | null>(null);
  const [selectedProfileFlag, setSelectedProfileFlag] =
    useState<PendingProfileFlag | null>(null);
  const [profileFlagStatus, setProfileFlagStatus] = useState<
    "reviewed" | "dismissed"
  >("reviewed");
  const [dismissReason, setDismissReason] = useState("");
  const [showDismissDialog, setShowDismissDialog] = useState(false);
  const [rejecting, setRejecting] = useState<ReviewedLot | null>(null);
  const [rejectReason, setRejectReason] = useState("");

  const pendingAuctionsResult = useQuery(api.auctions.getPendingLots);
  const pendingFlagsResult = useQuery(api.auctions.getAllPendingFlags);
  const allPendingProfileFlags = useQuery(
    api.profileFlags.getAllPendingProfileFlags
  );

  const approveLotMutation = useMutation(
    api.lots.mutations.lifecycle.approveLot
  );
  const rejectLotMutation = useMutation(api.lots.mutations.lifecycle.rejectLot);
  const dismissFlagMutation = useMutation(
    api.auctions.mutations.publish.dismissFlag
  );
  const reviewProfileFlagMutation = useMutation(
    api.profileFlags.reviewProfileFlag
  );

  const handleApprove = async (lot: ReviewedLot) => {
    try {
      await approveLotMutation({
        lotId: lot._id,
        submittedAt: lot.submittedAt,
      });
      toast.success("Lot approved");
    } catch (err) {
      console.error(err);
      toast.error(serverMessage(err, "Failed to approve lot"));
    }
  };

  const closeRejectDialog = () => {
    setRejecting(null);
    setRejectReason("");
  };

  const handleReject = async () => {
    const reason = rejectReason.trim();
    if (!rejecting || reason.length === 0) return;
    try {
      await rejectLotMutation({
        lotId: rejecting._id,
        reason,
        submittedAt: rejecting.submittedAt,
      });
      toast.success("Lot not approved. The seller can see why.");
      closeRejectDialog();
    } catch (err) {
      console.error(err);
      toast.error(serverMessage(err, "Failed to reject lot"));
    }
  };

  const handleDismissFlag = async () => {
    if (!selectedFlag) return;
    try {
      const result = await dismissFlagMutation({
        flagId: selectedFlag._id,
        dismissalReason: dismissReason || undefined,
      });
      if (result.auctionRestored) {
        toast.success("Flag dismissed - lot restored to approved");
      } else {
        toast.success("Flag dismissed");
      }
      handleCloseDismissDialog();
    } catch (err) {
      console.error(err);
      toast.error("Failed to dismiss flag");
    }
  };

  const openDismissDialog = (flag: PendingFlag) => {
    setDismissReason("");
    setSelectedFlag(flag);
    setShowDismissDialog(true);
  };

  const openProfileFlagDialog = (
    flag: PendingProfileFlag,
    status: "reviewed" | "dismissed"
  ) => {
    setDismissReason("");
    setSelectedProfileFlag(flag);
    setProfileFlagStatus(status);
    setShowDismissDialog(true);
  };

  const handleReviewProfileFlag = async () => {
    if (!selectedProfileFlag) return;
    try {
      await reviewProfileFlagMutation({
        flagId: selectedProfileFlag._id,
        status: profileFlagStatus,
        adminNotes: dismissReason || undefined,
      });
      toast.success(
        profileFlagStatus === "dismissed"
          ? "Report dismissed"
          : "Report marked as reviewed"
      );
      handleCloseDismissDialog();
    } catch (err) {
      console.error(err);
      toast.error("Failed to update report status");
    }
  };

  const handleCloseDismissDialog = () => {
    setShowDismissDialog(false);
    setSelectedFlag(null);
    setSelectedProfileFlag(null);
    setDismissReason("");
  };

  if (
    pendingAuctionsResult === undefined ||
    pendingFlagsResult === undefined ||
    allPendingProfileFlags === undefined
  ) {
    return (
      <AdminLayout
        title="Moderation Queue"
        subtitle="Review & Approve Pending Listings"
      >
        <div className="h-64 flex items-center justify-center">
          <LoadingIndicator />
        </div>
      </AdminLayout>
    );
  }

  const pendingAuctions = pendingAuctionsResult.items;
  const allPendingFlags = pendingFlagsResult.items;
  const flaggedAuctionsCount = allPendingFlags.length;
  const reportedProfilesCount = allPendingProfileFlags.length;

  return (
    <AdminLayout
      title="Moderation Queue"
      subtitle="Review & Approve Pending Listings"
    >
      <div className="space-y-8">
        {/* Flagged Auctions Section */}
        {flaggedAuctionsCount > 0 && (
          <div className="space-y-4">
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-5 w-5 text-destructive" />
              <h2 className="text-xl font-bold">Flagged Listings</h2>
              <Badge variant="destructive" className="ml-2">
                {pendingFlagsResult.isTruncated
                  ? `${String(flaggedAuctionsCount)}+`
                  : flaggedAuctionsCount}
              </Badge>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {allPendingFlags.map((flag) => (
                <Card key={flag._id} className="border-destructive/50">
                  <CardHeader className="pb-2">
                    <div className="flex items-start justify-between">
                      <div className="space-y-1">
                        <CardTitle className="text-base">
                          {flag.lotTitle}
                        </CardTitle>
                        <CardDescription>
                          Reported by {flag.reporterName}
                        </CardDescription>
                      </div>
                      <Badge
                        variant={
                          FLAG_REASON_BADGE_VARIANTS[flag.reason] ?? "outline"
                        }
                      >
                        {flag.reason}
                      </Badge>
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    {flag.details && (
                      <p className="text-sm text-muted-foreground">
                        {flag.details}
                      </p>
                    )}
                    <p className="text-xs text-muted-foreground">
                      Reported on{" "}
                      {new Date(flag.createdAt).toLocaleDateString()}
                    </p>
                    <div className="flex gap-2">
                      <Button
                        variant="outline"
                        size="sm"
                        className="flex-1"
                        onClick={() => navigate(`/auction/${flag.lotId}`)}
                      >
                        <ExternalLink className="h-3 w-3 mr-1" />
                        View
                      </Button>
                      <Button
                        variant="destructive"
                        size="sm"
                        className="flex-1"
                        onClick={() => {
                          openDismissDialog(flag);
                        }}
                      >
                        <X className="h-3 w-3 mr-1" />
                        Dismiss
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          </div>
        )}

        {/* Reported Profiles Section */}
        {reportedProfilesCount > 0 && (
          <div className="space-y-4">
            <div className="flex items-center gap-2">
              <UserX className="h-5 w-5 text-destructive" />
              <h2 className="text-xl font-bold">Reported Profiles</h2>
              <Badge variant="destructive" className="ml-2">
                {reportedProfilesCount}
              </Badge>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {allPendingProfileFlags.map((flag) => (
                <Card key={flag._id} className="border-destructive/50">
                  <CardHeader className="pb-2">
                    <div className="flex items-start justify-between">
                      <div className="space-y-1">
                        <CardTitle className="text-base">
                          {flag.reportedUserName}
                        </CardTitle>
                        <CardDescription>
                          Reported by {flag.reporterName}
                        </CardDescription>
                      </div>
                      <Badge variant="outline">
                        {PROFILE_FLAG_REASON_LABELS[flag.reason]}
                      </Badge>
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    {flag.details && (
                      <p className="text-sm text-muted-foreground">
                        {flag.details}
                      </p>
                    )}
                    <p className="text-xs text-muted-foreground">
                      Reported on{" "}
                      {new Date(flag.createdAt).toLocaleDateString()}
                    </p>
                    <div className="flex gap-2">
                      <Button
                        variant="outline"
                        size="sm"
                        className="flex-1"
                        onClick={() => {
                          openProfileFlagDialog(flag, "reviewed");
                        }}
                      >
                        <Check className="h-3 w-3 mr-1" />
                        Mark Reviewed
                      </Button>
                      <Button
                        variant="destructive"
                        size="sm"
                        className="flex-1"
                        onClick={() => {
                          openProfileFlagDialog(flag, "dismissed");
                        }}
                      >
                        <X className="h-3 w-3 mr-1" />
                        Dismiss Report
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          </div>
        )}

        {/* Pending Auctions Section */}
        <div className="space-y-4">
          <div className="flex items-center gap-2">
            <Flag className="h-5 w-5 text-primary" />
            <h2 className="text-xl font-bold">Pending Review</h2>
            <Badge variant="outline" className="ml-2">
              {pendingAuctionsResult.isTruncated
                ? `${String(pendingAuctions.length)}+`
                : pendingAuctions.length}
            </Badge>
          </div>

          <div className="space-y-6">
            {pendingAuctions.map((auction) => (
              <ModerationCard
                key={auction._id}
                auction={auction}
                onApprove={() => void handleApprove(auction)}
                onReject={() => {
                  setRejecting(auction);
                }}
                onView={() => navigate(`/auction/${auction._id}`)}
              />
            ))}
          </div>

          {pendingAuctions.length === 0 &&
            flaggedAuctionsCount === 0 &&
            reportedProfilesCount === 0 && (
              <div className="py-20 bg-muted/30 rounded-lg border border-dashed flex flex-col items-center justify-center text-center px-4">
                <div className="h-16 w-16 rounded-md bg-primary/10 flex items-center justify-center text-primary mb-4">
                  <Check className="h-8 w-8" />
                </div>
                <h3 className="text-lg font-semibold tracking-tight">
                  Queue is Clear
                </h3>
                <p className="text-muted-foreground text-sm max-w-[250px] mt-1">
                  All pending auctions have been reviewed. Good work!
                </p>
              </div>
            )}
        </div>
      </div>

      {/* Not approved: the seller sees this reason */}
      <AlertDialog
        open={rejecting !== null}
        onOpenChange={(open) => {
          if (!open) closeRejectDialog();
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Not approved</AlertDialogTitle>
            <AlertDialogDescription>
              Tell the seller what to fix. They see this reason and can send the
              lot again.
              {rejecting && (
                <span className="block mt-2">
                  Lot: <strong>{rejecting.title}</strong>
                </span>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="space-y-2">
            <label htmlFor="reject-reason" className="text-sm font-medium">
              Reason
            </label>
            <Textarea
              id="reject-reason"
              required
              maxLength={MAX_REJECTION_REASON_LENGTH}
              placeholder="For example: the hour meter photo is unreadable."
              value={rejectReason}
              onChange={(e) => {
                setRejectReason(e.target.value);
              }}
              rows={3}
            />
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={closeRejectDialog}>
              Cancel
            </AlertDialogCancel>
            <Button
              variant="destructive"
              disabled={rejectReason.trim().length === 0}
              onClick={() => void handleReject()}
            >
              Not approved
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Dismiss Flag Dialog */}
      <AlertDialog
        open={showDismissDialog}
        onOpenChange={(open) => {
          if (!open) handleCloseDismissDialog();
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {selectedProfileFlag ? "Review Profile Report" : "Dismiss Flag"}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {selectedProfileFlag ? (
                <>
                  Choose an outcome for this profile report.
                  <span className="block mt-2">
                    Profile:{" "}
                    <strong>{selectedProfileFlag.reportedUserName}</strong>
                  </span>
                </>
              ) : (
                <>
                  Are you sure you want to dismiss this flag?
                  {selectedFlag?.lotTitle && (
                    <span className="block mt-2">
                      Lot: <strong>{selectedFlag.lotTitle}</strong>
                    </span>
                  )}
                </>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="space-y-2">
            <label htmlFor="dismiss-reason" className="text-sm font-medium">
              {selectedProfileFlag
                ? "Admin notes (optional)"
                : "Reason for dismissal (optional)"}
            </label>
            <Textarea
              id="dismiss-reason"
              placeholder={
                selectedProfileFlag
                  ? "Add any notes about this report..."
                  : "Explain why this flag is being dismissed..."
              }
              value={dismissReason}
              onChange={(e) => {
                setDismissReason(e.target.value);
              }}
              rows={3}
            />
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={handleCloseDismissDialog}>
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={
                selectedProfileFlag
                  ? handleReviewProfileFlag
                  : handleDismissFlag
              }
            >
              {selectedProfileFlag
                ? profileFlagStatus === "dismissed"
                  ? "Dismiss Report"
                  : "Mark Reviewed"
                : "Dismiss Flag"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </AdminLayout>
  );
}
