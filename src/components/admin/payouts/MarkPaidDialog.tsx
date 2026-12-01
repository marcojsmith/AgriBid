import { useRef, useState, type SubmitEvent } from "react";
import { useMutation } from "convex/react";
import { api } from "convex/_generated/api";
import { toast } from "sonner";

import { SheetDialogContent } from "@/components/ds/SheetDialogContent";
import { TextField } from "@/components/ds/TextField";
import { Button } from "@/components/ui/button";
import { Dialog, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { formatRandCents } from "@/lib/currency";
import {
  MAX_PAYOUT_REFERENCE_LENGTH,
  sastDateKey,
  validateMarkPaid,
  type MarkPaidErrors,
} from "@/lib/payouts";
import { getErrorMessage } from "@/lib/utils";

import { lotLabel, type PayoutRow } from "./payoutRow";

interface MarkPaidDialogProps {
  /** The payout being marked paid. */
  row: PayoutRow;
  /**
   * Called once the dialog should close: `saved` after a successful save,
   * otherwise it was cancelled (Escape, the close button, the scrim). The
   * caller places focus; the dialog does not move it on close.
   */
  onClose: (saved: boolean) => void;
}

/**
 * Mark paid (adminlots-r1 `375-mark-paid`): a bottom sheet on a phone, a
 * dialog from `sm`. Shows the lot and what the seller receives, then the
 * transfer date (today in SAST by default; no future dates, none before the
 * day of the buyer's payment) and the required reference (with its length
 * limit). Sends the SAST date; the server stores the time (ADR 0023). Saves
 * through `markPayoutPaid`, with a toast either way. Escape and the close
 * button cancel unless it is saving; focus stays inside while open.
 *
 * @param props - Component props
 * @param props.row - The payout
 * @param props.onClose - Called to close it, saying whether it saved
 * @returns The dialog
 */
export function MarkPaidDialog({ row, onClose }: MarkPaidDialogProps) {
  const markPaid = useMutation(api.admin.sellerPayouts.markPayoutPaid);
  const [now] = useState(() => Date.now());
  const [date, setDate] = useState(() => sastDateKey(now));
  const [reference, setReference] = useState("");
  const [errors, setErrors] = useState<MarkPaidErrors>({});
  const [busy, setBusy] = useState(false);
  // State lags a render behind a fast double submit; the ref does not.
  const inFlight = useRef(false);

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
      onClose(true);
    } catch (err) {
      toast.error(getErrorMessage(err, "Couldn't mark the payout paid"));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose(false);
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
            onChange={setDate}
            min={sastDateKey(row.confirmedAt)}
            max={sastDateKey(now)}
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
