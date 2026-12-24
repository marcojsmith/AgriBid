import { useMutation, useQuery } from "convex/react";
import { api } from "convex/_generated/api";
import { Link, Navigate } from "react-router-dom";

import { Banner } from "@/components/ds/Banner";
import { RegStatusList } from "@/components/ds/RegStatusList";
import { showToast } from "@/components/ds/showToast";
import { WhyBox } from "@/components/ds/WhyBox";
import { LoadingPage } from "@/components/LoadingIndicator";
import { Button } from "@/components/ui/button";
import {
  lotIdOf,
  useCallbackLot,
  type CallbackTarget,
} from "@/hooks/useCallbackLot";
import { useRegisterParams } from "@/hooks/useRegisterParams";
import { useRememberLot } from "@/hooks/useRememberLot";
import {
  buildStatusBanners,
  buildStatusRows,
  entryStep,
  forReturnPath,
  isApproved,
  isSellPath,
  rejectedDocuments,
  statusFootnote,
  type Registration,
} from "@/lib/registrationCopy";
import { getErrorMessage } from "@/lib/utils";

import { RegisterLayout } from "./RegisterLayout";

/**
 * The button under the rows: back to the lot, to bid once the buyer may. A
 * return path in the address wins over the lot stored on the server; a lot
 * that has closed or can't be seen gives "See sales".
 *
 * @param callback - The return path in the address, if any
 * @param stored - The lot the buyer started registering from
 * @param canBid - Whether the buyer may bid now
 * @returns Where the button goes, its label and whether it is the main action
 */
function returnLink(
  callback: CallbackTarget | null,
  stored: Registration["returnLot"],
  canBid: boolean
): { to: string; label: string; primary: boolean } {
  const sales = { to: "/", label: "See sales", primary: canBid };
  const toLot = (
    to: string,
    lotNumber: number | undefined,
    started: boolean | undefined
  ) => {
    const name = lotNumber === undefined ? "lot" : `Lot ${String(lotNumber)}`;
    // Bids are refused until the sale opens.
    const verb = !canBid ? "Back to" : started === false ? "View" : "Bid on";
    return { to, label: `${verb} ${name}`, primary: canBid };
  };

  if (callback) {
    if (lotIdOf(callback.href) === null) {
      return { to: callback.href, label: "Go back", primary: canBid };
    }
    return callback.missing || callback.lot?.open === false
      ? sales
      : toLot(callback.href, callback.lot?.lotNumber, callback.lot?.started);
  }
  return stored?.state === "open"
    ? toLot(`/auction/${stored.lotId}`, stored.lotNumber, stored.started)
    : sales;
}

/**
 * "Your registration": one page for every state after the documents are sent.
 * Rows for details, ID or passport, proof of address and (when on) the
 * deposit; a banner for what it means; the reviewer's reason for each rejected
 * document; and the way back to the lot (a bid button once they may bid).
 *
 * @returns The status page
 */
export default function RegistrationStatus() {
  const registration = useQuery(api.registration.getMyRegistration);
  const cancelRefund = useMutation(api.registration.cancelDepositRefundRequest);
  const { callbackUrl, path } = useRegisterParams();
  const callback = useCallbackLot(callbackUrl);
  // "Pay deposit" on a lot page comes straight here, past `/register`.
  useRememberLot(callbackUrl, registration);

  if (!registration) return <LoadingPage message="Loading registration..." />;
  if (registration.eligibility.kind === "incomplete") {
    return <Navigate to={path(entryStep(registration))} replace />;
  }

  const selling = isSellPath(callbackUrl);
  const shown = forReturnPath(registration, callbackUrl);
  const rows = buildStatusRows(registration, selling).map(
    ({ action, ...row }) => ({
      ...row,
      action: action ? (
        action.command === "cancel_refund" ? (
          <Button
            size="sm"
            variant="outline"
            className="min-h-11"
            onClick={() => {
              cancelRefund({}).catch((err: unknown) => {
                showToast(
                  getErrorMessage(err, "Couldn't cancel your refund request."),
                  "error"
                );
              });
            }}
          >
            {action.label}
          </Button>
        ) : action.command === "deposit_page" ? (
          <Link to="/account/deposit">{action.label}</Link>
        ) : action.replace ? (
          <Button asChild size="sm" className="min-h-11 no-underline">
            <Link to={path(action.step, { replace: true })}>
              {action.label}
            </Link>
          </Button>
        ) : (
          <Link to={path(action.step)}>{action.label}</Link>
        )
      ) : undefined,
    })
  );
  const banners = buildStatusBanners(shown, selling);
  const footnote = statusFootnote(registration);
  const rejected = rejectedDocuments(registration);
  const canBid = registration.eligibility.kind === "ok";
  const link =
    selling && callback
      ? {
          to: callback.href,
          label: "Back to selling",
          primary: isApproved(registration.eligibility),
        }
      : returnLink(callback, registration.returnLot, canBid);
  // Until the lot loads, whether it can be bid on isn't known.
  const lotLoading =
    callback !== null &&
    lotIdOf(callback.href) !== null &&
    !callback.lot &&
    !callback.missing;

  return (
    <RegisterLayout
      callbackUrl={callbackUrl}
      title="Your registration"
      deposit={
        shown.depositSettings.enabled ? shown.depositSettings : undefined
      }
    >
      {banners.map((banner) => (
        <Banner key={banner.text} kind={banner.kind} className="mb-4">
          {banner.text}
        </Banner>
      ))}
      <RegStatusList rows={rows} />
      {rejected.map((doc) =>
        doc.reviewedAt === undefined ? null : (
          <WhyBox
            key={doc.kind}
            reason={
              rejected.length > 1 ? `${doc.title}: ${doc.reason}` : doc.reason
            }
            checkedAt={doc.reviewedAt}
          />
        )
      )}
      {footnote ? (
        <p className="mb-4 text-center text-base text-muted-foreground">
          {footnote}
        </p>
      ) : null}
      {lotLoading ? (
        <Button type="button" variant="outline" className="w-full" disabled>
          Loading lot...
        </Button>
      ) : (
        <Button
          asChild
          variant={link.primary ? "default" : "outline"}
          className="w-full"
        >
          <Link to={link.to}>{link.label}</Link>
        </Button>
      )}
    </RegisterLayout>
  );
}
