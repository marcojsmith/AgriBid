/**
 * What queries show of a lot photo's small copies (`lib/photoSizes` makes
 * `lots.photoSizes`): URLs only, never the record or storage ids, and the
 * original when a copy is missing.
 */

import { v } from "convex/values";

import { resolveUrlCached } from "../image_cache";
import type { PhotoSizes } from "./uploads";
import type { Doc } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";

/** The copies of a photo that a card picks between by its width. */
export const cardPhotoValidator = v.object({
  small: v.string(),
  large: v.string(),
});

/** URLs of a photo's card copies. */
export type CardPhoto = typeof cardPhotoValidator.type;

/** What the read helpers need of a lot. */
type SizedLot = Pick<Doc<"lots">, "photoSizes">;

/**
 * The URLs of a photo's card copies.
 *
 * @param storage - Query storage.
 * @param lot - The lot holding the photo.
 * @param ref - The photo's ref, as `images` holds it.
 * @returns Both URLs, or undefined when the photo has to be shown as it is.
 */
export async function resolveCardPhoto(
  storage: QueryCtx["storage"],
  lot: SizedLot,
  ref: string | undefined
): Promise<CardPhoto | undefined> {
  const sizes = ref ? lot.photoSizes?.[ref] : undefined;
  if (!sizes) return undefined;
  const [small, large] = await Promise.all([
    storage.getUrl(sizes.small),
    storage.getUrl(sizes.large),
  ]);
  return small && large ? { small, large } : undefined;
}

/**
 * The URL of one copy of a photo, for a view of a fixed small size.
 *
 * @param storage - Query storage.
 * @param lot - The lot holding the photo.
 * @param ref - The photo's ref, as `images` holds it.
 * @param size - Which copy.
 * @returns The copy's URL, else the original's, else undefined.
 */
export async function resolveSizedUrl(
  storage: QueryCtx["storage"],
  lot: SizedLot,
  ref: string | undefined,
  size: keyof PhotoSizes
): Promise<string | undefined> {
  const sizes = ref ? lot.photoSizes?.[ref] : undefined;
  const url = sizes ? await storage.getUrl(sizes[size]) : null;
  return url ?? (await resolveUrlCached(storage, ref));
}

/**
 * One copy of a lot's first photo (`front`, else the first extra one), for the
 * rows of lists.
 *
 * @param storage - Query storage.
 * @param lot - The lot.
 * @param size - Which copy.
 * @returns The URL, or null when the lot has no photo.
 */
export async function resolveFirstPhoto(
  storage: QueryCtx["storage"],
  lot: Pick<Doc<"lots">, "images" | "photoSizes">,
  size: keyof PhotoSizes
): Promise<string | null> {
  const refs = Array.isArray(lot.images)
    ? lot.images.slice(0, 1)
    : [lot.images.front, lot.images.additional?.[0]];
  for (const ref of refs) {
    const url = await resolveSizedUrl(storage, lot, ref, size);
    if (url) return url;
  }
  return null;
}
