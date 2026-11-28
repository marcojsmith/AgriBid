import { Navigate, useParams } from "react-router-dom";
import { useQuery } from "convex/react";
import { api } from "convex/_generated/api";

import { SellerPageSkeleton } from "@/components/seller/SellerSections";

import NotFound from "./NotFound";

/**
 * Sends an old user-id URL (`/profile/:userId`, `/sellers/:userId/listings`
 * and `/sellers/:userId/listings/sold`) to the seller's slug page, so no user
 * id stays in a public URL. Shows Not Found when the user has no public page.
 *
 * @returns A redirect, a skeleton while the slug loads, or Not Found
 */
export default function SellerRedirect() {
  const { userId = "" } = useParams<{ userId: string }>();
  const slug = useQuery(api.sellers.getSellerSlugByUserId, { userId });
  if (slug === undefined) return <SellerPageSkeleton />;
  if (slug === null) return <NotFound />;
  return <Navigate to={`/sellers/${slug}`} replace />;
}
