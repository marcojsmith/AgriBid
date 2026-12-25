import { useEffect, useMemo, useState } from "react";
import { Helmet } from "react-helmet-async";
import { useNavigate, useParams } from "react-router-dom";
import {
  useConvexAuth,
  useMutation,
  usePaginatedQuery,
  useQuery,
} from "convex/react";
import { api } from "convex/_generated/api";
import type { Id } from "convex/_generated/dataModel";
import { toast } from "sonner";

import { PermissionPrompt } from "@/components/ds/PermissionPrompt";
import { showToast } from "@/components/ds/showToast";
import { ReportSellerSheet } from "@/components/seller/ReportSellerSheet";
import {
  AboutSection,
  CurrentSalesSection,
  NoCurrentLots,
  ReviewsSection,
  SellerHeader,
  SellerPageSkeleton,
  SoldSection,
} from "@/components/seller/SellerSections";
import { useNow } from "@/hooks/useNow";
import { useWatchAlerts } from "@/hooks/useWatchAlerts";
import { buildCanonical, SITE_NAME } from "@/lib/seo";
import { cn, getErrorMessage } from "@/lib/utils";
import { getRateLimit } from "@/lib/rateLimitError";
import type { ReportReason } from "@/types/profile";

import NotFound from "./NotFound";

/** Reviews shown before "Show all". */
const REVIEWS_PREVIEW = 3;
/** Reviews loaded by "Show all". */
const REVIEWS_ALL = 50;

/**
 * The public seller page at `/sellers/:slug`: the seller's public name, "In the
 * current sale" lots, Sold (unless an admin has switched it off), Reviews (only when the server returns them) and
 * About. It reads the private-safe slug queries only, so it never holds a user
 * id, KYC or bid data. An old slug redirects to the current one.
 *
 * @returns The seller page
 */
export default function SellerPage() {
  const { slug = "" } = useParams<{ slug: string }>();
  // Keyed by slug so open sheets and expanded lists never carry over.
  return <SellerPageBody key={slug} slug={slug} />;
}

/**
 * The page body for one slug. See {@link SellerPage}.
 *
 * @param props - Component props
 * @param props.slug - The slug from the URL
 * @returns The seller page
 */
function SellerPageBody({ slug }: { slug: string }) {
  const navigate = useNavigate();
  const { isAuthenticated, isLoading } = useConvexAuth();
  const watchAlerts = useWatchAlerts();
  // Ticks every 5 s so the closing times follow the real clock.
  const now = useNow(5000);
  const [reportOpen, setReportOpen] = useState(false);
  const [reporting, setReporting] = useState(false);

  const page = useQuery(api.sellers.getSellerPage, { slug });
  const ok = page?.kind === "ok" ? page.seller : null;
  const lots = useQuery(
    api.sellers.getSellerPageLots,
    ok ? { slug: ok.slug } : "skip"
  );
  const reviews = usePaginatedQuery(
    api.sellers.getSellerPageReviews,
    ok?.reviews ? { slug: ok.slug } : "skip",
    { initialNumItems: REVIEWS_PREVIEW }
  );
  const watchedIds = useQuery(
    api.watchlist.getWatchedLotIds,
    isAuthenticated ? {} : "skip"
  );
  const watchedSet = useMemo(
    () => new Set<string>(watchedIds ?? []),
    [watchedIds]
  );
  const toggleWatchlist = useMutation(api.watchlist.toggleWatchlist);
  const reportSeller = useMutation(api.profileFlags.reportSellerBySlug);

  const redirectSlug = page?.kind === "redirect" ? page.slug : null;
  useEffect(() => {
    if (redirectSlug) {
      void navigate(`/sellers/${redirectSlug}`, { replace: true });
    }
  }, [redirectSlug, navigate]);

  if (page === undefined || page.kind === "redirect") {
    return <SellerPageSkeleton />;
  }
  if (page.kind === "not_found") return <NotFound />;

  const seller = page.seller;
  const here = `/sellers/${seller.slug}`;
  const toSignIn = () => {
    void navigate(`/login?callbackUrl=${encodeURIComponent(here)}`);
  };

  const handleToggleWatch = async (lotId: string) => {
    // While sign-in is still being restored a signed-in visitor looks signed out.
    if (isLoading) return;
    if (!isAuthenticated) {
      toast.info("Please sign in to watch a lot");
      toSignIn();
      return;
    }
    try {
      const watching = await toggleWatchlist({ lotId: lotId as Id<"lots"> });
      if (watching) showToast(await watchAlerts.afterWatch());
      else toast.success("Removed from watchlist");
    } catch (error) {
      toast.error(getRateLimit(error)?.message ?? "Failed to update watchlist");
    }
  };

  const handleReport = async (
    reason: ReportReason,
    details: string | undefined
  ) => {
    setReporting(true);
    try {
      await reportSeller({ slug: seller.slug, reason, details });
      toast.success("Thank you. We will look into it.");
      setReportOpen(false);
    } catch (error) {
      toast.error(
        getErrorMessage(error, "Could not send the report. Try again.")
      );
    } finally {
      setReporting(false);
    }
  };

  const currentLots = lots?.current ?? [];
  const sold = lots?.sold ?? [];
  const hasCurrent = currentLots.length > 0;
  const loadedReviews = reviews.results;
  const reviewsSection =
    seller.reviews && loadedReviews.length > 0 ? (
      <ReviewsSection
        summary={seller.reviews}
        reviews={loadedReviews}
        onShowAll={
          reviews.status === "CanLoadMore"
            ? () => {
                reviews.loadMore(REVIEWS_ALL);
              }
            : null
        }
      />
    ) : null;
  const soldSection =
    sold.length > 0 ? (
      <SoldSection sold={sold} noCurrent={!hasCurrent} />
    ) : null;

  return (
    <>
      <Helmet>
        <title>{`${seller.publicName} · ${SITE_NAME}`}</title>
        <link rel="canonical" href={buildCanonical(here)} />
        <meta
          property="og:title"
          content={`${seller.publicName} · ${SITE_NAME}`}
        />
      </Helmet>
      <div className="mx-auto max-w-page lg:grid lg:grid-cols-[300px_minmax(0,1fr)] lg:grid-rows-[auto_auto_1fr] lg:gap-x-12">
        <div
          className={cn(
            "lg:col-start-1 lg:row-start-1 lg:border lg:border-border lg:p-5 lg:pb-4",
            // About, when there is one, closes the box from below.
            seller.bio
              ? "lg:rounded-t-md lg:border-b-0"
              : "lg:self-start lg:rounded-md"
          )}
        >
          <SellerHeader
            publicName={seller.publicName}
            location={seller.location}
            province={seller.province}
            sellerLabel={seller.sellerLabel}
            soldCount={seller.soldCount}
            soldCountCapped={seller.soldCountCapped}
            memberSince={seller.memberSince}
            onReport={
              seller.isOwn
                ? null
                : () => {
                    if (isLoading) return;
                    if (!isAuthenticated) {
                      toSignIn();
                      return;
                    }
                    setReportOpen(true);
                  }
            }
          />
        </div>
        <div className="mt-8 space-y-10 lg:col-start-2 lg:row-span-3 lg:row-start-1 lg:mt-0">
          {lots === undefined ? (
            <SellerPageSkeleton />
          ) : hasCurrent ? (
            <>
              <CurrentSalesSection
                lots={currentLots}
                sales={lots.currentSales}
                now={now}
                watchedIds={watchedSet}
                onToggleWatch={(id) => {
                  void handleToggleWatch(id);
                }}
              />
              {soldSection}
            </>
          ) : (
            (soldSection ?? <NoCurrentLots />)
          )}
          {reviewsSection}
        </div>
        {seller.bio ? (
          <div className="mt-10 border-t border-border pt-6 lg:col-start-1 lg:row-start-2 lg:mt-0 lg:rounded-b-md lg:border lg:border-t-0 lg:px-5 lg:pt-0 lg:pb-5">
            <AboutSection bio={seller.bio} />
          </div>
        ) : null}
      </div>
      <ReportSellerSheet
        open={reportOpen}
        onOpenChange={setReportOpen}
        sellerName={seller.publicName}
        busy={reporting}
        onSubmit={(reason, details) => {
          void handleReport(reason, details);
        }}
      />
      <PermissionPrompt {...watchAlerts.promptProps} />
    </>
  );
}
