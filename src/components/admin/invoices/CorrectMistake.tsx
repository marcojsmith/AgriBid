import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { toast } from "sonner";
import { api } from "convex/_generated/api";

import { BottomSheet } from "@/components/ds/BottomSheet";
import { SegmentedControl } from "@/components/ds/SegmentedControl";
import { TextField } from "@/components/ds/TextField";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { formatCurrency } from "@/lib/currency";
import { adminInvoicePath, parseCreditAmount } from "@/lib/invoices";
import { getErrorMessage } from "@/lib/utils";

type AdminDocument = NonNullable<
  FunctionReturnType<typeof api.admin.invoices.getDocument>
>;

/** The backend's limit on a credit note reason. */
const MAX_REASON_LENGTH = 500;

const KINDS = [
  { value: "amount", label: "Amount" },
  { value: "cancelled", label: "Cancelled sale" },
] as const;

/**
 * The form of a new credit note.
 *
 * @param props - Component props
 * @param props.doc - The invoice
 * @param props.open - Whether the sheet shows
 * @param props.onClose - Closes it
 * @returns The sheet
 */
function CreditSheet({
  doc,
  open,
  onClose,
}: {
  doc: AdminDocument;
  open: boolean;
  onClose: () => void;
}) {
  const issue = useMutation(api.admin.invoices.issueCreditNote);
  const navigate = useNavigate();
  const [kind, setKind] = useState<(typeof KINDS)[number]["value"]>("amount");
  const [amountText, setAmountText] = useState("");
  const [reason, setReason] = useState("");
  const [amountError, setAmountError] = useState<string>();
  const [reasonError, setReasonError] = useState<string>();
  const [failure, setFailure] = useState<string>();
  const [busy, setBusy] = useState(false);
  const left = formatCurrency(doc.remainingExVat);

  const submit = async () => {
    setFailure(undefined);
    let amount: number | undefined;
    let badAmount: string | undefined;
    if (kind === "amount") {
      const parsed = parseCreditAmount(amountText);
      if (parsed === null)
        badAmount = "Enter an amount above zero, to the cent.";
      else if (parsed > doc.remainingExVat) {
        badAmount = `At most ${left} is left on this invoice.`;
      } else amount = parsed;
    }
    const badReason = reason.trim() === "" ? "Give a reason." : undefined;
    setAmountError(badAmount);
    setReasonError(badReason);
    if (badAmount !== undefined || badReason !== undefined) return;
    setBusy(true);
    try {
      const created = await issue({
        documentId: doc.documentId,
        kind,
        ...(amount !== undefined && { amountExVat: amount }),
        reason: reason.trim(),
      });
      toast.success(`Credit note ${created.number} issued.`);
      onClose();
      void navigate(adminInvoicePath(created.documentId));
    } catch (err) {
      setFailure(getErrorMessage(err, "Couldn't issue the credit note."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <BottomSheet
      open={open}
      onOpenChange={(next) => {
        if (!next && !busy) onClose();
      }}
      title="Credit note"
      actions={
        <>
          <Button
            variant="outline"
            className="flex-1"
            disabled={busy}
            onClick={onClose}
          >
            Back
          </Button>
          <Button
            className="flex-1"
            disabled={busy}
            onClick={() => {
              void submit();
            }}
          >
            {busy ? "Issuing…" : "Issue credit note"}
          </Button>
        </>
      }
    >
      <p className="mb-3 text-sm text-muted-foreground">
        It reduces {doc.number}, can&apos;t be undone, and changes no payment or
        payout.
      </p>
      <SegmentedControl
        ariaLabel="What happened"
        value={kind}
        onChange={setKind}
        options={KINDS}
        className="mb-3 flex w-full"
        optionClassName="flex-1"
      />
      {kind === "amount" ? (
        <TextField
          id="credit-amount"
          label="Amount excl. VAT"
          value={amountText}
          onChange={setAmountText}
          inputMode="decimal"
          hint={`At most ${left}.`}
          error={amountError}
        />
      ) : (
        <p className="mb-3.5 text-body">
          Takes off everything left: {left} excl. VAT, plus its VAT.
        </p>
      )}
      <Label htmlFor="credit-reason" className="mb-1 block font-semibold">
        Reason (printed on the credit note)
      </Label>
      <Textarea
        id="credit-reason"
        value={reason}
        maxLength={MAX_REASON_LENGTH}
        rows={3}
        aria-invalid={reasonError ? true : undefined}
        aria-describedby={reasonError ? "credit-reason-error" : undefined}
        onChange={(e) => {
          setReason(e.target.value);
        }}
      />
      {reasonError ? (
        <p
          id="credit-reason-error"
          role="alert"
          className="mt-1 text-sm font-semibold text-destructive"
        >
          {reasonError}
        </p>
      ) : null}
      {failure ? (
        <p role="alert" className="mt-2 text-sm font-semibold text-destructive">
          {failure}
        </p>
      ) : null}
    </BottomSheet>
  );
}

/**
 * The confirmation of a corrected invoice.
 *
 * @param props - Component props
 * @param props.doc - The invoice
 * @param props.open - Whether the sheet shows
 * @param props.onClose - Closes it
 * @returns The sheet
 */
function CorrectedSheet({
  doc,
  open,
  onClose,
}: {
  doc: AdminDocument;
  open: boolean;
  onClose: () => void;
}) {
  const issue = useMutation(api.admin.invoices.issueCorrectedInvoice);
  const navigate = useNavigate();
  const [failure, setFailure] = useState<string>();
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setFailure(undefined);
    setBusy(true);
    try {
      const created = await issue({ documentId: doc.documentId });
      toast.success(`Corrected invoice ${created.number} issued.`);
      onClose();
      void navigate(adminInvoicePath(created.documentId));
    } catch (err) {
      setFailure(getErrorMessage(err, "Couldn't issue the corrected invoice."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <BottomSheet
      open={open}
      onOpenChange={(next) => {
        if (!next && !busy) onClose();
      }}
      title="Corrected invoice"
      actions={
        <>
          <Button
            variant="outline"
            className="flex-1"
            disabled={busy}
            onClick={onClose}
          >
            Back
          </Button>
          <Button
            className="flex-1"
            disabled={busy}
            onClick={() => {
              void submit();
            }}
          >
            {busy ? "Issuing…" : "Issue corrected invoice"}
          </Button>
        </>
      }
    >
      <p className="text-body">
        Issues a new number with today&apos;s name, address and VAT No. Amounts
        stay the same. {doc.number} is then marked replaced.
      </p>
      {failure ? (
        <p role="alert" className="mt-2 text-sm font-semibold text-destructive">
          {failure}
        </p>
      ) : null}
    </BottomSheet>
  );
}

/**
 * "Correct a mistake" under an invoice: a credit note or a corrected invoice,
 * whichever the invoice still allows. Nothing when neither.
 *
 * @param props - Component props
 * @param props.doc - The document with what can be done to it
 * @returns The section
 */
export function CorrectMistake({ doc }: { doc: AdminDocument }) {
  const [sheet, setSheet] = useState<"credit" | "corrected" | null>(null);
  if (!doc.canCredit && !doc.canCorrect) return null;
  const close = () => {
    setSheet(null);
  };
  return (
    <section aria-labelledby="correct-mistake-heading" className="print:hidden">
      <h2
        id="correct-mistake-heading"
        className="mt-6 font-display text-xl font-semibold"
      >
        Correct a mistake
      </h2>
      {doc.canCredit ? (
        <Button
          variant="outline"
          className="mt-3 h-auto min-h-12 w-full whitespace-normal"
          onClick={() => {
            setSheet("credit");
          }}
        >
          Credit note: amount or cancelled sale
        </Button>
      ) : null}
      {doc.canCorrect ? (
        <Button
          variant="outline"
          className="mt-3 h-auto min-h-12 w-full whitespace-normal"
          onClick={() => {
            setSheet("corrected");
          }}
        >
          Corrected invoice: wrong name, address or VAT No.
        </Button>
      ) : null}
      {sheet === "credit" ? (
        <CreditSheet doc={doc} open onClose={close} />
      ) : null}
      {sheet === "corrected" ? (
        <CorrectedSheet doc={doc} open onClose={close} />
      ) : null}
    </section>
  );
}
