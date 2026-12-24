/**
 * Which copy of a lot photo the browser should fetch: the queries hand out the
 * copies' URLs beside the original, and these build the `srcset` from them.
 */

import { MAX_UPLOAD_IMAGE_DIMENSION, PHOTO_SIZE_EDGES } from "./image-resize";

/** URLs of a photo's card copies. */
export interface CardPhoto {
  small: string;
  large: string;
}

/**
 * The `srcset` of a photo drawn at card size. The widths are the copies'
 * longest edge, so a portrait photo is a little narrower than it says.
 *
 * @param card - The photo's copies, if it has them
 * @returns The `srcset`, or undefined to use the original alone
 */
export function cardSrcSet(
  card: CardPhoto | null | undefined
): string | undefined {
  if (!card) return undefined;
  return `${card.small} ${String(PHOTO_SIZE_EDGES.small)}w, ${card.large} ${String(PHOTO_SIZE_EDGES.large)}w`;
}

/**
 * The `srcset` of a photo drawn large: the large copy, or the original where
 * the screen needs more.
 *
 * @param card - The photo's copies, if it has them
 * @param original - The original's URL
 * @returns The `srcset`, or undefined to use the original alone
 */
export function heroSrcSet(
  card: CardPhoto | null | undefined,
  original: string
): string | undefined {
  if (!card) return undefined;
  return `${card.large} ${String(PHOTO_SIZE_EDGES.large)}w, ${original} ${String(MAX_UPLOAD_IMAGE_DIMENSION)}w`;
}

/** `sizes` of a lot card photo: two columns on phones, three from `md`. */
export const LOT_GRID_SIZES =
  "(min-width: 1200px) 376px, (min-width: 768px) 33vw, 50vw";

/** The same for grids that stay two columns until `lg`. */
export const TWO_UP_GRID_SIZES =
  "(min-width: 1200px) 376px, (min-width: 1024px) 33vw, 50vw";
