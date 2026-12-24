import { Phone } from "lucide-react";
import { Link } from "react-router-dom";

import { Banner } from "@/components/ds/Banner";
import { CopyRow } from "@/components/ds/CopyRow";
import { WhatsAppGlyph } from "@/components/ds/WhatsAppButton";
import { Button } from "@/components/ui/button";
import { useBranding } from "@/hooks/useBranding";
import { paymentPhoneLink, paymentWhatsAppLink } from "@/lib/paymentContact";

import type { usableDepositBankDetails } from "../../../convex/lib/depositBankDetails";

/**
 * A complete EFT account, or one reachable contact route for payment help.
 *
 * @param props - Component props
 * @param props.details - The usable bank details, or null
 * @param props.reference - The buyer's payment reference, if known
 * @param props.claimed - Whether the buyer has already reported payment
 * @returns Copyable bank rows or the fallback instructions and link
 */
export function EftBankDetails({
  details,
  reference,
  claimed,
}: {
  details: ReturnType<typeof usableDepositBankDetails>;
  reference: string | null;
  claimed: boolean;
}) {
  const business = useBranding()?.businessInfo;
  if (details) {
    return (
      <>
        <CopyRow label="Bank" value={details.bank} />
        <CopyRow label="Account name" value={details.accountName} />
        <CopyRow label="Account number" value={details.accountNumber} />
        <CopyRow label="Branch code" value={details.branchCode} />
      </>
    );
  }

  const message = claimed
    ? "I need help with my payment"
    : "Please confirm the bank details for my payment";
  const text = reference ? `${message}, reference ${reference}` : message;
  const whatsapp = paymentWhatsAppLink(business?.whatsapp, text);
  const phone = paymentPhoneLink(business?.telephone);

  return (
    <div className="mb-3 space-y-2">
      <Banner kind={claimed ? "info" : "warn"}>
        {claimed
          ? "Bank details are unavailable here. Contact us if you need help with your payment."
          : "Bank details are unavailable here. Confirm them with us before sending an EFT."}
      </Banner>
      <Button
        asChild
        variant="outline"
        className="h-auto min-h-12 w-full whitespace-normal"
      >
        {whatsapp ? (
          <a href={whatsapp} target="_blank" rel="noopener noreferrer">
            <WhatsAppGlyph className="size-5" />
            {claimed
              ? "Get payment help on WhatsApp"
              : "Ask for bank details on WhatsApp"}
          </a>
        ) : phone ? (
          <a href={phone}>
            <Phone aria-hidden="true" />
            {claimed
              ? "Call us about your payment"
              : "Call us for bank details"}
          </a>
        ) : (
          <Link to="/support">Get payment help</Link>
        )}
      </Button>
      {claimed ? null : (
        <p className="text-sm text-muted-foreground">
          If you already paid using verified bank details, you can still report
          it.
        </p>
      )}
    </div>
  );
}
