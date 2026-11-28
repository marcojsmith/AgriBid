import { useState, type SyntheticEvent } from "react";
import { RadioGroup } from "radix-ui";

import { BottomSheet } from "@/components/ds/BottomSheet";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { REPORT_REASON_OPTIONS } from "@/lib/profile-utils";
import type { ReportReason } from "@/types/profile";

const FORM_ID = "report-seller-form";

/** Longest "tell us more" text the server accepts. */
export const REPORT_DETAILS_MAX_LENGTH = 1000;

interface ReportSellerSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The seller's public name, shown under the title. */
  sellerName: string;
  /** True while the report is being sent. */
  busy: boolean;
  /** Called with the reason and the trimmed details (undefined when empty). */
  onSubmit: (reason: ReportReason, details: string | undefined) => void;
}

interface FormProps {
  sellerName: string;
  onSubmit: ReportSellerSheetProps["onSubmit"];
}

/**
 * The form body. It mounts only while the sheet is open, so closing the sheet
 * resets the reason and the text. Exported so the design-system page can show
 * the sheet's content in place.
 *
 * @param props - Component props
 * @param props.sellerName - The seller's public name
 * @param props.onSubmit - Called with the reason and details
 * @returns The form
 */
export function ReportSellerForm({ sellerName, onSubmit }: FormProps) {
  const [reason, setReason] = useState<ReportReason>(
    REPORT_REASON_OPTIONS[0]?.value ?? "other"
  );
  const [details, setDetails] = useState("");

  const handleSubmit = (event: SyntheticEvent) => {
    event.preventDefault();
    const trimmed = details.trim();
    onSubmit(reason, trimmed === "" ? undefined : trimmed);
  };

  return (
    <form id={FORM_ID} onSubmit={handleSubmit} className="flex flex-col gap-4">
      <p className="text-[15px] text-muted-foreground">
        {sellerName}. We don&apos;t tell the seller who reported.
      </p>
      <RadioGroup.Root
        aria-label="Reason"
        value={reason}
        onValueChange={(value) => {
          setReason(value as ReportReason);
        }}
        className="flex flex-col"
      >
        {REPORT_REASON_OPTIONS.map((option) => (
          <div
            key={option.value}
            className="flex items-center border-b border-border last:border-b-0"
          >
            <RadioGroup.Item
              id={`report-reason-${option.value}`}
              value={option.value}
              aria-label={option.label}
              className="group flex size-11 shrink-0 items-center justify-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span
                aria-hidden="true"
                className="flex size-6 items-center justify-center rounded-full border-2 border-input group-data-[state=checked]:border-primary"
              >
                <RadioGroup.Indicator className="size-3 rounded-full bg-primary" />
              </span>
            </RadioGroup.Item>
            <label
              htmlFor={`report-reason-${option.value}`}
              className="flex min-h-11 flex-1 items-center text-base"
            >
              {option.label}
            </label>
          </div>
        ))}
      </RadioGroup.Root>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="report-details">Tell us more (optional)</Label>
        <Textarea
          id="report-details"
          rows={4}
          value={details}
          maxLength={REPORT_DETAILS_MAX_LENGTH}
          aria-describedby="report-details-count"
          onChange={(e) => {
            setDetails(e.target.value);
          }}
        />
        <p
          id="report-details-count"
          className="num text-right text-sm text-muted-foreground"
        >
          {String(details.length)} / {String(REPORT_DETAILS_MAX_LENGTH)}
        </p>
      </div>
    </form>
  );
}

/**
 * "Report this seller": a bottom sheet (Radix dialog with a focus trap) with
 * four reasons as arrow-key radios, an optional text up to 1000 characters
 * with a counter, and "Send report". Presentational: the page sends the report
 * and shows the result (a toast).
 *
 * @param props - Component props
 * @param props.open - Whether the sheet is open
 * @param props.onOpenChange - Called when the sheet asks to open or close
 * @param props.sellerName - The seller's public name
 * @param props.busy - True while sending
 * @param props.onSubmit - Called with the reason and details
 * @returns The sheet
 */
export function ReportSellerSheet({
  open,
  onOpenChange,
  sellerName,
  busy,
  onSubmit,
}: ReportSellerSheetProps) {
  return (
    <BottomSheet
      open={open}
      onOpenChange={onOpenChange}
      title="Report this seller"
      actions={
        <Button type="submit" form={FORM_ID} className="w-full" disabled={busy}>
          Send report
        </Button>
      }
    >
      <ReportSellerForm sellerName={sellerName} onSubmit={onSubmit} />
    </BottomSheet>
  );
}
