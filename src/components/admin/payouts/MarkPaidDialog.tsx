import { useEffect, useRef, useState, type SubmitEvent } from "react";
import { useMutation } from "convex/react";
import { api } from "convex/_generated/api";
import { toast } from "sonner";

import { SheetDialogContent } from "@/components/ds/SheetDialogContent";
import { TextField } from "@/components/ds/TextField";
import { Button } from "@/components/ui/button";
import { Dialog, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { useNow } from "@/hooks/useNow";
import { formatRandCents } from "@/lib/currency";
import {
  MAX_PAYOUT_REFERENCE_LENGTH,
  sastDateKey,
  validateMarkPaid,
  type MarkPaidErrors,
} from "@/lib/payouts";
import { getErrorMessage } from "@/lib/utils";

import { PAYOUT_ALREADY_PAID_MESSAGE } from "../../../../convex/constants";
import { lotLabel, type PayoutRow } from "./payoutRow";

/** Why Mark paid closed. */
export type MarkPaidCloseReason = "saved" | "cancelled" | "gone";

interface MarkPaidDialogProps {
  /** The payout being marked paid. */
  row: PayoutRow;
  /**
   * The payout has left the To pay list (another admin marked it paid). The
   * dialog then closes with a notice, unless its own save is running.
   */
  gone: boolean;
  /**
   * Called once the dialog should close: `saved` after a successful save,
   * `gone` when the payout was paid elsewhere, otherwise `cancelled` (Escape,
   * the close button, the scrim). The caller places focus; the dialog does
   * not move it on close.
   */
  onClose: (reason: MarkPaidCloseReason) => void;
}

/**
 * Mark paid (adminlots-r1 `375-mark-paid`): a bottom sheet on a phone, a
 * dialog from `sm`. Shows the lot and what the seller receives, then the
 * transfer date (today in SAST by default; no future dates, none before the
 * day of the buyer's payment) and the required reference (with its length
 * limit). Today and the latest allowed date follow a clock that ticks each
 * minute, so they move on at SAST midnight while it is open; a date the admin
 * picked stays. Sends the SAST date; the server stores the time (ADR 0023).
 * Saves through `markPayoutPaid`, with a toast either way. Escape and the
 * close button cancel unless it is saving; focus stays inside while open.
 * When another admin pays it first, it closes with "Already marked paid".
 *
 * @param props - Component props
 * @param props.row - The payout
 * @param props.gone - Whether it has left the To pay list
 * @param props.onClose - Called to close it, saying why
 * @returns The dialog
 */
export function MarkPaidDialog({ row, gone, onClose }: MarkPaidDialogProps) {
  const markPaid = useMutation(api.admin.sellerPayouts.markPayoutPaid);
  const now = useNow(60_000);
  const today = sastDateKey(now);
  // Today until the admin picks a date.
  const [picked, setPicked] = useState<string | null>(null);
  const date = picked ?? today;
  const [reference, setReference] = useState("");
  const [errors, setErrors] = useState<MarkPaidErrors>({});
  const [busy, setBusy] = useState(false);
  // State lags a render behind a fast double submit; the ref does not.
  const inFlight = useRef(false);
  // Set once the dialog has asked to close as "gone", so the notice shows once.
  const closedAsGone = useRef(false);

  /** Paid elsewhere: one notice, then close so the panel moves focus on. */
  const closeAsGone = () => {
    if (closedAsGone.current) return;
    closedAsGone.current = true;
    toast.info(`Already marked paid: ${lotLabel(row)}`);
    onClose("gone");
  };

  // Paid elsewhere while open. Its own save also removes the row (the live
  // list can update before the mutation resolves), so wait while saving: a
  // save that loses the race fails with "already marked paid" and closes the
  // same way from there.
  useEffect(() => {
    if (!gone || busy || closedAsGone.current) return;
    closedAsGone.current = true;
    toast.info(`Already marked paid: ${lotLabel(row)}`);
    onClose("gone");
  }, [gone, busy, row, onClose]);

  const submit = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (inFlight.current) return;
    const found = validateMarkPaid({
      date,
      reference,
      confirmedAt: row.confirmedAt,
      now: Date.now(),
    });
    setErrors(found);
    if (found.date || found.reference) return;

    inFlight.current = true;
    setBusy(true);
    try {
      await markPaid({
        lotId: row.lotId,
        paidOn: date,
        reference: reference.trim(),
      });
      toast.success(`Payout to ${row.sellerName} marked paid`);
      onClose("saved");
    } catch (err) {
      const message = getErrorMessage(err, "Couldn't mark the payout paid");
      // Another admin got there first: the same single notice as when the row
      // leaves the list, never an error as well.
      if (message === PAYOUT_ALREADY_PAID_MESSAGE) closeAsGone();
      else toast.error(message);
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose("cancelled");
      }}
    >
      <SheetDialogContent
        onCloseAutoFocus={(event) => {
          // The panel returns focus to the opener, or the next row after a save.
          event.preventDefault();
        }}
      >
        <DialogTitle className="pr-8 font-sans text-xl">Mark paid</DialogTitle>
        <DialogDescription className="text-body text-foreground">
          {lotLabel(row)}
        </DialogDescription>
        <div className="flex items-baseline justify-between gap-4 border-b border-border pb-3">
          <span className="text-body">Seller receives</span>
          <span className="num text-section font-bold whitespace-nowrap">
            {formatRandCents(row.payout)}
          </span>
        </div>
        <form
          noValidate
          onSubmit={(event) => {
            void submit(event);
          }}
        >
          <TextField
            id="payout-paid-date"
            type="date"
            label="Date paid"
            value={date}
            onChange={setPicked}
            min={sastDateKey(row.confirmedAt)}
            max={today}
            error={errors.date}
          />
          <TextField
            id="payout-reference"
            label="Transfer reference"
            value={reference}
            onChange={setReference}
            maxLength={MAX_PAYOUT_REFERENCE_LENGTH}
            autoComplete="off"
            hint={`Required. Up to ${String(MAX_PAYOUT_REFERENCE_LENGTH)} characters (${String(reference.length)}/${String(MAX_PAYOUT_REFERENCE_LENGTH)}).`}
            error={errors.reference}
          />
          <Button
            type="submit"
            disabled={busy}
            aria-busy={busy}
            className="mt-1 min-h-12 w-full"
          >
            {busy ? "Saving…" : "Mark paid"}
          </Button>
        </form>
      </SheetDialogContent>
    </Dialog>
  );
}
