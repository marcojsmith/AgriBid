import { useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, usePaginatedQuery, useQuery } from "convex/react";
import { api } from "convex/_generated/api";
import type { FunctionReturnType } from "convex/server";
import { ConvexError } from "convex/values";
import { UserCheck } from "lucide-react";
import { toast } from "sonner";

import { AdminLayout } from "@/components/admin/AdminLayout";
import { LoadingIndicator } from "@/components/LoadingIndicator";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { formatSastDate } from "@/lib/dates";
import { getErrorMessage } from "@/lib/utils";

/** One About text waiting for review. */
type BioRow = FunctionReturnType<
  typeof api.admin.sellerBios.listPendingBios
>["page"][number];

/** Rows loaded per page. */
const PAGE_SIZE = 25;

/** Shortest and longest rejection reason the server accepts. */
const MIN_REASON = 3;
const MAX_REASON = 300;

/** Shown when the seller edited the text after the admin opened the page. */
const STALE_BIO_MESSAGE =
  "The seller changed their text. Reload to review the new version.";

/**
 * The message to show for a failed approve or reject. The server refuses a
 * stale `bioSubmittedAt` with a ConvexError that says the text "changed".
 *
 * @param err - The thrown error
 * @param fallback - Message for anything else
 * @returns Text for the toast
 */
function bioErrorMessage(err: unknown, fallback: string): string {
  if (
    err instanceof ConvexError &&
    typeof err.data === "string" &&
    err.data.includes("changed since you opened")
  ) {
    return STALE_BIO_MESSAGE;
  }
  return getErrorMessage(err, fallback);
}

/**
 * The seller's name, linked to their public page when they have one.
 *
 * @param props - Component props
 * @param props.userId - The seller's user id
 * @param props.name - The seller's public name
 * @returns A link or plain text
 */
function SellerName({ userId, name }: { userId: string; name: string }) {
  const slug = useQuery(api.sellers.getSellerSlugByUserId, { userId });
  if (!slug) return <span>{name}</span>;
  return (
    <Link to={`/sellers/${slug}`} className="underline underline-offset-2">
      {name}
    </Link>
  );
}

/**
 * Admin page for seller About text: shows the live text next to the pending
 * edit, and approves it or rejects it with a reason the seller sees.
 *
 * @returns The seller bios page
 */
export default function AdminSellerBios() {
  const [rejecting, setRejecting] = useState<BioRow | null>(null);
  const [reason, setReason] = useState("");
  const [busyUserId, setBusyUserId] = useState<string | null>(null);
  // State lags a render behind a fast double click; the ref does not.
  const inFlight = useRef(false);

  const list = usePaginatedQuery(
    api.admin.sellerBios.listPendingBios,
    {},
    { initialNumItems: PAGE_SIZE }
  );
  const approveBio = useMutation(api.admin.sellerBios.approveBio);
  const rejectBio = useMutation(api.admin.sellerBios.rejectBio);

  const trimmed = reason.trim();
  const reasonError =
    trimmed.length < MIN_REASON
      ? `Give a reason of at least ${String(MIN_REASON)} characters.`
      : trimmed.length > MAX_REASON
        ? `Keep the reason to ${String(MAX_REASON)} characters or fewer.`
        : null;

  const approve = async (row: BioRow): Promise<void> => {
    if (inFlight.current || row.bioSubmittedAt === undefined) return;
    inFlight.current = true;
    setBusyUserId(row.userId);
    try {
      await approveBio({
        userId: row.userId,
        bioSubmittedAt: row.bioSubmittedAt,
      });
      toast.success("About text approved");
    } catch (err) {
      toast.error(bioErrorMessage(err, "Couldn't approve the About text"));
    } finally {
      inFlight.current = false;
      setBusyUserId(null);
    }
  };

  const reject = async (): Promise<void> => {
    if (
      !rejecting ||
      inFlight.current ||
      reasonError !== null ||
      rejecting.bioSubmittedAt === undefined
    ) {
      return;
    }
    inFlight.current = true;
    setBusyUserId(rejecting.userId);
    try {
      await rejectBio({
        userId: rejecting.userId,
        reason: trimmed,
        bioSubmittedAt: rejecting.bioSubmittedAt,
      });
      toast.success("About text rejected");
      setRejecting(null);
    } catch (err) {
      const message = bioErrorMessage(err, "Couldn't reject the About text");
      toast.error(message);
      // Keep the typed reason for any error the admin can retry; a changed
      // text needs a fresh look first.
      if (message === STALE_BIO_MESSAGE) setRejecting(null);
    } finally {
      inFlight.current = false;
      setBusyUserId(null);
    }
  };

  const openReject = (row: BioRow): void => {
    setReason("");
    setRejecting(row);
  };

  return (
    <AdminLayout
      title="Seller bios"
      subtitle="About text waiting for review, oldest first"
    >
      {list.status === "LoadingFirstPage" ? (
        <div className="flex justify-center p-8">
          <LoadingIndicator />
        </div>
      ) : list.results.length === 0 ? (
        <div className="flex h-40 flex-col items-center justify-center gap-2 text-muted-foreground">
          <UserCheck className="h-8 w-8 opacity-20" aria-hidden="true" />
          <p className="text-xs font-medium">
            No About text waiting for review
          </p>
        </div>
      ) : (
        <ul className="divide-y divide-border border-y border-border">
          {list.results.map((row) => (
            <li key={row.userId} className="space-y-3 py-4">
              <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                <h2 className="text-base font-semibold">
                  <SellerName userId={row.userId} name={row.publicName} />
                </h2>
                {row.bioSubmittedAt !== undefined && (
                  <p className="text-xs text-muted-foreground">
                    Submitted {formatSastDate(row.bioSubmittedAt)}
                  </p>
                )}
              </div>
              <div>
                <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Live text
                </h3>
                <p className="mt-1 whitespace-pre-wrap break-words text-sm text-muted-foreground">
                  {row.currentBio ?? "Nothing is live yet."}
                </p>
              </div>
              <div className="rounded-md border border-primary/30 bg-primary-soft p-3">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-primary">
                  New text, waiting for review
                </h3>
                <p className="mt-1 whitespace-pre-wrap break-words text-sm">
                  {row.bioPending}
                </p>
              </div>
              {row.bioSubmittedAt === undefined && (
                <p className="text-xs text-muted-foreground">
                  This text has no submit time, so it can't be reviewed here.
                </p>
              )}
              <div className="flex flex-col gap-2 sm:flex-row sm:justify-end">
                <Button
                  variant="outline"
                  className="min-h-11 sm:min-h-9"
                  disabled={
                    busyUserId !== null || row.bioSubmittedAt === undefined
                  }
                  onClick={() => {
                    openReject(row);
                  }}
                >
                  Reject
                </Button>
                <Button
                  className="min-h-11 sm:min-h-9"
                  disabled={
                    busyUserId !== null || row.bioSubmittedAt === undefined
                  }
                  onClick={() => {
                    void approve(row);
                  }}
                >
                  {busyUserId === row.userId && !rejecting && (
                    <LoadingIndicator size="sm" className="mr-2" />
                  )}
                  Approve
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}

      {list.status === "CanLoadMore" && (
        <div className="mt-4 flex justify-center">
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              list.loadMore(PAGE_SIZE);
            }}
          >
            Load more
          </Button>
        </div>
      )}

      <Dialog
        open={rejecting !== null}
        onOpenChange={(open) => {
          if (!open && busyUserId === null) setRejecting(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Reject About text</DialogTitle>
            <DialogDescription>
              {rejecting &&
                `${rejecting.publicName}'s new text stays unpublished.`}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1">
            <Label htmlFor="bio-reject-reason">Reason</Label>
            <Textarea
              id="bio-reject-reason"
              rows={4}
              maxLength={MAX_REASON}
              value={reason}
              aria-describedby="bio-reject-help"
              onChange={(event) => {
                setReason(event.target.value);
              }}
            />
            <p id="bio-reject-help" className="text-xs text-muted-foreground">
              The seller sees this. {String(trimmed.length)}/
              {String(MAX_REASON)}
            </p>
            {reason !== "" && reasonError && (
              <p role="alert" className="text-xs text-destructive">
                {reasonError}
              </p>
            )}
          </div>
          <DialogFooter className="gap-2">
            <Button
              variant="outline"
              disabled={busyUserId !== null}
              onClick={() => {
                setRejecting(null);
              }}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              disabled={busyUserId !== null || reasonError !== null}
              onClick={() => {
                void reject();
              }}
            >
              {busyUserId !== null && (
                <LoadingIndicator size="sm" className="mr-2" />
              )}
              Reject text
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </AdminLayout>
  );
}
