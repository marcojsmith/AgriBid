// app/src/pages/AuctionDetail.tsx
import { useRef, useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import { useConvexAuth, useMutation } from "convex/react";
import { api } from "convex/_generated/api";
import type { Id } from "convex/_generated/dataModel";
import { toast } from "sonner";

import type { PanelEligibility } from "@/components/ds/BidPanel";
import { BackLink, LotNav } from "@/components/ds/LotNav";
import { SellerStrip } from "@/components/ds/SellerStrip";
import { showToast } from "@/components/ds/showToast";
import { FlagLotDialog } from "@/components/lot/FlagLotDialog";
import { LotGallery } from "@/components/lot/LotGallery";
import { ViewCollect } from "@/components/lot/LotSections";
import { LotStickyBar } from "@/components/lot/LotStickyBar";
import { LoadingPage } from "@/components/LoadingIndicator";
import { useBranding } from "@/hooks/useBranding";
import { useGuestHold } from "@/hooks/useGuestHold";
import { useLotBid } from "@/hooks/useLotBid";
import { useLotLiveWindow } from "@/hooks/useLotLiveWindow";
import { useNearViewport } from "@/hooks/useNearViewport";
import { useNow } from "@/hooks/useNow";
import { useScrolledPast } from "@/hooks/useScrolledPast";
import { useTransportQuote } from "@/hooks/useTransportQuote";
import { useWatchAlerts } from "@/hooks/useWatchAlerts";
import { formatLotCount, telLink, whatsappLink } from "@/lib/homeSales";
import {
  buildSlides,
  isInExtension,
  lotKeyFacts,
  lotPlace,
  meterPhotoIndex,
  nextMinimumBid,
  premiumPct,
  viewerState,
  type RegistrationBlock,
} from "@/lib/lotPage";
import { PROVINCE_LABELS } from "@/lib/provinces";
import { buildCanonical } from "@/lib/seo";
import { lotTitle } from "@/lib/lotTitle";
import { isValidCallbackUrl, signInHref, signUpHref } from "@/lib/utils";
import { getRateLimit } from "@/lib/rateLimitError";
import { hasSignInHint } from "@/lib/signInHint";

import { LotBidSection } from "./auction-detail/LotBidSection";
import { LotDetailsColumn } from "./auction-detail/LotDetailsColumn";
import { LotMoreInSale } from "./auction-detail/LotMoreInSale";
import { LotNotFound } from "./auction-detail/LotNotFound";
import { LotSeo } from "./auction-detail/LotSeo";
import { LotSheets } from "./auction-detail/LotSheets";
import { lotStickyAction } from "./auction-detail/lotStickyAction";
import { LotTitleBlock } from "./auction-detail/LotTitleBlock";
import { LotWatchActions } from "./auction-detail/LotWatchActions";
import { reserveOf } from "./auction-detail/reserveOf";
import { useBidFromLink } from "./auction-detail/useBidFromLink";
import { useLotPageData } from "./auction-detail/useLotPageData";
import { useRecordLotView } from "./auction-detail/useRecordLotView";

/**
 * The lot page (`/auction/:lotId`, design `lot-r4`): back link and lot
 * navigation, the gallery, the title block, the bid panel, bid history,
 * condition, "If you win", specs, "View & collect" and "More in this sale".
 * On desktop the gallery and details sit on the left and the title block, key
 * facts and bid panel stay in a sticky right column. Every bid goes through
 * the confirm sheet; the server validates it. A sticky bar carries the price,
 * time left and the call to action on phones. Records one view per page view.
 *
 * @returns The lot page.
 */
export default function AuctionDetail() {
  const { id } = useParams<{ id: string }>();
  // Local state (amount, sheets, expanded history) belongs to one lot.
  return <LotPage key={id} id={id} />;
}

/**
 * The page body for one lot. See {@link AuctionDetail}.
 *
 * @param props - Component props
 * @param props.id - The lot id from the URL
 * @returns The page
 */
function LotPage({ id }: { id: string | undefined }) {
  const lotId = id as Id<"lots"> | undefined;
  const navigate = useNavigate();
  const location = useLocation();
  const { isAuthenticated, isLoading: authLoading } = useConvexAuth();
  const guestHeld = useGuestHold(authLoading);
  const [hintedSignIn] = useState(() => hasSignInHint(document.cookie));
  const watchAlerts = useWatchAlerts();
  const branding = useBranding();
  const now = useNow(5000);
  const [moreRef, moreNear] = useNearViewport();
  const [historyOpen, setHistoryOpen] = useState(false);

  const {
    lot,
    settings,
    vatRatePct,
    sale,
    neighbours,
    moreLots,
    history,
    historyHasMore,
    historyLoading,
    myBidState,
    bidEligibility,
    relatedWatches,
    watching,
  } = useLotPageData(
    lotId,
    isAuthenticated,
    moreNear,
    historyOpen,
    now,
    authLoading
  );
  const toggleWatchlist = useMutation(api.watchlist.toggleWatchlist);
  const pendingWatches = useRef(new Set<string>());
  const recordLotView = useMutation(api.engagement.recordLotView);

  const liveWindow = useLotLiveWindow(
    lot ?? {
      status: "draft",
      auctionStatus: undefined,
      auctionStartTime: undefined,
      auctionEndTime: undefined,
      extendedEndTime: undefined,
    }
  );

  const [viewerAt, setViewerAt] = useState<number | null>(null);
  const [feesOpen, setFeesOpen] = useState(false);
  const transport = useTransportQuote(lot?._id);
  const [ctaRef, ctaGone] = useScrolledPast();

  useRecordLotView(lotId, recordLotView);

  const minimum = lot
    ? nextMinimumBid({
        currentPrice: lot.currentPrice,
        minIncrement: lot.minIncrement,
        bidCount: lot.bidCount,
      })
    : 0;
  const bid = useLotBid({
    lotId,
    minimum,
    window: lot ?? null,
    onPlaced: () => {
      void watchAlerts.afterBid(document.getElementById("bidding-panel"));
    },
  });

  // Fees, the deposit and bidding wait for both of these: nothing about them is
  // shown from a default or a guess.
  const terms =
    settings !== undefined && vatRatePct !== undefined
      ? { settings, vatRatePct }
      : undefined;

  useBidFromLink({
    // Not decided until the sheet it opens can be shown.
    lot: terms ? lot : undefined,
    isAuthenticated,
    bidEligibility,
    leadState: myBidState?.state,
    isLive: liveWindow.isLive,
    minimum,
    startBid: bid.startBid,
  });

  const watchedSet = relatedWatches.watchedIds;

  if (!lotId) {
    return <LotNotFound />;
  }
  if (lot === undefined) {
    return <LoadingPage message="Loading lot..." className="min-h-dvh" />;
  }
  if (lot === null) {
    return <LotNotFound />;
  }

  const callbackUrl = isValidCallbackUrl(
    `${location.pathname}${location.search}`
  )
    ? encodeURIComponent(`${location.pathname}${location.search}`)
    : "%2F";
  const returnTo = `${location.pathname}${location.search}`;
  const registerHref = signUpHref(returnTo);
  const registrationHref = `/register?callbackUrl=${callbackUrl}`;
  const registrationStatusHref = `/register/status?callbackUrl=${callbackUrl}`;

  const title = lotTitle(lot);
  const provinceLabel = lot.province
    ? PROVINCE_LABELS[lot.province]
    : undefined;
  const place = lotPlace(lot.location, provinceLabel);
  const keyFacts = lotKeyFacts({
    year: lot.year,
    operatingHours: lot.operatingHours,
    drive: lot.drive,
    powerKw: lot.powerKw,
    location: lot.location,
    province: provinceLabel,
  });
  const slides = buildSlides(lot.photos, lot.coldStartVideoUrl);
  const meterAt = meterPhotoIndex(slides);

  const telephone = branding?.businessInfo?.telephone?.trim() ?? "";
  const telHref = telLink(telephone);
  const phone = telHref ? { text: telephone, tel: telHref } : undefined;
  const waHref = whatsappLink(branding?.businessInfo?.whatsapp);

  const canonical = buildCanonical(`/auction/${lot._id}`);

  const isLive = liveWindow.isLive;
  const isUpcoming = liveWindow.isUpcoming;
  const isEnded = liveWindow.isEnded;
  const isSold = lot.status === "sold";
  // Closed but not settled: the server's `winnerId` is only the top bidder
  // here, so there is no winner and no outcome to show yet.
  const awaitingResult =
    isEnded && lot.status === "assigned" && lot.auctionStatus !== "draft";
  // Closed below the reserve; the seller has 48 hours to accept the top bid.
  const isConsidering = lot.status === "under_consideration";
  const closesAt = liveWindow.effectiveEndTime ?? 0;
  const viewer = viewerState(isAuthenticated, myBidState?.state);
  const extended = isLive && isInExtension(lot, now);
  const premium = premiumPct(lot.buyerPremiumFraction);
  // `undefined` while loading; `null` means the account has no profile yet, so
  // registration has not started (never leave the buyer on a skeleton).
  const eligibility: PanelEligibility =
    bidEligibility === undefined
      ? { kind: "loading" }
      : (bidEligibility ?? {
          kind: "incomplete",
          step: 1,
          totalSteps: terms?.settings.deposit.enabled ? 4 : 3,
        });
  const registration: RegistrationBlock | undefined =
    eligibility.kind === "ok" || eligibility.kind === "loading"
      ? undefined
      : eligibility;
  const reserve = reserveOf(lot.reserveState);
  const deposit = terms?.settings.deposit.enabled
    ? {
        amount: terms.settings.deposit.amount,
        refundDays: terms.settings.deposit.refundDays,
      }
    : undefined;
  const hasBids = lot.bidCount > 0;

  const handleToggleWatch = async (targetId: Id<"lots">) => {
    // Until sign-in has loaded, a signed-in viewer looks like a guest.
    if (authLoading && guestHeld) return;
    if (authLoading && (hintedSignIn || isAuthenticated)) {
      toast.info(
        "Sign-in is taking longer than expected. Please sign in again."
      );
      void navigate(signInHref(returnTo));
      return;
    }
    if (!isAuthenticated) {
      toast.info("Please sign in to watch a lot");
      void navigate(signInHref(returnTo));
      return;
    }
    if (pendingWatches.current.has(targetId)) return;
    pendingWatches.current.add(targetId);
    try {
      const nowWatching = await toggleWatchlist({ lotId: targetId });
      if (nowWatching) showToast(await watchAlerts.afterWatch());
      else toast.success("Removed from watchlist");
    } catch (error) {
      toast.error(getRateLimit(error)?.message ?? "Failed to update watchlist");
    } finally {
      pendingWatches.current.delete(targetId);
    }
  };

  const stickyAction = lotStickyAction({
    isSeller: lot.isSeller,
    viewer,
    guestHeld,
    eligibility,
    registration,
    registerHref,
    registrationHref,
    registrationStatusHref,
    minimum,
    startBid: bid.startBid,
  });

  const moreCards = (moreLots ?? [])
    .filter((row) => row._id !== lot._id)
    .slice(0, 4);

  const showViewCollect = !isEnded;
  const openTransport = () => {
    transport.setOpen(true);
  };
  const backLink = sale ? (
    <BackLink to={`/auctions/${sale._id}`}>
      {`${sale.title} · ${formatLotCount(sale.total, sale.capped)}`}
    </BackLink>
  ) : (
    <BackLink to="/auctions">Sales</BackLink>
  );

  return (
    <>
      <LotSeo
        lot={lot}
        title={title}
        place={place}
        canonical={canonical}
        isLive={isLive}
      />

      <div className="container mx-auto max-w-page pb-24 md:px-4 md:pb-12">
        <div className="flex flex-col pt-1">
          {backLink}
          {neighbours === undefined && lot.auctionId ? (
            // Holds the links' place so the photos do not drop when they come.
            <div data-slot="lot-nav-space" className="min-h-11" />
          ) : (
            <LotNav
              prev={
                neighbours?.prev
                  ? {
                      to: `/auction/${neighbours.prev._id}`,
                      number: neighbours.prev.lotNumber,
                    }
                  : null
              }
              next={
                neighbours?.next
                  ? {
                      to: `/auction/${neighbours.next._id}`,
                      number: neighbours.next.lotNumber,
                    }
                  : null
              }
            />
          )}
        </div>

        <div className="mt-1 grid grid-cols-[minmax(0,1fr)] gap-y-5 lg:grid-cols-[minmax(0,1fr)_380px] lg:gap-x-8">
          <LotGallery
            className="lg:col-start-1"
            slides={slides}
            title={title}
            actions={
              <LotWatchActions
                lot={lot}
                title={title}
                watching={watching ?? false}
                onToggle={() => {
                  void handleToggleWatch(lot._id);
                }}
                busy={
                  guestHeld ||
                  (isAuthenticated && !authLoading && watching === undefined)
                }
                closesAt={liveWindow.effectiveEndTime}
                now={now}
                url={canonical}
              />
            }
            viewerAt={viewerAt}
            onViewerChange={setViewerAt}
          />

          <aside className="flex flex-col gap-5 lg:sticky lg:top-20 lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:self-start">
            <LotTitleBlock
              lot={lot}
              title={title}
              keyFacts={keyFacts}
              reserve={reserve}
              isSold={isSold}
              isConsidering={isConsidering}
              awaitingResult={awaitingResult}
              isEnded={isEnded}
            />
            {terms ? (
              <>
                <LotBidSection
                  lot={lot}
                  isLive={isLive}
                  isUpcoming={isUpcoming}
                  isEnded={isEnded}
                  isSold={isSold}
                  isConsidering={isConsidering}
                  awaitingResult={awaitingResult}
                  isAuthenticated={isAuthenticated}
                  guestHeld={guestHeld}
                  hasBids={hasBids}
                  viewer={viewer}
                  opensAt={liveWindow.effectiveStartTime}
                  closesAt={closesAt}
                  extended={extended}
                  positionPending={
                    authLoading || (isAuthenticated && myBidState === undefined)
                  }
                  reserve={reserve}
                  premium={premium}
                  vatRatePct={terms.vatRatePct}
                  onFeesClick={() => {
                    setFeesOpen(true);
                  }}
                  deposit={deposit}
                  minimum={minimum}
                  bid={bid}
                  registerHref={registerHref}
                  registrationHref={registrationHref}
                  registrationStatusHref={registrationStatusHref}
                  eligibility={eligibility}
                  installHint={watchAlerts.installHint}
                  ctaRef={ctaRef}
                />
                {showViewCollect ? (
                  <div className="hidden lg:block">
                    <ViewCollect
                      heading={false}
                      place={place}
                      onTransportClick={openTransport}
                      phone={phone}
                      finance={{
                        name: terms.settings.financeContact.name,
                        company: terms.settings.financeContact.company,
                        phone: terms.settings.financeContact.phone,
                        tel: telLink(terms.settings.financeContact.phone),
                      }}
                    />
                  </div>
                ) : null}
              </>
            ) : (
              // A screen high, with nothing under it, so nothing can jump when
              // the real section takes its place.
              <p role="status" className="min-h-dvh text-muted-foreground">
                Loading price and bidding
              </p>
            )}
          </aside>

          {terms ? (
            <LotDetailsColumn
              lot={lot}
              history={history}
              historyHasMore={historyHasMore}
              historyLoading={historyLoading}
              now={now}
              historyOpen={historyOpen}
              onToggleHistory={() => {
                setHistoryOpen((open) => !open);
              }}
              phone={phone}
              isEnded={isEnded}
              isSold={isSold}
              deposit={deposit}
              meterAt={meterAt}
              onSeeMeter={setViewerAt}
              showViewCollect={showViewCollect}
              place={place}
              onTransportClick={openTransport}
              finance={terms.settings.financeContact}
              financeTel={telLink(terms.settings.financeContact.phone)}
            />
          ) : null}
        </div>

        {terms && isEnded && waHref ? (
          <SellerStrip
            href={waHref}
            commissionPct={terms.settings.sellerCosts.commissionPct}
            className="-mx-4 mt-8 w-auto border-t md:mx-0 md:rounded-md"
          />
        ) : null}
        {/* Always there, so the section's approach can be seen. */}
        <div ref={moreRef}>
          {terms && moreCards.length > 0 ? (
            <LotMoreInSale
              lots={moreCards}
              watchedIds={watchedSet}
              loadingIds={
                guestHeld
                  ? new Set(moreCards.map((card) => card._id))
                  : relatedWatches.loadingIds
              }
              onToggleWatch={(targetId) => {
                void handleToggleWatch(targetId);
              }}
              now={now}
            />
          ) : null}
        </div>

        {terms && isAuthenticated && !lot.isSeller ? (
          <div className="mt-8 flex justify-center">
            <FlagLotDialog lotId={lot._id} />
          </div>
        ) : null}
      </div>

      {terms && isLive && stickyAction ? (
        <LotStickyBar
          price={lot.currentPrice}
          hasBids={hasBids}
          closesAt={closesAt}
          viewer={viewer}
          action={stickyAction}
          registration={registration}
          whatsappHref={waHref}
          hidden={!ctaGone}
        />
      ) : null}

      {terms ? (
        <LotSheets
          lot={lot}
          title={title}
          place={place}
          bid={bid}
          transport={transport}
          feesOpen={feesOpen}
          onFeesOpenChange={setFeesOpen}
          premium={premium}
          vatRatePct={terms.vatRatePct}
          deposit={terms.settings.deposit}
          minimum={minimum}
          promptProps={watchAlerts.promptProps}
        />
      ) : null}
    </>
  );
}
