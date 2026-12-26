import { useMemo, useState } from "react";
import { useQuery, usePaginatedQuery, useMutation } from "convex/react";
import { api } from "convex/_generated/api";
import { ShieldCheck, AlertCircle, ArrowRight, Search } from "lucide-react";
import { Link, useSearchParams } from "react-router-dom";
import { toast } from "sonner";

import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { LoadingIndicator } from "@/components/LoadingIndicator";
import { AdminLayout } from "@/components/admin/AdminLayout";
import {
  useUserManagement,
  type AdminProfile,
} from "@/hooks/admin/useUserManagement";
import type { SellerResponseTime } from "@/lib/provinces";
import { getErrorMessage } from "@/lib/utils";

import { KycReviewDialog } from "./dialogs/KycReviewDialog";
import { PromoteAdminDialog } from "./dialogs/PromoteAdminDialog";
import { SellerResponseTimeDialog } from "./dialogs/SellerResponseTimeDialog";
import {
  SellerVatProfileDialog,
  type SellerVatProfileValues,
} from "./dialogs/SellerVatProfileDialog";
import { SuspendUserDialog } from "./dialogs/SuspendUserDialog";

/**
 * Render the Admin Users page with search, paginated user list, status indicators and actions for KYC review, manual verification, promotion and suspension.
 *
 * @returns The Admin Users page JSX element
 */
export default function AdminUsers() {
  const [searchParams] = useSearchParams();
  const userId = searchParams.get("userId");
  const adminStats = useQuery(api.admin.getAdminStats);
  const {
    results: allProfiles,
    status: profilesStatus,
    loadMore: loadMoreProfiles,
  } = usePaginatedQuery(api.users.listAllProfiles, userId ? { userId } : {}, {
    initialNumItems: 50,
  });

  // Use custom hook for all user management state and handlers
  const {
    userSearch,
    setUserSearch,
    kycReviewUser,
    isFetchingKYC,
    fetchingKycUserId,
    isKycProcessing,
    kycRejectionReason,
    setKycRejectionReason,
    showFullId,
    setShowFullId,
    handleReviewKYCClick,
    handleKycReview,
    closeKycReview,
    registrationReview,
    isReviewingDocument,
    handleReviewDocument,
    promoteTarget,
    setPromoteTarget,
    isPromoting,
    handlePromote,
    closePromotion,
    verifyingUserIds,
    handleManualVerify,
  } = useUserManagement();

  const setSellerResponseTime = useMutation(api.admin.setSellerResponseTime);
  const [responseTimeTarget, setResponseTimeTarget] =
    useState<AdminProfile | null>(null);
  const [isSavingResponseTime, setIsSavingResponseTime] = useState(false);

  /**
   * Saves the seller's response time and closes the dialog on success.
   * @param responseTime - The chosen value, or null to clear it.
   */
  const handleSaveResponseTime = async (
    responseTime: SellerResponseTime | null
  ): Promise<void> => {
    if (!responseTimeTarget) return;
    setIsSavingResponseTime(true);
    try {
      await setSellerResponseTime({
        userId: responseTimeTarget.userId,
        responseTime,
      });
      toast.success("Seller response time updated");
      setResponseTimeTarget(null);
    } catch (err) {
      console.error("Failed to set seller response time:", err);
      toast.error("Failed to update response time");
    } finally {
      setIsSavingResponseTime(false);
    }
  };

  const setSellerVatProfile = useMutation(api.users.adminSetSellerVatProfile);
  const [vatTarget, setVatTarget] = useState<AdminProfile | null>(null);
  const [isSavingVat, setIsSavingVat] = useState(false);

  /**
   * Saves the seller's VAT registration and type and closes the dialog on success.
   * @param values - The chosen VAT registration and seller type.
   */
  const handleSaveVatProfile = async (
    values: SellerVatProfileValues
  ): Promise<void> => {
    if (!vatTarget) return;
    setIsSavingVat(true);
    try {
      await setSellerVatProfile({ userId: vatTarget.userId, ...values });
      toast.success("Seller VAT profile updated");
      setVatTarget(null);
    } catch (err) {
      console.error("Failed to set seller VAT profile:", err);
      toast.error(getErrorMessage(err, "Failed to update seller VAT profile"));
    } finally {
      setIsSavingVat(false);
    }
  };

  // Kept by id so the dialog follows the live row.
  const [suspensionTargetId, setSuspensionTargetId] = useState<string | null>(
    null
  );

  const filteredUsers = useMemo(() => {
    return (allProfiles as AdminProfile[]).filter(
      (p) =>
        (p.name?.toLowerCase() ?? "").includes(userSearch.toLowerCase()) ||
        (p.email?.toLowerCase() ?? "").includes(userSearch.toLowerCase()) ||
        p.userId.toLowerCase().includes(userSearch.toLowerCase())
    );
  }, [allProfiles, userSearch]);

  if (profilesStatus === "LoadingFirstPage" || adminStats === undefined) {
    return (
      <AdminLayout
        title="User Management"
        subtitle="Oversight of Platform Participants & Verification"
      >
        <div className="h-64 flex items-center justify-center">
          <LoadingIndicator />
        </div>
      </AdminLayout>
    );
  }

  return (
    <AdminLayout
      title="User Management"
      subtitle="Oversight of Platform Participants & Verification"
    >
      <div className="space-y-6">
        {userId && (
          <Link
            to="/admin/users"
            className="inline-flex min-h-11 items-center text-primary underline"
          >
            Show all users
          </Link>
        )}
        <div className="flex flex-col md:flex-row justify-between items-center gap-4 bg-muted/20 p-4 rounded-md border border-dashed">
          <div className="relative group w-64">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground group-focus-within:text-primary transition-colors" />
            <Input
              placeholder="Search Users..."
              className="pl-9 h-9 border rounded-lg bg-background focus-visible:ring-primary/20"
              value={userSearch}
              onChange={(e) => {
                setUserSearch(e.target.value);
              }}
            />
          </div>
          <div className="flex gap-2">
            <Badge variant="secondary" className="font-bold">
              Showing {filteredUsers.length} of {adminStats.totalUsers} Users
            </Badge>
            <Badge className="bg-primary/10 text-primary border-primary/20 font-bold">
              {adminStats.verifiedSellers} Verified
            </Badge>
          </div>
        </div>
        <Card className="border overflow-hidden bg-card/30 backdrop-blur-sm">
          <Table>
            <TableHeader className="bg-muted/50">
              <TableRow>
                <TableHead className="text-xs font-medium py-4">
                  Identity
                </TableHead>
                <TableHead className="text-xs font-medium py-4">Role</TableHead>
                <TableHead className="text-xs font-medium py-4">
                  Verification
                </TableHead>
                <TableHead className="text-xs font-medium py-4">
                  Joined
                </TableHead>
                <TableHead className="text-right text-xs font-medium py-4 pr-6">
                  Actions
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filteredUsers.length === 0 ? (
                <TableRow>
                  <TableCell
                    colSpan={5}
                    className="h-32 text-center text-muted-foreground italic font-medium"
                  >
                    No users found matching your search.
                  </TableCell>
                </TableRow>
              ) : (
                filteredUsers.map((p) => (
                  <TableRow
                    key={p._id}
                    className="hover:bg-muted/20 transition-colors"
                  >
                    <TableCell>
                      <div className="flex items-center gap-3">
                        <div className="h-9 w-9 shrink-0 rounded-full bg-primary/10 flex items-center justify-center font-semibold text-primary text-xs border border-primary/20">
                          {p.name?.[0] ?? "?"}
                        </div>
                        <div className="space-y-0.5">
                          <p className="font-bold text-sm flex items-center gap-2">
                            {p.name ?? "Anonymous"}
                            {p.isOnline && (
                              <span
                                className="flex h-2 w-2 rounded-full bg-success animate-pulse"
                                title="Online now"
                                aria-label="Online now"
                                role="status"
                              />
                            )}
                          </p>
                          <p className="text-xs text-muted-foreground font-medium">
                            {p.email}
                          </p>
                          {p.suspendedAt !== undefined && (
                            <div className="space-y-0.5">
                              <Badge variant="destructive">Suspended</Badge>
                              <p className="max-w-56 whitespace-normal break-words text-xs text-muted-foreground">
                                {p.suspensionReason}
                              </p>
                            </div>
                          )}
                        </div>
                      </div>
                    </TableCell>
                    <TableCell>
                      <Badge
                        variant={p.role === "admin" ? "default" : "outline"}
                        className="font-semibold text-xs"
                      >
                        {p.role}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-col gap-1">
                        {p.isVerified ? (
                          <div className="flex items-center gap-1.5 text-success font-bold text-xs">
                            <ShieldCheck className="h-4 w-4" /> Verified
                          </div>
                        ) : (
                          <div className="flex items-center gap-1.5 text-muted-foreground font-bold text-xs opacity-50">
                            <AlertCircle className="h-4 w-4" /> Unverified
                          </div>
                        )}
                        {p.kycStatus === "pending" && (
                          <Badge className="bg-warning/10 text-warning border-warning/20 text-xs font-medium w-fit">
                            KYC Pending
                          </Badge>
                        )}
                      </div>
                    </TableCell>
                    <TableCell className="text-xs font-bold text-muted-foreground">
                      {new Date(p.createdAt).toLocaleDateString()}
                    </TableCell>
                    <TableCell className="text-right pr-6">
                      <div className="flex justify-end gap-2">
                        {p.kycStatus === "pending" && (
                          <Button
                            size="sm"
                            className="h-8 font-semibold text-xs bg-warning text-warning-foreground hover:bg-warning/90 shadow-lg shadow-warning/20"
                            onClick={() => handleReviewKYCClick(p.userId)}
                            disabled={
                              isFetchingKYC && fetchingKycUserId === p.userId
                            }
                          >
                            {isFetchingKYC && fetchingKycUserId === p.userId ? (
                              <LoadingIndicator size="sm" className="mr-2" />
                            ) : (
                              "Review KYC"
                            )}
                          </Button>
                        )}
                        {!p.isVerified && p.kycStatus !== "pending" && (
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-8 border font-semibold text-xs"
                            onClick={() => handleManualVerify(p.userId)}
                            disabled={verifyingUserIds.has(p.userId)}
                          >
                            Verify
                          </Button>
                        )}
                        {p.role === "seller" && (
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-8 border font-semibold text-xs"
                            onClick={() => {
                              setResponseTimeTarget(p);
                            }}
                          >
                            Response time
                          </Button>
                        )}
                        {p.role === "seller" && (
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-8 border font-semibold text-xs"
                            onClick={() => {
                              setVatTarget(p);
                            }}
                          >
                            VAT &amp; type
                          </Button>
                        )}
                        {p.role !== "admin" && (
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-11 border font-semibold text-xs md:h-8"
                            onClick={() => {
                              setSuspensionTargetId(p.userId);
                            }}
                          >
                            {p.suspendedAt === undefined
                              ? "Suspend"
                              : "Restore"}
                          </Button>
                        )}
                        {p.role !== "admin" && p.suspendedAt === undefined && (
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-8 border font-semibold text-xs"
                            onClick={() => {
                              setPromoteTarget(p);
                            }}
                          >
                            Promote
                          </Button>
                        )}
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8"
                          asChild
                        >
                          <Link
                            to={`/profile/${p.userId}`}
                            aria-label={`View public profile of ${p.name ?? p.email ?? "this user"}`}
                          >
                            <ArrowRight
                              aria-hidden="true"
                              className="h-4 w-4"
                            />
                          </Link>
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
          {profilesStatus === "CanLoadMore" && (
            <div className="p-4 border-t bg-muted/20 flex justify-center">
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  loadMoreProfiles(50);
                }}
                className="font-medium text-xs border"
              >
                Load More Users
              </Button>
            </div>
          )}
        </Card>
      </div>
      <KycReviewDialog
        user={kycReviewUser}
        isOpen={!!kycReviewUser}
        onClose={closeKycReview}
        onReview={handleKycReview}
        isProcessing={isKycProcessing || isReviewingDocument}
        rejectionReason={kycRejectionReason}
        setRejectionReason={setKycRejectionReason}
        showFullId={showFullId}
        setShowFullId={setShowFullId}
        registration={registrationReview}
        onReviewDocument={handleReviewDocument}
      />
      <SellerResponseTimeDialog
        user={responseTimeTarget}
        isSaving={isSavingResponseTime}
        onClose={() => {
          setResponseTimeTarget(null);
        }}
        onSave={(responseTime) => {
          void handleSaveResponseTime(responseTime);
        }}
      />
      <SellerVatProfileDialog
        user={vatTarget}
        isSaving={isSavingVat}
        onClose={() => {
          setVatTarget(null);
        }}
        onSave={(values) => {
          void handleSaveVatProfile(values);
        }}
      />
      <SuspendUserDialog
        user={
          (allProfiles as AdminProfile[]).find(
            (p) => p.userId === suspensionTargetId
          ) ?? null
        }
        onClose={() => {
          setSuspensionTargetId(null);
        }}
      />
      <PromoteAdminDialog
        isOpen={!!promoteTarget}
        onClose={closePromotion}
        onConfirm={handlePromote}
        isProcessing={isPromoting}
        targetUser={promoteTarget}
      />
    </AdminLayout>
  );
}
