import { BottomSheet } from "@/components/ds/BottomSheet";
import type { DepositSettings } from "@/components/ds/FeesRulesSheet";
import { NumberedSteps } from "@/components/ds/NumberedSteps";
import { COLLECTION_WINDOW_DAYS, PAY_BY_WINDOW_TEXT } from "@/lib/auctionRules";
import { formatRand } from "@/lib/currency";
import { REVIEW_TIME_TEXT } from "@/lib/registrationCopy";

interface HowItWorksSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Undefined until the settings arrive; then no deposit is claimed yet. */
  deposit: DepositSettings | undefined;
}

/**
 * The three steps of buying, in full, as a bottom sheet. The deposit is named
 * only while one is required.
 *
 * @param props - Component props
 * @param props.open - Whether the sheet is open
 * @param props.onOpenChange - Called when the sheet asks to open or close
 * @param props.deposit - The deposit setting
 * @returns The sheet
 */
export function HowItWorksSheet({
  open,
  onOpenChange,
  deposit,
}: HowItWorksSheetProps) {
  return (
    <BottomSheet open={open} onOpenChange={onOpenChange} title="How it works">
      <NumberedSteps
        className="mt-2"
        steps={[
          <>
            <b className="block">Register</b>
            Add your ID and address. We check them within {REVIEW_TIME_TEXT}.
            {deposit?.enabled
              ? ` To bid you also pay a ${formatRand(deposit.amount)} deposit. It counts towards payment if you win.`
              : ""}
          </>,
          <>
            <b className="block">Bid</b>
            You see the full cost before you confirm.
          </>,
          <>
            <b className="block">Pay and collect</b>
            Pay by EFT within {PAY_BY_WINDOW_TEXT}. Collect within{" "}
            {String(COLLECTION_WINDOW_DAYS)} days of confirmed payment.
          </>,
        ]}
      />
    </BottomSheet>
  );
}
