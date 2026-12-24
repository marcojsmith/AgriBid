import { useCallback, useEffect, useRef, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "convex/_generated/api";
import { Link, Navigate, useNavigate } from "react-router-dom";

import { Banner } from "@/components/ds/Banner";
import { CopyRow } from "@/components/ds/CopyRow";
import { EftBankDetails } from "@/components/ds/EftBankDetails";
import { showToast } from "@/components/ds/showToast";
import { WhatsAppGlyph } from "@/components/ds/WhatsAppButton";
import { LoadingPage } from "@/components/LoadingIndicator";
import { Button } from "@/components/ui/button";
import { useBranding } from "@/hooks/useBranding";
import { useRegisterParams } from "@/hooks/useRegisterParams";
import { formatRand } from "@/lib/currency";
import { paymentWhatsAppLink } from "@/lib/paymentContact";
import {
  DEPOSIT_CHECKING_TEXT,
  entryStep,
  forReturnPath,
  stepProgress,
} from "@/lib/registrationCopy";
import { getErrorMessage } from "@/lib/utils";

import { usableDepositBankDetails } from "../../../convex/lib/depositBankDetails";
import { RegisterLayout } from "./RegisterLayout";

/**
 * Step 4: pay the deposit by EFT. Shows the bank details from the Admin
 * settings (or a notice when they aren't set), the buyer's permanent
 * reference, a WhatsApp link for the proof of payment, "I've paid" and
 * "I'll pay later". Creates the reference on first visit, with "Try again" if
 * that fails. Once the buyer says they paid, it says how long confirming takes
 * instead of offering "I've paid" again.
 *
 * @returns The deposit step
 */
export default function DepositStep() {
  const data = useQuery(api.registration.getMyRegistration);
  const reportOnly = data?.depositSettings.enabled === false;
  const bank = useQuery(
    api.admin.platformSettings.getDepositBankDetails,
    reportOnly ? "skip" : {}
  );
  const startDeposit = useMutation(api.registration.startMyDeposit);
  const claimPaid = useMutation(api.registration.claimMyDepositPaid);
  const branding = useBranding();
  const navigate = useNavigate();
  const { callbackUrl, path } = useRegisterParams();
  // Someone on their way to sell has no deposit step (see `forReturnPath`).
  const registration = data && forReturnPath(data, callbackUrl);
  const [startedReference, setStartedReference] = useState<string | null>(null);
  const [claiming, setClaiming] = useState(false);
  const [failed, setFailed] = useState(false);
  const started = useRef(false);

  // Only a buyer who finished steps 1 to 3 gets a reference (and only once).
  const canStart =
    registration?.depositSettings.enabled === true &&
    registration.eligibility.kind !== "incomplete" &&
    registration.deposit == null;
  const createReference = useCallback(() => {
    setFailed(false);
    startDeposit({})
      .then((result) => {
        setStartedReference(result.reference);
      })
      .catch((err: unknown) => {
        setFailed(true);
        showToast(
          getErrorMessage(err, "Couldn't create your payment reference."),
          "error"
        );
      });
  }, [startDeposit]);
  useEffect(() => {
    if (!canStart || started.current) return;
    started.current = true;
    createReference();
  }, [canStart, createReference]);

  if (!registration || (!reportOnly && bank === undefined)) {
    return <LoadingPage message="Loading deposit..." />;
  }
  const { eligibility, depositSettings, deposit } = registration;
  if (eligibility.kind === "incomplete") {
    return <Navigate to={path(entryStep(registration))} replace />;
  }
  const claimed = deposit?.status === "paid_claimed";
  const canAccessPriorPayment =
    reportOnly && (deposit?.status === "awaiting" || claimed);
  if (
    (!depositSettings.enabled && !canAccessPriorPayment) ||
    deposit?.status === "received" ||
    deposit?.status === "refund_requested"
  ) {
    return <Navigate to={path("status")} replace />;
  }

  const reference = deposit?.reference ?? startedReference;
  const amount = formatRand(deposit?.amount ?? depositSettings.amount);
  const bankDetails = bank ? usableDepositBankDetails(bank) : null;
  const waHref = paymentWhatsAppLink(
    branding?.businessInfo?.whatsapp,
    reference ? `Proof of payment ${reference}` : undefined
  );
  const intro = reportOnly
    ? `A deposit is no longer required to bid.${claimed ? "" : " If you already paid, you can report the payment here."}`
    : `You only need it to bid. If you win, it counts towards payment. To get it back, ask for a refund under Account, Deposit. We refund within ${String(depositSettings.refundDays)} working days of your request.`;

  const onPaid = async () => {
    setClaiming(true);
    try {
      await claimPaid({});
      await navigate(path("status"));
    } catch (err) {
      showToast(getErrorMessage(err, "Couldn't record your payment."), "error");
    } finally {
      setClaiming(false);
    }
  };

  return (
    <RegisterLayout
      callbackUrl={callbackUrl}
      title={
        claimed || reportOnly
          ? "Your deposit"
          : bankDetails
            ? `Pay your ${amount} deposit`
            : `Your ${amount} deposit`
      }
      intro={intro}
      progress={reportOnly ? undefined : stepProgress("deposit", registration)}
      deposit={reportOnly ? undefined : depositSettings}
    >
      {claimed ? (
        <Banner kind="info" className="mb-4">
          {DEPOSIT_CHECKING_TEXT}
        </Banner>
      ) : null}
      <section
        aria-labelledby="reg-eft-heading"
        className="mb-4 rounded-md border border-border bg-card px-3.5 pt-3.5 pb-3.5"
      >
        <h2 id="reg-eft-heading" className="mb-2 text-lg font-semibold">
          {claimed || reportOnly || !bankDetails
            ? "Payment details"
            : "Pay by EFT"}
        </h2>
        {reportOnly ? null : (
          <EftBankDetails
            details={bankDetails}
            reference={reference}
            claimed={claimed}
          />
        )}
        {reference ? (
          <CopyRow
            label={reportOnly ? "Payment reference" : "Reference. Use exactly"}
            value={reference}
            highlight
          />
        ) : failed ? (
          <div role="alert" className="py-2.5">
            <p className="mb-2 text-base">
              We couldn&apos;t create your reference.
            </p>
            <Button type="button" variant="outline" onClick={createReference}>
              Try again
            </Button>
          </div>
        ) : (
          <p role="status" className="py-2.5 text-sm text-muted-foreground">
            Creating your reference...
          </p>
        )}
        <p className="mt-2.5 text-sm text-muted-foreground">
          Refunds go back to the account you paid from.
        </p>
      </section>

      {!reportOnly && bankDetails && waHref ? (
        <Button asChild variant="outline" className="mb-3 w-full">
          <a href={waHref} target="_blank" rel="noopener noreferrer">
            <WhatsAppGlyph className="size-5" />
            Send proof of payment on WhatsApp
          </a>
        </Button>
      ) : null}
      {claimed ? null : (
        <Button
          type="button"
          className="w-full"
          disabled={claiming || !reference}
          onClick={() => {
            void onPaid();
          }}
        >
          I&apos;ve paid
        </Button>
      )}
      <p className="mt-3 text-center">
        <Link
          to={path("status")}
          className="inline-flex min-h-11 items-center text-body font-semibold text-primary underline"
        >
          {claimed || reportOnly ? "See my registration" : "I'll pay later"}
        </Link>
      </p>
    </RegisterLayout>
  );
}
