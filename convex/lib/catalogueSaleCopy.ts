/** Stable import key for the source showroom listings auctioned on AgriBid. */
export const SHOWROOM_SALE_SEED_ID = "wbt:auction:listings";

/** Auction wording used when the showroom sale is imported or publicly read. */
export const SHOWROOM_SALE_COPY = {
  title: "Showroom stock auction",
  description:
    "Bid on tractors and implements from We Buy Tractors. Each lot shows its opening bid.",
};

const LEGACY_SHOWROOM_TITLE =
  "Showroom stock: fixed-price tractors and implements";
const LEGACY_SHOWROOM_DESCRIPTION =
  "Tractors and implements from We Buy Tractors that were listed at a fixed price. Bidding opens at the listed price.";

/**
 * Uses auction wording only for the legacy title on the known showroom import.
 *
 * @param sale - The stored sale or a title saved for that sale
 * @param sale.seedId - Stable import key, if one was stored
 * @param sale.title - The stored title
 * @returns The display title
 */
export function publicCatalogueSaleTitle({
  seedId,
  title,
}: {
  seedId?: string;
  title: string;
}): string {
  return seedId === SHOWROOM_SALE_SEED_ID && title === LEGACY_SHOWROOM_TITLE
    ? SHOWROOM_SALE_COPY.title
    : title;
}

/**
 * Project auction wording for the old imported copy, preserving any edits.
 *
 * @param sale - The stored sale
 * @param sale.seedId - Stable import key, if one was stored
 * @param sale.title - The title
 * @param sale.description - The optional description
 * @returns Public title and description
 */
export function publicCatalogueSaleCopy({
  seedId,
  title,
  description,
}: {
  seedId?: string;
  title: string;
  description?: string;
}): { title: string; description: string | undefined } {
  if (seedId !== SHOWROOM_SALE_SEED_ID) return { title, description };
  return {
    title: publicCatalogueSaleTitle({ seedId, title }),
    description:
      description === LEGACY_SHOWROOM_DESCRIPTION
        ? SHOWROOM_SALE_COPY.description
        : description,
  };
}
