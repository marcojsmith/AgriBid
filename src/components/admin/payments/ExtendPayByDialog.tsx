import { useRef, useState, type SyntheticEvent } from "react";
import { useMutation } from "convex/react";
import { api } from "convex/_generated/api";
import type { FunctionReturnType } from "convex/server";
import { toast } from "sonner";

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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { formatSastWeekday } from "@/lib/dates";
import { getErrorMessage } from "@/lib/utils";

import {
  DAY_MS,
  parseSastDateKey,
  sastDateKey,
} from "../../../../convex/lib/sastDay";
import {
  MAX_PAY_BY_EXTENSION_REASON_LENGTH,
  PAY_BY_EXTENSION_MAX_DAYS,
} from "../../../../convex/constants";

/** One won-lot payment in the queue. */
type PaymentRow = FunctionReturnType<
  typeof api.admin.lotPayments.listLotPayments
>["page"][number];

interface ExtendPayByDialogProps {
  /** The live row; only an awaiting one can be given more time. */
  row: PaymentRow;
  /** The current time (ms), for the date limits. */
  now: number;
  onClose: () => void;
}

/**
 * Asks for a later pay-by day and the reason for it. The server checks both
 * again; the buyer is told the date and never the reason.
 *
 * @param props - Component props
 * @param props.row - The payment to move
 * @param props.now - The current time
 * @param props.onClose - Called when the dialog should close
 * @returns The dialog, open while mounted
 */
export function ExtendPayByDialog({
  row,
  now,
  onClose,
}: ExtendPayByDialogProps) {
  const extend = useMutation(api.admin.lotPayments.extendLotPayBy);
  const [date, setDate] = useState("");
  const [reason, setReason] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  // State lags a render behind a fast double click; the ref does not.
  const inFlight = useRef(false);

  const min = sastDateKey(Math.max(row.payBy + DAY_MS, now));
  const max = sastDateKey(now + PAY_BY_EXTENSION_MAX_DAYS * DAY_MS);
  const dateOk = date !== "" && date >= min && date <= max;
  const day = (key: string) => formatSastWeekday(parseSastDateKey(key) ?? now);
  const range = `From ${day(min)} to ${day(max)}.`;
  const showRangeError = date !== "" && !dateOk && min <= max;
  const canSave = dateOk && reason.trim() !== "" && !isSaving;

  const submit = async (event: SyntheticEvent): Promise<void> => {
    event.preventDefault();
    if (!canSave || inFlight.current) return;
    inFlight.current = true;
    setIsSaving(true);
    try {
      await extend({ paymentId: row.paymentId, date, reason: reason.trim() });
      toast.success("Pay-by date moved");
      onClose();
    } catch (err) {
      toast.error(getErrorMessage(err, "Couldn't move the pay-by date"));
    } finally {
      inFlight.current = false;
      setIsSaving(false);
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !isSaving) onClose();
      }}
    >
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Allow more time</DialogTitle>
          <DialogDescription>
            {`${row.buyerName ?? row.buyerId} · ${row.reference} · now due ${formatSastWeekday(row.payBy)}. The buyer will be told the new date.`}
          </DialogDescription>
        </DialogHeader>
        <form
          noValidate
          className="space-y-4"
          onSubmit={(event) => {
            void submit(event);
          }}
        >
          <div className="space-y-1.5">
            <Label htmlFor="extend-date">New pay-by date</Label>
            <Input
              id="extend-date"
              type="date"
              required
              min={min}
              max={max}
              value={date}
              aria-invalid={date !== "" && !dateOk}
              aria-describedby={
                showRangeError
                  ? "extend-date-help extend-date-error"
                  : "extend-date-help"
              }
              onChange={(event) => {
                setDate(event.target.value);
              }}
            />
            <p id="extend-date-help" className="text-xs text-muted-foreground">
              {min > max
                ? `This date is already ${String(PAY_BY_EXTENSION_MAX_DAYS)} days or more ahead.`
                : `${range} The buyer has until the end of that day.`}
            </p>
            {showRangeError ? (
              <p
                id="extend-date-error"
                role="alert"
                className="text-xs font-semibold text-destructive"
              >
                {`Choose a date from ${day(min)} to ${day(max)}.`}
              </p>
            ) : null}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="extend-reason">
              Reason (the buyer never sees it)
            </Label>
            <Textarea
              id="extend-reason"
              required
              maxLength={MAX_PAY_BY_EXTENSION_REASON_LENGTH}
              value={reason}
              onChange={(event) => {
                setReason(event.target.value);
              }}
            />
          </div>
          <DialogFooter className="gap-2">
            <Button
              type="button"
              variant="outline"
              className="min-h-11"
              disabled={isSaving}
              onClick={onClose}
            >
              Cancel
            </Button>
            <Button type="submit" className="min-h-11" disabled={!canSave}>
              {isSaving && <LoadingIndicator size="sm" className="mr-2" />}
              Save new date
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
