/** Resizing for the scripts: the small versions of a lot photo, with sharp. */
import sharp from "sharp";

import { PHOTO_SIZE_EDGES, type SizeBytes } from "./photoBackfill";

/** WebP quality, as the browser uses at upload. */
const QUALITY = 80;

/**
 * Makes the thumb, small and large WebP versions of a photo: longest edge,
 * never upscaled, upright, on white.
 *
 * @param photo - The photo's bytes
 * @returns The versions
 * @throws Error when the bytes are not an image
 */
export async function makePhotoSizes(photo: Uint8Array): Promise<SizeBytes> {
  const resize = async (edge: number): Promise<Uint8Array> =>
    await sharp(photo, { failOn: "none" })
      .rotate()
      .resize({
        width: edge,
        height: edge,
        fit: "inside",
        withoutEnlargement: true,
      })
      .flatten({ background: "#ffffff" })
      .webp({ quality: QUALITY })
      .toBuffer();
  return {
    thumb: await resize(PHOTO_SIZE_EDGES.thumb),
    small: await resize(PHOTO_SIZE_EDGES.small),
    large: await resize(PHOTO_SIZE_EDGES.large),
  };
}
