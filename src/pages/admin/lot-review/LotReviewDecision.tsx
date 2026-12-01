import { useState, type SubmitEvent } from "react";
import { usePaginatedQuery } from "convex/react";
import { api } from "convex/_generated/api";
import type { Id } from "convex/_generated/dataModel";
import { Flag } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { formatSastWeekday } from "@/lib/dates";

import { MAX_REJECTION_REASON_LENGTH } from "../../../../convex/constants";

type Decision =
  | { kind: "approve"; draftAuctionId?: Id<"auctions"> }
  | { kind: "return"; reason: string };
const QUICK_REASONS = [
  ["Blurred photo", "Replace the blurred photo with a sharp, readable one."],
  ["Wrong angle", "Retake the photo from the requested angle."],
  ["Missing detail", "Add the missing detail before sending this lot again."],
] as const;
const SALE_PAGE_SIZE = 25;

/**
 * Approval and seller-visible return forms for one review snapshot.
 * @param root0 - Decision form properties.
 * @param root0.kind - The decision being made.
 * @param root0.title - The lot title.
 * @param root0.flags - Labels of flagged photos.
 * @param root0.busy - Whether the decision is being saved.
 * @param root0.restoreFocus - Returns focus to the opener.
 * @param root0.onClose - Closes the form.
 * @param root0.onSubmit - Saves the selected decision.
 * @returns The decision dialog or phone sheet.
 */
export function LotReviewDecision({
  kind,
  title,
  flags,
  busy,
  restoreFocus,
  onClose,
  onSubmit,
}: {
  kind: Decision["kind"];
  title: string;
  flags: string[];
  busy: boolean;
  restoreFocus: () => void;
  onClose: () => void;
  onSubmit: (decision: Decision) => void;
}) {
  const [reason, setReason] = useState("");
  const [saleId, setSaleId] = useState("");
  const sales = usePaginatedQuery(
    api.admin.lots.listDraftSales,
    kind === "approve" ? {} : "skip",
    { initialNumItems: SALE_PAGE_SIZE }
  );
  const auctionId = sales.results.find((sale) => sale._id === saleId)?._id;
  const sellerReason =
    reason.trim() +
    (flags.length > 0 ? `\n\nFlagged photos: ${flags.join(", ")}.` : "");
  const canSubmit =
    kind === "approve"
      ? saleId === "" || auctionId !== undefined
      : reason.trim() !== "" &&
        sellerReason.length <= MAX_REJECTION_REASON_LENGTH;
  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy || !canSubmit) return;
    onSubmit(
      kind === "approve"
        ? {
            kind,
            ...(auctionId !== undefined && { draftAuctionId: auctionId }),
          }
        : { kind, reason: sellerReason }
    );
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <DialogContent
        className="max-h-[90dvh] gap-3 overflow-y-auto rounded-md bg-card p-5 sm:max-w-md max-sm:inset-x-0 max-sm:top-auto max-sm:bottom-0 max-sm:max-w-none max-sm:translate-x-0 max-sm:translate-y-0 max-sm:rounded-b-none max-sm:px-4 max-sm:pt-3 motion-reduce:animate-none"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          restoreFocus();
        }}
      >
        <div
          aria-hidden="true"
          className="mx-auto h-1 w-9 rounded-full bg-border sm:hidden"
        />
        <DialogTitle className="pr-8 font-sans text-xl">
          {kind === "approve" ? "Approve lot" : "Return lot"}
        </DialogTitle>
        <DialogDescription className="font-semibold text-foreground">
          {title}
        </DialogDescription>
        <form onSubmit={submit} className="space-y-3">
          {kind === "approve" ? (
            <div className="space-y-1.5">
              <Label htmlFor="draft-sale">
                Add to a draft sale{" "}
                <span className="font-normal text-muted-foreground">
                  Optional
                </span>
              </Label>
              <select
                id="draft-sale"
                className="w-full min-h-11 rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-2 focus-visible:outline-ring md:min-h-9"
                value={saleId}
                disabled={busy}
                onChange={(event) => {
                  setSaleId(event.target.value);
                }}
              >
                <option value="">Choose later</option>
                {sales.results.map((sale) => (
                  <option key={sale._id} value={sale._id}>
                    {sale.title} · {formatSastWeekday(sale.startTime)}
                  </option>
                ))}
              </select>
              {sales.status === "CanLoadMore" && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    sales.loadMore(SALE_PAGE_SIZE);
                  }}
                >
                  Load more sales
                </Button>
              )}
              {(sales.status === "LoadingFirstPage" ||
                sales.status === "LoadingMore") && (
                <p role="status" className="text-xs text-muted-foreground">
                  Loading draft sales…
                </p>
              )}
              {saleId !== "" && !auctionId && (
                <p role="alert" className="text-sm text-destructive">
                  That draft sale is unavailable. Choose another sale or approve
                  only.
                </p>
              )}
            </div>
          ) : (
            <>
              {flags.length > 0 && (
                <ul
                  className="space-y-1 rounded bg-warning/15 p-2 text-sm text-warning"
                  aria-label="Flagged photos"
                >
                  {flags.map((flag) => (
                    <li key={flag} className="flex items-center gap-2">
                      <Flag className="size-4 shrink-0" aria-hidden="true" />
                      {flag} photo flagged
                    </li>
                  ))}
                </ul>
              )}
              <fieldset>
                <legend className="mb-1 text-sm font-medium">
                  Quick reasons
                </legend>
                <div className="flex flex-wrap gap-2">
                  {QUICK_REASONS.map(([label, message]) => (
                    <Button
                      type="button"
                      key={label}
                      size="sm"
                      variant="outline"
                      className="min-h-11 px-2 aria-pressed:border-primary aria-pressed:bg-primary-soft sm:min-h-8"
                      aria-pressed={reason.includes(message)}
                      disabled={busy}
                      onClick={() => {
                        setReason((text) =>
                          text.includes(message)
                            ? text.replace(message, "").trim()
                            : [text.trim(), message].filter(Boolean).join(" ")
                        );
                      }}
                    >
                      {label}
                    </Button>
                  ))}
                </div>
              </fieldset>
              <div className="space-y-1.5">
                <Label htmlFor="return-reason">
                  Reason for the seller{" "}
                  <span className="font-normal text-muted-foreground">
                    Required
                  </span>
                </Label>
                <Textarea
                  id="return-reason"
                  required
                  rows={3}
                  maxLength={MAX_REJECTION_REASON_LENGTH}
                  aria-describedby="return-reason-help"
                  value={reason}
                  disabled={busy}
                  onChange={(event) => {
                    setReason(event.target.value);
                  }}
                />
                <p
                  id="return-reason-help"
                  className="text-xs text-muted-foreground"
                >
                  The seller sees this reason and any flagged photos.
                </p>
                {sellerReason.length > MAX_REJECTION_REASON_LENGTH && (
                  <p role="alert" className="text-sm text-destructive">
                    Keep the reason and photo list to{" "}
                    {MAX_REJECTION_REASON_LENGTH} characters.
                  </p>
                )}
              </div>
            </>
          )}
          <div className="flex justify-end pt-1">
            <Button
              type="submit"
              disabled={busy || !canSubmit}
              className="min-h-11 w-full sm:min-h-9 sm:w-auto"
            >
              {kind === "approve"
                ? busy
                  ? "Approving…"
                  : "Approve lot"
                : busy
                  ? "Returning…"
                  : "Return to seller"}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
