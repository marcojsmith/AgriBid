import { useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useMutation, useQuery } from "convex/react";
import { Clock } from "lucide-react";
import { api } from "convex/_generated/api";
import type { Id } from "convex/_generated/dataModel";

import { AmountRows } from "@/components/ds/AmountRows";
import { BackLink } from "@/components/ds/LotNav";
import { BottomSheet } from "@/components/ds/BottomSheet";
import { showToast } from "@/components/ds/showToast";
import { LotHeader } from "@/components/my-listings/LotHeader";
import { ReservePill } from "@/components/ds/ReservePill";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useNow } from "@/hooks/useNow";
import { formatRand } from "@/lib/currency";
import { formatSastDate } from "@/lib/dates";
import { LISTINGS_PATH } from "@/lib/myListings";
import { getErrorMessage } from "@/lib/utils";

/** Which confirm sheet is open. */
type Decision = "accept" | "decline";

/** Shown when the 48 hours ran out before the seller decided. */
const EXPIRED_MESSAGE = "The 48 hours had passed, so the lot is unsold.";

/**
 * The seller's 48-hour decision on a lot that closed below its reserve
 * (`/dashboard/listings/:lotId/review`, mylistings-r1 "decision"): the top bid
 * against the seller's reserve, the deadline, and Accept or Decline, each
 * behind a confirm sheet. Uses the existing `acceptTopBid` / `declineTopBid`
 * mutations (owner and deadline checked on the server; accept passes the
 * amount shown so a changed top bid is refused).
 *
 * @returns The page
 */
export default function ReviewTopBid() {
  const { lotId } = useParams<{ lotId: string }>();
  const navigate = useNavigate();
  const now = useNow(30_000);
  const row = useQuery(
    api.myListings.getMyLot,
    lotId ? { lotId: lotId as Id<"lots"> } : "skip"
  );
  const acceptTopBid = useMutation(api.auctions.acceptTopBid);
  const declineTopBid = useMutation(api.auctions.declineTopBid);
  const [pending, setPending] = useState<Decision | null>(null);
  const [busy, setBusy] = useState(false);

  const back = <BackLink to={LISTINGS_PATH}>My listings</BackLink>;
  const heading = (
    <h1 className="font-display text-title-lg leading-tight font-semibold">
      Review top bid
    </h1>
  );

  if (row === undefined) {
    return (
      <div className="mx-auto max-w-form">
        {back}
        {heading}
        <div role="status" aria-label="Loading" className="mt-4 space-y-3">
          <Skeleton className="h-20 w-full" />
          <Skeleton className="h-24 w-full" />
        </div>
      </div>
    );
  }

  if (row?.status !== "under_consideration") {
    return (
      <div className="mx-auto max-w-form">
        {back}
        {heading}
        <p className="mt-4 text-body">
          This lot isn&apos;t waiting for your decision.
        </p>
      </div>
    );
  }

  const deadline = row.considerationDeadline;
  const timeUp = deadline !== undefined && now >= deadline;
  const amount = row.currentPrice;

  const confirm = async () => {
    if (!pending || busy) return;
    setBusy(true);
    try {
      if (pending === "accept") {
        const result = await acceptTopBid({
          lotId: row.lotId,
          expectedAmount: amount,
        });
        if (result.status === "pending_review") {
          showToast("This lot needs an admin to review the bids.");
          void navigate(LISTINGS_PATH);
          return;
        }
        showToast(
          result.expired ? EXPIRED_MESSAGE : `Sold for ${formatRand(amount)}.`
        );
      } else {
        const result = await declineTopBid({ lotId: row.lotId });
        showToast(
          result.expired
            ? EXPIRED_MESSAGE
            : "Top bid declined. The lot is unsold."
        );
      }
      void navigate(`${LISTINGS_PATH}?filter=closed`);
    } catch (error) {
      setBusy(false);
      showToast(
        getErrorMessage(error, "Couldn't save your decision. Try again."),
        "error"
      );
    }
  };

  return (
    <div className="mx-auto max-w-form">
      {back}
      {heading}
      <LotHeader
        title={row.title}
        sub={row.auctionTitle}
        photo={row.photo}
        pill={<ReservePill state="not-met" />}
      />
      <AmountRows
        className="mt-2"
        rows={[
          { label: "Top bid", amount },
          { label: "Your reserve", amount: row.reservePrice },
        ]}
      />
      {deadline !== undefined ? (
        <p className="mt-3 flex items-center gap-1.5 text-body text-warn-fg">
          <Clock aria-hidden="true" className="size-4 shrink-0" />
          <span>
            Decide by{" "}
            <span className="font-semibold">{formatSastDate(deadline)}</span>
          </span>
        </p>
      ) : null}
      <p className="mt-1 text-body">
        You have 48 hours from close. If you don&apos;t accept, the lot stays
        unsold.
      </p>
      {timeUp ? (
        <p className="mt-4 text-body text-muted-foreground">
          The time to decide has passed. This lot will be marked unsold.
        </p>
      ) : (
        <div className="mt-4 grid grid-cols-2 gap-2">
          <Button
            onClick={() => {
              setPending("accept");
            }}
          >
            Accept top bid
          </Button>
          <Button
            variant="outline"
            onClick={() => {
              setPending("decline");
            }}
          >
            Decline
          </Button>
        </div>
      )}

      <BottomSheet
        open={pending !== null}
        onOpenChange={(open) => {
          if (!open && !busy) setPending(null);
        }}
        title={
          pending === "accept"
            ? `Accept ${formatRand(amount)}?`
            : "Decline the top bid?"
        }
        actions={
          <>
            <Button
              variant="outline"
              className="flex-1"
              disabled={busy}
              onClick={() => {
                setPending(null);
              }}
            >
              Back
            </Button>
            <Button
              className="flex-1"
              disabled={busy}
              onClick={() => {
                void confirm();
              }}
            >
              {busy
                ? "Saving…"
                : pending === "accept"
                  ? "Accept bid"
                  : "Decline bid"}
            </Button>
          </>
        }
      >
        <p className="text-body">
          {pending === "accept"
            ? "The lot will be sold. The buyer will be asked to pay."
            : "The lot will move to Unsold."}
        </p>
      </BottomSheet>
    </div>
  );
}
